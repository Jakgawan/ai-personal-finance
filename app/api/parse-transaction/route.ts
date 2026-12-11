import { NextRequest, NextResponse } from "next/server"
import { getAuthUser } from "@/lib/supabase-server"

export async function POST(req: NextRequest) {
  try {
    const user = await getAuthUser(req)
    if (!user) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 })
    }

    const { text, mode, categories } = await req.json()

    if (typeof text !== "string" || text.length < 1 || text.length > 1000) {
      return NextResponse.json({ error: "invalid text" }, { status: 400 })
    }
    if (categories !== undefined && categories !== null && !Array.isArray(categories)) {
      return NextResponse.json({ error: "invalid categories" }, { status: 400 })
    }

    const categoryNames: string[] = Array.isArray(categories)
      ? (categories as { name?: unknown }[])
          .filter(c => !!c && typeof c.name === "string" && c.name.length > 0)
          .map(c => (c.name as string).slice(0, 100))
          .slice(0, 200)
      : []

    const systemPrompt = `คุณคือระบบแปลงข้อความภาษาไทยเป็นรายการธุรกรรมการเงิน ตอบเป็น JSON เท่านั้น ห้ามมีข้อความอื่นนอก JSON

รูปแบบ JSON ที่ต้องตอบ:
{"name": string, "amount": number, "type": "income" หรือ "expense", "category": string หรือ null}

กฎ:
- amount เป็นตัวเลขบวกเสมอ (ห้ามติดลบ) ถ้าหาตัวเลขไม่ได้ให้ใส่ 0
- type: ถ้าข้อความสื่อถึงการได้รับเงิน/รายได้ ให้เป็น "income" ถ้าเป็นการจ่ายเงิน/ซื้อของ/ค่าใช้จ่าย ให้เป็น "expense" ถ้าไม่ชัดเจนให้เดาเป็น "expense"
- name: สรุปชื่อรายการสั้นๆ จากข้อความ
${categoryNames.length > 0
        ? `- category: เลือกจากรายการนี้เท่านั้น [${categoryNames.join(", ")}] ถ้าไม่มีหมวดที่เข้ากันให้ใส่ null`
        : `- category: ใส่ null เสมอ ไม่ต้องเดา`}`

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY ?? "" },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: "user", parts: [{ text }] }],
          generationConfig: { responseMimeType: "application/json" },
        }),
      }
    )

    const data = await response.json()
    const raw = data.candidates?.[0]?.content?.parts?.[0]?.text
    if (!raw) return NextResponse.json({ error: "no response" }, { status: 500 })

    const parsed = JSON.parse(raw)
    return NextResponse.json({
      name: typeof parsed.name === "string" ? parsed.name.slice(0, 100) : "",
      amount: Number(parsed.amount) || 0,
      type: parsed.type === "income" ? "income" : "expense",
      category: mode === "full" && typeof parsed.category === "string" ? parsed.category : null,
    })
  } catch {
    return NextResponse.json({ error: "parse failed" }, { status: 500 })
  }
}
