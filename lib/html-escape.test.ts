import { describe, it, expect } from "vitest"
import { escapeHtml } from "./html-escape"

describe("escapeHtml", () => {
  it("escapes special characters", () => {
    expect(escapeHtml(`& < > " '`)).toBe("&amp; &lt; &gt; &quot; &#39;")
  })
  it("neutralizes tags", () => {
    expect(escapeHtml("<img src=x onerror=alert(1)>")).not.toContain("<")
  })
  it("handles null/undefined", () => {
    expect(escapeHtml(null)).toBe("")
    expect(escapeHtml(undefined)).toBe("")
  })
  it("keeps plain Thai text", () => {
    expect(escapeHtml("ข้าวมันไก่ 50")).toBe("ข้าวมันไก่ 50")
  })
  it("does not double-escape in one pass order", () => {
    expect(escapeHtml("&lt;")).toBe("&amp;lt;")
  })
})
