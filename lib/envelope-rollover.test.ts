import { describe, expect, it } from "vitest"
import { computeCarryIns, splitResetLeftover, type RolloverEnvelope } from "./envelope-rollover"
import { calcSpendable, type Tx } from "./spendable"

const PREV = "2026-11-20"
const START = "2026-12-20"

const env = (over: Partial<RolloverEnvelope> = {}): RolloverEnvelope => ({
  id: "e1",
  amount: 1000,
  carry_over: true,
  created_at: "2026-11-01T05:00:00Z",
  ...over,
})

const tx = (over: Partial<Tx> = {}): Tx => ({
  date: "2026-12-01",
  type: "expense",
  amount: 300,
  envelope_id: "e1",
  ...over,
})

function run(
  opts: {
    envelopes?: RolloverEnvelope[]
    prevCarryIns?: Map<string, number>
    transactions?: Tx[]
  } = {}
) {
  return computeCarryIns({
    envelopes: opts.envelopes ?? [env()],
    prevStart: PREV,
    periodStart: START,
    prevCarryIns: opts.prevCarryIns ?? new Map(),
    transactions: opts.transactions ?? [],
  })
}

const carryOf = (opts: Parameters<typeof run>[0]) => run(opts)[0].carry_in

describe("computeCarryIns: which envelopes get a row", () => {
  it("returns nothing when no envelope has carry_over", () => {
    expect(run({ envelopes: [env({ carry_over: false }), env({ id: "e2", carry_over: false })] })).toEqual([])
  })

  it("returns nothing for an empty envelope list", () => {
    expect(run({ envelopes: [] })).toEqual([])
  })

  it("returns one row per carry_over envelope, stamped with the new periodStart", () => {
    const rows = run({
      envelopes: [env(), env({ id: "e2", carry_over: false }), env({ id: "e3", amount: 500 })],
    })
    expect(rows).toEqual([
      { envelope_id: "e1", period_start: START, carry_in: 1000 },
      { envelope_id: "e3", period_start: START, carry_in: 500 },
    ])
  })

  it("skips an envelope created on or after periodStart", () => {
    expect(run({ envelopes: [env({ created_at: "2026-12-20T05:00:00Z" })] })).toEqual([])
    expect(run({ envelopes: [env({ created_at: "2026-12-25T05:00:00Z" })] })).toEqual([])
  })

  it("judges created_at by Bangkok date, not UTC date", () => {
    // 2026-12-20 01:00 in Bangkok: a UTC-date comparison would wrongly include it
    expect(run({ envelopes: [env({ created_at: "2026-12-19T18:00:00Z" })] })).toEqual([])
    // exactly Bangkok midnight
    expect(run({ envelopes: [env({ created_at: "2026-12-19T17:00:00Z" })] })).toEqual([])
    // one second before Bangkok midnight
    expect(run({ envelopes: [env({ created_at: "2026-12-19T16:59:59Z" })] })).toHaveLength(1)
  })

  it("accepts a DB-style timestamp with a numeric offset", () => {
    expect(run({ envelopes: [env({ created_at: "2026-12-19T18:00:00.123456+00:00" })] })).toEqual([])
  })
})

describe("computeCarryIns: carry_in amount", () => {
  it("is amount minus what was spent from the envelope in the previous round", () => {
    expect(carryOf({ transactions: [tx({ amount: 300 }), tx({ amount: 150 })] })).toBe(550)
  })

  it("adds the previous carry-in of the same envelope only", () => {
    const prevCarryIns = new Map([
      ["e1", 200],
      ["e2", 9999],
    ])
    expect(carryOf({ prevCarryIns, transactions: [tx({ amount: 300 })] })).toBe(900)
  })

  it("lets the previous carry-in cover spending above the amount", () => {
    expect(carryOf({ prevCarryIns: new Map([["e1", 500]]), transactions: [tx({ amount: 1200 })] })).toBe(300)
  })

  it("is 0 (row still written) when overspent", () => {
    expect(run({ transactions: [tx({ amount: 1500 })] })).toEqual([
      { envelope_id: "e1", period_start: START, carry_in: 0 },
    ])
  })

  it("counts regular expenses with kind null, undefined or 'regular'", () => {
    const transactions = [tx({ kind: null, amount: 100 }), tx({ amount: 100 }), tx({ kind: "regular", amount: 100 })]
    expect(carryOf({ transactions })).toBe(700)
  })

  it("ignores bill payment, saving, investment and income rows", () => {
    const transactions = [
      tx({ kind: "bill_payment" }),
      tx({ kind: "saving" }),
      tx({ kind: "investment" }),
      tx({ type: "income" }),
      tx({ type: "income", kind: "saving" }),
    ]
    expect(carryOf({ transactions })).toBe(1000)
  })

  it("counts prevStart and the day before periodStart, ignores dates outside [prevStart, periodStart)", () => {
    const transactions = [
      tx({ date: "2026-11-19", amount: 1 }),
      tx({ date: PREV, amount: 10 }),
      tx({ date: "2026-12-19", amount: 20 }),
      tx({ date: START, amount: 400 }),
      tx({ date: "2026-12-21", amount: 800 }),
    ]
    expect(carryOf({ transactions })).toBe(970)
  })

  it("ignores rows of other envelopes and rows without an envelope", () => {
    const transactions = [tx({ envelope_id: "other" }), tx({ envelope_id: null }), tx({ envelope_id: undefined })]
    expect(carryOf({ transactions })).toBe(1000)
  })

  it("sums string amounts numerically", () => {
    expect(
      carryOf({
        envelopes: [env({ amount: "1000.50" })],
        transactions: [tx({ amount: "300.25" }), tx({ amount: "100" })],
      })
    ).toBe(600.25)
  })

  it("rounds to 2 decimals", () => {
    expect(carryOf({ envelopes: [env({ amount: 100.3 })], transactions: [tx({ amount: 0.1 })] })).toBe(100.2)
    expect(carryOf({ envelopes: [env({ amount: 100.456 })] })).toBe(100.46)
  })

  it("turns a leftover under 0.5 into 0 but keeps 0.5", () => {
    expect(carryOf({ envelopes: [env({ amount: 100 })], transactions: [tx({ amount: 99.51 })] })).toBe(0)
    expect(carryOf({ envelopes: [env({ amount: 100 })], transactions: [tx({ amount: 99.5 })] })).toBe(0.5)
  })
})

describe("computeCarryIns with calcSpendable", () => {
  const envelope = env()
  const transactions = [tx({ amount: 400 })]
  const spend = (carryIn: number) =>
    calcSpendable({
      today: "2026-12-22",
      opening: { amount: 5000, opening_date: PREV },
      transactions,
      nextIncomeDate: "2027-01-20",
      periodStart: START,
      envelopes: [{ id: envelope.id, name: "food", amount: envelope.amount, carryIn }],
    })

  it("adds the carry-in to the envelope and takes it out of the free balance", () => {
    const [row] = run({ envelopes: [envelope], transactions })
    expect(row.carry_in).toBe(600)

    const without = spend(0)
    const withCarry = spend(row.carry_in)

    // previous-round spending is not charged against the new round
    expect(withCarry.envelopes[0]).toMatchObject({ allocation: 1600, spent: 0, remaining: 1600 })
    expect(without.envelopes[0].remaining).toBe(1000)
    expect(withCarry.balanceNow).toBe(4600)
    expect(without.freeBalanceNow).toBe(3600)
    expect(withCarry.freeBalanceNow).toBe(3000)
    expect(withCarry.availableToday).toBeCloseTo(3000 / 29, 6)
  })
})

describe("splitResetLeftover: opening balance vs parked leftover on reset", () => {
  it.each([
    // [label, leftover, carryTotal, openingAmount, parkedLeftover]
    ["carry is part of the leftover", 1000, 300, 300, 700],
    ["carry equals the leftover", 300, 300, 300, 0],
    ["carry exceeds the leftover: no money is created", 200, 500, 200, 0],
    ["no carry: everything is parked", 1000, 0, 0, 1000],
    ["negative leftover stays parked as is", -500, 300, 0, -500],
    ["negative leftover without carry", -500, 0, 0, -500],
    ["zero leftover", 0, 300, 0, 0],
    ["negative carry is treated as 0", 1000, -300, 0, 1000],
    ["negative leftover and negative carry", -500, -300, 0, -500],
    ["decimals", 1000.55, 300.25, 300.25, 700.3],
    ["decimals with float subtraction noise", 0.3, 0.1, 0.1, 0.2],
    ["decimals, carry exceeds leftover", 99.99, 100.01, 99.99, 0],
  ])("%s (%d, %d)", (_label, leftover, carryTotal, openingAmount, parkedLeftover) => {
    const result = splitResetLeftover(leftover, carryTotal)
    expect(result).toEqual({ openingAmount, parkedLeftover })
    // invariant เทียบเป็นสตางค์: ไม่มีเงินเกิดใหม่หรือหายไป
    const satang = (x: number) => Math.round(x * 100)
    expect(satang(result.openingAmount) + satang(result.parkedLeftover)).toBe(satang(leftover))
  })

  // บั๊กเดิม: ไม่ยก = เก็บ leftover ทั้งก้อน (opening 0) แต่ซองยังกันยอดยกมาอีก → เงินก้อนเดียวถูกนับสองที่
  // และ "เงินใช้ได้" ของรอบใหม่ถูกหักด้วยยอดยกมา (ได้ 1200 แทน 1500)
  it("keeps the envelope carry inside the opening balance, so it is not counted twice", () => {
    const leftover = 1000
    const carryIn = 300
    const { openingAmount, parkedLeftover } = splitResetLeftover(leftover, carryIn)
    const result = calcSpendable({
      today: "2026-11-05",
      periodStart: "2026-11-05",
      nextIncomeDate: "2026-12-05",
      opening: { amount: openingAmount, opening_date: "2026-11-05" },
      transactions: [{ date: "2026-11-05", type: "income", amount: 2000 }],
      envelopes: [{ id: "e1", name: "ซอง", amount: 500, carryIn }],
    })
    expect(openingAmount + parkedLeftover).toBe(leftover)
    expect(openingAmount).toBe(carryIn)
    expect(result.envelopeReserved).toBe(800)
    // เงินใช้ได้ = รายรับ − ยอดซองรอบนี้ (ยอดยกมามีเงินรองรับใน opening แล้ว)
    expect(result.freeBalanceNow).toBe(1500)
  })
})
