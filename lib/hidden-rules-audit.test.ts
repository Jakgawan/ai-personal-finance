// ตรวจ "กฎที่ซ่อนอยู่" ทีละข้อที่ขอบเขตทั้งสองด้าน
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import type { NextRequest } from "next/server"

// ---------- mocks ----------
type Op = [string, ...unknown[]]
type Call = { table: string; ops: Op[] }
type Res = { data?: unknown; error?: unknown }
const h = vi.hoisted(() => ({
  calls: [] as { table: string; ops: [string, ...unknown[]][] }[],
  handler: (() => ({ data: [], error: null })) as (c: { table: string; ops: [string, ...unknown[]][] }) => unknown,
  user: { id: "u1" } as { id: string } | null,
  sent: [] as { endpoint: string; payload: { body: string; title: string } }[],
  toasts: [] as string[],
}))

function fakeClient() {
  return {
    from(table: string) {
      const call: Call = { table, ops: [] }
      const builder: Record<string, unknown> = new Proxy({} as Record<string, unknown>, {
        get(_t, prop: string) {
          if (prop === "then") {
            return (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => {
              h.calls.push(call)
              return Promise.resolve(h.handler(call)).then(ok, bad)
            }
          }
          return (...args: unknown[]) => {
            call.ops.push([prop, ...args])
            return builder
          }
        },
      })
      return builder
    },
  }
}

vi.mock("@/lib/supabase", () => ({ supabase: fakeClient(), getCurrentUser: async () => h.user }))
vi.mock("@/app/components/Toast", () => ({ showToast: (m: string) => { h.toasts.push(m) } }))
vi.mock("@/lib/supabase-server", () => ({
  getAuthUser: async () => h.user,
  createUserClient: () => fakeClient(),
}))
vi.mock("@/lib/supabase-admin", () => ({ createAdminClient: () => fakeClient() }))
vi.mock("@/lib/push", () => ({
  getWebPush: () => ({}),
  sendPush: async (_wp: unknown, sub: { endpoint: string }, payload: { body: string; title: string }) => {
    h.sent.push({ endpoint: sub.endpoint, payload })
    return "ok"
  },
}))
vi.mock("@/lib/push-endpoint", () => import("./push-endpoint"))
vi.mock("@/lib/reminder-message", () => import("./reminder-message"))
vi.mock("@/lib/income-schedule", () => import("./income-schedule"))
vi.mock("@/lib/ocr-parse", () => import("./ocr-parse"))
vi.mock("@/lib/typhoon-ocr", () => import("./typhoon-ocr"))

import { calcSpendable, getCurrentPeriod, type Tx } from "./spendable"
import {
  getNextIncomeDate, getPreviousIncomeDate, nextMonthlyDate, prevMonthlyDate, shouldAskEarlyPayday, todayInBangkok,
} from "./income-schedule"
import { formatAmount, formatMoney, resolveCycleRange, calcDailyBudget, pickInsight, type BudgetTransaction } from "./daily-budget"
import { summarizePeriod, summarizeExpenseByCategory, buildFinancialContext, pickRecent } from "./period-summary"
import { topItems } from "./quick-amounts"
import { calcFinancialScore } from "./financial-score"
import { latestWithBalance } from "./latest-balance"
import { getPeriodTransition } from "./period-transition"
import { calcCarryIn } from "./period-carry-in"
import { parseMoneyInput, openingAmountForNow, pickActiveOpening } from "./opening-balance"
import { computeSavingsTotals, wouldOverdraw, netSavedInRange } from "./savings"
import { isValidCycleDay } from "./cycle-day"
import { isValidDateString } from "./date-valid"
import * as env from "./envelopes"
import { computeCarryIns, reconcileCarryIns, splitResetLeftover, effectiveEnvelopePeriodStart, envelopePeriodStarts } from "./envelope-rollover"
import { addCycle, firstNextDate, resumeNextDate, processDueRecurring } from "./recurring"
import { fetchAllRows } from "./fetch-all"
import { isAllowedPushEndpoint, capPerUser } from "./push-endpoint"
import { buildReminderMessage, computeReminderSpendable, reminderTxSince } from "./reminder-message"
import { normalizeOcrFields, parseOcrGeminiResponse } from "./ocr-parse"
import { matchCategory, parseTyphoonChatJson } from "./typhoon-ocr"
import {
  usableEnvelopes, suggestedEnvelopeId, promptCategoryNames, normalizeParsedAmount, normalizeParsedTransaction,
} from "./parse-transaction-validate"
import { scrubSentryBreadcrumb } from "./sentry-scrub"
import { detectBrowserKind, androidChromeIntentUrl, addOpenExternalParam, removeOpenExternalParam } from "./in-app-browser"
import { noSpendCardState } from "./no-spend"
import { sumBatchExpense, mergeBatchRows } from "./batch-entry"
import { buildTxUpdatePayload } from "./tx-payload"
import { kindLabel } from "./kind-label"
import { formatDate } from "./utils"
import { escapeHtml } from "./html-escape"
import { hasSlipConsent, setSlipConsent } from "./slip-consent"
import { prepareSlipImage } from "./slip-image"
import { removePushSubscriptionOnSignOut } from "./push-client"
import { CATEGORY_ICONS, getCategoryIcon } from "./category-icons"
import { POST as chatPOST } from "../app/api/chat/route"
import { POST as parsePOST } from "../app/api/parse-transaction/route"
import { POST as ocrPOST, maxDuration as ocrMax } from "../app/api/ocr/route"
import { POST as pushTestPOST } from "../app/api/push/test/route"
import { GET as cronGET } from "../app/api/cron/daily-reminder/route"

const src = (p: string) => readFileSync(join(__dirname, "..", p), "utf8")

beforeEach(() => {
  h.calls = []
  h.handler = () => ({ data: [], error: null })
  h.user = { id: "u1" }
  h.sent = []
  h.toasts = []
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

const exp = (date: string, amount: number, extra: Partial<Tx> = {}): Tx => ({ date, type: "expense", amount, ...extra })
const inc = (date: string, amount: number, extra: Partial<Tx> = {}): Tx => ({ date, type: "income", amount, ...extra })
const spend = (opening: number, txs: Tx[], over: Partial<Parameters<typeof calcSpendable>[0]> = {}) =>
  calcSpendable({ today: "2026-05-10", opening: { amount: opening, opening_date: "2026-05-01" }, transactions: txs, nextIncomeDate: "2026-05-20", ...over })

// ---------- spendable ----------
describe("spendable", () => {
  it("RULE: |x| < 0.5 baht is zero in state: 0.49 = no money, 0.5 = ok (lib/spendable.ts:79)", () => {
    expect(spend(0.49, []).state).toBe("negative")
    expect(spend(0.5, []).state).toBe("ok")
  })
  it("RULE: overspend of today's share under 0.5 is still ok (lib/spendable.ts:228)", () => {
    // 100 / 10 วัน = 10
    expect(spend(100, [exp("2026-05-10", 10.49)]).state).toBe("ok")
    expect(spend(100, [exp("2026-05-10", 10.5)]).state).toBe("over")
  })
  it("RULE: days left has a minimum of 1 (lib/spendable.ts:215)", () => {
    expect(spend(100, [], { nextIncomeDate: "2026-05-10" }).daysLeftInclToday).toBe(1)
    expect(spend(100, [], { nextIncomeDate: "2026-05-01" }).daysLeftInclToday).toBe(1)
    expect(spend(100, [], { nextIncomeDate: "2026-05-12" }).daysLeftInclToday).toBe(2)
    expect(getCurrentPeriod("2026-05-10", null, "2026-05-09", "2026-05-01").daysLeftInclToday).toBe(1)
  })
  it("RULE: future-dated transactions are not counted (lib/spendable.ts:132)", () => {
    const s = spend(100, [exp("2026-05-11", 50), inc("2026-05-11", 999), exp("2026-05-10", 5)])
    expect([s.balanceNow, s.incomeToToday, s.todayExpense]).toEqual([95, 0, 5])
  })
  it("RULE: entries before the opening date are excluded, opening date itself counts (lib/spendable.ts:116)", () => {
    const s = spend(100, [exp("2026-04-30", 40), exp("2026-05-01", 10)])
    expect([s.balanceNow, s.excludedBeforeOpening]).toEqual([90, 1])
  })
  it("RULE: bill payment and saving deposit today reduce start-of-day money, not 'spent today' (lib/spendable.ts:153)", () => {
    const s = spend(1000, [exp("2026-05-10", 100, { kind: "bill_payment" }), exp("2026-05-10", 200, { kind: "investment" })])
    expect([s.todayExpense, s.startOfTodayBalance, s.todayBillPayments, s.todaySavingDeposits]).toEqual([0, 700, 100, 200])
  })
  it("RULE: envelope spend within allocation is not 'spent today', excess is (lib/spendable.ts:185)", () => {
    const e = { envelopes: [{ id: "e", name: "x", amount: 100 }], periodStart: "2026-05-01" }
    expect(spend(1000, [exp("2026-05-10", 100, { envelope_id: "e" })], e).todayExpense).toBe(0)
    expect(spend(1000, [exp("2026-05-10", 101, { envelope_id: "e" })], e).todayExpense).toBe(1)
  })
  it("RULE: saving rows carrying an envelope_id are never charged to the envelope (lib/spendable.ts:74)", () => {
    const s = spend(1000, [exp("2026-05-09", 50, { kind: "saving", envelope_id: "e" })], { envelopes: [{ id: "e", name: "x", amount: 100 }], periodStart: "2026-05-01" })
    expect(s.envelopes[0].spent).toBe(0)
  })
  it("RULE: envelope allocation = amount + carry-in, floored at 0 (lib/spendable.ts:68)", () => {
    const s = spend(1000, [], { envelopes: [{ id: "e", name: "x", amount: 100, carryIn: -150 }], periodStart: "2026-05-01" })
    expect(s.envelopes[0].allocation).toBe(0)
  })
  it("RULE: without periodStart, envelopes behave as if absent (lib/spendable.ts:100)", () => {
    const s = spend(1000, [exp("2026-05-10", 30, { envelope_id: "e" })], { envelopes: [{ id: "e", name: "x", amount: 100 }] })
    expect([s.envelopes.length, s.envelopeReserved, s.todayExpense]).toEqual([0, 0, 30])
  })
  it("RULE: tomorrow budget is null on the last day (lib/spendable.ts:219)", () => {
    expect(spend(100, [], { nextIncomeDate: "2026-05-11" }).tomorrowBudget).toBeNull()
    expect(spend(100, [], { nextIncomeDate: "2026-05-12" }).tomorrowBudget).toBe(100)
  })
  it("RULE: period start falls back to the 1st of the month without a previous payday (lib/spendable.ts:272)", () => {
    expect(getCurrentPeriod("2026-05-10", null, "2026-06-01", "2026-05-05")).toMatchObject({ start: "2026-05-01", end: "2026-05-31" })
  })
})

// ---------- income schedule ----------
const src25 = [{ schedule_type: "monthly_days", monthly_days: [25] }]
describe("income schedule", () => {
  it("RULE: a missing day of month clamps to the last day (lib/income-schedule.ts:74)", () => {
    expect(nextMonthlyDate([31], "2026-02-01")).toBe("2026-02-28")
    expect(prevMonthlyDate([31], "2026-03-30")).toBe("2026-02-28")
  })
  it("RULE: next income is strictly after today, previous includes today (lib/income-schedule.ts:75)", () => {
    expect(nextMonthlyDate([25], "2026-05-25")).toBe("2026-06-25")
    expect(prevMonthlyDate([25], "2026-05-25")).toBe("2026-05-25")
  })
  it("RULE: days outside 1-31 or non-integers are ignored (lib/income-schedule.ts:58)", () => {
    expect(nextMonthlyDate([0, 32, 1.5], "2026-05-01")).toBeNull()
    expect(nextMonthlyDate([1], "2026-05-01")).toBe("2026-06-01")
    expect(nextMonthlyDate([31], "2026-05-01")).toBe("2026-05-31")
  })
  it("RULE: previous-payday search window is 3 months; monthly days are always found within ~1 month, target_date users get none (lib/income-schedule.ts:83)", () => {
    expect(prevMonthlyDate([31], "2026-03-30")! >= "2026-02-01").toBe(true)
    expect(getPreviousIncomeDate("2026-05-10", {})).toBeNull()
  })
  it("RULE: priority income_sources > pay_cycles > future target_date > 1st of next month (lib/income-schedule.ts:116)", () => {
    const pay = [{ start_day: 1 }]
    expect(getNextIncomeDate("2026-05-10", { incomeSources: src25, payCycles: pay }).source).toBe("income_sources")
    expect(getNextIncomeDate("2026-05-10", { payCycles: pay, targetDate: "2026-05-15" }).source).toBe("pay_cycles")
    expect(getNextIncomeDate("2026-05-10", { targetDate: "2026-05-11" })).toEqual({ date: "2026-05-11", source: "target_date" })
    expect(getNextIncomeDate("2026-05-10", { targetDate: "2026-05-10" })).toEqual({ date: "2026-06-01", source: "month_end" })
    expect(getNextIncomeDate("2026-12-31", {}).date).toBe("2027-01-01")
  })
  it("RULE: early payday is accepted only 1-5 days before schedule (lib/income-schedule.ts:18)", () => {
    const next = (actual: string) => getNextIncomeDate(actual, { incomeSources: src25, earlyPayday: { actual, scheduled: "2026-05-25" } }).date
    expect(next("2026-05-20")).toBe("2026-06-25") // 5 วัน
    expect(next("2026-05-24")).toBe("2026-06-25") // 1 วัน
    expect(next("2026-05-19")).toBe("2026-05-25") // 6 วัน
    const ask = (d: string) => shouldAskEarlyPayday({ incomeDate: d, today: d, incomeSources: src25, answeredFor: null })
    expect(ask("2026-05-20")).toEqual({ scheduled: "2026-05-25" })
    expect(ask("2026-05-19")).toBeNull()
    expect(ask("2026-05-25")).toBeNull()
  })
  it("RULE: future-dated income, or answering on/after payday, is never asked (lib/income-schedule.ts:214)", () => {
    const base = { incomeSources: src25, answeredFor: null }
    expect(shouldAskEarlyPayday({ ...base, incomeDate: "2026-05-23", today: "2026-05-22" })).toBeNull()
    expect(shouldAskEarlyPayday({ ...base, incomeDate: "2026-05-23", today: "2026-05-25" })).toBeNull()
    expect(shouldAskEarlyPayday({ ...base, incomeDate: "2026-05-23", today: "2026-05-24" })).not.toBeNull()
  })
  it("RULE: an earlier 'no' does not silence a later income of the same round (lib/income-schedule.ts:223)", () => {
    const base = { incomeSources: src25, today: "2026-05-23" }
    expect(shouldAskEarlyPayday({ ...base, incomeDate: "2026-05-23", answeredFor: "2026-05-22" })).not.toBeNull()
    expect(shouldAskEarlyPayday({ ...base, incomeDate: "2026-05-23", answeredFor: "2026-05-23" })).toBeNull()
  })
  it("RULE: only one early pair is kept; it stops applying after the next scheduled payday (lib/income-schedule.ts:177)", () => {
    const earlyPayday = { actual: "2026-05-23", scheduled: "2026-05-25" }
    expect(getPreviousIncomeDate("2026-06-24", { incomeSources: src25, earlyPayday })!.date).toBe("2026-05-23")
    expect(getPreviousIncomeDate("2026-06-25", { incomeSources: src25, earlyPayday })!.date).toBe("2026-06-25")
  })
  it("RULE: 'today' is Bangkok time (lib/income-schedule.ts:50)", () => {
    expect(todayInBangkok(new Date("2026-05-10T16:59:00Z"))).toBe("2026-05-10")
    expect(todayInBangkok(new Date("2026-05-10T17:00:00Z"))).toBe("2026-05-11")
  })
})

// ---------- daily budget / summaries ----------
const insightFor = (now: number, prev: number, extra: BudgetTransaction[] = []) => {
  const txs: BudgetTransaction[] = [
    { date: "2026-05-14", type: "expense", amount: now, category: "อาหาร" },
    { date: "2026-05-07", type: "expense", amount: prev, category: "อาหาร" },
    ...extra,
  ]
  return pickInsight(txs, calcDailyBudget(txs, null, null, "2026-05-14"), "2026-05-14")
}
const isCategoryInsight = (i: ReturnType<typeof insightFor>) => !!i?.caption

describe("daily budget and summaries", () => {
  it("RULE: formatMoney rounds, never shows -0 or NaN (lib/daily-budget.ts:76)", () => {
    expect([formatMoney(-0.4), formatMoney(NaN), formatMoney(0.5), formatMoney(1.49)]).toEqual(["0", "0", "1", "1"])
  })
  it("RULE: formatAmount shows 2 decimals only when there is a fraction (lib/daily-budget.ts:83)", () => {
    expect([formatAmount(5), formatAmount(5.5), formatAmount(5.004), formatAmount(-0.001)]).toEqual(["5", "5.50", "5", "0"])
  })
  it("RULE: cycle days clamp to month length; today outside the cycle returns null (lib/daily-budget.ts:106)", () => {
    expect(resolveCycleRange(1, 31, "2026-02-15")).toEqual({ start: "2026-02-01", end: "2026-02-28" })
    expect(resolveCycleRange(5, 10, "2026-05-11")).toBeNull()
    expect(resolveCycleRange(25, 24, "2026-01-10")).toEqual({ start: "2025-12-25", end: "2026-01-24" })
  })
  it("RULE: insight compares the increase: needs +100 AND +20% (lib/daily-budget.ts:195)", () => {
    expect(isCategoryInsight(insightFor(200, 100))).toBe(true)
    expect(isCategoryInsight(insightFor(199.99, 100))).toBe(false)
    expect(isCategoryInsight(insightFor(1200, 1000))).toBe(true)
    expect(isCategoryInsight(insightFor(1199, 1000))).toBe(false)
  })
  it("RULE: CLAUDE.md wording - the increase must be >= 100, a category total >= 100 is not enough (lib/daily-budget.ts:195)", () => {
    expect(isCategoryInsight(insightFor(150, 100))).toBe(false) // รวม >= 100 และ +50% แต่เพิ่มแค่ 50
    expect(isCategoryInsight(insightFor(100, 0))).toBe(true)
    expect(isCategoryInsight(insightFor(99.99, 0))).toBe(false)
  })
  it("RULE: insight looks only at the single top category (lib/daily-budget.ts:191)", () => {
    const i = insightFor(1000, 1000, [{ date: "2026-05-14", type: "expense", amount: 900, category: "รถ" }])
    expect(isCategoryInsight(i)).toBe(false)
  })
  it("RULE: insight excludes saving/investment (lib/daily-budget.ts:184)", () => {
    const i = insightFor(1, 0, [{ date: "2026-05-14", type: "expense", amount: 9999, category: "ออม", kind: "saving" }])
    expect(isCategoryInsight(i)).toBe(false)
  })
  it("RULE: period summary: inside period, not after today, no saving/investment, bills included (lib/period-summary.ts:18)", () => {
    const r = summarizePeriod(
      [exp("2026-05-01", 1), exp("2026-04-30", 2), exp("2026-05-11", 4), exp("2026-05-10", 8, { kind: "bill_payment" }), exp("2026-05-10", 16, { kind: "saving" }), inc("2026-05-10", 32, { kind: "investment" })],
      { start: "2026-05-01", end: "2026-05-31" }, "2026-05-10")
    expect(r).toEqual({ income: 0, expense: 9 })
  })
  it("RULE: AI category list is top 10, blank category = อื่นๆ (lib/period-summary.ts:41)", () => {
    const txs = Array.from({ length: 11 }, (_, i) => ({ ...exp("2026-05-02", 100 - i), category: i === 0 ? "  " : `c${i}` }))
    const r = summarizeExpenseByCategory(txs, { start: "2026-05-01", end: "2026-05-31" }, "2026-05-10")
    expect(r.length).toBe(10)
    expect(r[0].category).toBe("อื่นๆ")
  })
  it("RULE: AI context carries at most 20 recent rows (lib/period-summary.ts:76)", () => {
    const recent = Array.from({ length: 21 }, (_, i) => ({ ...exp("2026-05-02", 1), name: `row${i}.` }))
    const text = buildFinancialContext({ period: { start: "a", end: "b" }, income: 0, expense: 0, balanceNow: null, daysLeftInclToday: 1, totalAssets: 0, totalLiabilities: 0, recent })
    expect(text).toContain("row19.")
    expect(text).not.toContain("row20.")
  })
  it("RULE: recent rows exclude the future; newest date then newest created_at (lib/period-summary.ts:109)", () => {
    const r = pickRecent([
      { ...exp("2026-05-11", 1), created_at: "9" }, { ...exp("2026-05-10", 2), created_at: "1" }, { ...exp("2026-05-10", 3), created_at: "2" },
    ], "2026-05-10", 5)
    expect(r.map((t) => t.amount)).toEqual([3, 2])
  })
  it("RULE: latest list shows 5 rows, no balance before the opening date (lib/latest-balance.ts:12)", () => {
    const txs = Array.from({ length: 6 }, (_, i) => exp(`2026-05-0${i + 1}`, 10))
    const r = latestWithBalance(txs, "2026-05-10", { balanceNow: 100, openingDate: "2026-05-05" })
    expect(r.map((t) => t.balance)).toEqual([100, 110, null, null, null])
  })
})

// ---------- top items ----------
describe("top items", () => {
  const row = (date: string, name = "a", amount: number | string = 10, extra = {}) => ({ name, amount, type: "expense", date, category: null, ...extra })
  const run = (rows: ReturnType<typeof row>[]) => topItems(rows, "expense", "2026-05-30")
  it("RULE: top items window is 30 days including today (lib/quick-amounts.ts:26)", () => {
    expect(run([row("2026-05-01"), row("2026-05-30")])).toHaveLength(1)
    expect(run([row("2026-04-30"), row("2026-05-30")])).toHaveLength(0)
    expect(run([row("2026-05-31"), row("2026-05-30")])).toHaveLength(0)
  })
  it("RULE: top items need >= 2 entries and show at most 6 (lib/quick-amounts.ts:28)", () => {
    expect(run([row("2026-05-30")])).toHaveLength(0)
    const rows = Array.from({ length: 7 }, (_, i) => [row("2026-05-30", `n${i}`), row("2026-05-30", `n${i}`)]).flat()
    expect(run(rows)).toHaveLength(6)
  })
  it("RULE: top items group by trimmed name and amount rounded to satang; bills/savings excluded (lib/quick-amounts.ts:43)", () => {
    expect(run([row("2026-05-30", " a ", 10.001), row("2026-05-30", "a", "10")])).toHaveLength(1)
    expect(run([row("2026-05-30", "b", 5, { kind: "bill_payment" }), row("2026-05-30", "b", 5, { kind: "bill_payment" })])).toHaveLength(0)
    expect(run([row("2026-05-30", "z", 0.004), row("2026-05-30", "z", 0.004)])).toHaveLength(0)
  })
  it("RULE: ties go to the most recently recorded item: newer date, then newer created_at (lib/quick-amounts.ts:62)", () => {
    const pair = (name: string, date: string, created_at: string) => [1, 2].map(() => row(date, name, name === "old" ? 1 : 2, { created_at }))
    const older = pair("old", "2026-05-30", "1")
    const newer = pair("new", "2026-05-30", "2")
    expect(run([...older, ...newer])[0].name).toBe("new")
    expect(run([...newer, ...older])[0].name).toBe("new")
    // วันที่ใหม่กว่าชนะ แม้ created_at เก่ากว่า
    expect(run([...pair("old", "2026-05-29", "9"), ...newer])[0].name).toBe("new")
  })
})

// ---------- score ----------
describe("financial score", () => {
  const score = (inc_: number, ex: number, o: { assets?: number; debt?: number; dates?: string[] } = {}) =>
    calcFinancialScore(inc_, ex, inc_ - ex, [{ asset_group: "liquid", value: o.assets ?? 0 }], (o.dates ?? []).map((date) => ({ date })), o.debt ?? 0, "2026-05-10")
  const part = (r: ReturnType<typeof score>, i: number) => r.details[i].score
  it("RULE: saving rate reaches full 25 points at 20%, floor 0 (lib/financial-score.ts:23)", () => {
    expect([part(score(100, 80), 0), part(score(100, 82), 0), part(score(100, 200), 0)]).toEqual([25, 23, 0])
  })
  it("RULE: debt/annual income tiers 35 / 50 / 70 percent (lib/financial-score.ts:38)", () => {
    const d = (debt: number) => part(score(100, 0, { debt }), 1)
    expect([d(420), d(421), d(600), d(601), d(840), d(841)]).toEqual([25, 15, 15, 8, 8, 0])
  })
  it("RULE: debt without income scores 0 (lib/financial-score.ts:36)", () => {
    expect([part(score(0, 0, { debt: 1 }), 1), part(score(0, 0), 1)]).toEqual([0, 25])
  })
  it("RULE: emergency fund full at 6 months; no expense = 0 (lib/financial-score.ts:51)", () => {
    expect([part(score(0, 100, { assets: 600 }), 2), part(score(0, 100, { assets: 300 }), 2), part(score(0, 0, { assets: 600 }), 2)]).toEqual([20, 10, 0])
  })
  it("RULE: consistency counts the last 7 days including today (lib/financial-score.ts:69)", () => {
    expect(part(score(0, 0, { dates: ["2026-05-04"] }), 4)).toBe(1)
    expect(part(score(0, 0, { dates: ["2026-05-03", "2026-05-11"] }), 4)).toBe(0)
  })
  it("RULE: saving tip says expense exceeds income only when it does; 0/0 and equal have own texts (lib/financial-score.ts:27)", () => {
    const tip = (i: number, e: number) => score(i, e).details[0].tip
    expect(tip(0, 0)).toBe("ยังไม่มีรายรับ-รายจ่ายในรอบนี้")
    expect(tip(100, 100)).toBe("รายรับเท่ากับรายจ่าย ยังไม่มีเงินเหลือเก็บ")
    expect(tip(100, 100.01)).toBe("รายจ่ายมากกว่ารายรับ ควรปรับแผน")
    expect(tip(0, 0.01)).toBe("รายจ่ายมากกว่ารายรับ ควรปรับแผน")
    expect(tip(100, 99)).toBe("ออมอยู่ 1.0% เป้า 20%")
    expect(tip(100, 80)).toBe("ออมเงินได้ดีมาก!")
  })
  it("RULE: cash-flow tip has separate texts for surplus, deficit, equal and 0/0 (lib/financial-score.ts:63)", () => {
    const tip = (i: number, e: number) => score(i, e).details[3].tip
    expect(tip(0, 0)).toBe("ยังไม่มีรายรับ-รายจ่ายในรอบนี้")
    expect(tip(100, 100)).toBe("รายรับเท่ากับรายจ่าย")
    expect(tip(100.01, 100)).toBe("รายรับมากกว่ารายจ่าย ดีมาก!")
    expect(tip(100, 100.01)).toBe("รายจ่ายมากกว่ารายรับ ควรปรับแผน")
    expect([part(score(100, 100), 3), part(score(100, 100.01), 3)]).toEqual([20, 0])
  })
})

// ---------- period transition / carry-in / opening / savings ----------
describe("period transition and balances", () => {
  const trans = (opening: number, txs: Tx[], o: Partial<Parameters<typeof getPeriodTransition>[0]> = {}) =>
    getPeriodTransition({ today: "2026-05-26", prevIncomeDate: "2026-05-25", prevPeriodStart: "2026-04-25", opening: { amount: opening, opening_date: "2026-05-01" }, transactions: txs, lastPeriodDecided: null, incomePromptDismissed: null, pref: null, ...o })
  const paid = inc("2026-05-25", 100)
  it("RULE: leftover under 0.5 is 'zero' (no popup) (lib/period-transition.ts:60)", () => {
    expect(trans(0.49, [paid])).toMatchObject({ action: "zero", leftover: 0 })
    expect(trans(0.5, [paid])).toMatchObject({ action: "ask" })
    expect(trans(-0.5, [paid])).toMatchObject({ action: "negative" })
  })
  it("RULE: no carry question until income is recorded; 'not yet' silences (lib/period-transition.ts:46)", () => {
    expect(trans(10, [])).toMatchObject({ kind: "income-check" })
    expect(trans(10, [], { incomePromptDismissed: "2026-05-25" })).toEqual({ kind: "none" })
    expect(trans(10, [inc("2026-05-25", 5, { kind: "saving" })])).toMatchObject({ kind: "income-check" })
    expect(trans(10, [inc("2026-05-27", 5)])).toMatchObject({ kind: "income-check" })
  })
  it("RULE: opening set on or after payday means no transition (lib/period-transition.ts:39)", () => {
    expect(trans(10, [paid], { opening: { amount: 10, opening_date: "2026-05-25" } })).toEqual({ kind: "none" })
    expect(trans(10, [paid], { opening: { amount: 10, opening_date: "2026-05-24" } }).kind).toBe("carry")
  })
  it("RULE: carry-in: opening inside the period uses the typed amount, else rolls forward to period start (lib/period-carry-in.ts:18)", () => {
    expect(calcCarryIn({ amount: 90, entered_amount: 70, opening_date: "2026-05-01" }, [], "2026-05-01")).toBe(70)
    expect(calcCarryIn({ amount: 90, entered_amount: 70, opening_date: "2026-04-30" }, [exp("2026-04-30", 10), exp("2026-05-01", 99)], "2026-05-01")).toBe(80)
  })
  it("RULE: money input strips commas/spaces; blank or non-number = null (lib/opening-balance.ts:4)", () => {
    expect([parseMoneyInput("1,000 .5"), parseMoneyInput("  "), parseMoneyInput("abc"), parseMoneyInput("-5")]).toEqual([1000.5, null, null, -5])
  })
  it("RULE: opening amount compensates today's entries; latest created_at wins (lib/opening-balance.ts:15)", () => {
    expect(openingAmountForNow(100, 500, 30)).toBe(-370)
    expect(pickActiveOpening([{ created_at: "2026-05-02T00:00:00Z" }, { created_at: "2026-05-03T00:00:00Z" }])!.created_at).toBe("2026-05-03T00:00:00Z")
  })
  it("RULE: savings totals are clamped to 0 for display, raw stays negative (lib/savings.ts:36)", () => {
    const r = computeSavingsTotals([{ type: "income", amount: 50, kind: "saving" }], { savingStart: 10, investmentStart: NaN })
    expect([r.saving, r.savingRaw, r.investment]).toEqual([0, -40, 0])
  })
  it("RULE: overdraw warning only when strictly above the available amount (lib/savings.ts:46)", () => {
    expect([wouldOverdraw(100, 100), wouldOverdraw(100, 100.01), wouldOverdraw(-5, 0)]).toEqual([false, true, false])
  })
  it("RULE: net saved range is inclusive on both ends and may be negative (lib/savings.ts:51)", () => {
    const t = (date: string, amount: number, type = "expense") => ({ date, amount, type, kind: "saving" })
    expect(netSavedInRange([t("2026-05-01", 1), t("2026-05-31", 2), t("2026-04-30", 4), t("2026-06-01", 8), t("2026-05-02", 10, "income")], "2026-05-01", "2026-05-31")).toBe(-7)
  })
  it("RULE: pay-cycle day must be an integer 1-31 (lib/cycle-day.ts:2)", () => {
    expect([0, 1, 31, 32, 1.5, " "].map(isValidCycleDay)).toEqual([false, true, true, false, false, false])
  })
  it("RULE: a date string must be a real calendar day (lib/date-valid.ts:2)", () => {
    expect(["2026-02-28", "2026-02-29", "2028-02-29", "2026-2-1"].map(isValidDateString)).toEqual([true, false, true, false])
  })
})

// ---------- envelopes ----------
describe("envelopes", () => {
  it("RULE: envelope name is trimmed, 1-40 chars (lib/envelopes.ts:47)", () => {
    expect(env.cleanEnvelopeName("x".repeat(40))).not.toBeNull()
    expect(env.cleanEnvelopeName("x".repeat(41))).toBeNull()
    expect(env.cleanEnvelopeName("  ")).toBeNull()
  })
  it("RULE: envelope amount must be finite and > 0 (lib/envelopes.ts:54)", () => {
    expect(["0", "0.01", "-1", "", "Infinity"].map(env.parseEnvelopeAmount)).toEqual([null, 0.01, null, null, null])
  })
  it("RULE: over-allocation warning ignores < 0.5 and treats negative money as 0 (lib/envelopes.ts:62)", () => {
    expect([env.envelopeOverage(100.49, 100), env.envelopeOverage(100.5, 100), env.envelopeOverage(10, -50)]).toEqual([0, 0.5, 10])
  })
  it("RULE: reserved after edit = new amount - already spent, floor 0 (lib/envelopes.ts:75)", () => {
    const s = [{ id: "a", remaining: 0, spent: 80 }, { id: "b", remaining: 5, spent: 0 }]
    expect([env.reservedAfterEdit(s, "a", 50), env.reservedAfterEdit(s, "a", 100), env.reservedAfterEdit(s, null, 10)]).toEqual([5, 25, 15])
  })
  it("RULE: new envelope sorts last (lib/envelopes.ts:86)", () => {
    expect([env.nextSortOrder([]), env.nextSortOrder([{ sort_order: null }, { sort_order: 4 }])]).toEqual([1, 5])
  })
  it("RULE: archive message mentions money returning only when remaining >= 0.5 (lib/envelopes.ts:92)", () => {
    expect(env.archiveMessage("x", 0.49, "0.49")).not.toContain("กลับเข้า")
    expect(env.archiveMessage("x", 0.5, "0.50")).toContain("กลับเข้า")
  })
  it("RULE: home-preset envelope blocks saving while the list is not loaded (lib/envelopes.ts:18)", () => {
    const base = { selectedId: "a", presetId: "a", type: "expense", kind: "regular", envelopes: [] }
    expect(env.resolveEffectiveEnvelopeId({ ...base, loadState: "loading" }).blocked).toBe(true)
    expect(env.resolveEffectiveEnvelopeId({ ...base, presetId: null, loadState: "loading" }).blocked).toBe(false)
    expect(env.rememberedEnvelopeId("a", "income", [{ id: "a" }])).toBe("")
    expect(env.rememberedEnvelopeId("gone", "expense", [{ id: "a" }])).toBe("")
  })
  const roll = (amount: number, spentAmt: number, extra: Record<string, unknown> = {}, neg = false) =>
    computeCarryIns({ envelopes: [{ id: "e", amount, carry_over: true, created_at: "2026-01-01T00:00:00Z", ...extra }], prevStart: "2026-04-25", periodStart: "2026-05-25", prevCarryIns: new Map(), transactions: [exp("2026-05-01", spentAmt, { envelope_id: "e" })], prevPeriodNegative: neg })
  it("RULE: carry-in under 0.5 becomes 0, otherwise 2 decimals, never negative (lib/envelope-rollover.ts:113)", () => {
    expect([roll(100, 99.51)[0].carry_in, roll(100, 99.5)[0].carry_in, roll(100, 150)[0].carry_in, roll(100, 0.333)[0].carry_in]).toEqual([0, 0.5, 0, 99.67])
  })
  it("RULE: negative previous period means no carry-over (lib/envelope-rollover.ts:113)", () => {
    expect(roll(100, 0, {}, true)[0].carry_in).toBe(0)
  })
  it("RULE: no carry for envelopes created or switched on inside the new period (Bangkok date) (lib/envelope-rollover.ts:95)", () => {
    expect(roll(100, 0, { created_at: "2026-05-24T16:59:00Z" })).toHaveLength(1)
    expect(roll(100, 0, { created_at: "2026-05-24T17:00:00Z" })).toHaveLength(0)
    expect(roll(100, 0, { carry_over_since: "2026-05-24" })).toHaveLength(1)
    expect(roll(100, 0, { carry_over_since: "2026-05-25" })).toHaveLength(0)
  })
  it("RULE: stored carry-in is rewritten only if it differs by >= 0.5 (lib/envelope-rollover.ts:72)", () => {
    const r = (v: number) => reconcileCarryIns(new Map([["e", 10]]), [{ envelope_id: "e", period_start: "x", carry_in: v }]).length
    expect([r(10.49), r(10.5), r(9.5)]).toEqual([0, 1, 1])
  })
  it("RULE: 'no carry' keeps only envelope carry money as opening, never more than the leftover (lib/envelope-rollover.ts:120)", () => {
    expect(splitResetLeftover(100, 30)).toEqual({ openingAmount: 30, parkedLeftover: 70 })
    expect(splitResetLeftover(20, 30)).toEqual({ openingAmount: 20, parkedLeftover: 0 })
    expect(splitResetLeftover(-5, 30)).toEqual({ openingAmount: 0, parkedLeftover: -5 })
  })
  it("RULE: envelopes roll over only when the new period really started (lib/envelope-rollover.ts:25)", () => {
    const base = { payday: "2026-05-25", prevPeriodStart: "2026-04-25", transactions: [] as Tx[], lastPeriodDecided: null, today: "2026-05-26" }
    expect(effectiveEnvelopePeriodStart(base)).toBe("2026-04-25")
    expect(effectiveEnvelopePeriodStart({ ...base, lastPeriodDecided: "2026-05-25" })).toBe("2026-05-25")
    expect(effectiveEnvelopePeriodStart({ ...base, openingDate: "2026-05-25" })).toBe("2026-05-25")
    expect(effectiveEnvelopePeriodStart({ ...base, openingDate: "2026-05-24" })).toBe("2026-04-25")
    expect(effectiveEnvelopePeriodStart({ ...base, transactions: [inc("2026-05-25", 1)] })).toBe("2026-05-25")
    expect(effectiveEnvelopePeriodStart({ ...base, transactions: [inc("2026-05-25", 1, { kind: "saving" })] })).toBe("2026-04-25")
    expect(envelopePeriodStarts({ today: "2026-05-10", incomeSources: [], payCycles: [], transactions: [], lastPeriodDecided: null, fallbackStart: "2026-05-01" })).toEqual({ start: "2026-05-01", prevStart: "2026-04-01" })
  })
})

// ---------- recurring ----------
describe("recurring", () => {
  it("RULE: cycles clamp to month end but keep the anchor day (lib/recurring.ts:36)", () => {
    expect(addCycle("2026-01-31", "monthly", 31)).toBe("2026-02-28")
    expect(addCycle("2026-02-28", "monthly", 31)).toBe("2026-03-31")
    expect(addCycle("2028-02-29", "yearly")).toBe("2029-02-28")
    expect(addCycle("2026-12-28", "weekly")).toBe("2027-01-04")
    expect(() => addCycle("2026-01-01", "daily")).toThrow()
  })
  it("RULE: first next_date is strictly after today (lib/recurring.ts:75)", () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 4, 10, 12))
    expect(firstNextDate("2026-05-10", "weekly")).toBe("2026-05-17")
    expect(firstNextDate("2026-05-11", "weekly")).toBe("2026-05-11")
    expect(firstNextDate("", "weekly")).toBe("")
  })
  it("RULE: first next_date is after today even for a very old start date, no iteration cap (lib/recurring.ts:87)", () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 4, 10, 12))
    // 2000-01-01 เป็นวันเสาร์ -> เสาร์แรกหลัง 2026-05-10 คือ 2026-05-16
    expect(firstNextDate("2000-01-01", "weekly")).toBe("2026-05-16")
    expect(firstNextDate("1900-01-01", "weekly")).toBe("2026-05-11")
  })
  it("RULE: resume skips missed rounds and includes today (lib/recurring.ts:96)", () => {
    const item = { next_date: "2026-05-03", start_date: "2026-05-03", cycle: "weekly" }
    expect(resumeNextDate(item, "2026-05-10")).toBe("2026-05-10")
    expect(resumeNextDate(item, "2026-05-11")).toBe("2026-05-17")
    expect(resumeNextDate({ ...item, next_date: "2026-06-01" }, "2026-05-10")).toBe("2026-06-01")
  })
  const runDue = async (itemExtra: Record<string, unknown>) => {
    vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 4, 10, 12))
    const item = { id: "r", name: "n", amount: 1, type: "expense", category: null, cycle: "weekly", next_date: "2025-01-01", start_date: "2025-01-01", ...itemExtra }
    h.handler = (c) => {
      if (c.table === "recurring_transactions" && c.ops[0][0] === "select") return { data: [item], error: null }
      if (c.table === "recurring_transactions") return { data: [{ id: "r" }], error: null }
      return { error: null }
    }
    return processDueRecurring()
  }
  it("RULE: at most 24 rounds per item per run; 24 due = all created (lib/recurring.ts:154)", async () => {
    expect((await runDue({})).created).toHaveLength(24)
    // 2025-11-30 + 23 สัปดาห์ = 2026-05-10 (วันนี้) -> ครบ 24 งวดพอดี
    expect((await runDue({ next_date: "2025-11-30", start_date: "2025-11-30" })).created).toHaveLength(24)
    expect((await runDue({ next_date: "2026-05-11", start_date: "2026-05-11" })).created).toHaveLength(0)
  })
  it("RULE: items with impossible dates are skipped (lib/recurring.ts:100)", async () => {
    expect(await runDue({ next_date: "2026-02-30" })).toEqual({ created: [], errors: 0 })
  })
  it("RULE: a failed insert reverts next_date and stops that item (lib/recurring.ts:212)", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 4, 10, 12))
    vi.stubGlobal("window", {})
    const item = { id: "r", name: "n", amount: 1, type: "expense", cycle: "weekly", next_date: "2026-05-01", start_date: "2026-05-01" }
    h.handler = (c) => c.table === "transactions" ? { error: {} } : { data: c.ops[0][0] === "select" ? [item] : [{ id: "r" }], error: null }
    expect(await processDueRecurring()).toEqual({ created: [], errors: 1 })
    const updates = h.calls.filter((c) => c.ops[0][0] === "update").map((c) => (c.ops[0][1] as { next_date: string }).next_date)
    expect(updates).toEqual(["2026-05-08", "2026-05-01"])
    expect(h.toasts).toHaveLength(1)
  })
  it("RULE: analytics view tells recurring rows apart by the exact note text (lib/recurring.ts:207)", () => {
    const note = "สร้างอัตโนมัติจากรายการซ้ำ"
    expect(src("lib/recurring.ts")).toContain(`note: "${note}"`)
    for (const f of ["20261012_analytics_user_activation.sql", "20261222_no_spend_days.sql"]) {
      expect(src(`supabase/migrations/${f}`)).toContain(`is distinct from '${note}'`)
    }
  })
})

// ---------- paging / push ----------
describe("fetch-all and push", () => {
  const source = (total: number, fail = -1) => () => ({
    range: async (from: number, to: number) => from === fail
      ? { data: null, error: { message: "x" } }
      : { data: Array.from({ length: Math.max(0, Math.min(total, to + 1) - from) }, (_, i) => ({ id: from + i })), error: null },
  })
  it("RULE: pages of 1000 until a short page (lib/fetch-all.ts:3)", async () => {
    expect((await fetchAllRows(source(1000))).data).toHaveLength(1000)
    expect((await fetchAllRows(source(1001))).data).toHaveLength(1001)
  })
  it("RULE: 50 page cap: 49,999 rows ok, 50,000 is an error (lib/fetch-all.ts:4)", async () => {
    expect((await fetchAllRows(source(49999))).data).toHaveLength(49999)
    expect((await fetchAllRows(source(50000))).data).toBeNull()
  })
  it("RULE: any failed page returns no partial data (lib/fetch-all.ts:26)", async () => {
    expect((await fetchAllRows(source(2000, 1000))).data).toBeNull()
  })
  it("RULE: push endpoint: https, known host or subdomain, no port or credentials (lib/push-endpoint.ts:11)", () => {
    expect(isAllowedPushEndpoint("https://web.push.apple.com/x")).toBe(true)
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com:443/x")).toBe(true)
    for (const bad of ["http://fcm.googleapis.com/x", "https://fcm.googleapis.com:8443/x", "https://u:p@fcm.googleapis.com/x", "https://evilpush.apple.com/x", "https://fcm.googleapis.com.evil.io/x"]) {
      expect(isAllowedPushEndpoint(bad)).toBe(false)
    }
  })
  it("RULE: capPerUser keeps the first N per user (lib/push-endpoint.ts:26)", () => {
    const rows = [1, 2, 3].map((n) => ({ user_id: "a", n }))
    expect(capPerUser(rows, 2).map((r) => r.n)).toEqual([1, 2])
  })
})

// ---------- reminder ----------
const reminderBase = { today: "2026-05-23", openingRows: [{ amount: 1000, opening_date: "2026-05-01", created_at: "2026-05-01T00:00:00Z" }], transactions: [] as Tx[], incomeSources: src25, payCycles: [], targetDate: null, envelopes: [] }
describe("reminder message", () => {
  it("RULE: hidden amount or no opening balance = generic body (lib/reminder-message.ts:96)", () => {
    const s = computeReminderSpendable(reminderBase)
    expect(buildReminderMessage(s, true).body).not.toContain("฿")
    expect(buildReminderMessage(s, false).body).toContain("฿500")
    expect(computeReminderSpendable({ ...reminderBase, openingRows: [] })).toBeNull()
  })
  it("RULE: over-today shows at least 1 baht; zero money is not 'overspent' (lib/reminder-message.ts:108)", () => {
    const over = computeReminderSpendable({ ...reminderBase, transactions: [exp("2026-05-23", 500.6)] })!
    expect(buildReminderMessage(over, false).body).toContain("ใช้เกินไป ฿1 ")
    const zero = computeReminderSpendable({ ...reminderBase, openingRows: [{ amount: 0, opening_date: "2026-05-01", created_at: "x" }] })!
    expect(buildReminderMessage(zero, false).body).toContain("ยังไม่มีเงินรอบนี้")
  })
  it("RULE: transactions are needed from the opening date (lib/reminder-message.ts:41)", () => {
    expect(reminderTxSince(reminderBase)).toBe("2026-05-01")
  })
  it("RULE: cron calculation honours a confirmed early payday (lib/reminder-message.ts:60)", () => {
    const early = (actual: string) => computeReminderSpendable({ ...reminderBase, earlyPayday: { actual, scheduled: "2026-05-25" } })!.nextIncomeDate
    expect(early("2026-05-23")).toBe("2026-06-25")
    expect(early("2026-05-24")).toBe("2026-05-25") // ยังไม่ถึงวันที่เงินเข้าจริง
    expect(computeReminderSpendable(reminderBase)!.nextIncomeDate).toBe("2026-05-25")
  })
})

// ---------- cron route ----------
const sub = (i: number, user = "u1") => ({ user_id: user, endpoint: `https://fcm.googleapis.com/${user}/${i}`, p256dh: "p", auth: "a" })
const cronReq = (auth: string) => ({ headers: new Headers({ authorization: auth }) }) as unknown as NextRequest
const cronEnv = () => vi.stubEnv("CRON_SECRET", "test-secret")
const tables = (map: Record<string, Res>) => { h.handler = (c) => map[c.table] ?? { data: [], error: null } }

describe("cron route", () => {
  it("RULE: cron requires the exact bearer secret (app/api/cron/daily-reminder/route.ts:172)", async () => {
    cronEnv()
    expect((await cronGET(cronReq("Bearer test-secreT"))).status).toBe(401)
    expect((await cronGET(cronReq("Bearer test-secret"))).status).toBe(200)
    vi.stubEnv("CRON_SECRET", "")
    expect((await cronGET(cronReq("Bearer "))).status).toBe(401)
  })
  it("RULE: cron sends to at most 5 devices per user (app/api/cron/daily-reminder/route.ts:24)", async () => {
    cronEnv()
    tables({ push_subscriptions: { data: [1, 2, 3, 4, 5, 6].map((i) => sub(i)), error: null } })
    await cronGET(cronReq("Bearer test-secret"))
    expect(h.sent).toHaveLength(5)
  })
  it("RULE: 'already recorded' = dated today OR created today in Thai time (includes recurring/backdated) (app/api/cron/daily-reminder/route.ts:220)", async () => {
    cronEnv()
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-05-10T17:30:00Z"))
    tables({ push_subscriptions: { data: [sub(1)], error: null }, transactions: { data: [{ user_id: "u1" }], error: null } })
    await cronGET(cronReq("Bearer test-secret"))
    const or = h.calls.find((c) => c.table === "transactions")!.ops.find((o) => o[0] === "or")!
    expect(or[1]).toBe("date.eq.2026-05-11,created_at.gte.2026-05-11T00:00:00+07:00")
    expect(h.sent).toHaveLength(0)
  })
  it("RULE: missing no_spend_days table is ignored; other errors send nothing (app/api/cron/daily-reminder/route.ts:238)", async () => {
    cronEnv()
    for (const code of ["42P01", "PGRST205"]) {
      h.sent = []
      tables({ push_subscriptions: { data: [sub(1)], error: null }, no_spend_days: { data: null, error: { code } } })
      await cronGET(cronReq("Bearer test-secret"))
      expect(h.sent).toHaveLength(1)
    }
    h.sent = []
    tables({ push_subscriptions: { data: [sub(1)], error: null }, no_spend_days: { data: null, error: { code: "XX" } } })
    expect((await cronGET(cronReq("Bearer test-secret"))).status).toBe(500)
    expect(h.sent).toHaveLength(0)
  })
  it("RULE: amount lookup failure falls back to the generic message (app/api/cron/daily-reminder/route.ts:259)", async () => {
    cronEnv()
    vi.spyOn(console, "error").mockImplementation(() => {})
    tables({ push_subscriptions: { data: [sub(1)], error: null }, opening_balances: { data: null, error: {} } })
    await cronGET(cronReq("Bearer test-secret"))
    expect(h.sent[0].payload.body).toBe(buildReminderMessage(null, true).body)
  })
  it("RULE: amount lookup longer than 20 s falls back to the generic message (app/api/cron/daily-reminder/route.ts:23)", async () => {
    cronEnv()
    vi.spyOn(console, "error").mockImplementation(() => {})
    vi.useFakeTimers()
    h.handler = (c) => c.table === "opening_balances" ? new Promise(() => {}) : { data: c.table === "push_subscriptions" ? [sub(1)] : [], error: null }
    const done = cronGET(cronReq("Bearer test-secret"))
    await vi.advanceTimersByTimeAsync(19_999)
    expect(h.sent).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(2)
    await done
    expect(h.sent).toHaveLength(1)
  })
})

// ---------- other routes ----------
const jsonReq = (body: unknown) => ({ json: async () => body }) as unknown as NextRequest
const gemini = (text: string, status = 200) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status })
const stubFetch = (impl: (url: string, init: RequestInit) => Response | Promise<Response>) => {
  const f = vi.fn(async (url: string, init: RequestInit) => impl(url, init))
  vi.stubGlobal("fetch", f)
  return f
}

describe("AI routes", () => {
  it("RULE: chat keeps 10 messages, 4000 chars each, 20000 chars context (app/api/chat/route.ts:22)", async () => {
    const f = stubFetch(() => gemini("ok"))
    const messages = Array.from({ length: 11 }, (_, i) => ({ role: "user", content: `${i}`.padEnd(4001, "x") }))
    await chatPOST(jsonReq({ messages, financialContext: "z".repeat(19999) + "QW" }))
    const body = JSON.parse(f.mock.calls[0][1].body as string)
    expect(body.contents).toHaveLength(10)
    expect(body.contents[0].parts[0].text).toHaveLength(4000)
    expect(body.system_instruction.parts[0].text).toContain("zQ\n")
    expect(body.system_instruction.parts[0].text).not.toContain("QW")
  })
  it("RULE: chat: Gemini error = 502, timeout = 504, not logged in = 401 (app/api/chat/route.ts:64)", async () => {
    const body = { messages: [{ role: "user", content: "a" }], financialContext: "" }
    stubFetch(() => gemini("x", 429))
    expect((await chatPOST(jsonReq(body))).status).toBe(502)
    stubFetch(() => { throw Object.assign(new Error("t"), { name: "TimeoutError" }) })
    expect((await chatPOST(jsonReq(body))).status).toBe(504)
    h.user = null
    expect((await chatPOST(jsonReq(body))).status).toBe(401)
  })
  it("RULE: parse text must be 1-1000 chars (app/api/parse-transaction/route.ts:24)", async () => {
    stubFetch(() => gemini('{"name":"a","amount":1,"type":"expense"}'))
    const status = async (text: string) => (await parsePOST(jsonReq({ text }))).status
    expect([await status(""), await status("a"), await status("a".repeat(1000)), await status("a".repeat(1001))]).toEqual([400, 200, 200, 400])
  })
  it("RULE: categories are loaded only in full mode, envelopes only when client sends some (app/api/parse-transaction/route.ts:33)", async () => {
    stubFetch(() => gemini("{}"))
    await parsePOST(jsonReq({ text: "a", mode: "simple", envelopes: [] }))
    expect(h.calls).toHaveLength(0)
    await parsePOST(jsonReq({ text: "a", mode: "full", envelopes: [{}] }))
    expect(h.calls.map((c) => c.table)).toEqual(["categories", "envelopes"])
  })
  it("RULE: at most 50 envelopes (name <= 100) and 200 categories in the prompt (lib/parse-transaction-validate.ts:11)", () => {
    const e = (n: number, len = 1) => Array.from({ length: n }, () => ({ id: "i", name: "x".repeat(len) }))
    expect([usableEnvelopes(e(51)).length, usableEnvelopes(e(1, 100)).length, usableEnvelopes(e(1, 101)).length]).toEqual([50, 1, 0])
    expect(promptCategoryNames(e(201))).toHaveLength(200)
  })
  it("RULE: envelope suggestion only for expenses with an exact name (lib/parse-transaction-validate.ts:23)", () => {
    const list = [{ id: "1", name: "Food" }]
    expect(suggestedEnvelopeId({ envelope: "Food" }, list, "expense")).toBe("1")
    expect(suggestedEnvelopeId({ envelope: "food" }, list, "expense")).toBeNull()
    expect(suggestedEnvelopeId({ envelope: "Food" }, list, "income")).toBeNull()
  })
  it("RULE: parsed amount: negative/0/non-number = null, numeric string accepted (lib/parse-transaction-validate.ts:42)", () => {
    expect([-5, 0, 0.01, "12", "1,200"].map(normalizeParsedAmount)).toEqual([null, null, 0.01, 12, null])
  })
  it("RULE: parsed category must match a user category of the same type; unknown type = expense; name 100 chars (lib/parse-transaction-validate.ts:49)", () => {
    const cats = [{ name: "pay", type: "income" }]
    const r = normalizeParsedTransaction({ category: "pay", type: "zzz", name: "n".repeat(101) }, cats)!
    expect([r.type, r.category, r.name.length]).toEqual(["expense", null, 100])
  })
  it("RULE: OCR text fields are trimmed and cut at 100 chars (lib/ocr-parse.ts:28)", () => {
    expect(normalizeOcrFields({ name: " " + "a".repeat(101) }).name).toHaveLength(100)
  })
  it("RULE: OCR amount > 0 after rounding to satang; commas allowed (lib/ocr-parse.ts:33)", () => {
    expect([0, 0.004, 0.005, -1, "1,200.555"].map((amount) => normalizeOcrFields({ amount }).amount)).toEqual([null, null, 0.01, null, 1200.56])
  })
  it("RULE: OCR year may be at most current+1, no lower bound (lib/ocr-parse.ts:44)", () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 4, 10))
    expect(["2027-12-31", "2028-01-01", "1900-01-01"].map((date) => normalizeOcrFields({ date }).date)).toEqual(["2027-12-31", null, "1900-01-01"])
  })
  it("RULE: a JSON code fence is stripped (lib/ocr-parse.ts:100)", () => {
    const r = parseOcrGeminiResponse(200, { candidates: [{ content: { parts: [{ text: '```json\n{"amount":1}\n```' }] } }] })
    expect(r.ok).toBe(true)
    const t = parseTyphoonChatJson(200, { choices: [{ message: { content: 'sure {"amount":2} ok' } }] })
    expect(t.ok && t.data.amount).toBe(2)
  })
  it("RULE: slip category must equal a user category of the same type, else empty (lib/typhoon-ocr.ts:48)", () => {
    const c = [{ name: "Food", type: "expense" }]
    expect([matchCategory(" food ", c, "expense"), matchCategory("Food", c, "income"), matchCategory("Food & Beverage", c)]).toEqual(["Food", "", ""])
  })
  it("RULE: image limit: base64 of 6,000,000 accepted, 6,000,001 rejected; maxDuration 60 (app/api/ocr/route.ts:153)", async () => {
    stubFetch(() => gemini('{"type":"expense"}'))
    vi.stubEnv("TYPHOON_API_KEY", "")
    const send = async (n: number) => (await (await ocrPOST(jsonReq({ imageBase64: "a".repeat(n), mimeType: "image/png" }))).json())
    expect((await send(6_000_000)).success).toBe(true)
    expect((await send(6_000_001)).error).toBe("Image too large")
    expect(ocrMax).toBe(60)
  })
  it("RULE: Typhoon reads only png/jpeg; other types and missing key go to Gemini (app/api/ocr/route.ts:158)", async () => {
    const urls: string[] = []
    stubFetch((url) => { urls.push(new URL(url).hostname); return gemini('{"type":"expense"}') })
    vi.spyOn(console, "warn").mockImplementation(() => {})
    vi.stubEnv("TYPHOON_API_KEY", "fake")
    const run = async (mimeType: string) => {
      urls.length = 0
      const j = await (await ocrPOST(jsonReq({ imageBase64: "a", mimeType }))).json()
      return [urls[0], j.meta?.typhoonStage]
    }
    for (const m of ["image/png", "image/jpeg", "image/jpg"]) expect((await run(m))[0]).toBe("api.opentyphoon.ai")
    expect(await run("image/webp")).toEqual(["generativelanguage.googleapis.com", "skipped_mime"])
  })
  it("RULE: Typhoon chat failure does not fall back to Gemini (app/api/ocr/route.ts:185)", async () => {
    const urls: string[] = []
    let n = 0
    stubFetch((url) => { urls.push(url); return n++ === 0 ? new Response(JSON.stringify({ choices: [{ message: { content: "slip" } }] })) : new Response("{}", { status: 500 }) })
    vi.spyOn(console, "warn").mockImplementation(() => {})
    vi.stubEnv("TYPHOON_API_KEY", "fake")
    const j = await (await ocrPOST(jsonReq({ imageBase64: "a", mimeType: "image/png" }))).json()
    expect([j.success, j.diag.provider, urls.length]).toEqual([false, "typhoon", 2])
  })
  it("RULE: push test reads at most 5 subscriptions, before the host allowlist (app/api/push/test/route.ts:15)", async () => {
    tables({ push_subscriptions: { data: [sub(1)], error: null } })
    await pushTestPOST(jsonReq({}))
    expect(h.calls[0].ops).toContainEqual(["limit", 5])
  })
})

// ---------- small libs ----------
describe("small libs", () => {
  it("RULE: Sentry drops ui.* breadcrumbs and strips fetch query strings (lib/sentry-scrub.ts:6)", () => {
    expect(scrubSentryBreadcrumb({ category: "ui.click" })).toBeNull()
    expect(scrubSentryBreadcrumb({ category: "xhr", data: { url: "/a?amount=1" } })!.data!.url).toBe("/a")
  })
  it("RULE: installed PWA is never treated as an in-app browser (lib/in-app-browser.ts:10)", () => {
    expect(detectBrowserKind("Line/13", true)).toBe("normal")
    expect(detectBrowserKind("Line/13", false)).toBe("line")
    expect(detectBrowserKind("iPhone Version Safari/1", false)).toBe("normal")
    expect(detectBrowserKind("iPhone Mobile/15E", false)).toBe("ios-webview")
    expect(detectBrowserKind("Android Chrome", false)).toBe("normal")
    expect(detectBrowserKind("Android 14; wv)", false)).toBe("android-webview")
  })
  it("RULE: external-open URL helpers keep other params; intent has a fallback (lib/in-app-browser.ts:34)", () => {
    expect(addOpenExternalParam("https://a.b/?x=1#h")).toBe("https://a.b/?x=1&openExternalBrowser=1#h")
    expect(removeOpenExternalParam("https://a.b/?openExternalBrowser=1")).toBe("https://a.b/")
    expect(androidChromeIntentUrl("https://a.b/p")).toContain("S.browser_fallback_url=https%3A%2F%2Fa.b%2Fp")
  })
  it("RULE: no-spend button hidden when entries exist or state unknown (lib/no-spend.ts:8)", () => {
    const i = { parts: [] }
    expect([noSpendCardState(i, false, false), noSpendCardState(i, false, true), noSpendCardState(i, true, true), noSpendCardState(i, false, null), noSpendCardState(null, false, false)]).toEqual(["offer", "recorded", "none", "none", "none"])
  })
  it("RULE: batch total excludes bills and savings; merge dedupes by id (lib/batch-entry.ts:9)", () => {
    const r = (id: string, kind: string | null) => ({ id, name: null, amount: 1, type: "expense", kind })
    expect(sumBatchExpense([r("a", null), r("b", "bill_payment"), r("c", "saving")])).toBe(1)
    expect(mergeBatchRows([r("a", null)], [r("a", null), r("b", null)])).toHaveLength(2)
  })
  it("RULE: income cannot be a bill; income or non-regular clears the envelope (lib/tx-payload.ts:18)", () => {
    const base = { name: "n", amount: 1, date: "d", category: "", cycle_id: null, note: null, user_id: "u" }
    expect(buildTxUpdatePayload({ ...base, type: "income", kind: "bill_payment" })).toMatchObject({ kind: "regular", envelope_id: null })
    expect(buildTxUpdatePayload({ ...base, type: "expense", kind: "saving" })).toMatchObject({ envelope_id: null })
    expect("envelope_id" in buildTxUpdatePayload({ ...base, type: "expense", kind: "regular" })).toBe(false)
  })
  it("RULE: income of kind saving is labelled withdrawal (lib/kind-label.ts:4)", () => {
    expect([kindLabel("saving", "income"), kindLabel("investment", "expense"), kindLabel("regular", "expense")]).toEqual(["ถอนเงินเก็บ", "ลงทุน", ""])
  })
  it("RULE: short date is DD/MM/YY, empty = '-' (lib/utils.ts:3)", () => {
    expect([formatDate("2026-05-31"), formatDate(""), formatDate("2026")]).toEqual(["31/05/26", "-", "2026"])
  })
  it("RULE: HTML escape covers & < > quotes and keeps 0 (lib/html-escape.ts:2)", () => {
    expect([escapeHtml(`&<>"'`), escapeHtml(0), escapeHtml(null)]).toEqual(["&amp;&lt;&gt;&quot;&#39;", "0", ""])
  })
  it("RULE: unreadable storage counts as no slip consent (lib/slip-consent.ts:4)", () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error() }, setItem: () => { throw new Error() } })
    expect(hasSlipConsent()).toBe(false)
    expect(() => setSlipConsent()).not.toThrow()
  })
  it("RULE: slip image is downscaled to max side 1800, JPEG 0.9, never upscaled (lib/slip-image.ts:3)", async () => {
    const canvas = { width: 0, height: 0, getContext: () => ({ fillRect() {}, drawImage() {} }), toDataURL: vi.fn(() => "data:image/jpeg;base64,AA") }
    vi.stubGlobal("document", { createElement: () => canvas })
    const size = async (width: number, height: number) => {
      vi.stubGlobal("createImageBitmap", async () => ({ width, height, close() {} }))
      await prepareSlipImage({} as File)
      return [canvas.width, canvas.height]
    }
    expect(await size(3600, 1800)).toEqual([1800, 900])
    expect(await size(800, 600)).toEqual([800, 600])
    expect(canvas.toDataURL).toHaveBeenCalledWith("image/jpeg", 0.9)
  })
  it("RULE: sign-out waits at most 2 s for push cleanup (lib/push-client.ts:19)", async () => {
    vi.useFakeTimers()
    vi.stubGlobal("navigator", { serviceWorker: { getRegistration: () => new Promise(() => {}) } })
    vi.stubGlobal("window", { PushManager: {} })
    let done = false
    void removePushSubscriptionOnSignOut().then(() => { done = true })
    await vi.advanceTimersByTimeAsync(1999)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(done).toBe(true)
  })
  it("RULE: 24 category icons; legacy/unknown key = undefined (lib/category-icons.ts:37)", () => {
    expect(CATEGORY_ICONS).toHaveLength(24)
    expect(getCategoryIcon("x")).toBeUndefined()
    expect(getCategoryIcon("tag")).toBeDefined()
  })
})
