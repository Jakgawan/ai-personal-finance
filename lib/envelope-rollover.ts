// ซองเงิน ขั้น 4: ขึ้นรอบใหม่ — คำนวณเงินที่ยกจากรอบก่อนของซองที่เปิด "ยกเงินเหลือ" (pure ไม่แตะ Supabase)
// วันที่เป็น string 'YYYY-MM-DD' เทียบด้วย string ตรงๆ ได้

import { addDays, getPreviousIncomeDate, todayInBangkok, type EarlyPayday, type IncomeSourceSchedule, type PayCycleLike } from "./income-schedule"
import { isSavingKind } from "./savings"
import type { Tx } from "./spendable"

export type RolloverEnvelope = {
  id: string
  amount: number | string
  carry_over: boolean
  created_at: string // timestamp จาก DB
  carry_over_since?: string | null // วันที่เปิดสวิตช์ยกยอด (null = ข้อมูลเก่า ถือว่าเปิดมาตลอด)
}

export type CarryInRow = { envelope_id: string; period_start: string; carry_in: number }

function safeAmount(v: number | string): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

// ซองเติมรอบใหม่เมื่อรอบใหม่ "เริ่มจริง" เท่านั้น: ตัดสินยกยอดแล้ว / บันทึกรายรับ (ไม่ใช่ถอนเงินเก็บ) ตั้งแต่วันเงินเข้าแล้ว
// / ตั้งยอดเงินตั้งแต่วันเงินเข้า (ยอดรวมเงินรอบใหม่แล้ว — ตรงกับ getPeriodTransition) ไม่งั้นยังนับเป็นรอบก่อน
export function effectiveEnvelopePeriodStart(input: {
  payday: string // วันเงินเข้าล่าสุดตามตาราง (หรือวันที่เข้าก่อนกำหนด)
  prevPeriodStart: string | null // วันเงินเข้าก่อนหน้า payday
  transactions: Tx[]
  lastPeriodDecided: string | null
  today: string
  openingDate?: string | null
}): string {
  const { payday, prevPeriodStart, transactions, lastPeriodDecided, today, openingDate } = input
  if (lastPeriodDecided === payday) return payday
  if (openingDate && openingDate >= payday) return payday
  const hasIncome = transactions.some(
    (t) => t.type === "income" && !isSavingKind(t.kind) && t.date >= payday && t.date <= today
  )
  return hasIncome ? payday : (prevPeriodStart ?? payday)
}

// วันเริ่มรอบของซอง (start) และวันเริ่มรอบก่อนหน้านั้น (prevStart) จากตารางเงินเข้า
// ไม่มีตารางเงินเข้า -> start = fallbackStart (ต้นรอบของหน้าแรก)
export function envelopePeriodStarts(input: {
  today: string
  incomeSources: IncomeSourceSchedule[]
  payCycles: PayCycleLike[]
  earlyPayday?: EarlyPayday | null
  transactions: Tx[]
  lastPeriodDecided: string | null
  openingDate?: string | null
  fallbackStart: string
}): { start: string; prevStart: string } {
  const schedules = { incomeSources: input.incomeSources, payCycles: input.payCycles, earlyPayday: input.earlyPayday }
  const previousBefore = (date: string): string | null =>
    getPreviousIncomeDate(addDays(date, -1), schedules)?.date ?? null
  const payday = getPreviousIncomeDate(input.today, schedules)?.date ?? null
  const start = payday
    ? effectiveEnvelopePeriodStart({
        payday,
        prevPeriodStart: previousBefore(payday),
        transactions: input.transactions,
        lastPeriodDecided: input.lastPeriodDecided,
        today: input.today,
        openingDate: input.openingDate,
      })
    : input.fallbackStart
  return { start, prevStart: previousBefore(start) ?? `${addDays(start, -1).slice(0, 7)}-01` }
}

// แถวยกยอดที่ต้องเขียน: ยังไม่มีใน DB หรือยอดที่เก็บไว้ต่างจากที่คำนวณใหม่ตั้งแต่ 0.5 บาท (เช่น จดรายจ่ายย้อนหลัง)
export function reconcileCarryIns(stored: Map<string, number>, computed: CarryInRow[]): CarryInRow[] {
  return computed.filter((r) => {
    const old = stored.get(r.envelope_id)
    return old === undefined || Math.abs(old - r.carry_in) >= 0.5
  })
}

// carry_in = max(0, amount + ยอดยกมาของรอบก่อน − ที่ใช้ไปในรอบก่อน) เฉพาะซองที่สร้างก่อนรอบนี้
// ซองที่ไม่เปิดยกยอด = ไม่มีแถว (เงินเหลือกลับเข้าเงินใช้ได้)
// รอบก่อนรวมแล้วติดลบ (prevPeriodNegative) = ยังคืนแถวเดิมแต่ carry_in 0 (เติมแค่ amount ปกติ และทับแถวเก่าที่เป็นบวก)
export function computeCarryIns(input: {
  envelopes: RolloverEnvelope[]
  prevStart: string
  periodStart: string
  prevCarryIns: Map<string, number>
  transactions: Tx[]
  prevPeriodNegative?: boolean
}): CarryInRow[] {
  const { envelopes, prevStart, periodStart, prevCarryIns, transactions, prevPeriodNegative } = input
  return envelopes
    .filter(
      (e) =>
        e.carry_over &&
        todayInBangkok(new Date(e.created_at)) < periodStart &&
        // เพิ่งเปิดยกยอดกลางรอบ = ไม่ยกเงินรอบก่อนย้อนหลัง
        (!e.carry_over_since || e.carry_over_since < periodStart)
    )
    .map((e) => {
      // กติกาเดียวกับ calcSpendable: รายจ่ายปกติที่ระบุซองนี้
      const spent = transactions
        .filter(
          (t) =>
            t.envelope_id === e.id &&
            t.type === "expense" &&
            (t.kind == null || t.kind === "regular") &&
            t.date >= prevStart &&
            t.date < periodStart
        )
        .reduce((sum, t) => sum + safeAmount(t.amount), 0)
      const left = safeAmount(e.amount) + (prevCarryIns.get(e.id) ?? 0) - spent
      // ไม่ถึง 0.5 บาทปัดเป็น 0, ที่เหลือปัดทศนิยม 2 ตำแหน่ง
      const carry = prevPeriodNegative || left < 0.5 ? 0 : Math.round(left * 100) / 100
      return { envelope_id: e.id, period_start: periodStart, carry_in: carry }
    })
}

// ตอน "ไม่ยก": เงินที่ยกเข้าซองยังต้องอยู่ในยอดใช้ (เป็นยอดตั้งต้นของรอบใหม่) ที่เหลือเก็บไว้
// ไม่สร้างเงินเพิ่ม: ยอดตั้งต้นไม่เกินเงินที่เหลือจริง, รอบก่อนติดลบ = ยอดตั้งต้น 0 และเก็บยอดติดลบไว้ตามเดิม
export function splitResetLeftover(leftover: number, carryTotal: number): { openingAmount: number; parkedLeftover: number } {
  const openingAmount = Math.round(Math.min(Math.max(0, safeAmount(leftover)), Math.max(0, safeAmount(carryTotal))) * 100) / 100
  const parkedLeftover = Math.round((safeAmount(leftover) - openingAmount) * 100) / 100
  return { openingAmount, parkedLeftover }
}
