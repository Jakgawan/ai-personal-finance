// วันที่ของรอบเงินเดือน: ต้องเป็นจำนวนเต็ม 1–31
export function isValidCycleDay(value: string | number): boolean {
  if (typeof value === "string" && value.trim() === "") return false
  const n = Number(value)
  return Number.isInteger(n) && n >= 1 && n <= 31
}
