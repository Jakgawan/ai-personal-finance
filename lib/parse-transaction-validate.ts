// ตรวจผลที่ AI ตอบใน /api/parse-transaction — pure functions ไม่แตะ Supabase/AI

export type UserCategory = { name: string; type?: string | null }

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
