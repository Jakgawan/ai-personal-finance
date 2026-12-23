// Regression tests for past bug fixes, one describe per fix commit.
// Each "OLD:" comment states what the buggy code returned/did.
// No network, no real Supabase/Gemini/Typhoon: everything external is mocked.
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { runInNewContext } from "node:vm"
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { calcDailyBudget, formatAmount, formatMoney } from "./daily-budget"
import { isValidCycleDay } from "./cycle-day"
import { isValidDateString } from "./date-valid"
import { resolveEffectiveEnvelopeId, computeEnvelopeView } from "./envelopes"
import {
  computeCarryIns,
  effectiveEnvelopePeriodStart,
  envelopePeriodStarts,
  reconcileCarryIns,
} from "./envelope-rollover"
import { fetchAllRows, PAGE_SIZE } from "./fetch-all"
import { calcFinancialScore } from "./financial-score"
import { escapeHtml } from "./html-escape"
import { getNextIncomeDate, getPreviousIncomeDate, shouldAskEarlyPayday } from "./income-schedule"
import { latestWithBalance } from "./latest-balance"
import { parseOcrGeminiResponse } from "./ocr-parse"
import { getPeriodTransition } from "./period-transition"
import { buildFinancialContext, summarizeExpenseByCategory, summarizePeriod } from "./period-summary"
import { isAllowedPushEndpoint } from "./push-endpoint"
import { computeReminderSpendable, reminderTxSince } from "./reminder-message"
import { scrubSentryBreadcrumb } from "./sentry-scrub"
import { calcSpendable } from "./spendable"
import { buildTxUpdatePayload } from "./tx-payload"

// ---------------------------------------------------------------- mocks

const h = vi.hoisted(() => ({
  authUser: { id: "u1" } as { id: string } | null,
  userTables: {} as Record<string, unknown[]>,
  client: null as unknown, // fake browser supabase used by lib/recurring
  admin: null as unknown,
  toasts: [] as string[],
  sent: [] as { endpoint: string }[],
}))

vi.mock("@/lib/supabase", () => ({
  supabase: { from: (t: string) => (h.client as { from: (t: string) => unknown }).from(t) },
  getCurrentUser: async () => h.authUser,
}))
vi.mock("@/app/components/Toast", () => ({ showToast: (m: string) => h.toasts.push(m) }))
vi.mock("@/lib/supabase-server", () => ({
  getAuthUser: async () => h.authUser,
  createUserClient: () => ({ from: (t: string) => query(() => ({ data: h.userTables[t] ?? [], error: null })) }),
}))
vi.mock("@/lib/supabase-admin", () => ({ createAdminClient: () => h.admin }))
vi.mock("@/lib/push", () => ({
  getWebPush: () => ({}),
  sendPush: async (_wp: unknown, sub: { endpoint: string }) => {
    h.sent.push(sub)
    return "ok"
  },
}))
vi.mock("@/lib/push-endpoint", () => import("./push-endpoint"))
vi.mock("@/lib/reminder-message", () => import("./reminder-message"))
vi.mock("@/lib/income-schedule", () => import("./income-schedule"))
vi.mock("@/lib/ocr-parse", () => import("./ocr-parse"))
vi.mock("@/lib/typhoon-ocr", () => import("./typhoon-ocr"))
vi.mock("@sentry/nextjs/config", () => ({ withSentryConfig: (c: unknown) => c }))
vi.mock("@supabase/ssr", () => ({ createBrowserClient: vi.fn(() => ({ kind: "cookie-client" })) }))

type Call = [string, unknown[]]
// chainable, awaitable fake of a Supabase query builder
function query(resolve: (calls: Call[]) => { data: unknown; error: unknown }) {
  const calls: Call[] = []
  const q: Record<string, unknown> = {}
  for (const m of ["select", "insert", "update", "delete", "eq", "lte", "gte", "in", "is", "or", "order", "range", "limit"]) {
    q[m] = (...args: unknown[]) => {
      calls.push([m, args])
      return q
    }
  }
  q.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
    Promise.resolve().then(() => resolve(calls)).then(ok, bad)
  return q
}

function jsonRequest(path: string, body: unknown) {
  return new NextRequest(`http://localhost${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
}

const gemini = (text: string) => ({ candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }] })
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  h.authUser = { id: "u1" }
  h.userTables = {}
  h.toasts = []
  h.sent = []
  fetchMock = vi.fn(async () => reply(gemini("ok")))
  vi.stubGlobal("fetch", fetchMock)
  vi.stubEnv("GEMINI_API_KEY", "fake-gemini-key")
  vi.stubEnv("TYPHOON_API_KEY", "")
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

// ---------------------------------------------------------------- auth / session

describe("b5d3b72 login bounced back: session stored in localStorage, proxy reads cookies", () => {
  it("b5d3b72 browser client is built with @supabase/ssr createBrowserClient (cookie storage)", async () => {
    // OLD: createClient from supabase-js (localStorage) -> this export was not the ssr client
    const mod = await import("./supabase")
    expect(mod.supabase).toEqual({ kind: "cookie-client" })
  })

  it("b5d3b72 proxy lets /forgot-password and /reset-password through without a session", async () => {
    // OLD: both redirected to /login (loop)
    const { proxy } = await import("../proxy")
    for (const p of ["/forgot-password", "/reset-password"]) {
      expect(proxy(new NextRequest(`http://localhost${p}`)).headers.get("location")).toBeNull()
    }
  })
})

describe("e4fdef8 Gemini routes callable without login", () => {
  it.each(["chat", "ocr", "parse-transaction"])("e4fdef8 /api/%s returns 401 and never calls the AI", async (name) => {
    // OLD: no auth check -> Gemini was called for anonymous requests
    h.authUser = null
    const { POST } = await import(`../app/api/${name}/route.ts`)
    const res = await POST(jsonRequest(`/api/${name}`, { text: "x", messages: [{ role: "user", content: "x" }], financialContext: "" }))
    expect(res.status).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------- recurring

type Rec = Record<string, unknown> & { id: string; next_date: string; start_date: string }

function recurringDb(items: Rec[], opts: { insertFails?: boolean } = {}) {
  const inserted: Record<string, unknown>[] = []
  h.client = {
    from: (table: string) =>
      query((calls) => {
        const op = calls.find(([m]) => m === "insert" || m === "update")
        const eqs = calls.filter(([m]) => m === "eq").map(([, a]) => a as [string, unknown])
        if (op?.[0] === "insert") {
          if (opts.insertFails) return { data: null, error: { message: "boom" } }
          inserted.push(op[1][0] as Record<string, unknown>)
          return { data: null, error: null }
        }
        if (table !== "recurring_transactions") return { data: [], error: null }
        if (op?.[0] === "update") {
          const hit = items.filter((i) => eqs.every(([k, v]) => i[k] === v))
          hit.forEach((i) => Object.assign(i, op[1][0]))
          return { data: hit.map((i) => ({ id: i.id })), error: null }
        }
        const lte = calls.find(([m]) => m === "lte")![1] as [string, string]
        return { data: items.filter((i) => i.next_date <= lte[1]).map((i) => ({ ...i })), error: null }
      }),
  }
  return inserted
}

const rec = (next: string, start = next, cycle = "monthly"): Rec => ({
  id: "r1", user_id: "u1", is_active: true, name: "Net", amount: 500, type: "expense",
  category: null, cycle, next_date: next, start_date: start,
})

function setToday(iso: string) {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date(iso))
}

async function freshRecurring() {
  vi.resetModules() // separate module instance = separate browser tab (no shared in-flight promise)
  return import("./recurring")
}

describe("8931c83 recurring items created twice / dates drifted", () => {
  beforeEach(() => vi.stubEnv("TZ", "Asia/Bangkok"))

  it("8931c83 two tabs running at once create each occurrence exactly once", async () => {
    // OLD: insert first, then update next_date unconditionally -> 6 rows instead of 3
    setToday("2026-03-20T05:00:00Z")
    const inserted = recurringDb([rec("2026-01-15")])
    const tab1 = await freshRecurring()
    const tab2 = await freshRecurring()
    await Promise.all([tab1.processDueRecurring(), tab2.processDueRecurring()])
    expect(inserted.map((r) => r.date).sort()).toEqual(["2026-01-15", "2026-02-15", "2026-03-15"])
  })

  it("8931c83 all missed occurrences are created in one run and next_date moves past today", async () => {
    // OLD: only one occurrence per app open
    setToday("2026-03-20T05:00:00Z")
    const item = rec("2026-01-15")
    const inserted = recurringDb([item])
    await (await freshRecurring()).processDueRecurring()
    expect(inserted).toHaveLength(3)
    expect(item.next_date).toBe("2026-04-15")
  })

  it("8931c83 month-end stays anchored to the start day (31 Jan -> 28 Feb -> 31 Mar)", async () => {
    // OLD: Date.setMonth overflow: 31 Jan -> 3 Mar
    const { addCycle } = await freshRecurring()
    expect(addCycle("2026-01-31", "monthly", 31)).toBe("2026-02-28")
    expect(addCycle("2026-02-28", "monthly", 31)).toBe("2026-03-31")
  })

  it("8931c83 'today' is local time: 03:00 Bangkok on 1 Apr already includes that day", async () => {
    // OLD: toISOString() gave 2026-03-31, so the 1 Apr item was not created
    setToday("2026-03-31T20:00:00Z")
    const inserted = recurringDb([rec("2026-04-01")])
    await (await freshRecurring()).processDueRecurring()
    expect(inserted.map((r) => r.date)).toEqual(["2026-04-01"])
  })

  it("8931c83 failed insert releases the claim and shows an error toast", async () => {
    // OLD: insert error ignored, next_date advanced anyway -> occurrence lost, no toast
    setToday("2026-03-20T05:00:00Z")
    vi.stubGlobal("window", {})
    const item = rec("2026-03-15")
    recurringDb([item], { insertFails: true })
    const result = await (await freshRecurring()).processDueRecurring()
    expect(result.errors).toBe(1)
    expect(result.created).toEqual([])
    expect(item.next_date).toBe("2026-03-15")
    expect(h.toasts).toHaveLength(1)
  })
})

describe("024d445 resumed recurring items back-filled; impossible dates/days accepted", () => {
  it("024d445 resume starts at the first occurrence >= today", async () => {
    // OLD: next_date kept at 2026-01-31 -> every paused month was created on resume
    const { resumeNextDate } = await freshRecurring()
    const item = { next_date: "2026-01-31", start_date: "2026-01-31", cycle: "monthly" }
    expect(resumeNextDate(item, "2026-04-10")).toBe("2026-04-30")
    expect(resumeNextDate(item, "2026-03-31")).toBe("2026-03-31") // today itself counts
  })

  it("024d445 processing skips an item whose start_date is not a real date", async () => {
    // OLD: anchor taken from "2026-02-99" and the item was still posted
    setToday("2026-03-20T05:00:00Z")
    const inserted = recurringDb([rec("2026-03-15", "2026-02-99")])
    await (await freshRecurring()).processDueRecurring()
    expect(inserted).toEqual([])
  })

  it("024d445 pay-cycle day must be a whole number 1-31", () => {
    // OLD: no validation -> 0, 32, 1.5 and "" were saved
    for (const bad of ["", " ", 0, 32, 1.5, "abc", -1]) expect(isValidCycleDay(bad)).toBe(false)
    for (const good of [1, "25", 31]) expect(isValidCycleDay(good)).toBe(true)
  })
})

// ---------------------------------------------------------------- dashboard formulas

describe("170cca6 debt shown as fine when there is no income", () => {
  it("170cca6 debt with zero income this period scores 0/25", () => {
    // OLD: debtRate = 0 -> 25/25
    const r = calcFinancialScore(0, 0, 0, [], [], 50000, "2026-03-20")
    expect(r.details.find((d) => d.label === "ภาระหนี้สิน")!.score).toBe(0)
  })
})

describe("f5dea1e 'spent too much today' shown when money had already run out", () => {
  it("f5dea1e period already negative before today + spending today = cycle-negative", () => {
    // OLD: state "over" because todayExpense > 0
    const b = calcDailyBudget(
      [
        { date: "2026-03-01", type: "income", amount: 100 },
        { date: "2026-03-02", type: "expense", amount: 300 },
        { date: "2026-03-10", type: "expense", amount: 50 },
      ],
      "2026-03-01", "2026-03-31", "2026-03-10"
    )
    expect(b.state).toBe("cycle-negative")
  })
})

describe("81be075 recorded amounts lost their satang on the dashboard", () => {
  it("81be075 formatAmount keeps 2 decimals only when there is a fraction", () => {
    // OLD: dashboard used formatMoney -> 10.5 shown as "11"
    expect(formatAmount(10.5)).toBe("10.50")
    expect(formatAmount(1000)).toBe("1,000")
  })
})

describe("0cc9d90 money shown as -0 or NaN", () => {
  it("0cc9d90 formatMoney returns '0' for -0.4, NaN and Infinity", () => {
    // OLD: "-0", "NaN", "∞"
    expect([formatMoney(-0.4), formatMoney(NaN), formatMoney(Infinity)]).toEqual(["0", "0", "0"])
  })
})

describe("b60dd87 dashboard score dates, latest balance, NaN totals", () => {
  const score = (label: string, r: ReturnType<typeof calcFinancialScore>) => r.details.find((d) => d.label === label)!

  it("b60dd87 consistency days are counted from the Thai 'today' passed in, not UTC now", () => {
    // OLD: toISOString of new Date() -> at 03:00 Thai time the entry of 'today' was not counted (0/10)
    setToday("2026-03-31T20:00:00Z")
    const r = calcFinancialScore(0, 0, 0, [], [{ date: "2026-04-01" }], 0, "2026-04-01")
    expect(score("ความสม่ำเสมอ", r).score).toBe(1)
  })

  it("b60dd87 no expense in the period gives emergency-fund score 0", () => {
    // OLD: divided by 1 baht -> 20/20
    const r = calcFinancialScore(1000, 0, 1000, [{ asset_group: "liquid", value: 500 }], [], 0, "2026-03-20")
    expect(score("เงินสำรองฉุกเฉิน", r).score).toBe(0)
  })

  it("b60dd87 latest-transactions balance walks back from the hero balance, skips future rows", () => {
    // OLD: started from sum of all rows (would be -1100 here) and included the future row
    const rows = latestWithBalance(
      [
        { name: "future", date: "2026-03-25", type: "expense", amount: 999 },
        { name: "b", date: "2026-03-20", type: "expense", amount: 100 },
        { name: "a", date: "2026-03-19", type: "income", amount: 300 },
        { name: "before opening", date: "2026-03-01", type: "expense", amount: 301 },
      ],
      "2026-03-20",
      { balanceNow: 5000, openingDate: "2026-03-10" }
    )
    expect(rows.map((r) => [r.name, r.balance])).toEqual([["b", 5000], ["a", 5100], ["before opening", null]])
  })

  it("b60dd87 one unreadable amount does not turn totals into NaN", () => {
    // OLD: income/expense/category totals = NaN
    const tx = [
      { date: "2026-03-05", type: "income", amount: "abc" },
      { date: "2026-03-05", type: "income", amount: 100 },
      { date: "2026-03-05", type: "expense", amount: "abc", category: "กิน" },
      { date: "2026-03-05", type: "expense", amount: 40, category: "กิน" },
    ]
    const period = { start: "2026-03-01", end: "2026-03-31" }
    expect(summarizePeriod(tx, period, "2026-03-20")).toEqual({ income: 100, expense: 40 })
    expect(summarizeExpenseByCategory(tx, period, "2026-03-20")).toEqual([{ category: "กิน", amount: 40 }])
  })

  it("b60dd87 a negative envelope allocation is clamped to 0", () => {
    // OLD: allocation -100
    const s = calcSpendable({
      today: "2026-03-10", opening: { amount: 1000, opening_date: "2026-03-01" }, transactions: [],
      nextIncomeDate: "2026-03-20", periodStart: "2026-03-01",
      envelopes: [{ id: "e", name: "x", amount: 100, carryIn: -200 }],
    })
    expect(s.envelopes[0].allocation).toBe(0)
  })
})

describe("eb7d83e saving entry with an envelope_id drained the envelope", () => {
  it("eb7d83e a saving/investment/bill row never counts against an envelope", () => {
    // OLD: any expense with envelope_id was taken from the envelope -> spent 300
    const s = calcSpendable({
      today: "2026-03-10", opening: { amount: 1000, opening_date: "2026-03-01" },
      transactions: ["saving", "investment", "bill_payment"].map((kind) => ({
        date: "2026-03-05", type: "expense", amount: 100, kind, envelope_id: "e",
      })),
      nextIncomeDate: "2026-03-20", periodStart: "2026-03-01",
      envelopes: [{ id: "e", name: "x", amount: 500 }],
    })
    expect(s.envelopes[0].spent).toBe(0)
  })
})

// ---------------------------------------------------------------- AI context

describe("845d108 AI chat only saw 20 recent rows, not the period totals", () => {
  it("845d108 context carries totals computed over every row of the period", () => {
    // OLD: context was built from the latest 20 rows only -> totals absent
    const tx = Array.from({ length: 30 }, () => ({ date: "2026-03-05", type: "expense", amount: 10, name: "n" }))
    const period = { start: "2026-03-01", end: "2026-03-31" }
    const totals = summarizePeriod(tx, period, "2026-03-20")
    const text = buildFinancialContext({
      period, ...totals, balanceNow: -50, daysLeftInclToday: 12, totalAssets: 0, totalLiabilities: 0, recent: tx,
    })
    expect(text).toContain("รายจ่ายรอบนี้ (รวมจ่ายบิล): ฿300")
    expect(text).toContain("เงินคงเหลือตอนนี้: -฿50")
    expect(text.split("\n").filter((l) => l.startsWith("2026-03-05"))).toHaveLength(20)
  })
})

describe("2050b90 AI context mislabelled debt and had no category totals", () => {
  it("2050b90 debt total is labelled as short + long term and categories are listed", () => {
    // OLD: label said long-term debt only; no per-category lines
    const text = buildFinancialContext({
      period: { start: "2026-03-01", end: "2026-03-31" }, income: 0, expense: 70, balanceNow: null,
      daysLeftInclToday: 1, totalAssets: 0, totalLiabilities: 900, recent: [],
      byCategory: [{ category: "เดินทาง", amount: 70 }],
    })
    expect(text).toContain("หนี้สินรวม (ระยะสั้นและระยะยาว): ฿900")
    expect(text).toContain("- เดินทาง: ฿70")
  })
})

// ---------------------------------------------------------------- slip / OCR

describe("d4ccaaa slip OCR returned 'Parse failed' on fenced or unvalidated JSON", () => {
  it("d4ccaaa fenced JSON is parsed and bad amount/date become null", () => {
    // OLD: JSON.parse threw on ``` fences; negative amount and B.E. year passed through
    const r = parseOcrGeminiResponse(200, gemini('```json\n{"name":"a","amount":-5,"date":"2569-01-02","type":"expense"}\n```'))
    expect(r).toMatchObject({ ok: true, data: { name: "a", amount: null, date: null } })
  })

  it("d4ccaaa OCR route asks Gemini for schema-constrained JSON", async () => {
    // OLD: no generationConfig at all
    fetchMock.mockResolvedValue(reply(gemini('{"type":"expense"}')))
    const { POST } = await import("../app/api/ocr/route")
    await POST(jsonRequest("/api/ocr", { imageBase64: "AAAA", mimeType: "image/png" }))
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(sent.generationConfig.responseMimeType).toBe("application/json")
    expect(sent.generationConfig.responseSchema).toBeDefined()
  })
})

describe("64775e3 OCR API returned the raw model text", () => {
  it("64775e3 parse failure response contains no slip text", async () => {
    // OLD: { success:false, error:"Parse failed", raw: "<model text>" }
    fetchMock.mockResolvedValue(reply(gemini("SECRET-SLIP-TEXT not json")))
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const { POST } = await import("../app/api/ocr/route")
    const body = await (await POST(jsonRequest("/api/ocr", { imageBase64: "AAAA", mimeType: "image/png" }))).text()
    expect(body).toContain("Parse failed")
    expect(body).not.toContain("SECRET-SLIP-TEXT")
  })
})

describe("7ccc3b2 impossible calendar dates accepted from slip scan", () => {
  it("7ccc3b2 30 Feb / month 13 are rejected, leap day accepted", () => {
    // OLD: a YYYY-MM-DD regex alone accepted 2026-02-30
    expect(isValidDateString("2026-02-30")).toBe(false)
    expect(isValidDateString("2026-13-01")).toBe(false)
    expect(isValidDateString("2028-02-29")).toBe(true)
  })
})

// ---------------------------------------------------------------- AI routes

const chat = async (body: unknown) => {
  const { POST } = await import("../app/api/chat/route")
  return POST(jsonRequest("/api/chat", body))
}
const okChat = { messages: [{ role: "user", content: "hi" }], financialContext: "ctx" }

describe("540dd77 chat API logged Gemini replies", () => {
  it("540dd77 nothing from the reply is written to the console", async () => {
    // OLD: console.log("Gemini response:", ...)
    const spies = (["log", "info", "warn", "error"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}))
    fetchMock.mockResolvedValue(reply(gemini("PRIVATE-REPLY")))
    await chat(okChat)
    expect(JSON.stringify(spies.map((s) => s.mock.calls))).not.toContain("PRIVATE-REPLY")
  })
})

describe("bc0e433 security: PDF XSS and unbounded/failed AI chat", () => {
  it("bc0e433 user text is HTML-escaped before going into the PDF", () => {
    // OLD: names were interpolated raw into innerHTML
    expect(escapeHtml(`<img src=x onerror="a('1')">&`)).toBe(
      "&lt;img src=x onerror=&quot;a(&#39;1&#39;)&quot;&gt;&amp;"
    )
  })

  it("bc0e433 Gemini error returns 502, not a 200 fallback reply", async () => {
    // OLD: 200 { reply: "ไม่สามารถตอบได้ในขณะนี้" } which the client saved to history
    fetchMock.mockResolvedValue(reply({ error: {} }, 429))
    expect((await chat(okChat)).status).toBe(502)
  })

  it("bc0e433 only the last 10 messages, each <= 4000 chars, and <= 20000 chars context are forwarded", async () => {
    // OLD: whole history and context forwarded untouched
    const messages = Array.from({ length: 30 }, (_, i) => ({ role: "user", content: `${i}-` + "a".repeat(9000) }))
    await chat({ messages, financialContext: "c".repeat(50000) })
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(sent.contents).toHaveLength(10)
    expect(sent.contents[0].parts[0].text.startsWith("20-")).toBe(true)
    expect(sent.contents[0].parts[0].text).toHaveLength(4000)
    expect(sent.system_instruction.parts[0].text.length).toBeLessThan(21000)
  })

  it("bc0e433 malformed chat input is rejected with 400", async () => {
    // OLD: crashed or forwarded to Gemini
    expect((await chat({ messages: [{ role: "system", content: "x" }], financialContext: "" })).status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("bc0e433 parse-transaction rejects text over 1000 chars", async () => {
    // OLD: any length sent to Gemini
    const { POST } = await import("../app/api/parse-transaction/route")
    const res = await POST(jsonRequest("/api/parse-transaction", { text: "a".repeat(1001) }))
    expect(res.status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe("10762a9 AI routes: no timeout, client categories trusted, output unchecked", () => {
  const parse = async (body: unknown) => {
    const { POST } = await import("../app/api/parse-transaction/route")
    return POST(jsonRequest("/api/parse-transaction", body))
  }

  it("10762a9 chat timeout returns 504", async () => {
    // OLD: no abort signal; a TimeoutError became a generic 500
    fetchMock.mockRejectedValue(new DOMException("t", "TimeoutError"))
    expect((await chat(okChat)).status).toBe(504)
    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal)
  })

  it("10762a9 categories come from the server, and the answer must match them", async () => {
    // OLD: client list went into the prompt; any category string and negative amounts were returned
    h.userTables = { categories: [{ name: "กิน", type: "expense" }] }
    fetchMock.mockResolvedValue(reply(gemini('{"name":"a","amount":-60,"type":"expense","category":"INJECTED"}')))
    const res = await parse({ text: "a", mode: "full", categories: [{ name: "INJECTED" }] })
    expect(await res.json()).toMatchObject({ amount: null, category: null })
    const prompt = JSON.parse(fetchMock.mock.calls[0][1].body).system_instruction.parts[0].text
    expect(prompt).toContain("กิน")
    expect(prompt).not.toContain("INJECTED")
  })

  it("10762a9 upstream HTTP error returns 502", async () => {
    // OLD: 500 "no response"
    fetchMock.mockResolvedValue(reply({}, 503))
    expect((await parse({ text: "a" })).status).toBe(502)
  })
})

// ---------------------------------------------------------------- push / proxy / headers

describe("0cc9d90 hardening: key in URL, proxy network call, arbitrary push endpoints", () => {
  it.each([
    ["chat", okChat],
    ["ocr", { imageBase64: "AAAA", mimeType: "image/png" }],
    ["parse-transaction", { text: "a" }],
  ])("0cc9d90 /api/%s sends the Gemini key in a header, never in the URL", async (name, body) => {
    // OLD: ...generateContent?key=<key>
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const { POST } = await import(`../app/api/${name}/route.ts`)
    await POST(jsonRequest(`/api/${name}`, body))
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).not.toContain("key=")
    expect(init.headers["x-goog-api-key"]).toBe("fake-gemini-key")
  })

  it("0cc9d90 proxy decides from the cookie name only; PKCE code-verifier is not a session", async () => {
    // OLD: created a Supabase client and called the network on every page
    const { proxy } = await import("../proxy")
    const run = (cookie: string) => proxy(new NextRequest("http://localhost/", { headers: { cookie } }))
    expect(run("sb-abc-auth-token.0=x").headers.get("location")).toBeNull()
    expect(run("sb-abc-auth-token-code-verifier=x").headers.get("location")).toContain("/login")
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("0cc9d90 only real push services are accepted", () => {
    // OLD: any URL was stored and POSTed to by the server
    for (const bad of [
      "https://evil.example/x", "http://fcm.googleapis.com/x", "https://fcm.googleapis.com.evil.example/x",
      "https://a@fcm.googleapis.com/x", "https://fcm.googleapis.com:8443/x", "nope",
    ]) expect(isAllowedPushEndpoint(bad)).toBe(false)
    expect(isAllowedPushEndpoint("https://web.push.apple.com/abc")).toBe(true)
  })

  it("0cc9d90 test-push route skips a non-push-service endpoint", async () => {
    // OLD: sent to https://evil.example
    h.userTables = { push_subscriptions: [{ endpoint: "https://evil.example/x" }] }
    const { POST } = await import("../app/api/push/test/route")
    const res = await POST(jsonRequest("/api/push/test", {}))
    expect(res.status).toBe(400)
    expect(h.sent).toEqual([])
  })
})

const sub = (user: string, n: number, host = "fcm.googleapis.com") => ({
  user_id: user, endpoint: `https://${host}/${user}/${n}`, p256dh: "p", auth: "a",
})

async function runCron(subs: unknown[], recorded: { user_id: string }[] = []) {
  h.admin = {
    from: (table: string) =>
      query((calls) => {
        const range = calls.find(([m]) => m === "range")?.[1] as [number, number] | undefined
        // only the "already recorded today" check filters with .or()
        const rows =
          table === "push_subscriptions" ? subs : table === "transactions" && calls.some(([m]) => m === "or") ? recorded : []
        return { data: range ? rows.slice(range[0], range[1] + 1) : rows.slice(0, 1000), error: null }
      }),
  }
  vi.stubEnv("CRON_SECRET", "fake-cron")
  const { GET } = await import("../app/api/cron/daily-reminder/route")
  return GET(new NextRequest("http://localhost/api/cron/daily-reminder", { headers: { authorization: "Bearer fake-cron" } }))
}

describe("0cc9d90 cron stopped at Supabase's 1000-row limit", () => {
  it("0cc9d90 a user whose entry is past row 1000 is not reminded", async () => {
    // OLD: only the first 1000 rows read -> u2 was reminded despite having recorded today
    const rows = [...Array.from({ length: 1000 }, () => ({ user_id: "u1" })), { user_id: "u2" }]
    await runCron([sub("u1", 1), sub("u2", 1)], rows)
    expect(h.sent).toEqual([])
  })

  it("0cc9d90 cron does not send to unknown endpoints", async () => {
    // OLD: every stored endpoint was called
    await runCron([sub("u1", 1, "evil.example")])
    expect(h.sent).toEqual([])
  })
})

describe("10762a9 one account could make the cron push to unlimited endpoints", () => {
  it("10762a9 at most 5 pushes per user", async () => {
    // OLD: 12 pushes
    await runCron(Array.from({ length: 12 }, (_, i) => sub("u1", i)))
    expect(h.sent).toHaveLength(5)
  })
})

describe("ebfac24 Sentry leaked amounts, no security headers, off-origin notification click", () => {
  it("ebfac24 ui breadcrumbs are dropped and query strings removed", () => {
    // OLD: aria-label text with amounts and ?select=...&amount=... were sent
    expect(scrubSentryBreadcrumb({ category: "ui.click", data: {} })).toBeNull()
    expect(scrubSentryBreadcrumb({ category: "fetch", data: { url: "https://x/rest?amount=eq.5" } })?.data?.url).toBe("https://x/rest")
  })

  it("ebfac24 every route gets frame/sniff/referrer headers", async () => {
    // OLD: next.config had no headers()
    const config = (await import("../next.config")).default
    const [rule] = await config.headers!()
    expect(rule.source).toBe("/:path*")
    const map = Object.fromEntries(rule.headers.map((x) => [x.key, x.value]))
    expect(map["X-Frame-Options"]).toBe("DENY")
    expect(map["X-Content-Type-Options"]).toBe("nosniff")
    expect(map["Referrer-Policy"]).toBe("strict-origin-when-cross-origin")
  })

  it("ebfac24 notificationclick never opens another origin", async () => {
    // OLD: openWindow("https://evil.example/")
    const handlers: Record<string, (e: unknown) => void> = {}
    const opened: string[] = []
    const self = {
      location: { origin: "https://app.test" },
      addEventListener: (name: string, fn: (e: unknown) => void) => { handlers[name] = fn },
      clients: { matchAll: async () => [], openWindow: async (u: string) => { opened.push(u) } },
    }
    runInNewContext(readFileSync(join(__dirname, "../public/sw.js"), "utf8"), { self, URL })
    let done: Promise<unknown> = Promise.resolve()
    handlers.notificationclick({
      notification: { close() {}, data: { url: "https://evil.example/" } },
      waitUntil: (p: Promise<unknown>) => { done = p },
    })
    await done
    expect(opened).toEqual(["https://app.test/"])
  })
})

// ---------------------------------------------------------------- transaction form / quick add

describe("e34cacb editing to income/other kind kept the old envelope_id", () => {
  const base = { name: "n", amount: 1, date: "2026-03-01", category: "", cycle_id: null, note: null, user_id: "u" }

  it("e34cacb envelope is cleared for income and for non-regular expense", () => {
    // OLD: key omitted -> DB kept envelope_id (check violation / wrong envelope usage)
    expect(buildTxUpdatePayload({ ...base, type: "income", kind: "regular" }).envelope_id).toBeNull()
    expect(buildTxUpdatePayload({ ...base, type: "expense", kind: "saving" }).envelope_id).toBeNull()
    expect("envelope_id" in buildTxUpdatePayload({ ...base, type: "expense", kind: "regular" })).toBe(false)
  })

  it("e34cacb income can never be saved as a bill payment", () => {
    // OLD: kind stayed bill_payment on income
    expect(buildTxUpdatePayload({ ...base, type: "income", kind: "bill_payment" }).kind).toBe("regular")
  })
})

describe("387f67a QuickAdd saved before the preset envelope had loaded", () => {
  it.each(["loading", "error"] as const)("387f67a save is blocked while envelopes are %s", (loadState) => {
    // OLD: saved immediately with no envelope
    const r = resolveEffectiveEnvelopeId({
      selectedId: "e1", presetId: "e1", type: "expense", kind: "regular", loadState, envelopes: [],
    })
    expect(r.blocked).toBe(true)
  })
})

// ---------------------------------------------------------------- paging

const fakePages = (rows: unknown[], shift = 0) => () => ({
  // shift > 0 simulates rows inserted between page reads (offset moves back)
  range: async (from: number, to: number) => ({ data: rows.slice(Math.max(0, from - (from ? shift : 0)), to + 1), error: null }),
})

describe("025c59f totals cut off at 1000 rows", () => {
  it("025c59f every page is read", async () => {
    // OLD: single select -> 1000 rows
    const rows = Array.from({ length: PAGE_SIZE * 2 + 5 }, (_, id) => ({ id }))
    expect((await fetchAllRows(fakePages(rows))).data).toHaveLength(2005)
  })
})

describe("75c26ec row counted twice when data changed between pages", () => {
  it("75c26ec rows repeated across pages are dropped by id", async () => {
    // OLD: 1502 rows, two ids counted twice
    const rows = Array.from({ length: 1500 }, (_, id) => ({ id }))
    const out = await fetchAllRows(fakePages(rows, 2))
    expect(out.data).toHaveLength(1500)
  })
})

// ---------------------------------------------------------------- payday / period

const cycles = [{ start_day: 25 }]

describe("9b579bf carry-over asked before late salary was recorded", () => {
  it("9b579bf after 'not yet', nothing is asked until income exists", () => {
    // OLD: { kind: "carry", action: "ask" }
    const r = getPeriodTransition({
      today: "2026-03-27", prevIncomeDate: "2026-03-25", prevPeriodStart: "2026-02-25",
      opening: { amount: 1000, opening_date: "2026-03-01" }, transactions: [],
      lastPeriodDecided: null, incomePromptDismissed: "2026-03-25", pref: null,
    })
    expect(r).toEqual({ kind: "none" })
  })
})

describe("6319de4 salary arriving early did not start the new period", () => {
  const early = { actual: "2026-03-23", scheduled: "2026-03-25" }

  it("6319de4 confirmed early payday moves both period boundaries", () => {
    // OLD: previous = 2026-02-25, next = 2026-03-25
    const input = { payCycles: cycles, earlyPayday: early }
    expect(getPreviousIncomeDate("2026-03-23", input)?.date).toBe("2026-03-23")
    expect(getNextIncomeDate("2026-03-23", input).date).toBe("2026-04-25")
  })

  it("6319de4 income 1-5 days before payday triggers the question; 6 days does not", () => {
    // OLD: never asked
    const ask = (d: string) => shouldAskEarlyPayday({ incomeDate: d, today: d, payCycles: cycles, answeredFor: null })
    expect(ask("2026-03-20")).toEqual({ scheduled: "2026-03-25" })
    expect(ask("2026-03-19")).toBeNull()
  })

  it("6319de4 reminder reads transactions from the early date for envelope users", () => {
    // OLD: cron ignored earlyPayday -> since 2026-02-25
    const since = reminderTxSince({
      today: "2026-03-24", openingRows: [{ amount: 0, opening_date: "2026-03-24", created_at: "2026-03-24T00:00:00Z" }],
      incomeSources: [], payCycles: cycles, envelopes: [{ id: "e", name: "x", amount: 1 }],
      earlyPayday: early, lastPeriodDecided: "2026-03-23",
    })
    expect(since).toBe("2026-03-23")
  })
})

// ---------------------------------------------------------------- envelope rollover

describe("1430d27 envelopes refilled before the new period really started", () => {
  const noIncome = {
    payday: "2026-03-25", prevPeriodStart: "2026-02-25", transactions: [], lastPeriodDecided: null, today: "2026-03-26",
  }

  it("1430d27 without salary/decision the envelope stays in the old period", () => {
    // OLD: period start = 2026-03-25 by calendar alone (envelope refilled)
    expect(effectiveEnvelopePeriodStart(noIncome)).toBe("2026-02-25")
    expect(
      effectiveEnvelopePeriodStart({ ...noIncome, transactions: [{ date: "2026-03-26", type: "income", amount: 1, kind: "saving" }] })
    ).toBe("2026-02-25") // withdrawing savings is not salary
    expect(
      effectiveEnvelopePeriodStart({ ...noIncome, transactions: [{ date: "2026-03-26", type: "income", amount: 1 }] })
    ).toBe("2026-03-25")
  })

  it("1430d27 envelope view keeps last period's spending until salary arrives", () => {
    // OLD: spent reset to 0 on the 25th
    const view = computeEnvelopeView({
      today: "2026-03-26", openingRows: [{ amount: 1000, opening_date: "2026-03-01", created_at: "2026-03-01T00:00:00Z" }],
      transactions: [{ date: "2026-03-10", type: "expense", amount: 80, envelope_id: "e" }],
      incomeSources: [], payCycles: cycles, targetDate: null,
      envelopes: [{ id: "e", name: "x", amount: 100, sort_order: 1 }],
    })
    expect(view?.statuses[0].spent).toBe(80)
    expect(
      envelopePeriodStarts({
        today: "2026-03-26", incomeSources: [], payCycles: cycles, transactions: [], lastPeriodDecided: null,
        fallbackStart: "x",
      }).start
    ).toBe("2026-02-25")
  })

  it("1430d27 a stored carry-in is rewritten when a back-dated expense changes it", () => {
    // OLD: existing row skipped (ignoreDuplicates) -> stale 100
    const next = { envelope_id: "e", period_start: "2026-03-25", carry_in: 60 }
    expect(reconcileCarryIns(new Map([["e", 100]]), [next])).toEqual([next])
    expect(reconcileCarryIns(new Map([["e", 60]]), [next])).toEqual([])
  })

  it("1430d27 switching carry-over on mid-period does not carry last period retroactively", () => {
    // OLD: carried 100 from the previous period
    const rows = computeCarryIns({
      envelopes: [{ id: "e", amount: 100, carry_over: true, created_at: "2026-01-01T00:00:00Z", carry_over_since: "2026-03-26" }],
      prevStart: "2026-02-25", periodStart: "2026-03-25", prevCarryIns: new Map(), transactions: [],
    })
    expect(rows).toEqual([])
  })

  it("1430d27 reminder includes the carried-in envelope money", () => {
    // OLD: cron ignored carry rows -> reserved 100 instead of 150
    const s = computeReminderSpendable({
      today: "2026-03-26", openingRows: [{ amount: 1000, opening_date: "2026-03-01", created_at: "2026-03-01T00:00:00Z" }],
      transactions: [{ date: "2026-03-25", type: "income", amount: 1 }],
      incomeSources: [], payCycles: cycles, targetDate: null,
      envelopes: [{ id: "e", name: "x", amount: 100, carry_over: true }],
      carryIns: [{ envelope_id: "e", period_start: "2026-03-25", carry_in: 50 }],
    })
    expect(s?.envelopeReserved).toBe(150)
  })
})

describe("4df10d7 envelope leftovers carried although the period ended negative", () => {
  it("4df10d7 carry_in is forced to 0 (overwriting any earlier positive row)", () => {
    // OLD: carry_in 100
    const rows = computeCarryIns({
      envelopes: [{ id: "e", amount: 100, carry_over: true, created_at: "2026-01-01T00:00:00Z" }],
      prevStart: "2026-02-25", periodStart: "2026-03-25", prevCarryIns: new Map(), transactions: [], prevPeriodNegative: true,
    })
    expect(rows).toEqual([{ envelope_id: "e", period_start: "2026-03-25", carry_in: 0 }])
  })
})
