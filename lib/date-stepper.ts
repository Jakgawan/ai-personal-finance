// Pure helpers for the date stepper in QuickAdd. Dates are local calendar dates ("YYYY-MM-DD"), never UTC.

function toIso(d: Date): string {
  return `${String(d.getFullYear()).padStart(4, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

// Returns null when the string is not a real "YYYY-MM-DD" calendar date
function parseLocal(date: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!match) return null
  const parsed = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  return toIso(parsed) === date ? parsed : null
}

// Advance a date by delta days (negative = past). Invalid input is returned unchanged.
export function stepDate(date: string, delta: number): string {
  const d = parseLocal(date)
  if (!d) return date
  d.setDate(d.getDate() + delta)
  return toIso(d)
}

// Thai label for a date relative to "today". Returns "" for invalid input.
export function labelForDate(date: string, today: string): string {
  const d = parseLocal(date)
  const t = parseLocal(today)
  if (!d || !t) return ""
  // round absorbs 23/25-hour days around DST changes
  const daysAgo = Math.round((t.getTime() - d.getTime()) / 86_400_000)
  if (daysAgo === 0) return "วันนี้"
  if (daysAgo === 1) return "เมื่อวาน"
  if (daysAgo >= 2 && daysAgo <= 6) return `${daysAgo} วันก่อน`
  return d.toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "2-digit" })
}

export type QuickSavePlan = { date: string; isToday: boolean; toastDate: string | null }

export function planQuickSave(selectedDate: string, today: string): QuickSavePlan | null {
  if (!parseLocal(selectedDate) || !parseLocal(today)) return null
  const isToday = selectedDate === today
  return {
    date: selectedDate,
    isToday,
    toastDate: isToday ? null : labelForDate(selectedDate, today) || selectedDate,
  }
}

export function quickSaveToastMessage(
  itemText: string,
  amountText: string,
  toastDate: string | null,
  envelopeSkipped: boolean,
): string {
  return `บันทึก ${itemText} ${amountText}${toastDate ? ` (${toastDate})` : ""} แล้ว${envelopeSkipped ? " (ไม่ได้หักจากซอง เพราะโหลดซองไม่สำเร็จ)" : ""}`
}
