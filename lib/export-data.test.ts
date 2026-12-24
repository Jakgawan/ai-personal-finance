import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { SupabaseClient } from "@supabase/supabase-js"
import ts from "typescript"
import { describe, expect, it } from "vitest"
import { EXPORT_EXCLUDED, EXPORT_TABLES, exportAllData, exportFilename } from "./export-data"
import { PAGE_SIZE } from "./fetch-all"

type Call = {
  table: string
  select: string
  eq: [string, string]
  order: string
  range: [number, number]
}

// Minimal fake of the query chain: from().select().eq().order().range()
function fakeSupabase(failTable?: string) {
  const calls: Call[] = []
  const client = {
    from: (table: string) => ({
      select: (select: string) => ({
        eq: (column: string, value: string) => ({
          order: (order: string) => ({
            range: async (from: number, to: number) => {
              calls.push({ table, select, eq: [column, value], order, range: [from, to] })
              if (table === failTable) return { data: null, error: { message: "boom" } }
              return { data: [{ id: `${table}-1`, user_id: value }], error: null }
            },
          }),
        }),
      }),
    }),
  }
  return { client: client as unknown as SupabaseClient, calls }
}

describe("exportFilename", () => {
  it("builds finance-export-YYYYMMDD-HHmm.json", () => {
    expect(exportFilename(new Date("2026-12-23T07:00:00Z"))).toMatch(/^finance-export-\d{8}-\d{4}\.json$/)
  })
})

describe("exportAllData", () => {
  it("returns every included table with user id and timestamp", async () => {
    const { client } = fakeSupabase()
    const result = await exportAllData(client, "user-1")
    if (!result.ok) throw new Error("expected ok")
    expect(EXPORT_TABLES).toHaveLength(13)
    expect(Object.keys(result.payload.tables)).toEqual(EXPORT_TABLES)
    expect(result.payload.tables.transactions).toEqual([{ id: "transactions-1", user_id: "user-1" }])
    expect(result.payload.user_id).toBe("user-1")
    expect(new Date(result.payload.exported_at).toISOString()).toBe(result.payload.exported_at)
    expect(result.filename).toMatch(/^finance-export-\d{8}-\d{4}\.json$/)
  })

  it("filters every table by user_id, selects all columns, and orders by a unique key", async () => {
    const { client, calls } = fakeSupabase()
    await exportAllData(client, "user-1")
    expect(calls.map((c) => c.table)).toEqual(EXPORT_TABLES)
    for (const call of calls) {
      expect(call.select).toBe("*")
      expect(call.eq).toEqual(["user_id", "user-1"])
      expect(call.order).toBe(call.table === "financial_profile" ? "user_id" : "id")
      expect(call.range).toEqual([0, PAGE_SIZE - 1])
    }
  })

  it("does not include excluded tables", async () => {
    const { client } = fakeSupabase()
    const result = await exportAllData(client, "user-1")
    if (!result.ok) throw new Error("expected ok")
    for (const name of ["push_subscriptions", "businesses", "business_transactions", "chat_history"]) {
      expect(Object.keys(result.payload.tables)).not.toContain(name)
    }
  })

  it("stops at the first failing table and returns it instead of throwing", async () => {
    const { client, calls } = fakeSupabase("pay_cycles")
    const result = await exportAllData(client, "user-1")
    expect(result).toEqual({ ok: false, failedTable: "pay_cycles", message: "boom" })
    expect(calls[calls.length - 1].table).toBe("pay_cycles")
  })

  it("never queries an excluded table by name in the source", () => {
    const src = readFileSync(join(__dirname, "export-data.ts"), "utf8")
    for (const name of EXPORT_EXCLUDED) {
      expect(src).not.toContain(`from("${name}"`)
    }
  })
})

function isRevokeDeferred60s(source: string): boolean {
  const sf = ts.createSourceFile("DataSection.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const all: ts.Node[] = []
  const visit = (n: ts.Node) => {
    all.push(n)
    ts.forEachChild(n, visit)
  }
  visit(sf)

  const revokeCalls = all.filter(
    (n): n is ts.CallExpression =>
      ts.isCallExpression(n) && n.expression.getText(sf) === "URL.revokeObjectURL",
  )
  if (revokeCalls.length === 0) return false

  return revokeCalls.every((revokeCall) => {
    let cur: ts.Node | undefined = revokeCall.parent
    while (cur) {
      if (
        ts.isCallExpression(cur) &&
        /^(window\.|globalThis\.)?setTimeout$/.test(cur.expression.getText(sf)) &&
        cur.arguments.length >= 2 &&
        revokeCall.pos >= cur.arguments[0].pos &&
        revokeCall.end <= cur.arguments[0].end &&
        ts.isNumericLiteral(cur.arguments[1]) &&
        Number(cur.arguments[1].text.replace(/_/g, "")) === 60000
      ) {
        return true
      }
      cur = cur.parent
    }
    return false
  })
}

describe("DataSection export UI & Blob revocation", () => {
  const dataSectionPath = join(__dirname, "../app/settings/components/DataSection.tsx")

  it("uses 'สินทรัพย์และหนี้สิน' and removes 'สินทรัพย์/หนี้สินระยะยาว' in the summary text", () => {
    const src = readFileSync(dataSectionPath, "utf8")
    expect(src).toContain("สินทรัพย์และหนี้สิน")
    expect(src).not.toContain("สินทรัพย์/หนี้สินระยะยาว")
  })

  it("revokes the Blob URL inside setTimeout(..., 60_000) rather than synchronously in handleDownload", () => {
    expect(isRevokeDeferred60s(`function f(u: string) { URL.revokeObjectURL(u) }`)).toBe(false)
    expect(isRevokeDeferred60s(`function f(u: string) { setTimeout(() => URL.revokeObjectURL(u), 1000) }`)).toBe(false)
    expect(isRevokeDeferred60s(`function f(u: string) { setTimeout(() => URL.revokeObjectURL(u), 60_000) }`)).toBe(true)

    const src = readFileSync(dataSectionPath, "utf8")
    expect(isRevokeDeferred60s(src)).toBe(true)
  })
})

