// ซองเงิน (ขั้น 2) — pure helpers ไม่แตะ Supabase
// ใช้ในหน้า ตั้งค่า > ซองเงิน และหน้าแรก

import { getNextIncomeDate, getPreviousIncomeDate, type EarlyPayday, type IncomeSourceSchedule, type PayCycleLike } from "./income-schedule"
import { calcSpendable, getCurrentPeriod, type EnvelopeStatus, type Tx } from "./spendable"
import { envelopePeriodStarts } from "./envelope-rollover"
import { pickActiveOpening } from "./opening-balance"

// ซองที่ใช้งานอยู่ (archived_at เป็น null) ตามที่เก็บใน DB
export type EnvelopeRow = { id: string; name: string; amount: number; sort_order: number | null }

export const ENVELOPE_NAME_MAX = 40

export type EnvelopeLoadState = "loading" | "ok" | "error"

// ซองที่จะบันทึกจริงจากฟอร์มจด
// blocked = เลือกซองจากหน้าแรกไว้ (presetId) แต่รายชื่อซองยังโหลดไม่เสร็จ/โหลดพลาด -> ห้ามบันทึก ไม่งั้นซองหายเงียบๆ
export function resolveEffectiveEnvelopeId(input: {
  selectedId: string
  presetId: string | null | undefined
  type: string
  kind: string
  loadState: EnvelopeLoadState
  envelopes: { id: string }[]
}): { envelopeId: string; blocked: boolean } {
  const { selectedId, presetId, type, kind, loadState, envelopes } = input
  // ซองใช้ได้เฉพาะรายจ่ายปกติ
  if (type !== "expense" || kind !== "regular" || selectedId === "") return { envelopeId: "", blocked: false }
  if (loadState !== "ok") return { envelopeId: "", blocked: selectedId === presetId }
  return { envelopeId: envelopes.some((e) => e.id === selectedId) ? selectedId : "", blocked: false }
}

// ซองที่รายการบ่อยจำไว้ ใช้ได้เฉพาะรายจ่ายและซองยังใช้งานอยู่ ("" = บันทึกแบบไม่ใช้ซอง)
export function rememberedEnvelopeId(
  itemEnvelopeId: string | null | undefined,
  type: string,
  activeEnvelopes: { id: string }[]
): string {
  if (type !== "expense" || !itemEnvelopeId) return ""
  return activeEnvelopes.some((e) => e.id === itemEnvelopeId) ? itemEnvelopeId : ""
}

// แนะนำจำนวนซอง (ไม่บล็อก)
export const ENVELOPE_RECOMMENDED = "แนะนำ 3–5 ซอง"

// ชื่อซอง: ตัดช่องว่างหัวท้าย ห้ามว่าง จำกัดความยาว
export function cleanEnvelopeName(raw: string): string | null {
  const name = raw.trim()
  if (name === "" || name.length > ENVELOPE_NAME_MAX) return null
  return name
}

// ยอดซองต่อรอบ: ต้องเป็นตัวเลขจำกัดและมากกว่า 0 (ช่องว่าง/ผิดรูปแบบ = null)
export function parseEnvelopeAmount(raw: string): number | null {
  if (raw.trim() === "") return null
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return null
  return n
}

// ซองรวมเกินเงินที่มีอยู่เท่าไหร่ (0 = ไม่เกิน) เงินติดลบนับเป็น 0, ส่วนต่างไม่ถึง 0.5 บาทปัดเป็น 0
export function envelopeOverage(totalAmounts: number, moneyNow: number): number {
  const over = totalAmounts - Math.max(0, moneyNow)
  return over < 0.5 ? 0 : over
}

// ผลรวมยอดซองทั้งหมด โดยแทนยอดของซอง editingId ด้วย newAmount (editingId = null = เพิ่มซองใหม่)
export function totalEnvelopeAmounts(rows: { id: string; amount: number }[], editingId: string | null, newAmount: number): number {
  const others = rows.filter((r) => r.id !== editingId).reduce((s, r) => s + (Number.isFinite(r.amount) ? r.amount : 0), 0)
  return others + (Number.isFinite(newAmount) ? newAmount : 0)
}

// เงินที่ซองทั้งหมดยังกันไว้ (ยอดเหลือ) หลังแก้/เพิ่มซอง: ซองอื่นใช้ remaining จริง,
// ซองที่แก้/ใหม่ = max(0, ยอดใหม่ − ที่ใช้ไปแล้วในรอบ) (editingId = null = ซองใหม่ ยังไม่ได้ใช้)
export function reservedAfterEdit(
  statuses: { id: string; remaining: number; spent: number }[],
  editingId: string | null,
  newAmount: number
): number {
  const others = statuses.filter((s) => s.id !== editingId).reduce((sum, s) => sum + s.remaining, 0)
  const spent = editingId ? (statuses.find((s) => s.id === editingId)?.spent ?? 0) : 0
  return others + Math.max(0, (Number.isFinite(newAmount) ? newAmount : 0) - spent)
}

// ลำดับถัดไปของซองใหม่ (ต่อท้ายสุด)
export function nextSortOrder(rows: { sort_order: number | null }[]): number {
  return rows.reduce((max, r) => Math.max(max, r.sort_order ?? 0), 0) + 1
}

// ข้อความยืนยันเก็บซอง
// remaining = null: คำนวณยอดเหลือไม่ได้ -> ใช้ข้อความกลางๆ ที่ยังบอกว่าเงินที่เหลือกลับเข้าเงินใช้ได้
export function archiveMessage(name: string, remaining: number | null, formatted: string): string {
  if (remaining === null) {
    return `เก็บซอง "${name}"? ถ้ายังมีเงินเหลือในซอง เงินนั้นจะกลับเข้าเงินใช้ได้ รายการเก่ายังเห็นชื่อซองอยู่`
  }
  if (remaining >= 0.5) {
    return `เก็บซอง "${name}"? เงินที่เหลือในซอง ฿${formatted} จะกลับเข้าเงินใช้ได้ รายการเก่ายังเห็นชื่อซองอยู่`
  }
  return `เก็บซอง "${name}"? รายการเก่ายังเห็นชื่อซองอยู่`
}

export type EnvelopeView = {
  period: { start: string; end: string }
  statuses: EnvelopeStatus[]
  moneyNow: number // เงินจริงตอนนี้ (ใช้ได้ + ที่กันไว้ในซอง)
}

// คำนวณสถานะซองด้วยสูตรเดียวกับหน้าแรก (calcSpendable) — ไม่มียอดตั้งต้น = null
export function computeEnvelopeView(input: {
  today: string
  openingRows: { amount: number; opening_date: string; created_at: string }[]
  transactions: Tx[]
  incomeSources: IncomeSourceSchedule[]
  payCycles: PayCycleLike[]
  targetDate: string | null
  envelopes: EnvelopeRow[]
  earlyPayday?: EarlyPayday | null
  lastPeriodDecided?: string | null
}): EnvelopeView | null {
  const opening = pickActiveOpening(input.openingRows)
  if (!opening) return null
  const next = getNextIncomeDate(input.today, {
    incomeSources: input.incomeSources,
    payCycles: input.payCycles,
    targetDate: input.targetDate,
    earlyPayday: input.earlyPayday,
  })
  const prev = getPreviousIncomeDate(input.today, { incomeSources: input.incomeSources, payCycles: input.payCycles, earlyPayday: input.earlyPayday })
  const period = getCurrentPeriod(input.today, prev?.date ?? null, next.date, opening.opening_date)
  // ซองยังอยู่รอบก่อนจนกว่ารอบใหม่จะเริ่มจริง
  const { start: envStart } = envelopePeriodStarts({
    today: input.today,
    incomeSources: input.incomeSources,
    payCycles: input.payCycles,
    earlyPayday: input.earlyPayday,
    transactions: input.transactions,
    lastPeriodDecided: input.lastPeriodDecided ?? null,
    openingDate: opening.opening_date,
    fallbackStart: period.start,
  })
  const spend = calcSpendable({
    today: input.today,
    opening: { amount: opening.amount, opening_date: opening.opening_date },
    transactions: input.transactions,
    nextIncomeDate: next.date,
    envelopes: input.envelopes.map((e) => ({ id: e.id, name: e.name, amount: e.amount })),
    periodStart: envStart,
  })
  return {
    period: { start: envStart, end: period.end },
    statuses: spend.envelopes,
    moneyNow: spend.freeBalanceNow + spend.envelopeReserved,
  }
}

