// Business-rule tests (R1-R4). Derived from CLAUDE.md spec + source, not from other tests.
import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync } from "fs"
import { join } from "path"
import { topItems } from "./quick-amounts"
import { getCurrentPeriod, calcSpendable } from "./spendable"

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "")
}
const read = (f: string) => readFileSync(join(__dirname, f), "utf8")

describe("R1: 'today' is always a parameter (no Date.now / new Date in core formulas)", () => {
  // Rule caught: formulas reading the device clock -> untestable and wrong timezone
  for (const f of ["spendable.ts", "period-summary.ts"]) {
    it(`${f} never calls Date.now() / new Date()`, () => {
      const code = stripComments(read(f))
      expect(code).not.toMatch(/Date\.now\s*\(/)
      expect(code).not.toMatch(/new\s+Date\s*\(/)
    })
  }
  it("sanity: the stripper does not hide real calls (income-schedule.ts has new Date)", () => {
    expect(stripComments(read("income-schedule.ts"))).toMatch(/new\s+Date\s*\(/)
  })
  it("lib contains no other module imported by these two that reads the clock", () => {
    // spendable.ts imports income-schedule.addDays (pure) and savings.ts; period-summary imports savings + kind-label
    for (const f of ["savings.ts", "kind-label.ts"]) {
      const code = stripComments(read(f))
      expect(code).not.toMatch(/Date\.now\s*\(|new\s+Date\s*\(/)
    }
    expect(readdirSync(__dirname)).toContain("spendable.ts")
  })
})

describe("R2: topItems (frequent items)", () => {
  const today = "2026-12-11"
  const mk = (name: string, date: string, over: Record<string, unknown> = {}) => ({
    name,
    amount: 50,
    type: "expense",
    date,
    category: "อาหาร",
    ...over,
  })

  it("requires at least 2 records", () => {
    const r = topItems([mk("a", "2026-12-10"), mk("b", "2026-12-10"), mk("b", "2026-12-09")], "expense", today)
    expect(r.map(x => x.name)).toEqual(["b"])
  })

  it("excludes bill payments and saving/investment kinds", () => {
    // Rule caught: bills/savings suggested as quick buttons
    const txs = ["bill_payment", "saving", "investment"].flatMap(kind => [
      mk("x", "2026-12-10", { kind }),
      mk("x", "2026-12-09", { kind }),
    ])
    expect(topItems(txs, "expense", today)).toEqual([])
  })

  it("window is inclusive of N days and excludes older rows (explicit days=60)", () => {
    const inside = [mk("a", "2026-10-13"), mk("a", "2026-10-14")] // 60 days back from 12-11 is 10-13
    const outside = [mk("b", "2026-10-12"), mk("b", "2026-10-11")]
    const r = topItems([...inside, ...outside], "expense", today, { days: 60 })
    expect(r.map(x => x.name)).toEqual(["a"])
  })

  it("explicit limit 4 caps the result", () => {
    const txs = ["a", "b", "c", "d", "e", "f"].flatMap(n => [mk(n, "2026-12-10"), mk(n, "2026-12-09")])
    expect(topItems(txs, "expense", today, { limit: 4 })).toHaveLength(4)
  })

  // Task D (approved 2026-10-21) replaced the old "60 days / max 4" amounts with "รายการบ่อย" (topItems).
  // Approved defaults: days = 30, limit = 6, minCount = 2 (QuickAdd fetches 30 days to match).
  it("default window is 30 days: recorded twice 25 days ago is returned, 35 days ago is not", () => {
    const recent = [mk("a", "2026-11-16"), mk("a", "2026-11-17")] // 25-ish days back
    const old = [mk("b", "2026-11-06"), mk("b", "2026-11-05")] // 35+ days back
    expect(topItems([...recent, ...old], "expense", today).map(x => x.name)).toEqual(["a"])
  })
  it("default max is 6: 8 qualifying items -> 6 returned", () => {
    const txs = ["a", "b", "c", "d", "e", "f", "g", "h"].flatMap(n => [mk(n, "2026-12-10"), mk(n, "2026-12-09")])
    expect(topItems(txs, "expense", today)).toHaveLength(6)
  })
})

describe("R3: period = last income date ... day before next income date", () => {
  it("start = previous income date, end = day before next income date", () => {
    const p = getCurrentPeriod("2026-12-11", "2026-12-05", "2026-12-25", "2026-12-01")
    expect(p.start).toBe("2026-12-05")
    expect(p.end).toBe("2026-12-24")
    expect(p.daysLeftInclToday).toBe(14) // 11..24 inclusive
  })
  it("end crosses month/year correctly", () => {
    expect(getCurrentPeriod("2026-12-28", "2026-12-25", "2027-01-05", "2026-12-01").end).toBe("2027-01-04")
    expect(getCurrentPeriod("2027-03-01", "2027-02-25", "2027-03-05", "2027-01-01").daysLeftInclToday).toBe(4)
  })
  it("days left includes today and is at least 1", () => {
    // Rule caught: division by zero / 0 days on payday-eve and after the date passed
    expect(getCurrentPeriod("2026-12-24", "2026-12-05", "2026-12-25", "2026-12-01").daysLeftInclToday).toBe(1)
    expect(getCurrentPeriod("2026-12-25", "2026-12-05", "2026-12-25", "2026-12-01").daysLeftInclToday).toBe(1)
    expect(getCurrentPeriod("2026-12-30", "2026-12-05", "2026-12-25", "2026-12-01").daysLeftInclToday).toBe(1)
  })
  it("no previous income -> start = first day of calendar month", () => {
    expect(getCurrentPeriod("2026-12-11", null, "2027-01-01", "2026-12-01").start).toBe("2026-12-01")
  })
})

describe("R4: a transaction is only one of envelope / bill_payment / saving / investment", () => {
  // FINDING: no client-side guard exists (grep: envelope_id is not written by any component yet; only
  // app/ai/page.tsx reads it). The DB check constraint only forbids envelope + bill_payment (CLAUDE.md).
  // calcSpendable defensively ignores envelope_id on bill_payment rows; it does NOT ignore it on saving/investment rows.
  const env = [{ id: "e1", name: "A", amount: 500 }]
  const run = (kind: string) =>
    calcSpendable({
      today: "2026-12-11",
      opening: { amount: 1000, opening_date: "2026-12-01" },
      transactions: [{ date: "2026-12-11", type: "expense", amount: 100, kind, envelope_id: "e1" }],
      nextIncomeDate: "2026-12-21",
      envelopes: env,
      periodStart: "2026-12-01",
    })

  it("bill_payment with envelope_id is NOT consumed from the envelope", () => {
    const r = run("bill_payment")
    expect(r.todayEnvelopeSpend).toBe(0)
    expect(r.envelopes[0].spent).toBe(0)
    expect(r.todayBillPayments).toBe(100)
  })

  // BUG: a saving/investment row carrying an envelope_id is treated as envelope spending (spendable.ts:129-136
  // only excludes bill_payment), so the deposit would be neither in todaySavingDeposits nor safe from envelope maths.
  // Only reachable if the DB lets the combination in (check constraint covers bill_payment only).
  it.fails("BUG: saving with envelope_id should not be consumed from the envelope", () => {
    const r = run("saving")
    expect(r.todayEnvelopeSpend).toBe(0)
    expect(r.todaySavingDeposits).toBe(100)
  })
})
