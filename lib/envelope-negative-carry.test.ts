import { describe, expect, it } from "vitest"
import { computeCarryIns, reconcileCarryIns, type RolloverEnvelope } from "./envelope-rollover"
import type { Tx } from "./spendable"

// กติกา (ผู้ใช้ตัดสิน): รอบก่อนติดลบ (prevPeriodNegative) → ซองยกยอดทุกซองได้ carry_in = 0
// แต่ยังคืนแถว เพื่อให้ reconcileCarryIns เขียนทับยอดบวกเก่าใน DB

const prevStart = "2026-10-25"
const periodStart = "2026-11-25"

function env(id: string, amount: number | string, carry_over = true): RolloverEnvelope {
  return { id, amount, carry_over, created_at: "2026-09-01T03:00:00Z" }
}

function spend(envelope_id: string, amount: number, date = "2026-11-01", kind = "regular"): Tx {
  return { type: "expense", amount, date, envelope_id, kind } as Tx
}

// food: 1000 + 200 - 300 = 900 ; fun: "500" + 0 - 0 = 500 ; off: ไม่เปิดยกยอด
const base = {
  envelopes: [env("food", 1000), env("fun", "500"), env("off", 800, false)],
  prevStart,
  periodStart,
  prevCarryIns: new Map([["food", 200]]),
  transactions: [spend("food", 300)],
}

const normal = [
  { envelope_id: "food", period_start: periodStart, carry_in: 900 },
  { envelope_id: "fun", period_start: periodStart, carry_in: 500 },
]
const zeroed = [
  { envelope_id: "food", period_start: periodStart, carry_in: 0 },
  { envelope_id: "fun", period_start: periodStart, carry_in: 0 },
]

describe("computeCarryIns: prevPeriodNegative", () => {
  it("true: เงินเหลือในซอง (รวมยอดยกมาเดิม) ไม่ถูกยก แต่ยังคืนแถวของซองเดิมด้วย 0", () => {
    expect(computeCarryIns({ ...base, prevPeriodNegative: true })).toEqual(zeroed)
  })

  it("false: ยกยอดตามปกติ", () => {
    expect(computeCarryIns({ ...base, prevPeriodNegative: false })).toEqual(normal)
  })

  it("ไม่ส่ง flag: ยกยอดตามปกติ", () => {
    expect(computeCarryIns(base)).toEqual(normal)
  })

  it("ปกติ: นับเฉพาะรายจ่าย regular ของซองในช่วง [prevStart, periodStart)", () => {
    const rows = computeCarryIns({
      ...base,
      envelopes: [env("food", 1000)],
      prevCarryIns: new Map(),
      prevPeriodNegative: false,
      transactions: [
        spend("food", 100, prevStart),
        spend("food", 50, "2026-11-24"),
        spend("food", 7, "2026-10-24"),
        spend("food", 9, periodStart),
        spend("food", 11, "2026-11-01", "saving"),
        spend("other", 13),
      ],
    })
    expect(rows).toEqual([{ envelope_id: "food", period_start: periodStart, carry_in: 850 }])
  })

  it("ปกติ: ใช้เกินซอง หรือเหลือไม่ถึง 0.5 = 0", () => {
    const rows = computeCarryIns({
      ...base,
      envelopes: [env("over", 100), env("tiny", 100)],
      prevCarryIns: new Map(),
      transactions: [spend("over", 150), spend("tiny", 99.6)],
    })
    expect(rows.map((r) => r.carry_in)).toEqual([0, 0])
  })
})

describe("reconcileCarryIns หลังรอบก่อนติดลบ", () => {
  it("ยอดบวกที่เก็บไว้เดิม ถูกคืนเป็นแถว 0 ให้เขียนทับ", () => {
    const computed = computeCarryIns({ ...base, prevPeriodNegative: true })
    const stored = new Map([
      ["food", 900],
      ["fun", 500],
    ])
    expect(reconcileCarryIns(stored, computed)).toEqual(zeroed)
  })

  it("ยอดที่เก็บไว้เป็น 0 อยู่แล้ว ไม่ต้องเขียนซ้ำ", () => {
    const computed = computeCarryIns({ ...base, prevPeriodNegative: true })
    const stored = new Map([
      ["food", 0],
      ["fun", 0],
    ])
    expect(reconcileCarryIns(stored, computed)).toEqual([])
  })
})
