import type { SupabaseClient } from "@supabase/supabase-js"
import { fetchAllRows } from "./fetch-all"

export type ExportTableName =
  | "transactions"
  | "categories"
  | "financial_profile"
  | "income_sources"
  | "pay_cycles"
  | "opening_balances"
  | "assets"
  | "liabilities_long"
  | "envelopes"
  | "envelope_period_balances"
  | "no_spend_days"
  | "recurring_transactions"
  | "planning_items"

export const EXPORT_TABLES: ExportTableName[] = [
  "transactions",
  "categories",
  "financial_profile",
  "income_sources",
  "pay_cycles",
  "opening_balances",
  "assets",
  "liabilities_long",
  "envelopes",
  "envelope_period_balances",
  "no_spend_days",
  "recurring_transactions",
  "planning_items",
]

// Tables explicitly excluded (documented here so a future table addition triggers a review).
export const EXPORT_EXCLUDED: string[] = [
  "push_subscriptions",
  "businesses",
  "business_transactions",
  "chat_history",
]

export type ExportPayload = {
  exported_at: string // ISO 8601 UTC
  user_id: string
  tables: Partial<Record<ExportTableName, unknown[]>>
}

export type ExportResult =
  | { ok: true; payload: ExportPayload; filename: string }
  | { ok: false; failedTable: ExportTableName; message: string }

// Build a filename using local Asia/Bangkok date.
// "finance-export-YYYYMMDD-HHmm.json"
export function exportFilename(now: Date = new Date()): string {
  // Use Intl to render Asia/Bangkok wall-clock.
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Bangkok",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(now)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00"
  return `finance-export-${get("year")}${get("month")}${get("day")}-${get("hour")}${get("minute")}.json`
}

// Fetch every included table. Stop on first failure (partial exports are misleading).
// Rows are ordered by a unique key so pages don't skip/dup (see fetchAllRows contract):
// "id" everywhere, except financial_profile which has no id column (one row per user).
export async function exportAllData(
  supabase: SupabaseClient,
  userId: string
): Promise<ExportResult> {
  const tables: Partial<Record<ExportTableName, unknown[]>> = {}
  for (const name of EXPORT_TABLES) {
    const orderKey = name === "financial_profile" ? "user_id" : "id"
    const result = await fetchAllRows(() =>
      supabase.from(name).select("*").eq("user_id", userId).order(orderKey, { ascending: true })
    )
    if (result.error) {
      const message = (result.error as { message?: string }).message || "unknown error"
      return { ok: false, failedTable: name, message }
    }
    tables[name] = result.data
  }
  return {
    ok: true,
    payload: { exported_at: new Date().toISOString(), user_id: userId, tables },
    filename: exportFilename(),
  }
}
