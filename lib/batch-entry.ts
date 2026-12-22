// ฟังก์ชันล้วน (pure) ของโหมดจดต่อเนื่อง (ไม่แตะ Supabase)

import { isSavingKind } from "./savings"

// แถวใน "รายการวันนี้"
export type BatchRow = { id: string; name: string | null; amount: number | string; type: string; kind?: string | null }

// รวมรายจ่ายปกติ (ไม่นับจ่ายบิล และเก็บเงิน/ลงทุน) — ยอดที่อ่านไม่ได้ถูกข้าม
export function sumBatchExpense(rows: BatchRow[]): number {
  return rows
    .filter(t => t.type === "expense" && !isSavingKind(t.kind) && t.kind !== "bill_payment")
    .reduce((sum, t) => {
      const amt = Number(t.amount)
      return Number.isFinite(amt) ? sum + amt : sum
    }, 0)
}

// รวมแถวที่โหลดมากับแถวที่บันทึกไว้แล้ว: แถวที่มีอยู่แล้วอยู่บนสุด ไม่ซ้ำ id
export function mergeBatchRows(current: BatchRow[], loaded: BatchRow[]): BatchRow[] {
  return [...current, ...loaded.filter(l => !current.some(c => c.id === l.id))]
}
