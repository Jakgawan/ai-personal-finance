// ข้อความแจ้งเตือน 2 ทุ่ม — pure functions ไม่แตะ Supabase
// ใช้สูตรเดียวกับหน้าแรก (app/page.tsx): ยอดตั้งต้นล่าสุด -> รอบนี้ -> calcSpendable

import { formatAmount, formatMoney } from "./daily-budget"
import {
  getNextIncomeDate,
  getPreviousIncomeDate,
  type EarlyPayday,
  type IncomeSourceSchedule,
  type PayCycleLike,
} from "./income-schedule"
import { pickActiveOpening } from "./opening-balance"
import { calcSpendable, getCurrentPeriod, type EnvelopeInput, type Spendable, type Tx } from "./spendable"

export type ReminderOpeningRow = { amount: number | string; opening_date: string; created_at: string }

export type ReminderEnvelope = EnvelopeInput & { carry_over?: boolean | null }
export type ReminderCarryIn = { envelope_id: string; period_start: string; carry_in: number | string }

export type ReminderInput = {
  today: string
  openingRows: ReminderOpeningRow[]
  transactions: Tx[]
  incomeSources: IncomeSourceSchedule[]
  payCycles: PayCycleLike[]
  targetDate: string | null
  envelopes: ReminderEnvelope[] // เฉพาะซองที่ยังใช้งานอยู่
  carryIns?: ReminderCarryIn[] // แถว envelope_period_balances (กรองเฉพาะรอบนี้ในฟังก์ชัน)
  earlyPayday?: EarlyPayday | null // เงินเข้าก่อนกำหนดที่ผู้ใช้ยืนยันแล้ว
}

export type ReminderMessage = { title: string; body: string }

const TITLE = "อย่าลืมบันทึกรายจ่ายวันนี้"
const GENERIC_BODY = "วันนี้ยังไม่มีรายการ กดเพื่อบันทึกด่วน"

// วันเก่าสุดของรายการที่สูตรต้องเห็น (null = ไม่มียอดตั้งต้น ไม่ต้องใช้รายการ)
// ผู้ใช้ที่มีซอง: รายจ่ายจากซองตั้งแต่ต้นรอบมีผล แม้วันที่จะก่อนวันตั้งยอด
export function reminderTxSince(input: Omit<ReminderInput, "transactions" | "targetDate">): string | null {
  const opening = pickActiveOpening(input.openingRows)
  if (!opening) return null
  if (input.envelopes.length === 0) return opening.opening_date
  const prev = getPreviousIncomeDate(input.today, {
    incomeSources: input.incomeSources,
    payCycles: input.payCycles,
    earlyPayday: input.earlyPayday,
  })
  // วันเริ่มรอบไม่ขึ้นกับวันเงินเข้าครั้งถัดไป จึงส่ง today แทนได้
  const periodStart = getCurrentPeriod(input.today, prev?.date ?? null, input.today, opening.opening_date).start
  return periodStart < opening.opening_date ? periodStart : opening.opening_date
}

export function computeReminderSpendable(input: ReminderInput): Spendable | null {
  const { today, incomeSources, payCycles, targetDate, envelopes, earlyPayday } = input
  const opening = pickActiveOpening(input.openingRows)
  if (!opening) return null
  const next = getNextIncomeDate(today, { incomeSources, payCycles, targetDate, earlyPayday })
  const prev = getPreviousIncomeDate(today, { incomeSources, payCycles, earlyPayday })
  const period = getCurrentPeriod(today, prev?.date ?? null, next.date, opening.opening_date)
  // เงินยกมาของรอบนี้ ใช้เฉพาะซองที่เปิดยกยอด (ไม่มีแถว = 0)
  const withCarry: EnvelopeInput[] = envelopes.map((e) => {
    const row = e.carry_over
      ? input.carryIns?.find((c) => c.envelope_id === e.id && c.period_start === period.start)
      : undefined
    return row ? { ...e, carryIn: Number(row.carry_in) || 0 } : e
  })
  return calcSpendable({
    today,
    opening: { amount: Number(opening.amount), opening_date: opening.opening_date },
    transactions: input.transactions,
    nextIncomeDate: next.date,
    // ไม่มีซอง = เรียกเหมือนไม่มีฟีเจอร์ซอง
    ...(withCarry.length > 0 ? { envelopes: withCarry, periodStart: period.start } : {}),
  })
}

export function buildReminderMessage(spend: Spendable | null, hideAmount: boolean): ReminderMessage {
  if (hideAmount || !spend) return { title: TITLE, body: GENERIC_BODY }
  if (spend.state === "ok") {
    return {
      title: TITLE,
      body: `วันนี้ใช้ได้อีก ฿${formatMoney(Math.max(0, spend.availableToday))} · กดเพื่อบันทึกรายจ่าย`,
    }
  }
  // ยอดรอบนี้เป็น 0 พอดี ไม่ใช่ใช้เกิน (ตรงกับ zeroBalance ของหน้าแรก)
  if (spend.state === "negative" && Math.round(spend.overBy) === 0) {
    return { title: TITLE, body: "ยังไม่มีเงินรอบนี้ · กดเพื่อบันทึกรายการ" }
  }
  // คำและการปัดเลขตรงกับการ์ดหน้าแรก: over = ยอดจากการหาร (จำนวนเต็ม), negative = ยอดรวม
  if (spend.state === "over") {
    return { title: TITLE, body: `วันนี้ใช้เกินไป ฿${formatMoney(Math.max(1, spend.overBy))} · กดเพื่อบันทึกรายจ่าย` }
  }
  return { title: TITLE, body: `ใช้เกินไปแล้ว ฿${formatAmount(spend.overBy)} · กดเพื่อบันทึกรายจ่าย` }
}
