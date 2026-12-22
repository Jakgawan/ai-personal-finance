// บั๊กฝั่งฟอร์ม/ตั้งค่า: payload แก้ไขรายการ, ซองที่จะบันทึก, เปิด recurring ที่หยุดไว้, วันรอบเงินเดือน
import { describe, it, expect, vi } from "vitest"

vi.mock("@/lib/supabase", () => ({ supabase: {} }))
vi.mock("@/app/components/Toast", () => ({ showToast: () => {} }))

import { buildTxUpdatePayload, type TxPayloadInput } from "./tx-payload"
import { resolveEffectiveEnvelopeId } from "./envelopes"
import { resumeNextDate } from "./recurring"
import { isValidCycleDay } from "./cycle-day"

describe("buildTxUpdatePayload", () => {
  const base: TxPayloadInput = {
    name: "ค่าไฟ", amount: 500, date: "2026-12-20", type: "expense", category: "บ้าน",
    cycle_id: null, note: null, user_id: "u1", kind: "regular",
  }

  it("รายจ่ายปกติ: ไม่มีคีย์ envelope_id (คงซองเดิมใน DB) ช่องอื่นครบ", () => {
    const out = buildTxUpdatePayload(base)
    expect("envelope_id" in out).toBe(false)
    expect(out).toEqual(base)
  })
  it("รายรับ + bill_payment -> kind regular และล้างซอง", () => {
    expect(buildTxUpdatePayload({ ...base, type: "income", kind: "bill_payment" })).toEqual({ ...base, type: "income", kind: "regular", envelope_id: null })
  })
  it("รายรับปกติ -> ล้างซอง", () => {
    expect(buildTxUpdatePayload({ ...base, type: "income" })).toEqual({ ...base, type: "income", envelope_id: null })
  })
  it.each(["bill_payment", "saving", "investment"])("รายจ่าย kind %s -> คง kind และล้างซอง (กันชน DB check)", (kind) => {
    expect(buildTxUpdatePayload({ ...base, kind })).toEqual({ ...base, kind, envelope_id: null })
  })
  it.each(["saving", "investment"])("ถอน (%s + income) -> kind ไม่เปลี่ยน", (kind) => {
    expect(buildTxUpdatePayload({ ...base, type: "income", kind })).toEqual({ ...base, type: "income", kind, envelope_id: null })
  })
  it("ไม่แก้ object input", () => {
    const input = { ...base, type: "income", kind: "bill_payment" }
    buildTxUpdatePayload(input)
    expect(input).toEqual({ ...base, type: "income", kind: "bill_payment" })
  })
})

describe("resolveEffectiveEnvelopeId", () => {
  const base = {
    selectedId: "e1", presetId: "e1" as string | null | undefined, type: "expense", kind: "regular",
    loadState: "ok" as "loading" | "ok" | "error", envelopes: [{ id: "e1" }, { id: "e2" }],
  }
  const none = { envelopeId: "", blocked: false }

  it("ok + อยู่ในรายชื่อ -> ใช้ซองนั้น", () => {
    expect(resolveEffectiveEnvelopeId(base)).toEqual({ envelopeId: "e1", blocked: false })
    expect(resolveEffectiveEnvelopeId({ ...base, selectedId: "e2" })).toEqual({ envelopeId: "e2", blocked: false })
  })
  it("ok + ซองไม่อยู่ในรายชื่อ (ถูกลบ) -> ไม่ใช้ซอง ไม่บล็อก", () => {
    expect(resolveEffectiveEnvelopeId({ ...base, selectedId: "gone", presetId: "gone" })).toEqual(none)
  })
  it.each([
    ["รายรับ", { type: "income" }],
    ["จ่ายบิล", { kind: "bill_payment" }],
    ["เก็บเงิน", { kind: "saving" }],
    ["ไม่เลือกซอง", { selectedId: "", presetId: "" }],
  ])("%s -> ไม่ใช้ซอง ไม่บล็อก แม้รายชื่อยังโหลดไม่เสร็จ", (_n, extra) => {
    expect(resolveEffectiveEnvelopeId({ ...base, ...extra })).toEqual(none)
    expect(resolveEffectiveEnvelopeId({ ...base, ...extra, loadState: "loading" })).toEqual(none)
  })
  it.each(["loading", "error"] as const)("%s + ซองที่เลือกมาจากหน้าแรก -> บล็อกการบันทึก (กันซองหายเงียบ)", (loadState) => {
    expect(resolveEffectiveEnvelopeId({ ...base, loadState, envelopes: [] })).toEqual({ envelopeId: "", blocked: true })
  })
  it.each(["loading", "error"] as const)("%s + selectedId ไม่ใช่ preset -> ไม่บล็อก ไม่ใช้ซอง", (loadState) => {
    expect(resolveEffectiveEnvelopeId({ ...base, loadState, presetId: null })).toEqual(none)
    expect(resolveEffectiveEnvelopeId({ ...base, loadState, selectedId: "e2" })).toEqual(none)
  })
})

describe("resumeNextDate", () => {
  const item = (next_date: string, cycle = "monthly", start_date = next_date) => ({ next_date, start_date, cycle })

  it("รายเดือน: ยึดวันจาก start_date และ clamp สิ้นเดือน (31 ม.ค. ไม่เพี้ยนเป็น 28 มี.ค.)", () => {
    expect(resumeNextDate(item("2026-01-31"), "2026-03-15")).toBe("2026-03-31")
    expect(resumeNextDate(item("2026-02-28", "monthly", "2026-01-31"), "2026-03-15")).toBe("2026-03-31")
    expect(resumeNextDate(item("2026-01-31"), "2026-02-10")).toBe("2026-02-28")
    expect(resumeNextDate(item("2026-01-31"), "2026-04-01")).toBe("2026-04-30")
  })
  it("งวดที่ตรงกับวันนี้นับ (ไม่ข้ามไปงวดหน้า)", () => {
    expect(resumeNextDate(item("2026-01-05"), "2026-03-05")).toBe("2026-03-05")
    expect(resumeNextDate(item("2026-03-01", "weekly"), "2026-03-15")).toBe("2026-03-15")
  })
  it("รายสัปดาห์: งวดแรกที่ >= วันนี้ คงวันในสัปดาห์", () => {
    expect(resumeNextDate(item("2026-03-01", "weekly"), "2026-03-16")).toBe("2026-03-22")
  })
  it("ข้ามปี และรายปี (29 ก.พ. clamp)", () => {
    expect(resumeNextDate(item("2025-11-15"), "2026-01-16")).toBe("2026-02-15")
    expect(resumeNextDate(item("2024-05-10", "yearly"), "2026-12-22")).toBe("2027-05-10")
    expect(resumeNextDate(item("2024-02-29", "yearly"), "2026-01-01")).toBe("2026-02-28")
  })
  it("next_date >= วันนี้ -> ไม่เปลี่ยน", () => {
    expect(resumeNextDate(item("2026-12-22"), "2026-12-22")).toBe("2026-12-22")
    expect(resumeNextDate(item("2027-01-31"), "2026-12-22")).toBe("2027-01-31")
  })
})

describe("isValidCycleDay", () => {
  it.each([1, 15, 31, "1", "31", "05"])("%j ใช้ได้", (v) => {
    expect(isValidCycleDay(v)).toBe(true)
  })
  it.each([0, 32, -1, 15.5, NaN, Infinity, "", " ", "abc", "0", "32", "15.5", "1a"])("%j ใช้ไม่ได้", (v) => {
    expect(isValidCycleDay(v)).toBe(false)
  })
})
