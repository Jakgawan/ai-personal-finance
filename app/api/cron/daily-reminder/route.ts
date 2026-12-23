import { timingSafeEqual } from "node:crypto"
import { NextRequest, NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase-admin"
import { getWebPush, sendPush } from "@/lib/push"
import { capPerUser, isAllowedPushEndpoint } from "@/lib/push-endpoint"
import {
  buildReminderMessage,
  computeReminderSpendable,
  reminderTxSince,
  type ReminderCarryIn,
  type ReminderEnvelope,
  type ReminderMessage,
  type ReminderOpeningRow,
} from "@/lib/reminder-message"
import { earlyPaydayFromProfile, type IncomeSourceSchedule, type PayCycleLike } from "@/lib/income-schedule"
import type { Tx } from "@/lib/spendable"

export const dynamic = "force-dynamic"
export const maxDuration = 60

const PAGE_SIZE = 1000
// เวลารวมสูงสุดของการอ่านยอดเงิน — เกินนี้ส่งข้อความเดิม เพื่อให้ยังส่งแจ้งเตือนทันก่อน maxDuration
const AMOUNT_LOOKUP_MS = 20_000
const MAX_SUBS_PER_USER = 5

type SubRow = { user_id: string; endpoint: string; p256dh: string; auth: string }

type Owned<T> = T & { user_id: string }
type ProfileRow = {
  target_date: string | null
  hide_reminder_amount: boolean | null
  early_payday: string | null
  early_payday_for: string | null
  last_period_decided: string | null
}
type PageResult<T> = PromiseLike<{ data: T[] | null; error: unknown }>

// อ่านทุกหน้า (เพดาน 1000 แถวของ Supabase) — อ่านพลาด throw ให้ผู้เรียกใช้ข้อความเดิมแทน
async function fetchAll<T>(page: (from: number, to: number) => PageResult<T>): Promise<T[]> {
  const out: T[] = []
  // ข้อมูลเปลี่ยนระหว่างหน้า แถวเดิมอาจโผล่ซ้ำ -> ตัดซ้ำด้วย id (เก็บแถวแรก)
  const seen = new Set<unknown>()
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await page(from, from + PAGE_SIZE - 1)
    if (error) throw new Error("read failed")
    const rows = data ?? []
    for (const r of rows) {
      const id = (r as { id?: unknown }).id
      if (id !== undefined && id !== null) {
        if (seen.has(id)) continue
        seen.add(id)
      }
      out.push(r)
    }
    if (rows.length < PAGE_SIZE) return out
  }
}

function groupByUser<T>(rows: Owned<T>[]): Map<string, Owned<T>[]> {
  const map = new Map<string, Owned<T>[]>()
  for (const r of rows) {
    const list = map.get(r.user_id)
    if (list) list.push(r)
    else map.set(r.user_id, [r])
  }
  return map
}

// รอ promise ไม่เกิน ms — หมดเวลา reject
async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), ms)
  })
  try {
    return await Promise.race([promise, timeout])
  } finally {
    clearTimeout(timer)
  }
}

// ข้อความแจ้งเตือนรายคน (พร้อมยอด "วันนี้ใช้ได้อีก") ของผู้ใช้ 1 ชุด
async function loadMessages(
  admin: NonNullable<ReturnType<typeof createAdminClient>>,
  ids: string[],
  today: string
): Promise<Map<string, ReminderMessage>> {
  const [openings, sources, cycles, profiles, envelopes] = await Promise.all([
    fetchAll<Owned<ReminderOpeningRow>>((from, to) =>
      admin.from("opening_balances").select("id, user_id, amount, opening_date, created_at")
        .in("user_id", ids).order("id", { ascending: true }).range(from, to)
    ),
    fetchAll<Owned<IncomeSourceSchedule>>((from, to) =>
      admin.from("income_sources").select("id, user_id, schedule_type, monthly_days")
        .in("user_id", ids).order("id", { ascending: true }).range(from, to)
    ),
    fetchAll<Owned<PayCycleLike>>((from, to) =>
      admin.from("pay_cycles").select("id, user_id, start_day")
        .in("user_id", ids).order("id", { ascending: true }).range(from, to)
    ),
    fetchAll<Owned<ProfileRow>>((from, to) =>
      admin.from("financial_profile").select("user_id, target_date, hide_reminder_amount, early_payday, early_payday_for, last_period_decided")
        .in("user_id", ids).order("user_id", { ascending: true }).range(from, to)
    ),
    fetchAll<Owned<ReminderEnvelope>>((from, to) =>
      admin.from("envelopes").select("id, name, amount, carry_over, user_id")
        .in("user_id", ids).is("archived_at", null).order("id", { ascending: true }).range(from, to)
    ),
  ])

  const openingsBy = groupByUser(openings)
  const sourcesBy = groupByUser(sources)
  const cyclesBy = groupByUser(cycles)
  const profilesBy = groupByUser(profiles)
  const envelopesBy = groupByUser(envelopes)
  const inputOf = (id: string) => ({
    today,
    earlyPayday: earlyPaydayFromProfile(profilesBy.get(id)?.[0]),
    lastPeriodDecided: profilesBy.get(id)?.[0]?.last_period_decided ?? null,
    openingRows: openingsBy.get(id) ?? [],
    incomeSources: sourcesBy.get(id) ?? [],
    payCycles: cyclesBy.get(id) ?? [],
    envelopes: envelopesBy.get(id) ?? [],
  })

  // รายการที่ต้องอ่าน: ตั้งแต่วันเก่าสุดที่สูตรของใครสักคนในชุดนี้ต้องใช้
  let since: string | null = null
  for (const id of ids) {
    const d = reminderTxSince(inputOf(id))
    if (d !== null && (since === null || d < since)) since = d
  }
  let transactions: Owned<Tx>[] = []
  if (since !== null) {
    const sinceDate: string = since
    transactions = await fetchAll<Owned<Tx>>((from, to) =>
      admin.from("transactions").select("id, user_id, date, type, amount, kind, envelope_id")
        .in("user_id", ids).gte("date", sinceDate).order("id", { ascending: true }).range(from, to)
    )
  }
  const txBy = groupByUser(transactions)

  // เงินยกมาของซอง (อ่านอย่างเดียว หน้าแรกเป็นคนบันทึก) — since ไม่เกินวันเริ่มรอบของทุกคนที่มีซอง
  // อ่านพลาด throw เหมือนการอ่านอื่น -> ใช้ข้อความเดิมแบบไม่มียอด
  let carryIns: Owned<ReminderCarryIn>[] = []
  if (since !== null && envelopes.some((e) => e.carry_over)) {
    const sinceDate: string = since
    carryIns = await fetchAll<Owned<ReminderCarryIn>>((from, to) =>
      admin.from("envelope_period_balances").select("id, user_id, envelope_id, period_start, carry_in")
        .in("user_id", ids).gte("period_start", sinceDate).order("id", { ascending: true }).range(from, to)
    )
  }
  const carryBy = groupByUser(carryIns)

  const messages = new Map<string, ReminderMessage>()
  for (const id of ids) {
    const profile = profilesBy.get(id)?.[0]
    const spend = computeReminderSpendable({
      ...inputOf(id),
      transactions: txBy.get(id) ?? [],
      carryIns: carryBy.get(id) ?? [],
      targetDate: profile?.target_date ?? null,
    })
    messages.set(id, buildReminderMessage(spend, profile?.hide_reminder_amount === true))
  }
  return messages
}

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  const expected = Buffer.from(`Bearer ${secret ?? ""}`)
  const given = Buffer.from(req.headers.get("authorization") ?? "")
  if (!secret || given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 })
  }

  const admin = createAdminClient()
  const wp = getWebPush()
  if (!admin || !wp) return NextResponse.json({ error: "not_configured" }, { status: 500 })

  // วันนี้ตามเวลาไทย (YYYY-MM-DD) และเที่ยงคืนของวันนี้ในเขตเวลาไทย
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date())
  const startIso = `${today}T00:00:00+07:00`

  // อ่าน subscription ทีละ 1000 แถว (เพดานของ Supabase) จนกว่าหน้าสุดท้ายจะไม่เต็ม
  const rows: SubRow[] = []
  const seenSubs = new Set<string>()
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data: subs, error: subsError } = await admin
      .from("push_subscriptions")
      .select("user_id, endpoint, p256dh, auth")
      .order("user_id", { ascending: true })
      .order("endpoint", { ascending: true })
      .range(from, from + PAGE_SIZE - 1)
    if (subsError) return NextResponse.json({ error: "db" }, { status: 500 })
    const page: SubRow[] = subs ?? []
    // ข้าม endpoint ที่ไม่ใช่ push service ของเบราว์เซอร์ที่รู้จัก
    for (const r of page) {
      // subscription ไม่ได้อ่าน id -> ตัดซ้ำด้วย user_id + endpoint
      const key = JSON.stringify([r.user_id, r.endpoint])
      if (seenSubs.has(key) || !isAllowedPushEndpoint(r.endpoint)) continue
      seenSubs.add(key)
      rows.push(r)
    }
    if (page.length < PAGE_SIZE) break
  }
  if (rows.length === 0) {
    return NextResponse.json({ subscriptions: 0, usersSkipped: 0, sent: 0, gone: 0, failed: 0 })
  }

  const userIds = Array.from(new Set(rows.map((r) => r.user_id)))
  const recorded = new Set<string>()
  for (let i = 0; i < userIds.length; i += 200) {
    const chunk = userIds.slice(i, i + 200)
    // แบ่งหน้าทีละ 1000 แถว กันผลเกินเพดานแล้วตกหล่นคนที่บันทึกแล้ว
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await admin
        .from("transactions")
        .select("user_id")
        .in("user_id", chunk)
        .or(`date.eq.${today},created_at.gte.${startIso}`)
        .order("id", { ascending: true })
        .range(from, from + PAGE_SIZE - 1)
      // ถ้าตรวจไม่ได้ ไม่ส่งอะไรเลย กันเตือนคนที่บันทึกแล้ว
      if (error) return NextResponse.json({ error: "db" }, { status: 500 })
      for (const t of data ?? []) recorded.add(t.user_id as string)
      if ((data ?? []).length < PAGE_SIZE) break
    }
    // คนที่กด "วันนี้ไม่ได้ใช้เงิน" ถือว่าบันทึกแล้ว ไม่ต้องเตือน
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await admin
        .from("no_spend_days")
        .select("user_id")
        .in("user_id", chunk)
        .eq("day", today)
        .order("id", { ascending: true })
        .range(from, from + PAGE_SIZE - 1)
      // ยังไม่ได้สร้างตาราง (42P01 = Postgres, PGRST205 = Supabase API) -> ถือว่าไม่มีแถว เตือนตามปกติ
      if (error && (error.code === "42P01" || error.code === "PGRST205")) break
      if (error) return NextResponse.json({ error: "db" }, { status: 500 })
      for (const d of data ?? []) recorded.add(d.user_id as string)
      if ((data ?? []).length < PAGE_SIZE) break
    }
  }

  const targets = capPerUser(rows, MAX_SUBS_PER_USER).filter((r) => !recorded.has(r.user_id))
  const usersSkipped = userIds.filter((id) => recorded.has(id)).length

  // ข้อความรายคน — ชุดไหนอ่านข้อมูลไม่สำเร็จ (รวมถึงยังไม่ได้เพิ่มคอลัมน์) ใช้ข้อความเดิมแบบไม่มียอด
  const messages = new Map<string, ReminderMessage>()
  const targetIds = Array.from(new Set(targets.map((r) => r.user_id)))
  const deadline = Date.now() + AMOUNT_LOOKUP_MS
  for (let i = 0; i < targetIds.length; i += 200) {
    const remaining = deadline - Date.now()
    if (remaining <= 0) break
    try {
      const chunkMessages = await withTimeout(loadMessages(admin, targetIds.slice(i, i + 200), today), remaining)
      chunkMessages.forEach((message, id) => messages.set(id, message))
    } catch {
      console.error("cron amount lookup failed")
    }
  }
  const genericMessage = buildReminderMessage(null, true)

  let sent = 0
  let gone = 0
  let failed = 0
  for (let i = 0; i < targets.length; i += 10) {
    const batch = targets.slice(i, i + 10)
    const results = await Promise.all(
      batch.map(async (t) => {
        const result = await sendPush(wp, t, {
          ...(messages.get(t.user_id) ?? genericMessage),
          url: "/?quickadd=1",
          tag: "daily-reminder",
        })
        if (result === "gone") {
          const { error } = await admin
            .from("push_subscriptions")
            .delete()
            .eq("user_id", t.user_id)
            .eq("endpoint", t.endpoint)
          if (error) console.error("cron cleanup failed")
        }
        return result
      })
    )
    for (const r of results) {
      if (r === "ok") sent++
      else if (r === "gone") gone++
      else failed++
    }
  }

  return NextResponse.json({ subscriptions: rows.length, usersSkipped, sent, gone, failed })
}
