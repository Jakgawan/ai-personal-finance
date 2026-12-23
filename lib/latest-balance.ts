// ฟังก์ชันล้วน (pure) สำหรับตาราง "รายการล่าสุด" พร้อมยอดคงเหลือหลังแต่ละรายการ

import { pickRecent, type SummaryTx } from "./period-summary"

// เอารายการล่าสุด (ไม่เอาวันอนาคต, date ใหม่สุดก่อน แล้ว created_at ใหม่สุดก่อน)
// ยอดคงเหลือเริ่มจาก balanceNow (ตัวเดียวกับการ์ดหลัก) แล้วไล่ย้อนกลับทีละรายการ
// balance = null (แสดง "—"): ไม่มียอดตั้งต้น หรือรายการลงวันที่ก่อน openingDate
export function latestWithBalance<T extends SummaryTx & { created_at?: string | null }>(
  transactions: T[],
  today: string,
  opening: { balanceNow: number; openingDate: string } | null,
  limit = 5
): (T & { balance: number | null })[] {
  let running = opening?.balanceNow ?? 0
  return pickRecent(transactions, today, limit).map((t) => {
    if (!opening || t.date < opening.openingDate) return { ...t, balance: null }
    const balance = running
    const n = Number(t.amount)
    const amount = Number.isFinite(n) ? n : 0
    if (t.type === "income") running -= amount
    else if (t.type === "expense") running += amount
    return { ...t, balance }
  })
}
