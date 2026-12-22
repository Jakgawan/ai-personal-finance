import { afterEach, describe, expect, it, vi } from "vitest"
import { calcFinancialScore } from "./financial-score"
import { latestWithBalance } from "./latest-balance"
import { summarizeExpenseByCategory, summarizePeriod } from "./period-summary"
import { calcSpendable } from "./spendable"

// ---------------- calcFinancialScore ----------------

const TODAY = "2026-12-12"

type ScoreArgs = {
  income?: number
  expense?: number
  balance?: number
  assets?: { asset_group: string; value: number | string }[]
  txDates?: string[]
  liabilities?: number
  today?: string
}

function score(a: ScoreArgs = {}) {
  return calcFinancialScore(
    a.income ?? 0,
    a.expense ?? 0,
    a.balance ?? 0,
    a.assets ?? [],
    (a.txDates ?? []).map(date => ({ date })),
    a.liabilities ?? 0,
    a.today ?? TODAY
  )
}

// ลำดับใน details: ออม, หนี้, สำรองฉุกเฉิน, กระแสเงินสด, ความสม่ำเสมอ
const SAVING = 0
const DEBT = 1
const EMERGENCY = 2
const CASHFLOW = 3
const CONSISTENCY = 4

describe("calcFinancialScore: shape", () => {
  it("returns the five details in order with their max points", () => {
    expect(score().details.map(d => d.max)).toEqual([25, 25, 20, 20, 10])
  })

  it("total equals the sum of the details for a full-marks profile", () => {
    const dates = ["2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12"]
    const r = score({
      income: 50000,
      expense: 10000,
      balance: 40000,
      assets: [{ asset_group: "liquid", value: 60000 }],
      txDates: dates,
    })
    expect(r.details.map(d => d.score)).toEqual([25, 25, 20, 20, 10])
    expect(r.score).toBe(100)
  })
})

describe("calcFinancialScore: consistency uses the Bangkok `today` argument", () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  // 2026-12-11T18:00Z = 2026-12-12 01:00 ในไทย — โค้ดเก่า (new Date + toISOString) เห็นเป็นวันที่ 11
  const freezeUtcStillYesterday = () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-12-11T18:00:00Z"))
  }

  it("counts a transaction dated today even while UTC is still the previous day", () => {
    freezeUtcStillYesterday()
    const r = score({ txDates: ["2026-12-12"] })
    expect(r.details[CONSISTENCY].score).toBe(1) // round(1/7*10)
    expect(r.details[CONSISTENCY].tip).toContain("1/7")
  })

  it("counts today-6 but not today-7 and not a future date", () => {
    freezeUtcStillYesterday()
    expect(score({ txDates: ["2026-12-06"] }).details[CONSISTENCY].score).toBe(1)
    expect(score({ txDates: ["2026-12-05"] }).details[CONSISTENCY].score).toBe(0)
    expect(score({ txDates: ["2026-12-13"] }).details[CONSISTENCY].score).toBe(0)
  })

  it("follows the argument, not the system clock", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2030-06-15T12:00:00Z"))
    expect(score({ txDates: ["2026-12-12"] }).details[CONSISTENCY].score).toBe(1)
  })

  it("counts days, not rows, and crosses a year boundary", () => {
    const r = score({ today: "2027-01-02", txDates: ["2027-01-02", "2027-01-02", "2026-12-31", "2026-12-27"] })
    expect(r.details[CONSISTENCY].score).toBe(4) // 3 วัน: round(3/7*10)
  })
})

describe("calcFinancialScore: emergency fund", () => {
  const liquid = (value: number | string) => [{ asset_group: "liquid", value }]

  it("gives 0 when the cycle has no expense, even with liquid assets (old: 20/20)", () => {
    const r = score({ expense: 0, assets: liquid(10) })
    expect(r.details[EMERGENCY].score).toBe(0)
  })

  it("gives 0 with no expense regardless of how large the assets are", () => {
    expect(score({ expense: 0, assets: liquid(1_000_000) }).details[EMERGENCY].score).toBe(0)
  })

  it("gives 20 for six months of cover", () => {
    expect(score({ expense: 10000, assets: liquid(60000) }).details[EMERGENCY].score).toBe(20)
  })

  it("is proportional below six months and ignores non-liquid assets", () => {
    const assets = [
      { asset_group: "liquid", value: "30000" },
      { asset_group: "investment", value: 500000 },
    ]
    expect(score({ expense: 10000, assets }).details[EMERGENCY].score).toBe(10)
  })
})

describe("calcFinancialScore: clamp 0-100", () => {
  it("never goes below 0", () => {
    const r = score({
      expense: 100,
      balance: -100,
      liabilities: 5000,
      assets: [{ asset_group: "liquid", value: -600000 }],
    })
    expect(r.score).toBe(0)
  })

  it("never goes above 100", () => {
    const r = score({
      income: 1_000_000,
      expense: 1,
      balance: 999_999,
      assets: [{ asset_group: "liquid", value: 1_000_000 }],
      txDates: ["2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12"],
    })
    expect(r.score).toBeLessThanOrEqual(100)
  })

  it("gives no debt points when there is debt but no income, and no saving points when overspending", () => {
    const noIncome = score({ liabilities: 1 })
    expect(noIncome.details[DEBT].score).toBe(0)
    const over = score({ income: 100, expense: 500, balance: -400 })
    expect(over.details[SAVING].score).toBe(0)
    expect(over.details[CASHFLOW].score).toBe(0)
  })
})

// ---------------- latestWithBalance ----------------

type Row = { id: string; date: string; type: string; amount: number | string; created_at?: string | null; kind?: string | null }

const row = (id: string, date: string, type: string, amount: number | string, created_at?: string | null, kind?: string): Row => ({
  id, date, type, amount, created_at, kind,
})

describe("latestWithBalance", () => {
  it("shows 9500 after a 500 expense from a 10000 opening balance (old: -500)", () => {
    const transactions = [row("a", TODAY, "expense", 500)]
    const opening = { amount: 10000, opening_date: "2026-12-01" }
    const spend = calcSpendable({ today: TODAY, opening, transactions, nextIncomeDate: "2026-12-25" })
    const out = latestWithBalance(transactions, TODAY, { balanceNow: spend.balanceNow, openingDate: opening.opening_date })
    expect(out[0].balance).toBe(9500)
  })

  it("walks back from balanceNow: income subtracts, expense adds", () => {
    // ลำดับเวลา: 1000 -> -200 = 800 -> +5000 = 5800 -> -300 = 5500
    const out = latestWithBalance(
      [
        row("e1", "2026-12-02", "expense", 200),
        row("e2", "2026-12-10", "expense", "300"),
        row("i1", "2026-12-05", "income", 5000),
      ],
      TODAY,
      { balanceNow: 5500, openingDate: "2026-12-01" }
    )
    expect(out.map(t => [t.id, t.balance])).toEqual([["e2", 5500], ["i1", 5800], ["e1", 800]])
  })

  it("orders by date desc, then created_at desc", () => {
    const out = latestWithBalance(
      [
        row("older-same-day", TODAY, "expense", 10, "2026-12-12T01:00:00Z"),
        row("yesterday-late", "2026-12-11", "expense", 1, "2026-12-12T09:00:00Z"),
        row("newer-same-day", TODAY, "expense", 20, "2026-12-12T02:00:00Z"),
      ],
      TODAY,
      { balanceNow: 100, openingDate: "2026-12-01" }
    )
    expect(out.map(t => [t.id, t.balance])).toEqual([
      ["newer-same-day", 100],
      ["older-same-day", 120],
      ["yesterday-late", 130],
    ])
  })

  it("excludes future rows and does not let them shift the balance", () => {
    const out = latestWithBalance(
      [row("future", "2026-12-13", "expense", 999), row("now", TODAY, "expense", 50)],
      TODAY,
      { balanceNow: 950, openingDate: "2026-12-01" }
    )
    expect(out.map(t => [t.id, t.balance])).toEqual([["now", 950]])
  })

  it("gives null to rows before openingDate, but a balance on the opening day itself", () => {
    const out = latestWithBalance(
      [
        row("before", "2026-11-30", "expense", 100),
        row("on", "2026-12-01", "expense", 40),
        row("after", "2026-12-03", "expense", 60),
      ],
      TODAY,
      { balanceNow: 900, openingDate: "2026-12-01" }
    )
    expect(out.map(t => [t.id, t.balance])).toEqual([["after", 900], ["on", 960], ["before", null]])
  })

  it("gives null to every row when there is no opening balance", () => {
    const out = latestWithBalance([row("a", TODAY, "expense", 500), row("b", "2026-12-01", "income", 1)], TODAY, null)
    expect(out.map(t => t.balance)).toEqual([null, null])
  })

  it("defaults to 5 rows and respects a given limit", () => {
    const rows = [1, 2, 3, 4, 5, 6, 7].map(d => row(`d${d}`, `2026-12-0${d}`, "expense", 1))
    const opening = { balanceNow: 100, openingDate: "2026-12-01" }
    expect(latestWithBalance(rows, TODAY, opening).map(t => t.id)).toEqual(["d7", "d6", "d5", "d4", "d3"])
    expect(latestWithBalance(rows, TODAY, opening, 2).map(t => [t.id, t.balance])).toEqual([["d7", 100], ["d6", 101]])
  })

  it("does not mutate the input order", () => {
    const rows = [row("old", "2026-12-01", "expense", 1), row("new", "2026-12-02", "expense", 1)]
    latestWithBalance(rows, TODAY, { balanceNow: 10, openingDate: "2026-12-01" })
    expect(rows.map(t => t.id)).toEqual(["old", "new"])
  })

  it("follows bill payments and saving deposits/withdrawals the same way the main card does", () => {
    const transactions = [
      row("bill", "2026-12-10", "expense", 1000, null, "bill_payment"),
      row("save", "2026-12-11", "expense", 2000, null, "saving"),
      row("withdraw", TODAY, "income", 500, null, "saving"),
    ]
    const opening = { amount: 10000, opening_date: "2026-12-01" }
    const spend = calcSpendable({ today: TODAY, opening, transactions, nextIncomeDate: "2026-12-25" })
    const out = latestWithBalance(transactions, TODAY, { balanceNow: spend.balanceNow, openingDate: opening.opening_date })
    expect(out.map(t => t.balance)).toEqual([7500, 7000, 9000])
  })
})

// ---------------- period-summary: non-finite amounts ----------------

describe("period summaries skip non-finite amounts", () => {
  const period = { start: "2026-12-01", end: "2026-12-31" }
  const bad: (number | string)[] = ["abc", NaN, Infinity, "-Infinity"]
  const tx = (type: string, amount: number | string, category = "อาหาร") => ({ date: "2026-12-05", type, amount, category })

  it("summarizePeriod keeps income and expense finite", () => {
    const rows = [tx("income", 1000), tx("expense", "250"), ...bad.flatMap(a => [tx("income", a), tx("expense", a)])]
    expect(summarizePeriod(rows, period, TODAY)).toEqual({ income: 1000, expense: 250 })
  })

  it("summarizeExpenseByCategory keeps totals finite and omits categories with only bad amounts", () => {
    const rows = [tx("expense", 100), ...bad.map(a => tx("expense", a)), tx("expense", "oops", "เดินทาง")]
    expect(summarizeExpenseByCategory(rows, period, TODAY)).toEqual([{ category: "อาหาร", amount: 100 }])
  })
})

// ---------------- calcSpendable: negative envelope allocation ----------------

describe("calcSpendable: envelope with negative amount + carryIn", () => {
  const base = {
    today: TODAY,
    opening: { amount: 10000, opening_date: "2026-12-01" },
    nextIncomeDate: "2026-12-22",
    periodStart: "2026-12-01",
    envelopes: [{ id: "e1", name: "กาแฟ", amount: 100, carryIn: -400 }],
  }
  const spendOn = (date: string, amount: number) => ({ date, type: "expense", amount, envelope_id: "e1" })

  it("today's spend counts exactly once (old: 50 + 300 = 350)", () => {
    const r = calcSpendable({ ...base, transactions: [spendOn(TODAY, 50)] })
    expect(r.todayExpense).toBe(50)
    expect(r.todayEnvelopeSpend).toBe(0)
    expect(r.balanceNow).toBe(9950)
    expect(r.availableToday).toBe(1000 - 50)
  })

  it("reports allocation 0, nothing remaining, and the whole spend as over", () => {
    const r = calcSpendable({ ...base, transactions: [spendOn(TODAY, 50)] })
    expect(r.envelopes[0]).toMatchObject({ allocation: 0, remaining: 0, spent: 50, overBy: 50 })
    expect(r.envelopeReserved).toBe(0)
  })

  it("several spends today never add up to more than was spent", () => {
    const r = calcSpendable({ ...base, transactions: [spendOn(TODAY, 20), spendOn(TODAY, 30)] })
    expect(r.todayExpense).toBe(50)
  })

  it("a spend before the opening date does not inflate or move today's figures", () => {
    const r = calcSpendable({
      ...base,
      opening: { amount: 10000, opening_date: "2026-12-05" },
      transactions: [spendOn("2026-12-02", 70), spendOn(TODAY, 50)],
    })
    expect(r.todayExpense).toBe(50)
    expect(r.balanceNow).toBe(9950)
  })
})
