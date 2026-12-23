// เงินเดือนออกเร็ว (ผู้ใช้ยืนยันเอง) / ตรงวัน / ช้า — เขียนจากสเปก (รอบเงินเดือนวันที่ 20)
import { describe, it, expect } from "vitest"
import { getPeriodTransition } from "./period-transition"
import { calcSpendable, dayDiff, type Tx, type Opening } from "./spendable"
import {
  addDays,
  earlyPaydayFromProfile,
  getNextIncomeDate,
  getPreviousIncomeDate,
  shouldAskEarlyPayday,
  type EarlyPayday,
} from "./income-schedule"

const incomeSources = [{ schedule_type: "monthly_days", monthly_days: [20] }]
const PAYDAY = "2026-12-20"
const NEXT = "2027-01-20"
const SALARY = 30000
const opening: Opening = { amount: 30000, opening_date: "2026-11-20" }

// รายจ่าย 900/วัน 20 พ.ย. - 17 ธ.ค. (28 วัน = 25200) เหลือ 4800
const expenses: Tx[] = Array.from({ length: 28 }, (_, i) => ({
  date: addDays("2026-11-20", i),
  type: "expense",
  amount: 900,
}))
const spentBefore = (date: string) => 900 * Math.min(28, dayDiff(date, "2026-11-20"))
const income = (date: string, amount = SALARY): Tx => ({ date, type: "income", amount })

const prevOf = (today: string, earlyPayday: EarlyPayday | null = null) =>
  getPreviousIncomeDate(today, { incomeSources, earlyPayday })?.date ?? null
const nextOf = (today: string, earlyPayday: EarlyPayday | null = null) =>
  getNextIncomeDate(today, { incomeSources, earlyPayday }).date

// ต่อสายแบบเดียวกับผู้เรียกจริง: หาวันเงินเข้าล่าสุดและก่อนหน้า แล้วส่งให้ transition
function transition(
  today: string,
  transactions: Tx[],
  earlyPayday: EarlyPayday | null = null,
  dismissed: string | null = null
) {
  const payday = prevOf(today, earlyPayday)!
  return getPeriodTransition({
    today,
    prevIncomeDate: payday,
    prevPeriodStart: prevOf(addDays(payday, -1), earlyPayday),
    opening,
    transactions,
    lastPeriodDecided: null,
    incomePromptDismissed: dismissed,
    pref: null,
  })
}

function spend(today: string, transactions: Tx[], earlyPayday: EarlyPayday | null = null, o: Opening = opening) {
  return calcSpendable({ today, opening: o, transactions, nextIncomeDate: nextOf(today, earlyPayday) })
}

const carry = (payday: string, leftover: number) => ({
  kind: "carry",
  payday,
  leftover,
  prevStart: "2026-11-20",
  prevEnd: addDays(payday, -1),
  action: "ask",
})

describe("shouldAskEarlyPayday ขอบเขต", () => {
  const ask = (incomeDate: string, today = incomeDate, answeredFor: string | null = null) =>
    shouldAskEarlyPayday({ incomeDate, today, incomeSources, answeredFor })

  it.each([1, 5])("ก่อน %i วัน -> ถาม โดยคืนวันที่ตั้งไว้", (days) => {
    expect(ask(addDays(PAYDAY, -days))).toEqual({ scheduled: PAYDAY })
  })
  it("ตรงวัน (0 วัน) และก่อน 6 วัน -> ไม่ถาม", () => {
    expect(ask(PAYDAY)).toBeNull()
    expect(ask(addDays(PAYDAY, -6))).toBeNull()
  })
  it("รายรับลงวันที่ล่วงหน้า -> ไม่ถาม", () => {
    expect(ask("2026-12-18", "2026-12-17")).toBeNull()
  })
  it("บันทึกย้อนหลังตอนที่ today >= scheduled -> ไม่ถาม แต่ก่อนหนึ่งวันยังถาม", () => {
    expect(ask("2026-12-18", "2026-12-19")).toEqual({ scheduled: PAYDAY })
    expect(ask("2026-12-18", PAYDAY)).toBeNull()
    expect(ask("2026-12-18", "2026-12-21")).toBeNull()
  })
  // answeredFor = วันที่ของรายรับที่เคยตอบไปแล้ว
  it("เคยตอบรายรับวันเดียวกันแล้ว -> ไม่ถาม; คำตอบของรอบก่อนไม่กันรอบนี้", () => {
    expect(ask("2026-12-18", "2026-12-18", "2026-12-18")).toBeNull()
    expect(ask("2026-12-18", "2026-12-18", "2026-11-18")).toEqual({ scheduled: PAYDAY })
  })
  it("ตอบของวันที่ 16 ไม่กันเงินเดือนวันที่ 18", () => {
    expect(ask("2026-12-18", "2026-12-18", "2026-12-16")).toEqual({ scheduled: PAYDAY })
  })
  it("ตอบของวันที่ 18 แล้ว รายการย้อนหลังวันที่ 17 ไม่ถามซ้ำ", () => {
    expect(ask("2026-12-17", "2026-12-18", "2026-12-18")).toBeNull()
  })
  it("appliedFor ตรงกับ scheduled -> ไม่ถาม; ของรอบก่อนยังถาม", () => {
    const applied = (appliedFor: string) =>
      shouldAskEarlyPayday({ incomeDate: "2026-12-18", today: "2026-12-18", incomeSources, answeredFor: null, appliedFor })
    expect(applied(PAYDAY)).toBeNull()
    expect(applied("2026-11-20")).toEqual({ scheduled: PAYDAY })
  })
  it("ไม่มีรายได้ประจำ (เหลือแค่สิ้นเดือน) -> ไม่ถาม", () => {
    expect(shouldAskEarlyPayday({ incomeDate: "2026-12-29", today: "2026-12-29", answeredFor: null })).toBeNull()
  })
  it("ใช้ pay_cycles ก็ถาม และข้ามปีได้", () => {
    expect(
      shouldAskEarlyPayday({ incomeDate: "2026-12-28", today: "2026-12-28", payCycles: [{ start_day: 1 }], answeredFor: null })
    ).toEqual({ scheduled: "2027-01-01" })
  })
})

describe.each([1, 2, 3, 4, 5])("เงินเดือนออกก่อน %i วัน และตอบ 'ใช่'", (days) => {
  const actual = addDays(PAYDAY, -days)
  const early: EarlyPayday = { actual, scheduled: PAYDAY }
  const txs = [...expenses, income(actual)]

  it.each([0, 1])("วันเงินเข้าจริง +%i: ช่วงรอบและงบต่อวันไม่พอง", (offset) => {
    const today = addDays(actual, offset)
    expect(prevOf(today, early)).toBe(actual)
    expect(nextOf(today, early)).toBe(NEXT)

    const s = spend(today, txs, early)
    const startOfToday = 30000 + SALARY - spentBefore(today)
    expect(s.state).not.toBe("negative")
    expect(s.todayBudget).toBeCloseTo(startOfToday / dayDiff(NEXT, today), 6)
    expect(s.todayBudget).toBeGreaterThan(0)
    expect(s.todayBudget).toBeLessThan(2000)
  })

  it.each([0, 1])("วันเงินเข้าจริง +%i: carry โดย leftover ตัดก่อนวันเงินเข้าจริง", (offset) => {
    expect(transition(addDays(actual, offset), txs, early)).toEqual(carry(actual, 30000 - spentBefore(actual)))
  })

  it("20 ธ.ค. ไม่ถามว่าเงินเข้าหรือยัง และยังใช้วันเงินเข้าจริง", () => {
    expect(prevOf(PAYDAY, early)).toBe(actual)
    expect(nextOf(PAYDAY, early)).toBe(NEXT)
    expect(transition(PAYDAY, txs, early)).toEqual(carry(actual, 30000 - spentBefore(actual)))
  })

  it("reset (ยอด 0 ที่วันเงินเข้าจริง) เงินเดือนไม่หาย", () => {
    const s = spend(PAYDAY, txs, early, { amount: 0, opening_date: actual })
    const expenseFromActual = 25200 - spentBefore(actual)
    expect(s.state).toBe("ok")
    expect(s.todayBudget).toBeGreaterThan(0)
    expect(s.todayBudget).toBeCloseTo((SALARY - expenseFromActual) / 31, 6)
  })
})

describe("คู่วันที่ earlyPayday", () => {
  const early: EarlyPayday = { actual: "2026-12-18", scheduled: PAYDAY }

  it("ก่อนถึง actual ยังเป็นรอบเดิม", () => {
    expect(prevOf("2026-12-17", early)).toBe("2026-11-20")
    expect(nextOf("2026-12-17", early)).toBe(PAYDAY)
  })
  it("หลัง scheduled จนถึงก่อนวันเงินเข้ารอบถัดไป ยังใช้ actual", () => {
    expect(prevOf("2026-12-25", early)).toBe("2026-12-18")
    expect(prevOf("2027-01-19", early)).toBe("2026-12-18")
    expect(nextOf("2026-12-25", early)).toBe(NEXT)
  })
  it("ตั้งแต่วันเงินเข้ารอบถัดไป คู่เก่าถูกเมิน", () => {
    expect(prevOf(NEXT, early)).toBe(NEXT)
    expect(prevOf("2027-01-25", early)).toBe(NEXT)
    expect(nextOf("2027-01-25", early)).toBe("2027-02-20")
  })
  it.each([
    ["ต่าง 0 วัน", PAYDAY, PAYDAY],
    ["ต่าง 6 วัน", "2026-12-14", PAYDAY],
    ["actual หลัง scheduled", "2026-12-21", PAYDAY],
    ["actual ไม่ใช่วันที่จริง", "2026-12-32", "2027-01-03"],
    ["รูปแบบผิด", "18/12/2026", PAYDAY],
  ])("คู่ไม่ถูกต้อง (%s) ถูกเมิน", (_name, actual, scheduled) => {
    for (const today of ["2026-12-19", "2026-12-22"]) {
      expect(prevOf(today, { actual, scheduled })).toBe(prevOf(today))
      expect(nextOf(today, { actual, scheduled })).toBe(nextOf(today))
    }
  })
  it("ไม่มีตารางรายได้แล้ว แม้ยังมีคู่วันที่ -> วันเงินเข้าครั้งก่อนเป็น null", () => {
    for (const today of ["2026-12-19", "2027-06-01"]) {
      expect(getPreviousIncomeDate(today, { incomeSources: [], payCycles: [], earlyPayday: early })).toBeNull()
    }
  })
  it("earlyPaydayFromProfile ต้องมีครบทั้งคู่", () => {
    expect(earlyPaydayFromProfile({ early_payday: "2026-12-18", early_payday_for: PAYDAY })).toEqual(early)
    expect(earlyPaydayFromProfile({ early_payday: "2026-12-18", early_payday_for: null })).toBeNull()
    expect(earlyPaydayFromProfile({ early_payday: null, early_payday_for: PAYDAY })).toBeNull()
    expect(earlyPaydayFromProfile(null)).toBeNull()
  })
})

// ข้อจำกัดที่รู้อยู่: ถ้าไม่ตอบหรือตอบ "ไม่ใช่" เงินที่เข้าก่อนวันที่ตั้งไว้ยังนับเป็นของรอบเก่า
describe("ไม่ตอบ / ตอบ 'ไม่ใช่' (พฤติกรรมเดิม)", () => {
  it.each([1, 5])("ออกก่อน %i วัน: 20 ธ.ค. ยังถามว่าเงินเข้าหรือยัง", (days) => {
    const txs = [...expenses, income(addDays(PAYDAY, -days))]
    expect(transition(PAYDAY, txs)).toEqual({ kind: "income-check", payday: PAYDAY })
    expect(transition(PAYDAY, txs, null, PAYDAY)).toEqual({ kind: "none" })
  })
})

describe("เงินออกตรงวัน", () => {
  it("carry leftover 4800 และใช้ได้เป็น ok", () => {
    const txs = [...expenses, income(PAYDAY)]
    expect(transition(PAYDAY, txs)).toEqual(carry(PAYDAY, 4800))
    const s = spend(PAYDAY, txs)
    expect(s.state).toBe("ok")
    expect(s.todayBudget).toBeCloseTo(34800 / 31, 6)
  })
})

describe.each(["2026-12-21", "2026-12-22"])("เงินออกช้า (วันนี้ %s)", (today) => {
  it("ยังไม่บันทึก: income-check, กดปิดแล้วเป็น none, ตัวเลขไม่แดง", () => {
    expect(transition(today, expenses)).toEqual({ kind: "income-check", payday: PAYDAY })
    expect(transition(today, expenses, null, PAYDAY)).toEqual({ kind: "none" })
    const s = spend(today, expenses)
    expect(s.state).toBe("ok")
    expect(s.todayBudget).toBeGreaterThan(0)
  })
  it("บันทึกเงินเดือนแล้ว: carry leftover 4800", () => {
    const txs = [...expenses, income(today)]
    expect(transition(today, txs)).toEqual(carry(PAYDAY, 4800))
    expect(transition(today, txs, null, PAYDAY)).toEqual(carry(PAYDAY, 4800))
  })
})
