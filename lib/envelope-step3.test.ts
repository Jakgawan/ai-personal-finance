// ซองเงินขั้น 3: รายการบ่อยจำซอง + AI แนะนำซอง (ไม่เลือกให้)
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { NextRequest } from "next/server"
import { topItems } from "./quick-amounts"
import { rememberedEnvelopeId } from "./envelopes"
import { suggestedEnvelopeId, usableEnvelopes } from "./parse-transaction-validate"
import { POST } from "../app/api/parse-transaction/route"

const db = vi.hoisted(() => ({
  envelopes: [] as { id: string; name: string }[],
  envelopeError: null as null | { message: string },
  calls: [] as unknown[][],
}))

vi.mock("@/lib/supabase-server", () => ({
  getAuthUser: async () => ({ id: "u1" }),
  createUserClient: () => ({
    from: (table: string) => ({
      select: (cols: string) => {
        db.calls.push(["select", table, cols])
        if (table !== "envelopes") return Promise.resolve({ data: [], error: null })
        return {
          is: (col: string, val: unknown) => {
            db.calls.push(["is", table, col, val])
            return Promise.resolve({ data: db.envelopeError ? null : db.envelopes, error: db.envelopeError })
          },
        }
      },
    }),
  }),
}))

const TODAY = "2026-12-22"
type Row = Parameters<typeof topItems>[0][number]
const row = (over: Partial<Row> = {}): Row => ({
  name: "กาแฟ",
  amount: 50,
  type: "expense",
  date: TODAY,
  category: "อาหาร",
  created_at: `${TODAY}T01:00:00Z`,
  ...over,
})
const top = (rows: Row[]) => topItems(rows, "expense", TODAY)

describe("topItems: ซองของครั้งล่าสุด", () => {
  // โค้ดเก่าไม่มี envelopeId เลย
  it("ใช้ซองของแถวที่วันที่ล่าสุด ไม่ขึ้นกับลำดับใน array (date มาก่อน created_at)", () => {
    const older = row({ date: "2026-12-20", envelope_id: "old", created_at: "2026-12-22T09:00:00Z" })
    const newer = row({ date: "2026-12-21", envelope_id: "new", created_at: "2026-12-21T01:00:00Z" })
    for (const rows of [[older, newer], [newer, older]]) {
      expect(top(rows)[0].envelopeId).toBe("new")
    }
  })

  it("วันเดียวกัน ใช้แถวที่ created_at ล่าสุด", () => {
    const first = row({ envelope_id: "a", created_at: `${TODAY}T01:00:00Z` })
    const last = row({ envelope_id: "b", created_at: `${TODAY}T05:00:00Z` })
    for (const rows of [[first, last], [last, first]]) {
      expect(top(rows)[0].envelopeId).toBe("b")
    }
  })

  // จะพังถ้าหยิบ "ซองล่าสุดที่ไม่ว่าง" แทนซองของครั้งล่าสุด
  it.each([null, undefined, ""])("ครั้งล่าสุดไม่ใช้ซอง (%s) -> ไม่มี key envelopeId", (none) => {
    const withEnvelope = row({ date: "2026-12-20", envelope_id: "a" })
    const without = row({ envelope_id: none })
    for (const rows of [[withEnvelope, without], [without, withEnvelope]]) {
      expect(top(rows)[0]).not.toHaveProperty("envelopeId")
      expect(top(rows)[0].count).toBe(2)
    }
  })

  it("แถวที่ไม่นับ (จ่ายบิล/เก็บเงิน/อนาคต/คนละประเภท) ไม่เปลี่ยนซองของกลุ่ม", () => {
    const counted = [row({ date: "2026-12-20", envelope_id: "a" }), row({ date: "2026-12-20", envelope_id: "a" })]
    const ignored = [
      row({ kind: "bill_payment", envelope_id: "x" }),
      row({ kind: "saving", envelope_id: "x" }),
      row({ date: "2026-12-23", envelope_id: "x" }),
      row({ type: "income", envelope_id: "x" }),
    ]
    expect(top([...counted, ...ignored])).toEqual([{ name: "กาแฟ", amount: 50, category: "อาหาร", count: 2, envelopeId: "a" }])
  })

  it("ซองต่างกันไม่แยกกลุ่ม และแต่ละกลุ่มถือซองของตัวเอง", () => {
    const out = top([
      row({ envelope_id: "a", date: "2026-12-20" }),
      row({ envelope_id: "b" }),
      row({ name: "ข้าว", envelope_id: "c" }),
      row({ name: "ข้าว", envelope_id: "c" }),
    ])
    expect(out.map((i) => [i.name, i.count, i.envelopeId]).sort()).toEqual([["กาแฟ", 2, "b"], ["ข้าว", 2, "c"]].sort())
  })
})

describe("rememberedEnvelopeId", () => {
  const active = [{ id: "a" }, { id: "b" }]
  it("รายจ่าย + ซองยังใช้งาน -> id เดิม", () => {
    expect(rememberedEnvelopeId("b", "expense", active)).toBe("b")
  })
  // จะพังถ้าคืน id ที่จำไว้โดยไม่เช็ครายการซองที่ใช้งานอยู่
  it("ซองถูกเก็บแล้ว (ไม่อยู่ในรายการ) หรือไม่มีซองเลย -> \"\"", () => {
    expect(rememberedEnvelopeId("archived", "expense", active)).toBe("")
    expect(rememberedEnvelopeId("a", "expense", [])).toBe("")
  })
  it.each(["income", "", "saving"])("ประเภท %s -> \"\"", (type) => {
    expect(rememberedEnvelopeId("a", type, active)).toBe("")
  })
  it.each([null, undefined, ""])("ไม่มีซองที่จำไว้ (%s) -> \"\"", (id) => {
    expect(rememberedEnvelopeId(id, "expense", active)).toBe("")
  })
})

const ENVELOPES = [
  { id: "e1", name: "Food" },
  { id: "e2", name: "ค่าเดินทาง" },
]

describe("usableEnvelopes", () => {
  it("ตัดแถวเสีย/ชื่อว่าง/ยาวเกิน 100 ตัว คงชื่อเต็มไม่ตัดแต่ง", () => {
    const long = "ก".repeat(100)
    const bad = [null, { id: 1, name: "x" }, { id: "n", name: null }, { id: "e", name: "" }, { id: "l", name: long + "ก" }]
    const good = [{ id: "ok", name: long }, { id: "sp", name: " Food " }]
    expect(usableEnvelopes([...bad, ...good] as never)).toEqual(good)
  })
  it("จำกัด 50 ซอง", () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ id: `${i}`, name: `s${i}` }))
    expect(usableEnvelopes(many)).toEqual(many.slice(0, 50))
  })
})

describe("suggestedEnvelopeId", () => {
  it("ชื่อตรงตัว + รายจ่าย -> id", () => {
    expect(suggestedEnvelopeId({ envelope: "ค่าเดินทาง" }, ENVELOPES, "expense")).toBe("e2")
  })
  // โค้ดไม่ trim และไม่เทียบแบบไม่สนตัวพิมพ์
  it.each(["food", "FOOD", " Food", "Food ", "Food\n", "Foo", "Food2", "e1", ""])("ชื่อไม่ตรงตัว %j -> null", (envelope) => {
    expect(suggestedEnvelopeId({ envelope }, ENVELOPES, "expense")).toBeNull()
  })
  it("รายรับ -> null แม้ชื่อตรง", () => {
    expect(suggestedEnvelopeId({ envelope: "Food" }, ENVELOPES, "income")).toBeNull()
  })
  it.each([null, undefined, "Food", 5, {}, { envelope: null }, { envelope: ["Food"] }, { envelope: 1 }, { envelopeId: "e1" }])(
    "ผล AI ผิดรูป %j -> null",
    (parsed) => {
      expect(suggestedEnvelopeId(parsed, ENVELOPES, "expense")).toBeNull()
    }
  )
  it("ไม่มีซอง -> null", () => {
    expect(suggestedEnvelopeId({ envelope: "Food" }, [], "expense")).toBeNull()
  })
})

describe("/api/parse-transaction: แนะนำซองอย่างเดียว (mock fetch)", () => {
  const fetchMock = vi.fn()
  const aiAnswers = (answer: Record<string, unknown>) =>
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] }))
    )
  const call = async (body: Record<string, unknown>) => {
    const res = await POST(
      new NextRequest("http://localhost/api/parse-transaction", { method: "POST", body: JSON.stringify(body) })
    )
    return (await res.json()) as Record<string, unknown>
  }
  const base = { name: "ข้าว", amount: 50, type: "expense", category: null }
  const signal = [{ id: "client", name: "Client" }]

  beforeEach(() => {
    db.envelopes = ENVELOPES
    db.envelopeError = null
    db.calls = []
    fetchMock.mockReset()
    vi.stubGlobal("fetch", fetchMock)
    vi.stubEnv("GEMINI_API_KEY", "test")
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  // จะพังถ้า route ส่งค่าที่ client จะใช้เลือกซองอัตโนมัติ (envelopeId/envelope_id/envelope)
  it("คืนแค่ suggestedEnvelopeId ไม่มีช่องเลือกซอง แม้ AI ตอบช่องเกินมา", async () => {
    aiAnswers({ ...base, envelope: "Food", envelopeId: "e2", envelope_id: "e2" })
    expect(await call({ text: "ข้าว 50", envelopes: signal })).toEqual({ ...base, suggestedEnvelopeId: "e1" })
  })

  // จะพังถ้าไม่กรอง archived_at -> ซองที่เก็บแล้วถูกแนะนำได้
  it("โหลดเฉพาะซองที่ยังไม่เก็บ", async () => {
    aiAnswers({ ...base, envelope: "Food" })
    await call({ text: "ข้าว 50", envelopes: signal })
    expect(db.calls).toContainEqual(["is", "envelopes", "archived_at", null])
  })

  it("ไม่เชื่อเนื้อหาซองจาก client", async () => {
    aiAnswers({ ...base, envelope: "Client" })
    expect((await call({ text: "ข้าว 50", envelopes: signal })).suggestedEnvelopeId).toBeNull()
  })

  it("รายรับ -> ไม่แนะนำ", async () => {
    aiAnswers({ ...base, type: "income", envelope: "Food" })
    expect((await call({ text: "ได้เงิน 50", envelopes: signal })).suggestedEnvelopeId).toBeNull()
  })

  it.each([undefined, [], "Food"])("client ไม่ได้ขอ (%j) -> ไม่อ่านตารางซอง และ null", async (envelopes) => {
    aiAnswers({ ...base, envelope: "Food" })
    expect((await call({ text: "ข้าว 50", envelopes })).suggestedEnvelopeId).toBeNull()
    expect(db.calls.filter((c) => c[1] === "envelopes")).toEqual([])
  })

  it("โหลดซองพลาด -> ยังแปลงรายการได้ แต่ไม่แนะนำ", async () => {
    db.envelopeError = { message: "x" }
    aiAnswers({ ...base, envelope: "Food" })
    expect(await call({ text: "ข้าว 50", envelopes: signal })).toEqual({ ...base, suggestedEnvelopeId: null })
  })
})
