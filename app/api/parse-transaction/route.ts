import { NextRequest, NextResponse } from "next/server"
import { getAuthUser, createUserClient } from "@/lib/supabase-server"
import {
  normalizeParsedTransaction,
  promptCategoryNames,
  suggestedEnvelopeId,
  usableEnvelopes,
  type UserCategory,
  type UserEnvelope,
} from "../../../lib/parse-transaction-validate"

// ให้ฟังก์ชันบน Vercel รอได้เกิน timeout 25 วินาทีของคำขอ AI
export const maxDuration = 30

export async function POST(req: NextRequest) {
  try {
    const user = await getAuthUser(req)
    if (!user) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 })
    }

    const { text, mode, categories, envelopes } = await req.json()

    if (typeof text !== "string" || text.length < 1 || text.length > 1000) {
      return NextResponse.json({ error: "invalid text" }, { status: 400 })
    }
    if (categories !== undefined && categories !== null && !Array.isArray(categories)) {
      return NextResponse.json({ error: "invalid categories" }, { status: 400 })
    }

    // ไม่เชื่อรายการหมวดจาก client — โหลดหมวดของผู้ใช้เอง (RLS คัดเฉพาะของตัวเอง), error = ไม่มีหมวด
    let userCategories: UserCategory[] = []
    if (mode === "full") {
      const { data, error } = await createUserClient(req).from("categories").select("name, type")
      if (!error && Array.isArray(data)) userCategories = data as UserCategory[]
    }
    const categoryNames = promptCategoryNames(userCategories)

    // envelopes จาก client เป็นแค่สัญญาณว่าต้องการคำแนะนำซอง ไม่ใช้เนื้อหา — โหลดซองที่ใช้งานอยู่เอง, error = ไม่แนะนำ
    let userEnvelopes: UserEnvelope[] = []
    if (Array.isArray(envelopes) && envelopes.length > 0) {
      const { data, error } = await createUserClient(req).from("envelopes").select("id, name").is("archived_at", null)
      if (!error && Array.isArray(data)) userEnvelopes = usableEnvelopes(data as UserEnvelope[])
    }
    const hasEnvelopes = userEnvelopes.length > 0

    const systemPrompt = `คุณคือระบบแปลงข้อความภาษาไทยเป็นรายการธุรกรรมการเงิน ตอบเป็น JSON เท่านั้น ห้ามมีข้อความอื่นนอก JSON

รูปแบบ JSON ที่ต้องตอบ:
{"name": string, "amount": number, "type": "income" หรือ "expense", "category": string หรือ null${hasEnvelopes ? `, "envelope": string หรือ null` : ""}}

กฎ:
- amount เป็นตัวเลขบวกเสมอ (ห้ามติดลบ) ถ้าหาตัวเลขไม่ได้ให้ใส่ 0
- type: ถ้าข้อความสื่อถึงการได้รับเงิน/รายได้ ให้เป็น "income" ถ้าเป็นการจ่ายเงิน/ซื้อของ/ค่าใช้จ่าย ให้เป็น "expense" ถ้าไม่ชัดเจนให้เดาเป็น "expense"
- name: สรุปชื่อรายการสั้นๆ จากข้อความ
${categoryNames.length > 0
        ? `- category: เลือกจากรายการนี้เท่านั้น [${categoryNames.join(", ")}] ถ้าไม่มีหมวดที่เข้ากันให้ใส่ null`
        : `- category: ใส่ null เสมอ ไม่ต้องเดา`}${hasEnvelopes
        ? `\n- envelope: ซองเงินที่เหมาะกับรายจ่ายนี้ที่สุด ตอบชื่อให้ตรงตัวอักษรจากรายการนี้เท่านั้น ${JSON.stringify(userEnvelopes.map((e) => e.name))} ถ้าไม่มีซองที่เข้ากันหรือเป็นรายรับให้ใส่ null`
        : ""}`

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
        signal: AbortSignal.timeout(25000),
      }
    )
    if (!response.ok) return NextResponse.json({ error: "upstream error" }, { status: 502 })

    const data = await response.json()
    const raw = data.candidates?.[0]?.content?.parts?.[0]?.text
    if (!raw) return NextResponse.json({ error: "no response" }, { status: 500 })

    const parsed: unknown = JSON.parse(raw)
    const result = normalizeParsedTransaction(parsed, userCategories)
    if (!result) return NextResponse.json({ error: "no response" }, { status: 500 })
    return NextResponse.json({ ...result, suggestedEnvelopeId: suggestedEnvelopeId(parsed, userEnvelopes, result.type) })
  } catch {
    return NextResponse.json({ error: "parse failed" }, { status: 500 })
  }
}
