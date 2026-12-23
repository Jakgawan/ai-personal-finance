import { describe, expect, it } from "vitest"
import { labelForDate, stepDate } from "./date-stepper"

const TODAY = "2026-12-23"
const RELATIVE = /^(วันนี้|เมื่อวาน|\d+ วันก่อน)$/

describe("stepDate", () => {
  it("steps back one day", () => {
    expect(stepDate("2026-12-23", -1)).toBe("2026-12-22")
  })

  it("rolls over months, years and leap days", () => {
    expect(stepDate("2026-12-01", -1)).toBe("2026-11-30")
    expect(stepDate("2027-01-01", -1)).toBe("2026-12-31")
    expect(stepDate("2024-02-29", 1)).toBe("2024-03-01")
  })

  it("returns invalid input unchanged", () => {
    expect(stepDate("not-a-date", -1)).toBe("not-a-date")
  })
})

// The stepper disables "next" with `date >= today`, which relies on ISO strings sorting chronologically
describe("ISO date ordering", () => {
  it("orders stepped dates as strings, across a year boundary too", () => {
    expect(stepDate(TODAY, 1) >= TODAY).toBe(true)
    expect(stepDate("2025-12-31", 1) >= "2025-12-31").toBe(true)
    expect(stepDate(TODAY, -1) >= TODAY).toBe(false)
  })
})

describe("labelForDate", () => {
  it("uses relative labels for today and the past 6 days", () => {
    expect(labelForDate("2026-12-23", TODAY)).toBe("วันนี้")
    expect(labelForDate("2026-12-22", TODAY)).toBe("เมื่อวาน")
    expect(labelForDate("2026-12-21", TODAY)).toBe("2 วันก่อน")
    expect(labelForDate("2026-12-17", TODAY)).toBe("6 วันก่อน")
  })

  it("uses the short date form for 7+ days ago", () => {
    const label = labelForDate("2026-12-16", TODAY)
    expect(label).not.toBe("")
    expect(label).not.toMatch(RELATIVE)
  })

  it("uses the short date form for future dates", () => {
    const label = labelForDate("2026-12-24", TODAY)
    expect(label).not.toBe("")
    expect(label).not.toMatch(RELATIVE)
  })

  it("returns an empty string for invalid input", () => {
    expect(labelForDate("garbage", TODAY)).toBe("")
  })
})
