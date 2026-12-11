import { describe, it, expect } from "vitest"
import {
  cleanEnvelopeName,
  parseEnvelopeAmount,
  envelopeOverage,
  totalEnvelopeAmounts,
  nextSortOrder,
  archiveMessage,
  reservedAfterEdit,
  computeEnvelopeView,
} from "./envelopes"

describe("cleanEnvelopeName", () => {
  it("trims and rejects blank or too long", () => {
    expect(cleanEnvelopeName("  ค่าอาหาร ")).toBe("ค่าอาหาร")
    expect(cleanEnvelopeName("   ")).toBeNull()
    expect(cleanEnvelopeName("ก".repeat(41))).toBeNull()
  })
})

describe("parseEnvelopeAmount", () => {
  it("accepts positive finite numbers only", () => {
    expect(parseEnvelopeAmount("1500")).toBe(1500)
    expect(parseEnvelopeAmount("12.5")).toBe(12.5)
    expect(parseEnvelopeAmount("")).toBeNull()
    expect(parseEnvelopeAmount("0")).toBeNull()
    expect(parseEnvelopeAmount("-5")).toBeNull()
    expect(parseEnvelopeAmount("abc")).toBeNull()
    expect(parseEnvelopeAmount("Infinity")).toBeNull()
  })
})

describe("envelopeOverage", () => {
  it("returns 0 when total fits", () => {
    expect(envelopeOverage(1000, 1000)).toBe(0)
    expect(envelopeOverage(900, 1000)).toBe(0)
  })
  it("returns the excess", () => {
    expect(envelopeOverage(1500, 1000)).toBe(500)
  })
  it("treats negative money as 0 and ignores sub-0.5 differences", () => {
    expect(envelopeOverage(300, -50)).toBe(300)
    expect(envelopeOverage(1000.3, 1000)).toBe(0)
  })
})

describe("totalEnvelopeAmounts", () => {
  const rows = [{ id: "a", amount: 100 }, { id: "b", amount: 200 }]
  it("adds a new envelope", () => {
    expect(totalEnvelopeAmounts(rows, null, 50)).toBe(350)
  })
  it("replaces the edited envelope amount", () => {
    expect(totalEnvelopeAmounts(rows, "a", 500)).toBe(700)
  })
})

describe("reservedAfterEdit", () => {
  // กลางรอบ: ซอง a ตั้ง 1000 ใช้ไป 600 (เหลือ 400), ซอง b ตั้ง 500 ยังไม่ใช้
  const statuses = [
    { id: "a", remaining: 400, spent: 600 },
    { id: "b", remaining: 500, spent: 0 },
  ]
  it("counts remaining of others plus (new amount - spent) for the edited one", () => {
    expect(reservedAfterEdit(statuses, "a", 1000)).toBe(900)
    expect(reservedAfterEdit(statuses, "a", 300)).toBe(500) // ยอดใหม่ต่ำกว่าที่ใช้ไป = 0
  })
  it("new envelope counts its full amount", () => {
    expect(reservedAfterEdit(statuses, null, 200)).toBe(1100)
  })
  it("mid-period: no false warning when money covers remaining but not full allocations", () => {
    // เงินตอนนี้ 900 (จ่ายจากซอง a ไปแล้ว 600) — ยอดเต็มรวม 1500 เกิน แต่ที่ต้องกันจริง 900 พอดี
    expect(envelopeOverage(1500, 900)).toBe(600) // วิธีเก่า = เตือนผิด
    expect(envelopeOverage(reservedAfterEdit(statuses, "a", 1000), 900)).toBe(0)
  })
})

describe("nextSortOrder", () => {
  it("appends after the max and handles empty/null", () => {
    expect(nextSortOrder([])).toBe(1)
    expect(nextSortOrder([{ sort_order: null }, { sort_order: 4 }])).toBe(5)
  })
})

describe("archiveMessage", () => {
  it("mentions the money returning when something remains", () => {
    expect(archiveMessage("อาหาร", 250, "250")).toContain("฿250")
  })
  it("uses a neutral message that still mentions money returning when remaining is unknown", () => {
    const m = archiveMessage("อาหาร", null, "")
    expect(m).toContain("กลับเข้าเงินใช้ได้")
    expect(m).not.toContain("฿")
  })
  it("omits the amount when empty", () => {
    expect(archiveMessage("อาหาร", 0, "0")).not.toContain("฿")
  })
})

describe("computeEnvelopeView", () => {
  const base = {
    today: "2026-12-10",
    openingRows: [{ amount: 5000, opening_date: "2026-12-01", created_at: "2026-12-01T00:00:00Z" }],
    incomeSources: [],
    payCycles: [],
    targetDate: null,
    envelopes: [{ id: "e1", name: "อาหาร", amount: 1000, sort_order: 1 }],
  }
  it("returns null without an opening balance", () => {
    expect(computeEnvelopeView({ ...base, openingRows: [], transactions: [] })).toBeNull()
  })
  it("computes remaining and money now", () => {
    const v = computeEnvelopeView({
      ...base,
      transactions: [{ date: "2026-12-05", type: "expense", amount: 300, kind: "regular", envelope_id: "e1" }],
    })
    expect(v).not.toBeNull()
    expect(v!.statuses[0].remaining).toBe(700)
    expect(v!.moneyNow).toBe(4700)
    expect(v!.period.start).toBe("2026-12-01")
  })
})
