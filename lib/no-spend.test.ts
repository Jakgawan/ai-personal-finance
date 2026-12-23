import { describe, it, expect } from "vitest"
import { noSpendCardState } from "./no-spend"
import {
  NO_ENTRY_TODAY_TEXT,
  pickInsight,
  type BudgetTransaction,
  type DailyBudget,
  type Insight,
} from "./daily-budget"

const TODAY = "2026-12-22"
const TOMORROW = "2026-12-23"
const YESTERDAY = "2026-12-21"

const card: Insight = { parts: [{ text: NO_ENTRY_TODAY_TEXT }] }
const categoryCard: Insight = { parts: [{ text: "สัปดาห์นี้หมวด " }], caption: "x" }

const budget: DailyBudget = {
  cycleStart: "2026-12-01",
  cycleEnd: "2026-12-31",
  daysLeftInclToday: 10,
  cycleIncome: 10000,
  cycleExpense: 0,
  cycleBalance: 10000,
  todayExpense: 0,
  expenseBeforeToday: 0,
  startOfTodayBalance: 10000,
  todayBudget: 1000,
  availableToday: 1000,
  state: "ok",
  tomorrowBudget: 1111,
}

describe("noSpendCardState", () => {
  it("offers when there is a card, no entry today and no row", () => {
    expect(noSpendCardState(card, false, false)).toBe("offer")
  })

  it("shows recorded when there is no entry today and the row exists", () => {
    expect(noSpendCardState(card, false, true)).toBe("recorded")
  })

  it("is not tied to the no-entry text: any insight card can carry the offer", () => {
    expect(noSpendCardState(categoryCard, false, false)).toBe("offer")
    expect(noSpendCardState(categoryCard, false, true)).toBe("recorded")
  })

  it("is none when today has an entry, whether or not the row exists", () => {
    expect(noSpendCardState(card, true, false)).toBe("none")
    expect(noSpendCardState(card, true, true)).toBe("none")
  })

  it("is none without an insight card", () => {
    expect(noSpendCardState(null, false, false)).toBe("none")
    expect(noSpendCardState(null, false, true)).toBe("none")
    expect(noSpendCardState(null, true, true)).toBe("none")
  })

  // hasRow = null: the row could not be loaded, so neither offer nor recorded may be claimed
  it("is none while the row is unknown", () => {
    expect(noSpendCardState(card, false, null)).toBe("none")
  })
})

describe("pickInsight no-entry fallback", () => {
  const isFallback = (txs: BudgetTransaction[]) =>
    pickInsight(txs, budget, TODAY)?.parts.map(p => p.text).join("") === NO_ENTRY_TODAY_TEXT

  it("uses exactly NO_ENTRY_TODAY_TEXT, with no caption", () => {
    expect(pickInsight([], budget, TODAY)).toEqual({ parts: [{ text: NO_ENTRY_TODAY_TEXT }] })
  })

  it("still shows when the only transactions are past or future dated", () => {
    expect(isFallback([{ date: YESTERDAY, type: "expense", amount: 50 }])).toBe(true)
    expect(isFallback([{ date: TOMORROW, type: "expense", amount: 50 }])).toBe(true)
  })

  it.each([
    ["expense", { type: "expense", kind: "regular" }],
    ["income", { type: "income", kind: "regular" }],
    ["saving deposit", { type: "expense", kind: "saving" }],
    ["saving withdrawal", { type: "income", kind: "saving" }],
    ["investment", { type: "expense", kind: "investment" }],
    ["bill payment", { type: "expense", kind: "bill_payment" }],
  ])("is gone once today has a %s", (_name, tx) => {
    expect(pickInsight([{ date: TODAY, amount: 50, ...tx }], budget, TODAY)).toBeNull()
  })
})
