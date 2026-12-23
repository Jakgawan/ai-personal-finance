// กฎที่ผู้ใช้อนุมัติ: เงินเก็บไม่นับรายการวันอนาคต + เพดานรูปสลิปต่ำกว่าขีดจำกัดของ Vercel
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import type { NextRequest } from "next/server"
import { computeSavingsTotals } from "./savings"
import { MAX_SLIP_BASE64_LENGTH } from "./slip-limits"
import { POST } from "../app/api/ocr/route"

const h = vi.hoisted(() => ({ clientCreated: 0 }))

vi.mock("@/lib/supabase-server", () => ({
  getAuthUser: async () => ({ id: "u1" }),
  createUserClient: () => {
    h.clientCreated++
    return { from: () => ({ select: async () => ({ data: [], error: null }) }) }
  },
}))
vi.mock("@/lib/ocr-parse", () => import("./ocr-parse"))
vi.mock("@/lib/typhoon-ocr", () => import("./typhoon-ocr"))

describe("computeSavingsTotals: future-dated rows", () => {
  const today = "2026-12-31"
  const tomorrow = "2027-01-01"
  const start = { savingStart: 100, investmentStart: 200 }
  const rows = (date?: string) => [
    { type: "expense", amount: 10, kind: "saving", date },
    { type: "expense", amount: 20, kind: "investment", date },
  ]

  it("counts rows dated before today and on today", () => {
    for (const date of ["2026-12-30", today]) {
      const t = computeSavingsTotals(rows(date), { ...start, today })
      expect([t.saving, t.investment]).toEqual([110, 220])
    }
  })

  it("does not count deposits dated today+1 (display and raw values)", () => {
    const t = computeSavingsTotals(rows(tomorrow), { ...start, today })
    expect(t).toEqual({ saving: 100, investment: 200, savingRaw: 100, investmentRaw: 200 })
  })

  it("does not count a future-dated withdrawal", () => {
    const t = computeSavingsTotals(
      [{ type: "income", amount: 40, kind: "saving", date: tomorrow }],
      { ...start, today }
    )
    expect(t.savingRaw).toBe(100)
  })

  it("counts rows without a date even when today is given", () => {
    const t = computeSavingsTotals(rows(undefined), { ...start, today })
    expect([t.saving, t.investment]).toEqual([110, 220])
  })

  // พฤติกรรมเดิมที่ต้องคงไว้ (ผ่านทั้งโค้ดเก่าและใหม่)
  it("counts every row when today is not given", () => {
    const t = computeSavingsTotals(rows("2099-01-01"), start)
    expect([t.saving, t.investment]).toEqual([110, 220])
  })
})

describe("slip image limit", () => {
  const VERCEL_LIMIT = 4_500_000
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    h.clientCreated = 0
    fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"type":"expense"}' }] } }] }))
    )
    vi.stubGlobal("fetch", fetchMock)
    // ไม่มี key Typhoon -> เส้นทาง Gemini (fetch ถูก mock ทั้งหมด)
    vi.stubEnv("TYPHOON_API_KEY", "")
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  const send = async (length: number) => {
    const req = { json: async () => ({ imageBase64: "a".repeat(length), mimeType: "image/png" }) } as unknown as NextRequest
    return (await POST(req)).json()
  }

  it("is 4,300,000 and a full-size request body stays under Vercel's 4.5 MB", () => {
    expect(MAX_SLIP_BASE64_LENGTH).toBe(4_300_000)
    const body = JSON.stringify({ imageBase64: "a".repeat(MAX_SLIP_BASE64_LENGTH), mimeType: "image/jpeg" })
    expect(body.length).toBeLessThan(VERCEL_LIMIT)
  })

  it("rejects 4,300,001 before any external call", async () => {
    const json = await send(4_300_001)
    expect(json).toEqual({ success: false, error: "Image too large" })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(h.clientCreated).toBe(0)
  })

  it("accepts 4,300,000 and calls the OCR provider once", async () => {
    const json = await send(4_300_000)
    expect(json.success).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
