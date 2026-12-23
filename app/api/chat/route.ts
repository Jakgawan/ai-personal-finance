import { NextRequest, NextResponse } from "next/server"
import { getAuthUser } from "@/lib/supabase-server"

// ให้ฟังก์ชันบน Vercel รอได้เกิน timeout 25 วินาทีของคำขอ AI
export const maxDuration = 30

export async function POST(req: NextRequest) {
  try {
    const user = await getAuthUser(req)
    if (!user) {
      return NextResponse.json({ reply: "กรุณาเข้าสู่ระบบใหม่อีกครั้ง" }, { status: 401 })
    }

    const body = await req.json()
    const rawMessages: unknown = body?.messages
    const financialContextRaw: unknown = body?.financialContext

    const invalid = () => NextResponse.json({ reply: "ข้อมูลที่ส่งมาไม่ถูกต้อง" }, { status: 400 })
    if (!Array.isArray(rawMessages) || rawMessages.length === 0) return invalid()
    if (typeof financialContextRaw !== "string") return invalid()
    // ใช้แค่ 10 ข้อความล่าสุด แล้วตัดความยาว (ไม่ปฏิเสธ เพราะประวัติแชทอาจมีคำตอบยาว)
    const lastMessages: unknown[] = rawMessages.slice(-10)
    for (const m of lastMessages as { role?: unknown; content?: unknown }[]) {
      if (
        !m || typeof m !== "object" ||
        (m.role !== "user" && m.role !== "assistant") ||
        typeof m.content !== "string"
      ) return invalid()
    }
    const messages = (lastMessages as { role: string; content: string }[]).map(m => ({
      role: m.role,
      content: m.content.slice(0, 4000),
    }))
    const financialContext: string = financialContextRaw.slice(0, 20000)

const systemPrompt = `คุณคือที่ปรึกษาการเงินส่วนตัว ชื่อว่า ผู้ช่วยการเงิน
ข้อมูลการเงินของผู้ใช้:
${financialContext}

กฎการตอบ:
- ตอบด้วยภาษาเดียวกับที่ผู้ใช้ถาม ถ้าไม่แน่ใจให้ตอบเป็นภาษาไทยก่อน
- ตอบกระชับ ชัดเจน ให้คำแนะนำที่นำไปใช้ได้จริง
- ถามนอกเรื่องการเงิน ให้บอกว่าช่วยได้เฉพาะเรื่องการเงิน
- ผู้ใช้เป็นคนไทย ถ้าไม่แน่ใจให้ตอบเป็นภาษาไทยก่อน`
   
const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY ?? "" },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: systemPrompt }] },
          contents: messages.map((m: { role: string; content: string }) => ({
            role: m.role === "assistant" ? "model" : "user",
            parts: [{ text: m.content }],
          })),
        }),
        signal: AbortSignal.timeout(25000),
      }
    )

    const data = await response.json()
    const text: string | undefined = data.candidates?.[0]?.content?.parts?.[0]?.text
    if (!response.ok || !text) {
      return NextResponse.json({ reply: "ไม่สามารถตอบได้ในขณะนี้ ลองใหม่อีกครั้ง" }, { status: 502 })
    }
    return NextResponse.json({ reply: text })
  } catch (error) {
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      return NextResponse.json({ reply: "ใช้เวลาตอบนานเกินไป กรุณาลองใหม่" }, { status: 504 })
    }
    return NextResponse.json({ reply: "เกิดข้อผิดพลาด กรุณาลองใหม่" }, { status: 500 })
  }
}