// ตัดสินว่าการ์ดคำแนะนำบนหน้าแรกจะแสดงอะไรเรื่อง "วันนี้ไม่ได้ใช้เงิน" — pure function ไม่แตะ Supabase
import type { Insight } from "./daily-budget"

// offer = ให้กดปุ่มได้, recorded = กดไว้แล้ว, none = การ์ดคำแนะนำปกติ
export type NoSpendCardState = "offer" | "recorded" | "none"

// hasRow = null คือยังไม่รู้ (โหลดไม่สำเร็จ) -> ซ่อนฟีเจอร์
export function noSpendCardState(insight: Insight | null, hasEntriesToday: boolean, hasRow: boolean | null): NoSpendCardState {
  if (!insight || hasEntriesToday || hasRow === null) return "none"
  return hasRow ? "recorded" : "offer"
}
