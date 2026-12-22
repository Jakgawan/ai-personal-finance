// ตัดข้อมูลอ่อนไหวออกจาก breadcrumb ก่อนส่ง Sentry — pure function

export type ScrubbableBreadcrumb = { category?: string; data?: Record<string, unknown> }

// null = ทิ้ง breadcrumb
export function scrubSentryBreadcrumb<T extends ScrubbableBreadcrumb>(breadcrumb: T): T | null {
  const { category, data } = breadcrumb
  // ui.click / ui.input อาจมีข้อความบนปุ่ม (เช่น aria-label ที่มียอดเงิน)
  if (category?.startsWith("ui.")) return null
  if ((category === "fetch" || category === "xhr") && typeof data?.url === "string") {
    return { ...breadcrumb, data: { ...data, url: data.url.split("?")[0] } }
  }
  return breadcrumb
}
