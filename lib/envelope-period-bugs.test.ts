// Regression tests for 4 bugs found by a bug hunt (envelope period start, carry-in reconcile,
// carry_over_since, paged fetch duplicates)
import { describe, expect, it } from "vitest"
import {
  computeCarryIns,
  effectiveEnvelopePeriodStart,
  envelopePeriodStarts,
  reconcileCarryIns,
  type RolloverEnvelope,
} from "./envelope-rollover"
import { fetchAllRows, MAX_PAGES, PAGE_SIZE } from "./fetch-all"
import { calcSpendable, type Tx } from "./spendable"

const tx = (date: string, type: string, amount: number, extra: Partial<Tx> = {}): Tx => ({
  date,
  type,
  amount,
  ...extra,
})

describe("effectiveEnvelopePeriodStart", () => {
  const base = {
    payday: "2026-12-25",
    prevPeriodStart: "2026-11-25",
    transactions: [] as Tx[],
    lastPeriodDecided: null,
    today: "2026-12-26",
  }

  it("stays on the previous period when nothing shows the new one started", () => {
    expect(effectiveEnvelopePeriodStart(base)).toBe("2026-11-25")
    expect(effectiveEnvelopePeriodStart({ ...base, today: "2026-12-25" })).toBe("2026-11-25")
  })

  it("does not treat expenses, old income, or a decision for another period as a start", () => {
    const transactions = [tx("2026-12-25", "expense", 100), tx("2026-12-24", "income", 20000)]
    expect(
      effectiveEnvelopePeriodStart({ ...base, transactions, lastPeriodDecided: "2026-11-25", openingDate: "2026-12-24" })
    ).toBe("2026-11-25")
  })

  it("moves to payday once the carry decision was made for it", () => {
    expect(effectiveEnvelopePeriodStart({ ...base, lastPeriodDecided: "2026-12-25" })).toBe("2026-12-25")
  })

  it.each([null, undefined, "regular"])("moves to payday on income (kind %s) dated payday..today", (kind) => {
    for (const date of ["2026-12-25", "2026-12-26"]) {
      expect(
        effectiveEnvelopePeriodStart({ ...base, transactions: [tx(date, "income", 20000, { kind })] })
      ).toBe("2026-12-25")
    }
  })

  it.each(["saving", "investment"])("ignores a %s withdrawal", (kind) => {
    expect(
      effectiveEnvelopePeriodStart({ ...base, transactions: [tx("2026-12-25", "income", 5000, { kind })] })
    ).toBe("2026-11-25")
  })

  it("ignores future-dated income", () => {
    expect(
      effectiveEnvelopePeriodStart({ ...base, transactions: [tx("2026-12-27", "income", 20000)] })
    ).toBe("2026-11-25")
  })

  it("moves to payday when the opening balance was set on or after it", () => {
    expect(effectiveEnvelopePeriodStart({ ...base, openingDate: "2026-12-25" })).toBe("2026-12-25")
    expect(effectiveEnvelopePeriodStart({ ...base, openingDate: "2026-12-26" })).toBe("2026-12-25")
  })

  it("falls back to payday without a previous period", () => {
    expect(effectiveEnvelopePeriodStart({ ...base, prevPeriodStart: null })).toBe("2026-12-25")
  })
})

describe("envelopePeriodStarts", () => {
  const input = {
    today: "2026-12-26",
    incomeSources: [{ schedule_type: "monthly_days", monthly_days: [25] }],
    payCycles: [],
    transactions: [] as Tx[],
    lastPeriodDecided: null,
    fallbackStart: "2026-12-01",
  }

  it("returns the previous period and the one before it until the new one starts", () => {
    expect(envelopePeriodStarts(input)).toEqual({ start: "2026-11-25", prevStart: "2026-10-25" })
  })

  it("returns payday and the previous payday once income is recorded", () => {
    expect(envelopePeriodStarts({ ...input, transactions: [tx("2026-12-25", "income", 20000)] })).toEqual({
      start: "2026-12-25",
      prevStart: "2026-11-25",
    })
  })

  it("uses fallbackStart without an income schedule", () => {
    expect(envelopePeriodStarts({ ...input, incomeSources: [] })).toEqual({
      start: "2026-12-01",
      prevStart: "2026-11-01",
    })
  })
})

describe("payday passed but salary not recorded", () => {
  // Old behaviour: periodStart = 12-25 re-reserved the full 3,000 although only 500 cash is left
  // -> state "negative", overBy 2,500.
  // The 9,500 is paid from the envelope, so it still counts against it while the old period runs.
  const transactions = [tx("2026-12-01", "expense", 9500, { envelope_id: "e1" })]
  const spendWith = (periodStart: string) =>
    calcSpendable({
      today: "2026-12-26",
      opening: { amount: 10000, opening_date: "2026-11-25" },
      transactions,
      nextIncomeDate: "2027-01-25",
      envelopes: [{ id: "e1", name: "food", amount: 3000 }],
      periodStart,
    })

  it("does not show a negative balance from an early envelope refill", () => {
    const { start } = envelopePeriodStarts({
      today: "2026-12-26",
      incomeSources: [{ schedule_type: "monthly_days", monthly_days: [25] }],
      payCycles: [],
      transactions,
      lastPeriodDecided: null,
      openingDate: "2026-11-25",
      fallbackStart: "2026-12-25",
    })
    expect(start).toBe("2026-11-25")
    const spend = spendWith(start)
    expect(spend.state).not.toBe("negative")
    expect(spend.envelopeReserved).toBe(0)
    expect(spend.freeBalanceNow).toBe(500)
    // guard: the scenario does discriminate (refilling on payday is what went negative)
    expect(spendWith("2026-12-25")).toMatchObject({ state: "negative", overBy: 2500 })
  })
})

const envelope = (extra: Partial<RolloverEnvelope> = {}): RolloverEnvelope => ({
  id: "e1",
  amount: 2000,
  carry_over: true,
  created_at: "2026-10-01T03:00:00Z",
  ...extra,
})

const carryRows = (e: RolloverEnvelope, transactions: Tx[] = []) =>
  computeCarryIns({
    envelopes: [e],
    prevStart: "2026-11-25",
    periodStart: "2026-12-25",
    prevCarryIns: new Map(),
    transactions,
  })

describe("reconcileCarryIns", () => {
  const row = (carry_in: number) => ({ envelope_id: "e1", period_start: "2026-12-25", carry_in })

  // Old behaviour: a stored row was never recomputed, so it stayed at 2,000
  it("rewrites a stored carry-in after a back-dated envelope expense", () => {
    const stored = new Map([["e1", 2000]])
    expect(reconcileCarryIns(stored, carryRows(envelope()))).toEqual([])
    const recomputed = carryRows(envelope(), [tx("2026-12-10", "expense", 500, { envelope_id: "e1" })])
    expect(reconcileCarryIns(stored, recomputed)).toEqual([row(1500)])
  })

  it("returns rows that are not stored yet, including a zero carry-in", () => {
    expect(reconcileCarryIns(new Map(), [row(1500)])).toEqual([row(1500)])
    expect(reconcileCarryIns(new Map(), [row(0)])).toEqual([row(0)])
    expect(reconcileCarryIns(new Map([["e1", 0]]), [row(0)])).toEqual([])
  })

  it("treats a difference of 0.5 or more as a change, in both directions", () => {
    const stored = new Map([["e1", 100]])
    expect(reconcileCarryIns(stored, [row(100)])).toEqual([])
    expect(reconcileCarryIns(stored, [row(100.49)])).toEqual([])
    expect(reconcileCarryIns(stored, [row(99.51)])).toEqual([])
    expect(reconcileCarryIns(stored, [row(100.5)])).toEqual([row(100.5)])
    expect(reconcileCarryIns(stored, [row(99.5)])).toEqual([row(99.5)])
  })
})

describe("computeCarryIns carry_over_since", () => {
  // Old behaviour: switching carry-over on mid-period created money from the previous period
  it.each(["2026-12-25", "2026-12-26"])("writes no row when switched on %s", (carry_over_since) => {
    expect(carryRows(envelope({ carry_over_since }))).toEqual([])
  })

  it.each([null, undefined, "2026-12-24", "2026-11-01"])("writes a row when carry_over_since is %s", (since) => {
    expect(carryRows(envelope({ carry_over_since: since }))).toEqual([
      { envelope_id: "e1", period_start: "2026-12-25", carry_in: 2000 },
    ])
  })
})

describe("fetchAllRows duplicates across pages", () => {
  const serve = <T,>(pages: T[][]) => {
    const ranges: [number, number][] = []
    const make = () => ({
      range: (from: number, to: number) => {
        ranges.push([from, to])
        return Promise.resolve({ data: pages[from / PAGE_SIZE] ?? [], error: null })
      },
    })
    return { make, ranges }
  }

  // Old behaviour: a row inserted mid-read shifted offsets, so one amount was summed twice
  it("keeps one copy of a row that shows up on two pages", async () => {
    const first = Array.from({ length: PAGE_SIZE }, (_, i) => ({ id: `r${i}`, amount: 1 }))
    const { make } = serve([first, [first[PAGE_SIZE - 1], { id: "last", amount: 1 }]])
    const res = await fetchAllRows(make)
    expect(res.data).toHaveLength(PAGE_SIZE + 1)
    expect(new Set(res.data?.map((r) => r.id)).size).toBe(PAGE_SIZE + 1)
    expect(res.data?.reduce((s, r) => s + r.amount, 0)).toBe(PAGE_SIZE + 1)
  })

  it("keeps reading after a full page that was partly duplicates", async () => {
    const page = (start: number) => Array.from({ length: PAGE_SIZE }, (_, i) => ({ id: start + i }))
    const { make, ranges } = serve([page(0), page(PAGE_SIZE - 1), [{ id: 999999 }]])
    const res = await fetchAllRows(make)
    expect(ranges).toHaveLength(3)
    expect(ranges.length).toBeLessThan(MAX_PAGES)
    expect(res.data).toHaveLength(2 * PAGE_SIZE)
  })

  it("leaves identical rows without an id untouched", async () => {
    const first = Array.from({ length: PAGE_SIZE }, () => ({ amount: 5 }))
    const { make } = serve<{ amount: number; id?: null }>([first, [{ amount: 5 }, { amount: 5, id: null }, { amount: 5, id: null }]])
    const res = await fetchAllRows(make)
    expect(res.data).toHaveLength(PAGE_SIZE + 3)
  })
})
