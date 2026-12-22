// B2/B3: การตรวจ input ของ /api/chat และ /api/parse-transaction (mock auth + fetch ไม่เรียก Gemini จริง)
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { NextRequest } from "next/server"

const auth = vi.hoisted(() => ({ user: { id: "u1" } as { id: string } | null }))
const db = vi.hoisted(() => ({
  categories: [] as unknown[],
  error: null as { message: string } | null,
  tables: [] as string[],
}))
vi.mock("@/lib/supabase-server", () => ({
  getAuthUser: async () => auth.user,
  createUserClient: () => ({
    from: (table: string) => {
      db.tables.push(table)
      return { select: async () => ({ data: db.error ? null : db.categories, error: db.error }) }
    },
  }),
}))

import { POST as chatPOST } from "../app/api/chat/route"
import { POST as parsePOST } from "../app/api/parse-transaction/route"

const KEY = "test-key-not-real-123"
let fetchMock: ReturnType<typeof vi.fn>
let savedKey: string | undefined

function geminiOk(text: string) {
  return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }) }
}
function req(url: string, body: unknown) {
  return new NextRequest(`http://localhost${url}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } })
}

beforeEach(() => {
  auth.user = { id: "u1" }
  db.categories = [{ name: "อาหาร", type: "expense" }]
  db.error = null
  db.tables = []
  savedKey = process.env.GEMINI_API_KEY
  process.env.GEMINI_API_KEY = KEY
  fetchMock = vi.fn(async () => geminiOk("ตอบ"))
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => {
  if (savedKey === undefined) delete process.env.GEMINI_API_KEY
  else process.env.GEMINI_API_KEY = savedKey
  vi.unstubAllGlobals()
})

const chatBody = (messages: unknown, financialContext: unknown = "ctx") => ({ messages, financialContext })
const sentContents = () => JSON.parse(fetchMock.mock.calls[0][1].body).contents as { role: string; parts: { text: string }[] }[]

describe("B2 /api/chat", () => {
  it("ไม่ login -> 401 และไม่เรียก Gemini (โค้ดเก่าเรียกได้โดยไม่เช็ค)", async () => {
    auth.user = null
    const r = await chatPOST(req("/api/chat", chatBody([{ role: "user", content: "hi" }])))
    expect(r.status).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it.each([["string", "hello"], ["object", { a: 1 }], ["empty array", []], ["undefined", undefined]])("messages เป็น %s -> 400 ไม่เรียก fetch", async (_n, m) => {
    const r = await chatPOST(req("/api/chat", chatBody(m)))
    expect(r.status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it("financialContext ไม่ใช่ string -> 400; role ผิด -> 400", async () => {
    expect((await chatPOST(req("/api/chat", chatBody([{ role: "user", content: "x" }], 5)))).status).toBe(400)
    expect((await chatPOST(req("/api/chat", chatBody([{ role: "system", content: "x" }])))).status).toBe(400)
    expect((await chatPOST(req("/api/chat", chatBody([{ role: "user", content: 5 }])))).status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it("ส่งเกิน 10 ข้อความ -> ส่งต่อแค่ 10 ข้อความสุดท้าย", async () => {
    const msgs = Array.from({ length: 15 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `m${i}` }))
    const r = await chatPOST(req("/api/chat", chatBody(msgs)))
    expect(r.status).toBe(200)
    const c = sentContents()
    expect(c).toHaveLength(10)
    expect(c[0].parts[0].text).toBe("m5")
    expect(c[9].parts[0].text).toBe("m14")
  })
  it("content > 4000 ตัว ถูกตัด ไม่ถูกปฏิเสธ", async () => {
    const r = await chatPOST(req("/api/chat", chatBody([{ role: "user", content: "ก".repeat(5000) }])))
    expect(r.status).toBe(200)
    expect(sentContents()[0].parts[0].text).toHaveLength(4000)
  })
  it("Gemini ตอบ non-ok -> 502", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({ error: {} }) })
    const r = await chatPOST(req("/api/chat", chatBody([{ role: "user", content: "hi" }])))
    expect(r.status).toBe(502)
  })
  it("Gemini ok แต่ไม่มีข้อความ -> 502", async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ candidates: [] }) })
    expect((await chatPOST(req("/api/chat", chatBody([{ role: "user", content: "hi" }])))).status).toBe(502)
  })
  it("สำเร็จ -> 200 มี reply และ role assistant แปลงเป็น model", async () => {
    const r = await chatPOST(req("/api/chat", chatBody([{ role: "user", content: "a" }, { role: "assistant", content: "b" }, { role: "user", content: "c" }])))
    expect(r.status).toBe(200)
    expect((await r.json()).reply).toBe("ตอบ")
    expect(sentContents().map(c => c.role)).toEqual(["user", "model", "user"])
  })
  // โค้ดเก่าใส่ ?key=... ใน URL (รั่วใน log)
  it("API key ส่งทาง header x-goog-api-key ไม่อยู่ใน URL", async () => {
    await chatPOST(req("/api/chat", chatBody([{ role: "user", content: "hi" }])))
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).not.toContain(KEY)
    expect(String(url)).not.toContain("key=")
    expect(init.headers["x-goog-api-key"]).toBe(KEY)
  })
})

describe("B3 /api/parse-transaction", () => {
  const ok = (extra: Record<string, unknown> = {}) => JSON.stringify({ name: "ข้าว", amount: 50, type: "expense", category: "อาหาร", ...extra })
  beforeEach(() => fetchMock.mockImplementation(async () => geminiOk(ok())))

  it("ไม่ login -> 401 ไม่เรียก fetch", async () => {
    auth.user = null
    expect((await parsePOST(req("/api/parse-transaction", { text: "ข้าว 50" }))).status).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it.each([["ว่าง", ""], ["ยาว 1001", "ก".repeat(1001)], ["ไม่ใช่ string", 123]])("text %s -> 400 ไม่เรียก fetch", async (_n, text) => {
    const r = await parsePOST(req("/api/parse-transaction", { text }))
    expect(r.status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it("text ยาว 1000 พอดี -> ผ่าน", async () => {
    expect((await parsePOST(req("/api/parse-transaction", { text: "ก".repeat(1000) }))).status).toBe(200)
  })
  it("categories ไม่ใช่ array -> 400", async () => {
    expect((await parsePOST(req("/api/parse-transaction", { text: "x", categories: "อาหาร" }))).status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })
  const sentPrompt = (): string => JSON.parse(fetchMock.mock.calls[0][1].body).system_instruction.parts[0].text

  it("หมวดจาก DB ที่ name เป็น null/ว่าง/ไม่มี ถูกกรองออก ไม่ทำให้พัง", async () => {
    db.categories = [{ name: null }, { name: "" }, {}, { name: 5 }, { name: "อาหาร" }]
    const r = await parsePOST(req("/api/parse-transaction", { text: "x", mode: "full" }))
    expect(r.status).toBe(200)
    expect(db.tables).toEqual(["categories"])
    expect(sentPrompt()).toContain("[อาหาร]")
  })
  // โค้ดเก่าเชื่อ categories จาก client: ใส่ข้อความอะไรลง prompt ก็ได้ และคืนหมวดที่ผู้ใช้ไม่มี
  it("หมวดที่ client ส่งมาแต่ไม่มีใน DB ไม่เข้า prompt และไม่ถูกคืน", async () => {
    fetchMock.mockImplementation(async () => geminiOk(ok({ category: "หมวดปลอม" })))
    const r = await parsePOST(req("/api/parse-transaction", { text: "x", mode: "full", categories: [{ name: "หมวดปลอม", type: "expense" }] }))
    expect(r.status).toBe(200)
    expect(sentPrompt()).not.toContain("หมวดปลอม")
    expect(sentPrompt()).toContain("[อาหาร]")
    expect((await r.json()).category).toBeNull()
  })
  it("โหลดหมวด error -> ยังแปลงได้ แต่ category null", async () => {
    db.error = { message: "boom" }
    const r = await parsePOST(req("/api/parse-transaction", { text: "x", mode: "full", categories: [{ name: "อาหาร" }] }))
    expect(r.status).toBe(200)
    expect(sentPrompt()).not.toContain("[อาหาร]")
    expect((await r.json()).category).toBeNull()
  })
  it("name ที่ AI ตอบยาวเกิน ถูกตัดเหลือ <= 100", async () => {
    fetchMock.mockImplementation(async () => geminiOk(ok({ name: "ย".repeat(300) })))
    const j = await (await parsePOST(req("/api/parse-transaction", { text: "x" }))).json()
    expect(j.name).toHaveLength(100)
  })
  it("category คืนเฉพาะ mode full; amount ติดลบ/แปลกไม่พัง", async () => {
    const full = await (await parsePOST(req("/api/parse-transaction", { text: "x", mode: "full" }))).json()
    expect(full.category).toBe("อาหาร")
    const simple = await (await parsePOST(req("/api/parse-transaction", { text: "x", mode: "simple" }))).json()
    expect(simple.category).toBeNull()
  })
  it("API key อยู่ใน header ไม่ใช่ URL", async () => {
    await parsePOST(req("/api/parse-transaction", { text: "x" }))
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).not.toContain(KEY)
    expect(init.headers["x-goog-api-key"]).toBe(KEY)
  })
})
