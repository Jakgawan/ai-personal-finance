import { createBrowserClient } from "@supabase/ssr"

export const supabase = createBrowserClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
)

// อ่านผู้ใช้จาก session ในเครื่อง (ไม่ยิงเครือข่ายทุกครั้งแบบ getUser) — สิทธิ์ข้อมูลยังคุมด้วย RLS
export async function getCurrentUser() {
  const { data } = await supabase.auth.getSession()
  return data.session?.user ?? null
}
