// ตรวจผลที่ AI ตอบใน /api/parse-transaction — pure functions ไม่แตะ Supabase/AI

export type UserCategory = { name: string; type?: string | null }

export type UserEnvelope = { id: string; name: string }

// ซองของผู้ใช้ที่ใส่ใน prompt ได้ (ชื่อไม่ว่าง จำกัดจำนวน) — ชื่อส่งเต็ม เพราะต้องเทียบคำตอบแบบตรงตัว
export function usableEnvelopes(envelopes: readonly UserEnvelope[]): UserEnvelope[] {
  return envelopes
    .filter((e) => !!e && typeof e.id === "string" && typeof e.name === "string" && e.name.length > 0 && e.name.length <= 100)
    .slice(0, 50)
}

// id ของซองที่ AI แนะนำ: เฉพาะรายจ่าย และชื่อต้องตรงตัวอักษรกับซองของผู้ใช้ ไม่งั้น null
export function suggestedEnvelopeId(
  parsed: unknown,
  envelopes: readonly UserEnvelope[],
  type: "income" | "expense"
): string | null {
  if (type !== "expense" || typeof parsed !== "object" || parsed === null) return null
  const wanted = (parsed as Record<string, unknown>).envelope
  if (typeof wanted !== "string") return null
  return envelopes.find((e) => e.name === wanted)?.id ?? null
}

export type ParsedTransaction = {
  name: string
  amount: number | null
  type: "income" | "expense"
  category: string | null
}

// ชื่อหมวดของผู้ใช้สำหรับใส่ใน prompt (กรองค่าว่าง จำกัดความยาวและจำนวน)
export function promptCategoryNames(categories: readonly UserCategory[]): string[] {
  return categories
    .filter((c) => !!c && typeof c.name === "string" && c.name.length > 0)
    .map((c) => c.name.slice(0, 100))
    .slice(0, 200)
}

// ยอดติดลบถูกปัดขึ้นเป็น 0 และ 0 / ไม่ใช่ตัวเลข = ไม่มียอด (null)
export function normalizeParsedAmount(value: unknown): number | null {
  const n = Math.max(0, Number(value))
  return Number.isFinite(n) && n > 0 ? n : null
}

// คืน null เมื่อสิ่งที่ AI ตอบไม่ใช่ object
// category คืนเฉพาะที่ตรงตัวอักษรกับหมวดของผู้ใช้ในประเภทเดียวกัน (หมวดที่ไม่ระบุประเภทใช้ได้ทั้งสอง)
export function normalizeParsedTransaction(
  parsed: unknown,
  categories: readonly UserCategory[]
): ParsedTransaction | null {
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null
  const p = parsed as Record<string, unknown>
  const type = p.type === "income" ? "income" : "expense"
  const match = categories.find((c) => c.name === p.category && (!c.type || c.type === type))
  return {
    name: typeof p.name === "string" ? p.name.slice(0, 100) : "",
    amount: normalizeParsedAmount(p.amount),
    type,
    category: match ? match.name : null,
  }
}
