// เก็บเงิน/ลงทุน — pure functions ไม่แตะ Supabase
// รายการที่ kind = 'saving' | 'investment':
//   type = 'expense' -> ฝากเข้า (เงินออกจากยอดใช้ได้)
//   type = 'income'  -> ถอนคืน (เงินกลับเข้ายอดใช้ได้)
// ไม่นับเป็นรายรับ/รายจ่ายในสรุปต่างๆ (ดู summarizePeriod)

export type SavingsTx = {
  type: string
  amount: number | string
  kind?: string | null
  date?: string
}

// รายการนี้เป็นการเก็บเงิน/ลงทุน (ฝากหรือถอน) หรือไม่
export function isSavingKind(kind: string | null | undefined): boolean {
  return kind === "saving" || kind === "investment"
}

// ยอดเก็บเงิน/ลงทุนสะสม = ยอดตั้งต้น + ฝาก − ถอน (ทุกรอบ)
// ส่ง today (YYYY-MM-DD) = ไม่นับรายการที่วันที่อยู่ในอนาคต (เหมือน calcSpendable)
// savingRaw/investmentRaw = ค่าจริงที่อาจติดลบ, saving/investment = ค่าแสดงผล (ไม่ต่ำกว่า 0)
export function computeSavingsTotals(
  transactions: SavingsTx[],
  opts: { savingStart: number; investmentStart: number; today?: string }
): { saving: number; investment: number; savingRaw: number; investmentRaw: number } {
  const startOf = (v: number): number => (Number.isFinite(v) ? v : 0)
  let savingRaw = startOf(opts.savingStart)
  let investmentRaw = startOf(opts.investmentStart)
  for (const t of transactions) {
    if (!isSavingKind(t.kind)) continue
    if (opts.today && t.date && t.date > opts.today) continue
    const n = Number(t.amount)
    if (!Number.isFinite(n)) continue
    const signed = t.type === "expense" ? n : t.type === "income" ? -n : 0
    if (t.kind === "saving") savingRaw += signed
    else investmentRaw += signed
  }
  return {
    saving: Math.max(0, savingRaw),
    investment: Math.max(0, investmentRaw),
    savingRaw,
    investmentRaw,
  }
}

// ถอนเกินยอดที่มี? (ใช้เตือนก่อนบันทึก) — currentRaw คือค่า raw ปัจจุบัน
export function wouldOverdraw(currentRaw: number, withdrawAmount: number): boolean {
  if (!Number.isFinite(currentRaw) || !Number.isFinite(withdrawAmount)) return false
  return withdrawAmount > Math.max(0, currentRaw)
}

// เก็บได้สุทธิในช่วงวันที่ (รวมปลายทั้งสองด้าน, รูปแบบ YYYY-MM-DD) = ฝาก − ถอน ของ saving + investment
// ผลติดลบได้ (ถอนมากกว่าฝาก)
export function netSavedInRange(
  transactions: Array<SavingsTx & { date: string }>,
  start: string,
  end: string
): number {
  let net = 0
  for (const t of transactions) {
    if (!isSavingKind(t.kind)) continue
    if (typeof t.date !== "string" || t.date < start || t.date > end) continue
    const n = Number(t.amount)
    if (!Number.isFinite(n)) continue
    if (t.type === "expense") net += n
    else if (t.type === "income") net -= n
  }
  return net
}
