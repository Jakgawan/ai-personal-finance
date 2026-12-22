// งานเสริมความปลอดภัยฝั่ง server: scrub breadcrumb ของ Sentry, ตรวจผล AI, จำกัด push subscription ต่อคน
import { describe, it, expect } from "vitest"
import { scrubSentryBreadcrumb } from "./sentry-scrub"
import { promptCategoryNames, normalizeParsedAmount, normalizeParsedTransaction, type UserCategory } from "./parse-transaction-validate"
import { capPerUser } from "./push-endpoint"

describe("scrubSentryBreadcrumb", () => {
  it.each(["ui.click", "ui.input"])("%s ถูกทิ้ง (อาจมีข้อความที่มียอดเงิน)", (category) => {
    expect(scrubSentryBreadcrumb({ category, data: { label: "฿5,000" } })).toBeNull()
  })

  it.each(["fetch", "xhr"])("%s: ตัด query string ออกจาก url คงข้อมูลอื่น และไม่แก้ input", (category) => {
    const input = { category, data: { url: "https://x.supabase.co/rest/v1/transactions?amount=eq.500&name=eq.a", method: "GET", status_code: 200 } }
    const snapshot = structuredClone(input)
    const out = scrubSentryBreadcrumb(input)
    expect(out).toEqual({ category, data: { url: "https://x.supabase.co/rest/v1/transactions", method: "GET", status_code: 200 } })
    expect(input).toEqual(snapshot)
  })

  it("fetch ที่ไม่มี query / ไม่มี data / url ไม่ใช่ string ไม่พัง", () => {
    expect(scrubSentryBreadcrumb({ category: "fetch", data: { url: "/api/chat" } })?.data?.url).toBe("/api/chat")
    expect(scrubSentryBreadcrumb({ category: "fetch" })).toEqual({ category: "fetch" })
    expect(scrubSentryBreadcrumb({ category: "xhr", data: { url: 5 } })).toEqual({ category: "xhr", data: { url: 5 } })
  })

  it.each(["navigation", "console", "sentry.event", undefined])("category %s ไม่ถูกแตะ", (category) => {
    const input = { category, data: { url: "/a?b=1", to: "/c?d=2" } }
    expect(scrubSentryBreadcrumb(input)).toEqual({ category, data: { url: "/a?b=1", to: "/c?d=2" } })
  })
})

describe("promptCategoryNames", () => {
  it("กรองชื่อว่าง/ไม่ใช่ string/แถว null", () => {
    const rows = [{ name: "อาหาร" }, { name: "" }, { name: null }, { name: 5 }, null, {}, { name: "เดินทาง" }] as unknown as UserCategory[]
    expect(promptCategoryNames(rows)).toEqual(["อาหาร", "เดินทาง"])
  })
  it("ชื่อยาวเกินถูกตัดเหลือ 100 ตัว", () => {
    expect(promptCategoryNames([{ name: "a".repeat(101) }])).toEqual(["a".repeat(100)])
  })
  it("มากสุด 200 ชื่อ (เก็บ 200 แรก)", () => {
    const out = promptCategoryNames(Array.from({ length: 250 }, (_, i) => ({ name: `c${i}` })))
    expect(out).toHaveLength(200)
    expect(out[0]).toBe("c0")
    expect(out[199]).toBe("c199")
  })
})

describe("normalizeParsedAmount", () => {
  it.each([50, 0.25, 1234567.89])("ตัวเลขบวก %s คืนค่าเดิม", (v) => {
    expect(normalizeParsedAmount(v)).toBe(v)
  })
  it.each([-50, -0.01, 0, -0, NaN, Infinity, -Infinity, "abc", "", "-5", "Infinity", null, undefined, {}])("%s -> null", (v) => {
    expect(normalizeParsedAmount(v)).toBeNull()
  })
  // เจ้าของโปรเจกต์ยอมรับ string ตัวเลขจาก AI ("50" -> 50)
  it("string ตัวเลข \"50\" -> 50, \"abc\"/\"-5\"/\"0\" -> null", () => {
    expect(normalizeParsedAmount("50")).toBe(50)
    expect(normalizeParsedAmount("abc")).toBeNull()
    expect(normalizeParsedAmount("-5")).toBeNull()
    expect(normalizeParsedAmount("0")).toBeNull()
  })
})

describe("normalizeParsedTransaction", () => {
  const cats: UserCategory[] = [
    { name: "อาหาร", type: "expense" },
    { name: "เงินเดือน", type: "income" },
    { name: "อื่นๆ", type: null },
    { name: "Food" },
  ]
  const run = (extra: Record<string, unknown>) =>
    normalizeParsedTransaction({ name: "x", amount: 10, type: "expense", category: null, ...extra }, cats)

  it.each([null, undefined, "text", 5, true, []])("ไม่ใช่ object (%s) -> null", (v) => {
    expect(normalizeParsedTransaction(v, cats)).toBeNull()
  })
  it("ผลปกติคืนครบทุกช่อง และไม่ส่งช่องเกินจาก AI ต่อ", () => {
    expect(run({ category: "อาหาร", note: "injected", user_id: "u2" })).toEqual({ name: "x", amount: 10, type: "expense", category: "อาหาร" })
  })
  it("หมวดต้องตรงตัวอักษรเท่านั้น", () => {
    for (const category of ["อาหา", "อาหาร ", "food", "ไม่มีหมวดนี้", 5]) expect(run({ category })?.category).toBeNull()
    expect(run({ category: "Food" })?.category).toBe("Food")
  })
  it("หมวดต่างประเภทถูกทิ้ง หมวดไม่ระบุประเภทใช้ได้ทั้งสอง", () => {
    expect(run({ category: "เงินเดือน" })?.category).toBeNull()
    expect(run({ category: "อาหาร", type: "income" })?.category).toBeNull()
    expect(run({ category: "เงินเดือน", type: "income" })?.category).toBe("เงินเดือน")
    expect(run({ category: "อื่นๆ", type: "income" })?.category).toBe("อื่นๆ")
    expect(run({ category: "อื่นๆ", type: "expense" })?.category).toBe("อื่นๆ")
  })
  it("ไม่มีหมวดของผู้ใช้ -> category null", () => {
    expect(normalizeParsedTransaction({ category: "อาหาร" }, [])?.category).toBeNull()
  })
  it.each(["INCOME", "transfer", "", undefined, 1])("type %s -> expense", (type) => {
    expect(run({ type })?.type).toBe("expense")
  })
  it("type income คงไว้", () => {
    expect(run({ type: "income" })?.type).toBe("income")
  })
  it("name ถูกจำกัด 100 ตัว; ไม่ใช่ string -> ว่าง; amount ผ่านตัวตรวจเดียวกัน", () => {
    expect(run({ name: "ย".repeat(300) })?.name).toBe("ย".repeat(100))
    expect(run({ name: { a: 1 } })?.name).toBe("")
    expect(run({ amount: -50 })?.amount).toBeNull()
  })
})

describe("capPerUser", () => {
  const rows = [
    { user_id: "a", n: 1 }, { user_id: "b", n: 2 }, { user_id: "a", n: 3 },
    { user_id: "a", n: 4 }, { user_id: "b", n: 5 }, { user_id: "c", n: 6 }, { user_id: "a", n: 7 },
  ]
  it("เก็บ max รายการแรกของแต่ละคน คงลำดับเดิม ไม่แก้ input", () => {
    const input = [...rows]
    expect(capPerUser(input, 2).map((r) => r.n)).toEqual([1, 2, 3, 5, 6])
    expect(input).toEqual(rows)
  })
  it("max 1 / max มากกว่าจำนวน / max 0 / ว่าง", () => {
    expect(capPerUser(rows, 1).map((r) => r.n)).toEqual([1, 2, 6])
    expect(capPerUser(rows, 100)).toEqual(rows)
    expect(capPerUser(rows, 0)).toEqual([])
    expect(capPerUser([], 5)).toEqual([])
  })
})
