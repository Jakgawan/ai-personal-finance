// ประกอบข้อมูลรายการที่จะบันทึกจากฟอร์มหน้ารายการ — pure ไม่แตะ Supabase

export type TxPayloadInput = {
  name: string
  amount: number
  date: string
  type: string
  category: string
  cycle_id: string | null
  note: string | null
  user_id: string
  kind: string
}

// envelope_id: ใส่เฉพาะตอนต้องล้างซอง (null) ถ้าไม่มีคีย์นี้ = คงซองเดิมไว้
export type TxPayload = TxPayloadInput & { envelope_id?: null }

export function buildTxUpdatePayload(input: TxPayloadInput): TxPayload {
  // จ่ายบิลใช้ได้เฉพาะรายจ่าย
  const kind = input.type === "income" && input.kind === "bill_payment" ? "regular" : input.kind
  // DB check: envelope_id IS NULL OR kind = 'regular' และรายรับไม่ใช้ซอง
  if (input.type === "income" || kind !== "regular") {
    return { ...input, kind, envelope_id: null }
  }
  return { ...input, kind }
}
