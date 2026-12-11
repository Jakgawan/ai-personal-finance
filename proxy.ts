import { NextResponse } from "next/server"
import type { NextRequest } from "next/server"

// proxy นี้เช็คแค่ว่า "น่าจะล็อกอินอยู่" จากชื่อ cookie เท่านั้น (ไม่ยิงเครือข่ายไป Supabase)
// การตรวจสิทธิ์จริงทำที่ RLS และ API routes (getUser) ส่วนการ refresh token ทำโดย browser client
function hasAuthCookie(req: NextRequest): boolean {
  // รวม cookie ที่ถูกแบ่งชิ้น เช่น sb-xxx-auth-token.0 / .1
  return req.cookies
    .getAll()
    .some(
      ({ name }) =>
        name.startsWith("sb-") && name.includes("-auth-token") && !name.endsWith("-code-verifier")
    )
}

export function proxy(req: NextRequest) {
  const publicPaths = ["/login", "/register", "/forgot-password", "/reset-password"]
  const isPublicPath = publicPaths.some((path) => req.nextUrl.pathname.startsWith(path))

  if (!hasAuthCookie(req) && !isPublicPath) {
    return NextResponse.redirect(new URL("/login", req.url))
  }

  return NextResponse.next()
}

export const config = {
  matcher: ["/((?!api|monitoring|_next/static|_next/image|favicon.ico|manifest.webmanifest|sw.js|icons/|apple-icon).*)"]
}
