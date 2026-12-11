// อนุญาตเฉพาะ push service ของเบราว์เซอร์หลัก (กัน endpoint ปลอมที่ชี้ไปเซิร์ฟเวอร์อื่น)
const ALLOWED_HOSTS: readonly string[] = [
  "fcm.googleapis.com",
  "android.googleapis.com",
  "push.apple.com",
  "updates.push.services.mozilla.com",
  "push.services.mozilla.com",
  "notify.windows.com",
]

export function isAllowedPushEndpoint(url: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol !== "https:") return false
  if (parsed.username !== "" || parsed.password !== "") return false
  if (parsed.port !== "") return false
  const host = parsed.hostname.toLowerCase()
  return ALLOWED_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))
}
