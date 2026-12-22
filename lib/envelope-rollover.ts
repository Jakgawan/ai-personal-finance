// ซองเงิน ขั้น 4: ขึ้นรอบใหม่ — คำนวณเงินที่ยกจากรอบก่อนของซองที่เปิด "ยกเงินเหลือ" (pure ไม่แตะ Supabase)
// วันที่เป็น string 'YYYY-MM-DD' เทียบด้วย string ตรงๆ ได้

import { todayInBangkok } from "./income-schedule"
import type { Tx } from "./spendable"

export type RolloverEnvelope = {
  id: string
  amount: number | string
  carry_over: boolean
  created_at: string // timestamp จาก DB
}

export type CarryInRow = { envelope_id: string; period_start: string; carry_in: number }

function safeAmount(v: number | string): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

// carry_in = max(0, amount + ยอดยกมาของรอบก่อน − ที่ใช้ไปในรอบก่อน) เฉพาะซองที่สร้างก่อนรอบนี้
// ซองที่ไม่เปิดยกยอด = ไม่มีแถว (เงินเหลือกลับเข้าเงินใช้ได้)
export function computeCarryIns(input: {
  envelopes: RolloverEnvelope[]
  prevStart: string
  periodStart: string
  prevCarryIns: Map<string, number>
  transactions: Tx[]
}): CarryInRow[] {
  const { envelopes, prevStart, periodStart, prevCarryIns, transactions } = input
  return envelopes
    .filter((e) => e.carry_over && todayInBangkok(new Date(e.created_at)) < periodStart)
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
      const carry = left < 0.5 ? 0 : Math.round(left * 100) / 100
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
