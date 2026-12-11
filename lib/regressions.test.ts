// Regression tests for bugs fixed in the past. Each test notes which OLD behaviour it would catch.
//
// NOT unit-testable (reported, not tested here):
//  - Debt ratio divide-by-zero: logic is inline in components, not a pure function
//    (app/balance-sheet/page.tsx:135-141 `debtRatio`/`debtToIncome`, app/page.tsx:99 `debtRate`).
//  - sanitizeAmount: app/components/QuickAddModal.tsx:35 is a module-private function (not exported).
//  - in-app-browser redirect-once guard (sessionStorage `inAppRedirected`) lives in the component
//    app/components/InAppBrowserNotice.tsx:30-58 (needs window/sessionStorage); only the pure helpers are tested.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

// ---------------------------------------------------------------------------
// 1. Recurring: processDueRecurring (mocked Supabase that simulates a real compare-and-swap)
// ---------------------------------------------------------------------------
type Row = Record<string, unknown>
const h = vi.hoisted(() => {
  const state = {
    rows: [] as Row[],
    selectItems: null as Row[] | null, // stale snapshot returned by select (simulates another tab)
    log: [] as string[],
    insertError: false as boolean,
    forceEmptyClaim: false as boolean,
    inserts: [] as Row[],
  }
  return { state }
})

vi.mock("@/app/components/Toast", () => ({ showToast: vi.fn() }))
vi.mock("@/lib/supabase", () => {
  const { state } = h
  const resolved = (value: unknown) => ({
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(value).then(res, rej),
  })
  return {
    supabase: {
      auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
      from: (table: string) => ({
        select: () => {
          const q = {
            eq: () => q,
            lte: () => resolved({ data: state.selectItems ?? state.rows.map(r => ({ ...r })), error: null }),
          }
          return q
        },
        update: (patch: Row) => {
          const filters: Record<string, unknown> = {}
          let wantSelect = false
          const run = () => {
            if (state.forceEmptyClaim && wantSelect) {
              state.log.push(`claim-empty`)
              return { data: [], error: null }
            }
            const hit = state.rows.filter(r => Object.entries(filters).every(([k, v]) => r[k] === v))
            hit.forEach(r => Object.assign(r, patch))
            state.log.push(`update ${JSON.stringify(patch)} where ${JSON.stringify(filters)} hit=${hit.length}`)
            return { data: hit.map(r => ({ id: r.id })), error: null }
          }
          const q: Record<string, unknown> = {
            eq: (k: string, v: unknown) => {
              filters[k] = v
              return q
            },
            select: () => {
              wantSelect = true
              return resolved(run())
            },
            then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
          }
          return q
        },
        insert: async (row: Row) => {
          state.log.push(`insert ${table} ${row.date}`)
          if (state.insertError) return { error: { message: "boom" } }
          state.inserts.push(row)
          return { error: null }
        },
      }),
    },
  }
})

import { processDueRecurring, addCycle } from "./recurring"

function mkItem(over: Row = {}): Row {
  return {
    id: "r1",
    user_id: "u1",
    name: "Rent",
    amount: 100,
    type: "expense",
    category: "x",
    cycle: "monthly",
    start_date: "2026-12-01",
    next_date: "2026-12-01",
    is_active: true,
    business_id: null,
    ...over,
  }
}

describe("recurring: processDueRecurring", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 11, 12, 0, 0)) // 2026-12-11 local
    h.state.rows = []
    h.state.selectItems = null
    h.state.log = []
    h.state.insertError = false
    h.state.forceEmptyClaim = false
    h.state.inserts = []
  })
  afterEach(() => vi.useRealTimers())

  it("claims next_date (conditional on current) BEFORE inserting", async () => {
    // Old behaviour caught: insert first then update next_date -> two tabs both insert -> duplicates
    h.state.rows = [mkItem()]
    await processDueRecurring()
    const firstUpdate = h.state.log.findIndex(l => l.startsWith("update"))
    const firstInsert = h.state.log.findIndex(l => l.startsWith("insert"))
    expect(firstUpdate).toBeGreaterThanOrEqual(0)
    expect(firstUpdate).toBeLessThan(firstInsert)
    expect(h.state.log[firstUpdate]).toContain('"next_date":"2026-12-01"') // conditional on the current value
    expect(h.state.log[firstUpdate]).toContain('"next_date":"2027-01-01"') // moved to the next occurrence
  })

  it("0 rows claimed -> no insert (another tab already took the slot)", async () => {
    // Old behaviour caught: unconditional update/insert -> 3 tabs created 4 duplicates
    h.state.rows = [mkItem()]
    h.state.forceEmptyClaim = true
    const r = await processDueRecurring()
    expect(h.state.inserts).toHaveLength(0)
    expect(r.created).toHaveLength(0)
  })

  it("stale snapshot (row already advanced by another tab) -> real CAS claims nothing, no duplicate", async () => {
    // Old behaviour caught: no `.eq(next_date, current)` on the claim
    h.state.rows = [mkItem({ next_date: "2027-01-01" })] // other tab already advanced it
    h.state.selectItems = [mkItem({ next_date: "2026-12-01" })] // this tab still sees the old value
    const r = await processDueRecurring()
    expect(h.state.inserts).toHaveLength(0)
    expect(r.created).toHaveLength(0)
  })

  it("running twice does not create the same occurrence twice", async () => {
    // Old behaviour caught: duplicates on repeated runs
    h.state.rows = [mkItem()]
    await processDueRecurring()
    const n = h.state.inserts.length
    await processDueRecurring()
    expect(h.state.inserts).toHaveLength(n)
    expect(n).toBe(1)
  })

  it("insert error -> next_date reverted to current (conditional on next_date = next) and error counted", async () => {
    // Old behaviour caught: claim kept after failed insert -> occurrence silently lost
    h.state.rows = [mkItem()]
    h.state.insertError = true
    const r = await processDueRecurring()
    expect(r.errors).toBe(1)
    expect(r.created).toHaveLength(0)
    expect(h.state.rows[0].next_date).toBe("2026-12-01")
    const revert = h.state.log.filter(l => l.startsWith("update")).pop() as string
    expect(revert).toContain('"next_date":"2026-12-01"}') // patch back to current
    expect(revert).toContain('where {"id":"r1","next_date":"2027-01-01"}') // conditional on next
  })

  it("creates every overdue occurrence, capped at 24 per item per run", async () => {
    // Old behaviour caught: only one occurrence per run, or an unbounded loop
    h.state.rows = [mkItem({ start_date: "2020-01-01", next_date: "2020-01-01" })]
    const r = await processDueRecurring()
    expect(r.created).toHaveLength(24)
    expect(h.state.inserts).toHaveLength(24)
    expect(r.created[0].date).toBe("2020-01-01")
    expect(r.created[23].date).toBe("2021-12-01")
  })

  it("all overdue occurrences (fewer than cap) are created, stops after today", async () => {
    h.state.rows = [mkItem({ start_date: "2026-09-05", next_date: "2026-09-05" })]
    const r = await processDueRecurring()
    expect(r.created.map(c => c.date)).toEqual(["2026-09-05", "2026-10-05", "2026-11-05", "2026-12-05"])
    expect(h.state.rows[0].next_date).toBe("2027-01-05")
  })

  it("month-end anchored to start_date's day and clamped: Jan 31 -> Feb 28 -> Mar 31", async () => {
    // Old behaviour caught: drift (31 Jan -> 28 Feb -> 28 Mar) or overflow into March
    h.state.rows = [mkItem({ start_date: "2026-01-31", next_date: "2026-01-31" })]
    const r = await processDueRecurring()
    expect(r.created.slice(0, 3).map(c => c.date)).toEqual(["2026-01-31", "2026-02-28", "2026-03-31"])
  })

  it("addCycle: leap year Feb 29 and clamping with anchor", () => {
    expect(addCycle("2028-01-31", "monthly", 31)).toBe("2028-02-29")
    expect(addCycle("2027-01-31", "monthly", 31)).toBe("2027-02-28")
    expect(addCycle("2027-02-28", "monthly", 31)).toBe("2027-03-31")
    expect(addCycle("2028-02-29", "yearly", 29)).toBe("2029-02-28")
  })
})

// ---------------------------------------------------------------------------
// 3. OCR parsing
// ---------------------------------------------------------------------------
import { parseOcrGeminiResponse, normalizeOcrFields } from "./ocr-parse"
import { isValidDateString } from "./date-valid"
import { matchCategory, buildSlipExtractPrompt, parseTyphoonChatJson } from "./typhoon-ocr"

const geminiBody = (text: string) => ({ candidates: [{ finishReason: "STOP", content: { parts: [{ text }] } }] })

describe("OCR parsing", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-12-11T05:00:00Z"))
  })
  afterEach(() => vi.useRealTimers())

  it("JSON inside ```json fence parses", () => {
    // Old behaviour caught: JSON.parse on the fenced text -> "Parse failed"
    const t = '```json\n{"name":"ป้าแดง","amount":95,"date":"2026-11-07","type":"expense","category":""}\n```'
    const r = parseOcrGeminiResponse(200, geminiBody(t))
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.data.amount).toBe(95)
      expect(r.data.date).toBe("2026-11-07")
    }
  })

  it("Typhoon chat JSON in a fence parses too", () => {
    const body = { choices: [{ message: { content: '```json\n{"name":"a","amount":"1,250.50","date":"2026-11-07","type":"expense","category":""}\n```' } }] }
    const r = parseTyphoonChatJson(200, body)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.data.amount).toBe(1250.5)
  })

  it.each([0, -5, NaN, "abc", "0", null, undefined])("amount %s -> null", v => {
    // Old behaviour caught: amount 0/NaN saved as-is into the form/DB
    expect(normalizeOcrFields({ amount: v }).amount).toBeNull()
  })

  it("invalid calendar date 2026-02-30 -> null; valid date kept", () => {
    // Old behaviour caught: regex-only date check accepting impossible dates
    expect(isValidDateString("2026-02-30")).toBe(false)
    expect(normalizeOcrFields({ date: "2026-02-30" }).date).toBeNull()
    expect(normalizeOcrFields({ date: "2026-02-28" }).date).toBe("2026-02-28")
    expect(normalizeOcrFields({ date: "2024-02-29" }).date).toBe("2024-02-29")
  })

  it("year > current+1 (unconverted Buddhist year) -> null", () => {
    // Old behaviour caught: date 2569-11-07 accepted
    expect(normalizeOcrFields({ date: "2569-11-07" }).date).toBeNull()
    expect(normalizeOcrFields({ date: "2027-11-07" }).date).toBe("2027-11-07")
    expect(normalizeOcrFields({ date: "2028-01-01" }).date).toBeNull()
  })

  it("prompt tells the model to use the RECIPIENT name, not the sender", () => {
    // Old behaviour caught: sender name extracted instead of recipient
    const { system } = buildSlipExtractPrompt("x", [])
    expect(system).toContain("ผู้รับเงิน")
    expect(system).toContain("ห้ามใช้ชื่อผู้โอน")
  })

  it("matchCategory: exact (trim/case-insensitive) match of the same type only", () => {
    // Old behaviour caught: fuzzy/English category ("Food & Beverage") or wrong-type category applied
    const cats = [
      { name: "อาหาร", type: "expense" },
      { name: "Salary", type: "income" },
      { name: "Food", type: "expense" },
    ]
    expect(matchCategory("  อาหาร ", cats, "expense")).toBe("อาหาร")
    expect(matchCategory("food", cats, "expense")).toBe("Food")
    expect(matchCategory("Salary", cats, "expense")).toBe("") // wrong type
    expect(matchCategory("Food & Beverage", cats, "expense")).toBe("") // not exact
    expect(matchCategory("อาหารเช้า", cats, "expense")).toBe("")
    expect(matchCategory("", cats, "expense")).toBe("")
  })
})

// ---------------------------------------------------------------------------
// 5. daily-budget formatters
// ---------------------------------------------------------------------------
import { formatAmount, formatMoney } from "./daily-budget"

describe("daily-budget formatters", () => {
  it("formatAmount: integers no decimals, non-integers keep 2 decimals", () => {
    // Old behaviour caught: 10.5 shown as "11" / "10.5"
    expect(formatAmount(10)).toBe("10")
    expect(formatAmount(10.5)).toBe("10.50")
    expect(formatAmount(0.1 + 0.2)).toBe("0.30")
    expect(formatAmount(1234.5)).toMatch(/^1.234\.50$/)
  })
  it("formatAmount: -0 / NaN / Infinity -> '0'", () => {
    // Old behaviour caught: "-0" shown in UI
    expect(formatAmount(-0)).toBe("0")
    expect(formatAmount(-0.001)).toBe("0")
    expect(formatAmount(NaN)).toBe("0")
    expect(formatAmount(Infinity)).toBe("0")
  })
  it("formatMoney rounds to integers", () => {
    expect(formatMoney(10.4)).toBe("10")
    expect(formatMoney(10.6)).toBe("11")
    expect(formatMoney(1234.5)).toMatch(/^1.235$/)
  })
})

// ---------------------------------------------------------------------------
// 6. calcSpendable
// ---------------------------------------------------------------------------
import { calcSpendable, type Tx } from "./spendable"

const TODAY = "2026-12-11"
const base = (txs: Tx[] = [], extra: Partial<Parameters<typeof calcSpendable>[0]> = {}) =>
  calcSpendable({
    today: TODAY,
    opening: { amount: 1000, opening_date: "2026-12-01" },
    transactions: txs,
    nextIncomeDate: "2026-12-21", // 10 days incl. today
    ...extra,
  })

describe("calcSpendable", () => {
  it("days left include today, min 1", () => {
    expect(base().daysLeftInclToday).toBe(10)
    expect(base([], { nextIncomeDate: TODAY }).daysLeftInclToday).toBe(1)
    expect(base([], { nextIncomeDate: "2026-12-01" }).daysLeftInclToday).toBe(1)
  })

  it("todayBudget = money at START of today / days incl. today; tomorrowBudget = money NOW / days excl. today", () => {
    // Old behaviour caught: the 403 vs 122 confusion (both numbers using the same base)
    const r = base([{ date: TODAY, type: "expense", amount: 50 }])
    expect(r.startOfTodayBalance).toBe(1000)
    expect(r.todayBudget).toBeCloseTo(1000 / 10)
    expect(r.balanceNow).toBe(950)
    expect(r.tomorrowBudget).toBeCloseTo(950 / 9)
    expect(r.availableToday).toBeCloseTo(100 - 50)
    expect(r.todayBudget).not.toBeCloseTo(r.tomorrowBudget as number)
  })

  it("tomorrowBudget null on the last day", () => {
    expect(base([], { nextIncomeDate: "2026-12-12" }).tomorrowBudget).toBeNull()
  })

  it("bill payment today reduces money but is NOT in todayExpense", () => {
    // Old behaviour caught: bill counted as 'spent today' -> negative 'available today'
    const r = base([{ date: TODAY, type: "expense", amount: 200, kind: "bill_payment" }])
    expect(r.todayExpense).toBe(0)
    expect(r.todayBillPayments).toBe(200)
    expect(r.startOfTodayBalance).toBe(800)
    expect(r.balanceNow).toBe(800)
    expect(r.todayBudget).toBeCloseTo(80)
  })

  it("saving / investment deposit today reduces money but is NOT in todayExpense", () => {
    for (const kind of ["saving", "investment"]) {
      const r = base([{ date: TODAY, type: "expense", amount: 100, kind }])
      expect(r.todayExpense).toBe(0)
      expect(r.todaySavingDeposits).toBe(100)
      expect(r.startOfTodayBalance).toBe(900)
    }
  })

  it("withdrawal (income with saving kind) adds money", () => {
    // Old behaviour caught: withdrawals ignored or counted as expense
    const r = base([{ date: TODAY, type: "income", amount: 300, kind: "saving" }])
    expect(r.incomeToToday).toBe(300)
    expect(r.startOfTodayBalance).toBe(1300)
    expect(r.todayBudget).toBeCloseTo(130)
  })

  it("normal expense today IS counted in todayExpense", () => {
    expect(base([{ date: TODAY, type: "expense", amount: 70 }]).todayExpense).toBe(70)
  })

  it("no envelopes / no periodStart gives exactly the pre-envelope numbers", () => {
    // Old behaviour caught: envelope code changing numbers for users without envelopes
    const txs: Tx[] = [
      { date: "2026-12-05", type: "expense", amount: 120 },
      { date: "2026-12-06", type: "income", amount: 500 },
      { date: TODAY, type: "expense", amount: 40 },
      { date: TODAY, type: "expense", amount: 60, kind: "bill_payment" },
    ]
    const plain = base(txs)
    expect(base(txs, { envelopes: [] })).toEqual(plain)
    expect(base(txs, { envelopes: [{ id: "e1", name: "A", amount: 500 }] })).toEqual(plain) // no periodStart
    expect(base(txs, { envelopes: [{ id: "e1", name: "A", amount: 500 }], periodStart: "2026-12-01" }).envelopeReserved).toBe(500) // sanity: with periodStart it differs
    expect(plain.envelopeReserved).toBe(0)
    expect(plain.freeBalanceNow).toBe(plain.balanceNow)
    expect(plain.spendableStartOfToday).toBe(plain.startOfTodayBalance)
  })
})

// ---------------------------------------------------------------------------
// 7. period-transition
// ---------------------------------------------------------------------------
import { getPeriodTransition } from "./period-transition"

describe("period-transition", () => {
  const opening = { amount: 0, opening_date: "2026-10-01" }
  const input = (txs: Tx[], over = {}) => ({
    today: "2026-11-06",
    prevIncomeDate: "2026-11-05",
    prevPeriodStart: "2026-10-05",
    opening,
    transactions: txs,
    lastPeriodDecided: null,
    incomePromptDismissed: null,
    pref: null,
    ...over,
  })

  it("negative previous period -> action 'negative' (never carried/deducted), even if pref = carry", () => {
    // Old behaviour caught: negative leftover deducted from the new period
    const txs: Tx[] = [
      { date: "2026-10-10", type: "expense", amount: 500 },
      { date: "2026-11-05", type: "income", amount: 3000 },
    ]
    for (const pref of [null, "carry", "reset"] as const) {
      const r = getPeriodTransition(input(txs, { pref }))
      expect(r.kind).toBe("carry")
      if (r.kind === "carry") {
        expect(r.leftover).toBe(-500)
        expect(r.action).toBe("negative")
      }
    }
  })

  it("saving withdrawals do not count as income arriving -> still asks 'income-check'", () => {
    // Old behaviour caught: a withdrawal from savings treated as salary arriving
    const txs: Tx[] = [{ date: "2026-11-05", type: "income", amount: 3000, kind: "saving" }]
    expect(getPeriodTransition(input(txs)).kind).toBe("income-check")
    const real: Tx[] = [{ date: "2026-11-05", type: "income", amount: 3000 }]
    expect(getPeriodTransition(input(real)).kind).toBe("carry")
  })
})

// ---------------------------------------------------------------------------
// 8. savings
// ---------------------------------------------------------------------------
import { computeSavingsTotals, wouldOverdraw } from "./savings"

describe("savings over-withdrawal", () => {
  it("displayed totals floor at 0 but raw keeps the negative", () => {
    // Old behaviour caught: negative savings shown to the user
    const r = computeSavingsTotals(
      [
        { type: "expense", amount: 100, kind: "saving" },
        { type: "income", amount: 400, kind: "saving" },
        { type: "income", amount: 50, kind: "investment" },
      ],
      { savingStart: 0, investmentStart: 20 }
    )
    expect(r.savingRaw).toBe(-300)
    expect(r.saving).toBe(0)
    expect(r.investmentRaw).toBe(-30)
    expect(r.investment).toBe(0)
  })
  it("wouldOverdraw", () => {
    expect(wouldOverdraw(100, 300)).toBe(true)
    expect(wouldOverdraw(-50, 1)).toBe(true)
    expect(wouldOverdraw(100, 100)).toBe(false)
    expect(wouldOverdraw(100, 99)).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// 9. period-summary
// ---------------------------------------------------------------------------
import { summarizePeriod, summarizeExpenseByCategory, buildFinancialContext } from "./period-summary"

describe("period-summary", () => {
  const period = { start: "2026-12-01", end: "2026-12-31" }
  const txs = [
    { date: "2026-12-02", type: "income", amount: 1000 },
    { date: "2026-12-03", type: "expense", amount: 100 },
    { date: "2026-12-04", type: "expense", amount: 200, kind: "bill_payment", category: "ค่าบิล" },
    { date: "2026-12-05", type: "expense", amount: 500, kind: "saving", category: "ออม" },
    { date: "2026-12-06", type: "expense", amount: 300, kind: "investment", category: "ลงทุน" },
    { date: "2026-12-07", type: "income", amount: 900, kind: "saving" },
    { date: "2026-12-30", type: "expense", amount: 999 }, // future
  ]
  it("saving/investment (deposit and withdrawal) excluded; bill payment included in expense", () => {
    // Old behaviour caught: savings counted as expense / withdrawals counted as income
    expect(summarizePeriod(txs, period, "2026-12-11")).toEqual({ income: 1000, expense: 300 })
  })
  it("per-category totals include bill payments, exclude saving kinds", () => {
    const r = summarizeExpenseByCategory(
      txs.map(t => ({ ...t, category: (t as { category?: string }).category ?? "อาหาร" })),
      period,
      "2026-12-11"
    )
    const m = Object.fromEntries(r.map(c => [c.category, c.amount]))
    expect(m["ค่าบิล"]).toBe(200)
    expect(m["อาหาร"]).toBe(100)
    expect(m["ออม"]).toBeUndefined()
    expect(m["ลงทุน"]).toBeUndefined()
  })
  it("liabilities line says total (short + long term)", () => {
    // Old behaviour caught: only long-term liabilities reported to AI
    const s = buildFinancialContext({
      period,
      income: 0,
      expense: 0,
      balanceNow: 0,
      daysLeftInclToday: 5,
      totalAssets: 1000,
      totalLiabilities: 250,
      recent: [],
    })
    expect(s).toContain("หนี้สินรวม (ระยะสั้นและระยะยาว): ฿250")
    expect(s).toContain("ความมั่งคั่งสุทธิ: ฿750")
  })
})

// ---------------------------------------------------------------------------
// 10. income-schedule
// ---------------------------------------------------------------------------
import { nextMonthlyDate, getNextIncomeDate, todayInBangkok } from "./income-schedule"

describe("income-schedule", () => {
  it("monthly day 31 in a 30-day month -> last day", () => {
    // Old behaviour caught: overflow into next month (May 1)
    expect(nextMonthlyDate([31], "2026-04-10")).toBe("2026-04-30")
    expect(nextMonthlyDate([31], "2026-02-10")).toBe("2026-02-28")
    expect(nextMonthlyDate([31], "2028-02-10")).toBe("2028-02-29")
  })
  it("income_sources take priority over pay_cycles", () => {
    const r = getNextIncomeDate("2026-12-11", {
      incomeSources: [{ schedule_type: "monthly_days", monthly_days: [25] }],
      payCycles: [{ start_day: 15 }],
    })
    expect(r).toEqual({ date: "2026-12-25", source: "income_sources" })
    const r2 = getNextIncomeDate("2026-12-11", { payCycles: [{ start_day: 15 }] })
    expect(r2.source).toBe("pay_cycles")
  })
  it("todayInBangkok uses Asia/Bangkok (UTC+7), not UTC", () => {
    // Old behaviour caught: toISOString() -> 'yesterday' between 00:00 and 07:00 Thai time
    expect(todayInBangkok(new Date("2026-12-10T18:30:00Z"))).toBe("2026-12-11")
    expect(todayInBangkok(new Date("2026-12-10T16:59:00Z"))).toBe("2026-12-10")
  })
})

// ---------------------------------------------------------------------------
// 11. in-app-browser
// ---------------------------------------------------------------------------
import { detectBrowserKind, addOpenExternalParam, hasOpenExternalParam, removeOpenExternalParam } from "./in-app-browser"

describe("in-app-browser", () => {
  const LINE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Line/13.0.0"
  it("LINE UA detected; standalone/PWA is never treated as an in-app browser", () => {
    // Old behaviour caught: installed PWA redirected out of the app
    expect(detectBrowserKind(LINE_UA, false)).toBe("line")
    expect(detectBrowserKind(LINE_UA, true)).toBe("normal")
    expect(detectBrowserKind("Mozilla/5.0 (Linux; Android 14; wv) FBAV/400", true)).toBe("normal")
  })
  it("openExternalBrowser=1 is added once (idempotent) and detectable, so no redirect loop", () => {
    // Old behaviour caught: param appended on every load -> infinite redirect
    const url = "https://app.example.com/transactions?x=1#h"
    const once = addOpenExternalParam(url)
    expect(hasOpenExternalParam(url)).toBe(false)
    expect(hasOpenExternalParam(once)).toBe(true)
    expect(addOpenExternalParam(once)).toBe(once)
    expect(once.match(/openExternalBrowser/g)).toHaveLength(1)
    expect(once).toContain("x=1")
    expect(once).toContain("#h")
    expect(removeOpenExternalParam(once)).toBe(url)
  })
})
