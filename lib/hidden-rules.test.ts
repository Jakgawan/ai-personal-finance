// กฎที่ซ่อนอยู่ในโค้ด (H1-H12) และ regression ของ escapeHtml (B1)
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const rec = vi.hoisted(() => ({
  items: [] as Record<string, unknown>[],
  inserted: [] as { table: string; row: Record<string, unknown> }[],
  updates: 0,
}))

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    from: (table: string) => {
      let op = ""
      const c: Record<string, unknown> = {}
      c.select = () => {
        if (!op) op = "select"
        return c
      }
      c.update = () => {
        op = "update"
        rec.updates++
        return c
      }
      c.eq = () => c
      c.lte = () => c
      c.insert = (row: Record<string, unknown>) => {
        rec.inserted.push({ table, row })
        return Promise.resolve({ error: null })
      }
      c.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
        Promise.resolve(op === "select" ? { data: rec.items, error: null } : { data: [{ id: "x" }], error: null }).then(res, rej)
      return c
    },
  },
}))
vi.mock("@/app/components/Toast", () => ({ showToast: vi.fn() }))

import { calcSpendable, getCurrentPeriod, type Tx } from "./spendable"
import { getPeriodTransition } from "./period-transition"
import { pickInsight, formatAmount, formatMoney, type DailyBudget, type BudgetTransaction } from "./daily-budget"
import { getPreviousIncomeDate, getNextIncomeDate } from "./income-schedule"
import { firstNextDate, processDueRecurring } from "./recurring"
import { normalizeOcrFields } from "./ocr-parse"
import { summarizeExpenseByCategory, summarizePeriod, pickRecent, buildFinancialContext, type RecentTx } from "./period-summary"
import { escapeHtml } from "./html-escape"

const TODAY = "2026-12-11"
const opening = { amount: 1000, opening_date: "2026-12-01" }

describe("H1 ยอด |x| < 0.5 นับเป็นศูนย์", () => {
  // โค้ดเก่า (ไม่ปัด) จะให้ opening 0.3 เป็น state ok เพราะ 0.3 > 0
  it("spendable: เงินต้นวัน 0.3 -> negative, 0.6 -> ok", () => {
    const o = (amount: number) => ({ amount, opening_date: TODAY })
    expect(calcSpendable({ today: TODAY, opening: o(0.3), transactions: [], nextIncomeDate: "2026-12-21" }).state).toBe("negative")
    expect(calcSpendable({ today: TODAY, opening: o(0.6), transactions: [], nextIncomeDate: "2026-12-21" }).state).toBe("ok")
  })
  it("spendable: คงเหลือ -0.4 ไม่ใช่ negative (ok), -0.6 เป็น negative", () => {
    const o = { amount: 100, opening_date: TODAY }
    const mk = (amt: number) => calcSpendable({ today: TODAY, opening: o, transactions: [{ date: TODAY, type: "expense", amount: amt }], nextIncomeDate: "2026-12-12" })
    expect(mk(100.4).state).toBe("ok")
    const neg = mk(100.6)
    expect(neg.state).toBe("negative")
    expect(neg.overBy).toBeCloseTo(0.6)
  })
  const base = {
    today: TODAY,
    prevIncomeDate: "2026-12-10",
    prevPeriodStart: null,
    opening: { amount: 100, opening_date: "2026-12-01" },
    lastPeriodDecided: null,
    incomePromptDismissed: null,
    pref: null,
  }
  const pay: Tx = { date: "2026-12-10", type: "income", amount: 5000 }
  it("carry-over: เหลือ 0.3 และ -0.3 -> leftover 0 action zero", () => {
    for (const spend of [99.7, 100.3]) {
      const r = getPeriodTransition({ ...base, transactions: [{ date: "2026-12-05", type: "expense", amount: spend }, pay] })
      expect(r).toMatchObject({ kind: "carry", leftover: 0, action: "zero" })
    }
  })
  it("carry-over: เหลือ 0.6 -> ask, -0.6 -> negative", () => {
    const a = getPeriodTransition({ ...base, transactions: [{ date: "2026-12-05", type: "expense", amount: 99.4 }, pay] })
    expect(a).toMatchObject({ kind: "carry", action: "ask" })
    const b = getPeriodTransition({ ...base, transactions: [{ date: "2026-12-05", type: "expense", amount: 100.6 }, pay] })
    expect(b).toMatchObject({ kind: "carry", action: "negative" })
  })
})

describe("H2 วันที่เหลืออย่างน้อย 1", () => {
  // โค้ดเก่าที่ไม่มี Math.max จะได้ 0 / ติดลบ -> todayBudget = Infinity/NaN
  it.each(["2026-12-11", "2026-12-01"])("nextIncomeDate=%s (<= วันนี้) -> days 1, ตัวเลข finite, tomorrowBudget null", next => {
    const r = calcSpendable({ today: TODAY, opening, transactions: [], nextIncomeDate: next })
    expect(r.daysLeftInclToday).toBe(1)
    expect(Number.isFinite(r.todayBudget)).toBe(true)
    expect(r.todayBudget).toBe(1000)
    expect(r.tomorrowBudget).toBeNull()
  })
  it("getCurrentPeriod ก็ขั้นต่ำ 1", () => {
    expect(getCurrentPeriod(TODAY, null, "2026-12-05", opening.opening_date).daysLeftInclToday).toBe(1)
  })
})

describe("H3 รายการวันอนาคตไม่นับ", () => {
  it("รายรับ/รายจ่ายหลังวันนี้ ไม่เปลี่ยนผล", () => {
    const past: Tx = { date: "2026-12-05", type: "expense", amount: 100 }
    const clean = calcSpendable({ today: TODAY, opening, transactions: [past], nextIncomeDate: "2026-12-21" })
    const withFuture = calcSpendable({
      today: TODAY,
      opening,
      transactions: [past, { date: "2026-12-12", type: "income", amount: 5000 }, { date: "2026-12-15", type: "expense", amount: 300 }],
      nextIncomeDate: "2026-12-21",
    })
    expect(withFuture).toEqual(clean)
    expect(withFuture.startOfTodayBalance).toBe(900)
    expect(withFuture.incomeToToday).toBe(0)
  })
})

describe("H4 insight หมวดใช้เพิ่ม", () => {
  const budget = {} as DailyBudget
  // วันนี้ 2026-12-11: สัปดาห์นี้ 12-05..12-11, สัปดาห์ก่อน 11-28..12-04
  const mk = (a: number, b: number, extra: BudgetTransaction[] = []): BudgetTransaction[] => [
    { date: "2026-12-11", type: "expense", amount: a, category: "กาแฟ" },
    { date: "2026-12-01", type: "expense", amount: b, category: "กาแฟ" },
    ...extra,
  ]
  // ทุกกรณีมีรายการวันนี้ -> ถ้าไม่ยิงจะได้ null (ไม่ตกไป fallback "ยังไม่ได้บันทึก")
  it("ยิงเมื่อเพิ่ม >= 100 และ >= 20%", () => {
    const r = pickInsight(mk(200, 100), budget, TODAY)
    expect(r?.parts.some(p => p.text === "กาแฟ")).toBe(true)
  })
  it("เพิ่ม 99 บาท (แม้เกิน 20%) ไม่ยิง", () => {
    expect(pickInsight(mk(199, 100), budget, TODAY)).toBeNull()
  })
  it("เพิ่ม 150 บาทแต่ไม่ถึง 20% (1000 vs 850) ไม่ยิง", () => {
    expect(pickInsight(mk(1000, 850), budget, TODAY)).toBeNull()
  })
  it("ขอบ 20% พอดี (1200 vs 1000) ยิง, 1199 ไม่ยิง", () => {
    expect(pickInsight(mk(1200, 1000), budget, TODAY)?.parts.length).toBeGreaterThan(1)
    expect(pickInsight(mk(1199, 1000), budget, TODAY)).toBeNull()
  })
  it("เก็บเงิน/ลงทุนไม่นับเป็นการใช้จ่ายหมวด", () => {
    const t: BudgetTransaction[] = [
      { date: "2026-12-11", type: "expense", amount: 5000, category: "ออม", kind: "saving" },
    ]
    expect(pickInsight(t, budget, TODAY)).toBeNull()
  })
})

describe("H5 วันเงินเข้าครั้งก่อน", () => {
  it("ไม่เกิน 3 เดือนย้อนหลัง สำหรับทุกวันที่ 1-31 และวันนี้หลายแบบ", () => {
    for (const today of ["2026-03-01", "2026-03-31", "2026-12-11", "2027-01-01", "2024-03-01"]) {
      for (let d = 1; d <= 31; d++) {
        const r = getPreviousIncomeDate(today, { incomeSources: [{ schedule_type: "monthly_days", monthly_days: [d] }] })
        expect(r).not.toBeNull()
        expect((r as { date: string }).date <= today).toBe(true)
        const ageDays = (Date.parse(today) - Date.parse((r as { date: string }).date)) / 86400000
        expect(ageDays).toBeLessThanOrEqual(92)
      }
    }
  })
  it("วัน 31 ในเดือนที่สั้นกว่า clamp แล้วย้อนข้ามปี/เดือนถูก", () => {
    expect(getPreviousIncomeDate("2026-03-01", { incomeSources: [{ schedule_type: "monthly_days", monthly_days: [31] }] })?.date).toBe("2026-02-28")
    expect(getPreviousIncomeDate("2027-01-02", { incomeSources: [{ schedule_type: "monthly_days", monthly_days: [20] }] })?.date).toBe("2026-12-20")
  })
  it("target_date อย่างเดียวไม่ให้วันเงินเข้าครั้งก่อน -> null", () => {
    const withTarget = { targetDate: "2026-12-05" } as unknown as Parameters<typeof getPreviousIncomeDate>[1]
    expect(getPreviousIncomeDate(TODAY, withTarget)).toBeNull()
    expect(getPreviousIncomeDate(TODAY, {})).toBeNull()
  })
  it("วันที่ใช้ไม่ได้ (0, 32) -> null", () => {
    expect(getPreviousIncomeDate(TODAY, { incomeSources: [{ schedule_type: "monthly_days", monthly_days: [0, 32] }] })).toBeNull()
  })
})

describe("H6 ลำดับความสำคัญวันเงินเข้าครั้งถัดไป", () => {
  const src = [{ schedule_type: "monthly_days", monthly_days: [20] }]
  const cyc = [{ start_day: 15 }]
  it("income_sources ชนะ pay_cycles และ target_date", () => {
    expect(getNextIncomeDate(TODAY, { incomeSources: src, payCycles: cyc, targetDate: "2026-12-13" })).toEqual({ date: "2026-12-20", source: "income_sources" })
  })
  it("ไม่มี sources (หรือชนิดไม่ใช่ monthly_days / วันว่าง) -> pay_cycles", () => {
    const other = [{ schedule_type: "weekly", monthly_days: [20] }, { schedule_type: "monthly_days", monthly_days: [] }]
    expect(getNextIncomeDate(TODAY, { incomeSources: other, payCycles: cyc, targetDate: "2026-12-13" })).toEqual({ date: "2026-12-15", source: "pay_cycles" })
  })
  it("ไม่มีทั้งคู่ -> target_date (ถ้าอนาคต)", () => {
    expect(getNextIncomeDate(TODAY, { targetDate: "2026-12-25" })).toEqual({ date: "2026-12-25", source: "target_date" })
  })
  it("target_date ในอดีตหรือเท่าวันนี้ ถูกละเลย -> วันที่ 1 เดือนหน้า", () => {
    expect(getNextIncomeDate(TODAY, { targetDate: "2026-12-01" })).toEqual({ date: "2027-01-01", source: "month_end" })
    expect(getNextIncomeDate(TODAY, { targetDate: TODAY })).toEqual({ date: "2027-01-01", source: "month_end" })
    expect(getNextIncomeDate("2026-06-30", {})).toEqual({ date: "2026-07-01", source: "month_end" })
  })
  it("target_date รูปแบบผิด/วันไม่มีจริง ถูกละเลย", () => {
    expect(getNextIncomeDate(TODAY, { targetDate: "2026-02-30" }).source).toBe("month_end")
  })
})

describe("H7 รอบที่ไม่มีวันเงินเดือนเริ่มวันที่ 1 ของเดือน", () => {
  it("prevIncome null -> วันที่ 1 ของเดือนวันนี้", () => {
    const p = getCurrentPeriod(TODAY, null, "2027-01-01", opening.opening_date)
    expect(p.start).toBe("2026-12-01")
    expect(p.end).toBe("2026-12-31")
  })
  it("มี prevIncome -> ใช้ค่านั้น (ไม่ถูกบีบด้วย opening_date)", () => {
    expect(getCurrentPeriod(TODAY, "2026-11-25", "2026-12-25", "2026-12-05").start).toBe("2026-11-25")
  })
})

describe("H8 ขึ้นรอบใหม่", () => {
  const base = {
    today: TODAY,
    prevIncomeDate: "2026-12-10",
    prevPeriodStart: null,
    opening: { amount: 500, opening_date: "2026-12-01" },
    transactions: [] as Tx[],
    lastPeriodDecided: null,
    incomePromptDismissed: null,
    pref: null,
  }
  it("payday <= opening_date -> none (เท่ากันและหลัง)", () => {
    expect(getPeriodTransition({ ...base, opening: { amount: 500, opening_date: "2026-12-10" } })).toEqual({ kind: "none" })
    expect(getPeriodTransition({ ...base, opening: { amount: 500, opening_date: "2026-12-11" } })).toEqual({ kind: "none" })
  })
  it("payday > opening_date และไม่มีรายรับ -> income-check", () => {
    expect(getPeriodTransition(base)).toEqual({ kind: "income-check", payday: "2026-12-10" })
  })
  it.each(["saving", "investment"])("ถอน %s (income) ไม่นับเป็นเงินเข้า -> ยังถามว่าเงินเข้าไหม", kind => {
    const r = getPeriodTransition({ ...base, transactions: [{ date: "2026-12-10", type: "income", kind, amount: 1000 }] })
    expect(r.kind).toBe("income-check")
  })
  it("รายรับปกติวันเดียวกัน -> เข้าขั้นยกยอด", () => {
    const r = getPeriodTransition({ ...base, transactions: [{ date: "2026-12-10", type: "income", amount: 1000 }] })
    expect(r).toMatchObject({ kind: "carry", leftover: 500, action: "ask" })
  })
  it("รายรับก่อนวันตั้งยอด ไม่นับ", () => {
    const r = getPeriodTransition({ ...base, opening: { amount: 500, opening_date: "2026-12-09" }, transactions: [{ date: "2026-12-08", type: "income", amount: 1000 }] })
    expect(r.kind).toBe("income-check")
  })
})

describe("H9 recurring", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date(2026, 11, 11, 12, 0, 0))
    rec.items = []
    rec.inserted = []
    rec.updates = 0
  })
  afterEach(() => vi.useRealTimers())

  // โค้ดเก่าที่ไม่มีเพดานจะสร้างครบ ~50 งวด
  it("สร้างสูงสุด 24 งวดต่อรายการต่อรอบ (weekly ค้าง ~50 งวด)", async () => {
    rec.items = [{ id: "r1", name: "ค่าเช่า", amount: 10, type: "expense", category: "x", cycle: "weekly", start_date: "2026-01-01", next_date: "2026-01-01", business_id: null }]
    const r = await processDueRecurring()
    expect(r.created).toHaveLength(24)
    expect(rec.inserted).toHaveLength(24)
    expect(r.created[0].date).toBe("2026-01-01")
    expect(r.created[23].date).toBe("2026-06-11")
    expect(r.errors).toBe(0)
  })
  it("เพดาน 24 ต่อรายการ (2 รายการ -> 48)", async () => {
    const mk = (id: string) => ({ id, name: id, amount: 1, type: "expense", category: null, cycle: "monthly", start_date: "2020-01-05", next_date: "2020-01-05", business_id: null })
    rec.items = [mk("a"), mk("b")]
    const r = await processDueRecurring()
    expect(r.created).toHaveLength(48)
    expect(r.created[0].date).toBe("2020-01-05")
    expect(r.created[23].date).toBe("2021-12-05")
  })
  it("งวดค้างน้อยกว่าเพดานสร้างครบ (monthly 3 งวด) และหยุดที่ <= วันนี้", async () => {
    rec.items = [{ id: "r", name: "n", amount: 1, type: "expense", category: null, cycle: "monthly", start_date: "2026-10-11", next_date: "2026-10-11", business_id: null }]
    const r = await processDueRecurring()
    expect(r.created.map(c => c.date)).toEqual(["2026-10-11", "2026-11-11", "2026-12-11"])
  })
  it("firstNextDate หยุดหลัง 1000 รอบ (ไม่วนไม่จบ)", () => {
    // weekly จาก 1900-01-01 + 1000 สัปดาห์ = 7000 วัน ยังไม่ถึงวันนี้ -> คืนค่าที่ยังเป็นอดีต
    const expected = new Date(Date.UTC(1900, 0, 1) + 7000 * 86400000).toISOString().slice(0, 10)
    const r = firstNextDate("1900-01-01", "weekly")
    expect(r).toBe(expected)
    expect(r < "2026-12-11").toBe(true)
  })
  it("firstNextDate ปกติ: คืนงวดแรกหลังวันนี้", () => {
    expect(firstNextDate("2026-12-01", "monthly")).toBe("2027-01-01")
    expect(firstNextDate("2026-12-11", "weekly")).toBe("2026-12-18")
  })
})

describe("H10 OCR normalize", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date(2026, 11, 11, 12, 0, 0))
  })
  afterEach(() => vi.useRealTimers())
  it("name/category ถูก trim แล้วตัดไม่เกิน 100", () => {
    const r = normalizeOcrFields({ name: "   " + "ก".repeat(150), category: "ข".repeat(300) + "  ", amount: 1, type: "expense" })
    expect(r.name).toBe("ก".repeat(100))
    expect(r.category).toBe("ข".repeat(100))
    expect(normalizeOcrFields({ name: "  ร้าน  " }).name).toBe("ร้าน")
  })
  it("ปี <= ปีนี้+1 ผ่าน, เกิน -> null (กัน พ.ศ.)", () => {
    expect(normalizeOcrFields({ date: "2027-12-31" }).date).toBe("2027-12-31")
    expect(normalizeOcrFields({ date: "2028-01-01" }).date).toBeNull()
    expect(normalizeOcrFields({ date: "2569-11-07" }).date).toBeNull()
    expect(normalizeOcrFields({ date: "2026-12-11" }).date).toBe("2026-12-11")
  })
})

describe("H11 บริบท AI", () => {
  const period = { start: "2026-12-01", end: "2026-12-31" }
  it("สรุปหมวด: top 10 เรียงมากไปน้อย, ไม่รวมวันอนาคต", () => {
    const txs = Array.from({ length: 12 }, (_, i) => ({ date: "2026-12-05", type: "expense", amount: (i + 1) * 10, category: `c${i + 1}` }))
    txs.push({ date: "2026-12-20", type: "expense", amount: 99999, category: "future" })
    const r = summarizeExpenseByCategory(txs, period, TODAY)
    expect(r).toHaveLength(10)
    expect(r[0]).toEqual({ category: "c12", amount: 120 })
    expect(r[9].category).toBe("c3")
    expect(r.some(x => x.category === "future")).toBe(false)
  })
  it("summarizePeriod ไม่รวมวันอนาคต", () => {
    const r = summarizePeriod(
      [
        { date: "2026-12-05", type: "income", amount: 100 },
        { date: "2026-12-12", type: "income", amount: 9999 },
        { date: "2026-12-12", type: "expense", amount: 9999 },
      ],
      period,
      TODAY
    )
    expect(r).toEqual({ income: 100, expense: 0 })
  })
  it("pickRecent: ตัดวันอนาคต, ใหม่สุดก่อน, ตาม limit", () => {
    const txs = [
      { date: "2026-12-12", type: "expense", amount: 1 },
      { date: "2026-12-01", type: "expense", amount: 2 },
      { date: "2026-12-11", type: "expense", amount: 3 },
    ]
    expect(pickRecent(txs, TODAY, 2).map(t => t.amount)).toEqual([3, 2])
  })
  it("buildFinancialContext ใส่ได้ไม่เกิน 20 รายการล่าสุด", () => {
    const recent: RecentTx[] = Array.from({ length: 25 }, (_, i) => ({ date: "2026-12-05", name: `item${i}`, type: "expense", amount: 5 }))
    const out = buildFinancialContext({ period, income: 0, expense: 0, balanceNow: 0, daysLeftInclToday: 1, totalAssets: 0, totalLiabilities: 0, recent })
    expect(out.split("\n").filter(l => l.startsWith("2026-12-05 item"))).toHaveLength(20)
    expect(out).toContain("item19")
    expect(out).not.toContain("item20")
  })
})

describe("H12 รูปแบบเงิน", () => {
  it("formatAmount: จำนวนเต็มไม่มีทศนิยม, มีเศษ 2 ตำแหน่ง", () => {
    expect(formatAmount(12)).toBe("12")
    expect(formatAmount(12.5)).toBe("12.50")
    expect(formatAmount(12.349)).toBe("12.35")
    expect(formatAmount(12.001)).toBe("12")
  })
  it("formatAmount: -0 / ค่าเล็กจนปัดเป็น 0 / NaN / Infinity -> '0'", () => {
    expect(formatAmount(-0)).toBe("0")
    expect(formatAmount(-0.001)).toBe("0")
    expect(formatAmount(NaN)).toBe("0")
    expect(formatAmount(Infinity)).toBe("0")
  })
  it("formatMoney: ปัดเป็นจำนวนเต็ม", () => {
    expect(formatMoney(12.6)).toBe("13")
    expect(formatMoney(12.4)).toBe("12")
  })
  // เคยเป็นบั๊ก (formatMoney(-0.4) = "-0", NaN = "NaN") — แก้แล้ว
  it("formatMoney: -0 และ NaN -> '0' (ตามกฎ)", () => {
    expect(formatMoney(-0.4)).toBe("0")
    expect(formatMoney(NaN)).toBe("0")
  })
  it("buildFinancialContext แสดงติดลบเป็น -฿X และบวกเป็น ฿X", () => {
    const out = buildFinancialContext({
      period: { start: "2026-12-01", end: "2026-12-31" },
      income: 1000,
      expense: 50.5,
      balanceNow: -250.5,
      daysLeftInclToday: 3,
      totalAssets: 100,
      totalLiabilities: 300,
      recent: [{ date: "2026-12-05", name: "ข้าว", type: "expense", amount: 60 }],
    })
    expect(out).toContain("เงินคงเหลือตอนนี้: -฿250.50")
    expect(out).toContain("ความมั่งคั่งสุทธิ: -฿200")
    expect(out).toContain("รายจ่ายรอบนี้ (รวมจ่ายบิล): ฿50.50")
    expect(out).toContain("รายรับรอบนี้: ฿1,000")
    expect(out).toContain("-฿60")
    expect(out).not.toContain("฿-")
  })
  it("balanceNow null -> ข้อความยังไม่ได้ตั้งยอด ไม่ใช่ ฿0", () => {
    const out = buildFinancialContext({ period: { start: "a", end: "b" }, income: 0, expense: 0, balanceNow: null, daysLeftInclToday: 1, totalAssets: 0, totalLiabilities: 0, recent: [] })
    expect(out).toContain("ยังไม่ได้ตั้งยอดเงิน")
    expect(out).toContain("(ยังไม่มีรายการ)")
  })
})

describe("B1 escapeHtml", () => {
  // โค้ดเก่า (ไม่ escape) ใส่ชื่อรายการลง HTML ของ PDF ตรงๆ -> XSS
  it("escape ครบ 5 ตัว", () => {
    expect(escapeHtml(`& < > " '`)).toBe("&amp; &lt; &gt; &quot; &#39;")
  })
  it("& ก่อนเสมอ ไม่ escape ซ้ำ", () => {
    expect(escapeHtml("<")).toBe("&lt;")
    expect(escapeHtml("&lt;")).toBe("&amp;lt;")
    expect(escapeHtml(`"`)).toBe("&quot;")
  })
  it("null/undefined -> '' และตัวเลขแปลงเป็นข้อความ", () => {
    expect(escapeHtml(null)).toBe("")
    expect(escapeHtml(undefined)).toBe("")
    expect(escapeHtml(0)).toBe("0")
    expect(escapeHtml(12.5)).toBe("12.5")
    expect(escapeHtml("")).toBe("")
  })
  it("payload <img onerror> ไม่เหลือ '<' หรือ '>'", () => {
    const out = escapeHtml(`<img src=x onerror="alert(1)">`)
    expect(out).not.toContain("<")
    expect(out).not.toContain(">")
    expect(out).not.toContain('"')
  })
})
