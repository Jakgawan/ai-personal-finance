import { describe, expect, it } from "vitest"
import { fetchAllRows, MAX_PAGES, PAGE_SIZE, type PageResult } from "./fetch-all"

type Row = { id: number }
type Err = { message: string; code?: string }

const makeRows = (n: number): Row[] => Array.from({ length: n }, (_, i) => ({ id: i }))

// Fake Supabase builder backed by an array: range() is inclusive and capped at 1,000 rows.
// override() can replace the response of a given page (0-based).
function fakeSource(rows: Row[], override?: (page: number) => PageResult<Row, Err> | undefined) {
  const ranges: [number, number][] = []
  let builders = 0
  const makeQuery = () => {
    builders++
    let used = false
    return {
      range: async (from: number, to: number): Promise<PageResult<Row, Err>> => {
        if (used) throw new Error("query builder reused across pages")
        used = true
        const page = ranges.length
        ranges.push([from, to])
        return override?.(page) ?? { data: rows.slice(from, Math.min(to + 1, from + 1000)), error: null }
      },
    }
  }
  return { makeQuery, ranges, builderCount: () => builders }
}

const expectedRanges = (pages: number): [number, number][] =>
  Array.from({ length: pages }, (_, i) => [i * 1000, i * 1000 + 999])

describe("fetchAllRows", () => {
  it("uses a page size of 1000 and a 50 page cap", () => {
    expect(PAGE_SIZE).toBe(1000)
    expect(MAX_PAGES).toBe(50)
  })

  // Regression: a single un-paged read returned only the first 1,000 rows.
  it("returns all 2,345 rows of a large account, in page order", async () => {
    const rows = makeRows(2345)
    const src = fakeSource(rows)
    const result = await fetchAllRows(src.makeQuery)
    expect(result.error).toBeNull()
    expect(result.data).toHaveLength(2345)
    expect(result.data).toEqual(rows)
    expect(src.ranges).toEqual(expectedRanges(3))
    expect(src.builderCount()).toBe(3)
  })

  it.each([
    [0, 1],
    [999, 1],
    [1000, 2], // full first page -> one more (empty) page is needed
    [1001, 2],
    [2000, 3],
  ])("%i rows are read in %i request(s)", async (count, pages) => {
    const rows = makeRows(count)
    const src = fakeSource(rows)
    const result = await fetchAllRows(src.makeQuery)
    expect(result).toEqual({ data: rows, error: null })
    expect(src.ranges).toEqual(expectedRanges(pages))
    expect(src.builderCount()).toBe(pages)
  })

  it("treats null data as an empty first page", async () => {
    const src = fakeSource([], () => ({ data: null, error: null }))
    expect(await fetchAllRows(src.makeQuery)).toEqual({ data: [], error: null })
    expect(src.ranges).toEqual(expectedRanges(1))
  })

  it("treats null data on a later page as the end and keeps earlier rows", async () => {
    const rows = makeRows(1000)
    const src = fakeSource(rows, (page) => (page === 1 ? { data: null, error: null } : undefined))
    expect(await fetchAllRows(src.makeQuery)).toEqual({ data: rows, error: null })
    expect(src.ranges).toEqual(expectedRanges(2))
  })

  it("returns the error and no data when the first page fails", async () => {
    const error = { message: "boom" }
    const src = fakeSource(makeRows(10), () => ({ data: null, error }))
    const result = await fetchAllRows(src.makeQuery)
    expect(result.data).toBeNull()
    expect(result.error).toBe(error)
    expect(src.ranges).toHaveLength(1)
  })

  // Partial data would produce wrong money totals.
  it("returns no partial data when page 2 fails, and stops there", async () => {
    const error = { message: "timeout", code: "57014" }
    const src = fakeSource(makeRows(2345), (page) => (page === 1 ? { data: null, error } : undefined))
    const result = await fetchAllRows(src.makeQuery)
    expect(result.data).toBeNull()
    expect(result.error).toBe(error)
    expect(src.ranges).toEqual(expectedRanges(2))
  })

  it("treats a page with both data and error as a failure", async () => {
    const error = { message: "bad" }
    const src = fakeSource(makeRows(5), () => ({ data: makeRows(5), error }))
    const result = await fetchAllRows(src.makeQuery)
    expect(result).toEqual({ data: null, error })
  })

  it("still succeeds at 49,999 rows (the 50th page is short)", async () => {
    const src = fakeSource(makeRows(49_999))
    const result = await fetchAllRows(src.makeQuery)
    expect(result.error).toBeNull()
    expect(result.data).toHaveLength(49_999)
    expect(result.data?.at(-1)).toEqual({ id: 49_998 })
    expect(src.ranges).toEqual(expectedRanges(50))
  })

  it.each([50_000, 50_001])("errors instead of returning truncated data at %i rows", async (count) => {
    const src = fakeSource(makeRows(count))
    const result = await fetchAllRows(src.makeQuery)
    expect(result.data).toBeNull()
    expect(result.error?.message).toBeTruthy()
    expect(src.ranges).toEqual(expectedRanges(50))
  })
})
