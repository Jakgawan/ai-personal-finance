import { describe, expect, it } from "vitest"
import { mergeBatchRows, sumBatchExpense, type BatchRow } from "./batch-entry"

const row = (id: string, amount: number | string, extra: Partial<BatchRow> = {}): BatchRow => ({
  id,
  name: id,
  amount,
  type: "expense",
  ...extra,
})

const ids = (rows: BatchRow[]): string[] => rows.map(r => r.id)

describe("sumBatchExpense", () => {
  it("returns 0 for an empty list", () => {
    expect(sumBatchExpense([])).toBe(0)
  })

  it("counts regular, null-kind and missing-kind expenses", () => {
    const rows = [row("a", 10, { kind: "regular" }), row("b", 20, { kind: null }), row("c", 30)]
    expect(sumBatchExpense(rows)).toBe(60)
  })

  it.each(["saving", "investment", "bill_payment"])("excludes kind %s", kind => {
    expect(sumBatchExpense([row("a", 50), row("b", 999, { kind })])).toBe(50)
  })

  it("counts an envelope-paid regular expense", () => {
    const envelopeRow = { ...row("a", 75, { kind: "regular" }), envelope_id: "env-1" }
    expect(sumBatchExpense([envelopeRow, row("b", 25)])).toBe(100)
  })

  it("ignores income of every kind, including savings withdrawals", () => {
    const rows = [
      row("a", 40),
      row("b", 1000, { type: "income" }),
      row("c", 500, { type: "income", kind: "regular" }),
      row("d", 300, { type: "income", kind: "saving" }),
      row("e", 200, { type: "income", kind: "investment" }),
    ]
    expect(sumBatchExpense(rows)).toBe(40)
  })

  it("returns 0 when nothing qualifies", () => {
    const rows = [row("a", 100, { type: "income" }), row("b", 100, { kind: "saving" })]
    expect(sumBatchExpense(rows)).toBe(0)
  })

  it("adds numeric strings as numbers, not by concatenation", () => {
    const result = sumBatchExpense([row("a", "60"), row("b", "40"), row("c", 5)])
    expect(result).toBe(105)
  })

  it("keeps decimals", () => {
    expect(sumBatchExpense([row("a", 60.25), row("b", "39.75")])).toBe(100)
    expect(sumBatchExpense([row("a", "0.10"), row("b", "0.20")])).toBeCloseTo(0.3, 10)
  })

  it("treats an empty-string amount as 0", () => {
    expect(sumBatchExpense([row("a", ""), row("b", 15)])).toBe(15)
  })

  it("ignores a bad amount on a row that is excluded anyway", () => {
    const rows = [row("a", "abc", { type: "income" }), row("b", NaN, { kind: "saving" }), row("c", 15)]
    expect(sumBatchExpense(rows)).toBe(15)
  })

  it("does not return NaN for a non-numeric string amount", () => {
    expect(sumBatchExpense([row("a", "abc"), row("b", 15)])).not.toBeNaN()
  })

  it("does not return NaN for a NaN amount", () => {
    expect(sumBatchExpense([row("a", NaN), row("b", 15)])).not.toBeNaN()
  })
})

describe("mergeBatchRows", () => {
  it("returns an empty list when both are empty", () => {
    expect(mergeBatchRows([], [])).toEqual([])
  })

  it("returns the loaded rows in order when current is empty", () => {
    expect(ids(mergeBatchRows([], [row("b", 1), row("a", 2), row("c", 3)]))).toEqual(["b", "a", "c"])
  })

  it("keeps the current rows when loaded is empty", () => {
    expect(ids(mergeBatchRows([row("b", 1), row("a", 2)], []))).toEqual(["b", "a"])
  })

  it("puts current rows first, then loaded rows, without sorting", () => {
    const result = mergeBatchRows([row("z", 1), row("m", 2)], [row("y", 3), row("a", 4)])
    expect(ids(result)).toEqual(["z", "m", "y", "a"])
  })

  it("drops loaded duplicates and keeps the current version and position", () => {
    const current = [row("new", 10), row("shared", 20, { name: "current" })]
    const loaded = [row("old1", 1), row("shared", 99, { name: "loaded" }), row("new", 10), row("old2", 2)]
    const result = mergeBatchRows(current, loaded)
    expect(ids(result)).toEqual(["new", "shared", "old1", "old2"])
    expect(result[1]).toEqual(current[1])
  })

  it("adds nothing when every loaded row is already current", () => {
    const current = [row("a", 1), row("b", 2)]
    expect(ids(mergeBatchRows(current, [row("b", 2), row("a", 1)]))).toEqual(["a", "b"])
  })

  it("keeps different ids that have the same name and amount", () => {
    const result = mergeBatchRows([row("1", 50, { name: "coffee" })], [row("2", 50, { name: "coffee" })])
    expect(ids(result)).toEqual(["1", "2"])
  })

  it("does not mutate its inputs", () => {
    const current = [row("a", 1)]
    const loaded = [row("a", 1), row("b", 2)]
    mergeBatchRows(current, loaded)
    expect(ids(current)).toEqual(["a"])
    expect(ids(loaded)).toEqual(["a", "b"])
  })

  it("does not double count a saved row that the load also returns", () => {
    const merged = mergeBatchRows([row("a", 60.25)], [row("a", "60.25"), row("b", "39.75")])
    expect(sumBatchExpense(merged)).toBe(100)
  })
})
