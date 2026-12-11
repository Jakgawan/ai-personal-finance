// escape ข้อความของผู้ใช้ก่อนใส่ใน HTML string (กัน XSS)
export function escapeHtml(s: string | number | null | undefined): string {
  if (s === null || s === undefined) return ""
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}
