// ซองเงินขั้น 3: รายการบ่อยจำซอง + AI แนะนำซอง (mock auth/DB/fetch ไม่เรียก Gemini จริง)
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { NextRequest } from "next/server"

const db = vi.hoisted(() => ({
  envelopes: [] as unknown[],
  error: null as { message: string } | null,
  tables: [] as string[],
}))
vi.mock("@/lib/supabase-server", () => ({
  getAuthUser: async () => ({ id: "u1" }),
  createUserClient: () => ({
    from: (table: string) => {
      db.tables.push(table)
      return {
        select: () => ({ is: async () => ({ data: db.error ? null : db.envelopes, error: db.error }) }),
      }
    },
  }),
}))

import { POST as parsePOST } from "../app/api/parse-transaction/route"
import { topItems } from "./quick-amounts"
import { rememberedEnvelopeId } from "./envelopes"
import { suggestedEnvelopeId } from "./parse-transaction-validate"

const TODAY = "2026-12-22"
const tx = (date: string, created_at: string, envelope_id: string | null) =>
  ({ name: "ข้าว", amount: 60, type: "expense", date, category: null, kind: "regular", created_at, envelope_id })

describe("topItems จำซองของครั้งล่าสุด", () => {
  it("ใช้ซองของวันที่ล่าสุด ไม่ขึ้นกับลำดับแถว", () => {
    const rows = [tx("2026-12-10", "a", "old"), tx("2026-12-20", "b", "new")]
    expect(topItems(rows, "expense", TODAY)[0].envelopeId).toBe("new")
    expect(topItems([...rows].reverse(), "expense", TODAY)[0].envelopeId).toBe("new")
  })
  it("วันเดียวกัน ใช้แถวที่สร้างทีหลัง; ครั้งล่าสุดไม่ใช้ซอง = ไม่มีซอง", () => {
    const rows = [tx("2026-12-20", "2026-12-20T01:00", "e1"), tx("2026-12-20", "2026-12-20T05:00", null)]
    expect(topItems(rows, "expense", TODAY)[0].envelopeId).toBeUndefined()
  })
})

describe("rememberedEnvelopeId", () => {
  const active = [{ id: "e1" }]
  it("ใช้เฉพาะรายจ่ายและซองที่ยังใช้งาน", () => {
    expect(rememberedEnvelopeId("e1", "expense", active)).toBe("e1")
    expect(rememberedEnvelopeId("archived", "expense", active)).toBe("")
    expect(rememberedEnvelopeId("e1", "income", active)).toBe("")
    expect(rememberedEnvelopeId(undefined, "expense", active)).toBe("")
  })
})

describe("suggestedEnvelopeId", () => {
  const list = [{ id: "e1", name: "ค่ากิน" }]
  it("ชื่อต้องตรงตัว และเฉพาะรายจ่าย", () => {
    expect(suggestedEnvelopeId({ envelope: "ค่ากิน" }, list, "expense")).toBe("e1")
    expect(suggestedEnvelopeId({ envelope: "ค่ากิน " }, list, "expense")).toBeNull()
    expect(suggestedEnvelopeId({ envelope: "e1" }, list, "expense")).toBeNull()
    expect(suggestedEnvelopeId({ envelope: "ค่ากิน" }, list, "income")).toBeNull()
    expect(suggestedEnvelopeId(null, list, "expense")).toBeNull()
  })
})

describe("/api/parse-transaction แนะนำซอง", () => {
  let fetchMock: ReturnType<typeof vi.fn>
  const answer = (envelope: unknown) => {
    fetchMock.mockImplementation(async () => ({
      ok: true,
      json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ name: "ข้าว", amount: 50, type: "expense", category: null, envelope }) }] } }] }),
    }))
  }
  const call = async (body: Record<string, unknown>) =>
    (await parsePOST(new NextRequest("http://localhost/api/parse-transaction", { method: "POST", body: JSON.stringify(body) }))).json()
  const prompt = (): string => JSON.parse(fetchMock.mock.calls[0][1].body).system_instruction.parts[0].text

  beforeEach(() => {
    db.envelopes = [{ id: "e1", name: "ค่ากิน" }]
    db.error = null
    db.tables = []
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())

  it("ใช้ซองจาก DB ไม่ใช่รายการจาก client", async () => {
    answer("ค่ากิน")
    const j = await call({ text: "ข้าว 50", envelopes: [{ name: "ซองปลอม" }] })
    expect(j.suggestedEnvelopeId).toBe("e1")
    expect(prompt()).toContain("ค่ากิน")
    expect(prompt()).not.toContain("ซองปลอม")
  })
  it("AI ตอบซองที่ไม่มีใน DB -> null", async () => {
    answer("ซองปลอม")
    expect((await call({ text: "x", envelopes: [{ name: "ซองปลอม" }] })).suggestedEnvelopeId).toBeNull()
  })
  it("client ไม่ส่ง envelopes -> ไม่อ่านตาราง และ prompt ไม่พูดถึงซอง", async () => {
    answer("ค่ากิน")
    expect((await call({ text: "x" })).suggestedEnvelopeId).toBeNull()
    expect(db.tables).toEqual([])
    expect(prompt()).not.toContain("envelope")
  })
  it("โหลดซอง error -> ยังแปลงได้ ไม่แนะนำ", async () => {
    db.error = { message: "boom" }
    answer("ค่ากิน")
    const j = await call({ text: "x", envelopes: [{ name: "ค่ากิน" }] })
    expect(j.amount).toBe(50)
    expect(j.suggestedEnvelopeId).toBeNull()
  })
})
