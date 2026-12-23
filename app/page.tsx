"use client"

import { useState, useEffect, useCallback, useMemo, useRef } from "react"
import { supabase, getCurrentUser } from "@/lib/supabase"
import Link from "next/link"
import { formatDate } from "@/lib/utils"
import { Lightbulb, Scale, X, Wallet, TriangleAlert, RefreshCw, Eye, EyeOff, PiggyBank, Mail, CircleCheck } from "lucide-react"
import AdjustBalanceModal from "@/app/components/AdjustBalanceModal"
import CarryOverModal from "@/app/components/CarryOverModal"
import { getPeriodTransition, type CarryoverPref, type PeriodTransition } from "@/lib/period-transition"
import { showToast } from "@/app/components/Toast"
import { pickActiveOpening } from "@/lib/opening-balance"
import CategoryIcon from "@/app/components/CategoryIcon"
import KindBadge from "@/app/components/KindBadge"
import { pickInsight, formatMoney, formatAmount, formatThaiShortDate, NO_ENTRY_TODAY_TEXT } from "@/lib/daily-budget"
import { todayInBangkok, addDays, getNextIncomeDate, getPreviousIncomeDate, earlyPaydayFromProfile, type EarlyPayday, type IncomeSourceSchedule } from "@/lib/income-schedule"
import { calcSpendable, getCurrentPeriod, toLegacyBudget } from "@/lib/spendable"
import { calcCarryIn } from "@/lib/period-carry-in"
import { summarizePeriod } from "@/lib/period-summary"
import { isSavingKind, computeSavingsTotals } from "@/lib/savings"
import { calcFinancialScore } from "@/lib/financial-score"
import { latestWithBalance } from "@/lib/latest-balance"
import type { EnvelopeRow } from "@/lib/envelopes"
import { computeCarryIns, envelopePeriodStarts, reconcileCarryIns, splitResetLeftover } from "@/lib/envelope-rollover"
import { noSpendCardState } from "@/lib/no-spend"
import { fetchAllRows } from "@/lib/fetch-all"
import dynamic from "next/dynamic"

// กราฟอยู่ล่างหน้า โหลดทีหลังเพื่อให้หน้าแรกเร็วขึ้น (จองความสูง 220 ไว้ไม่ให้เลย์เอาต์ขยับ)
const chartPlaceholder = () => <div style={{ height: 220 }} />
const MonthlyBarChart = dynamic(
  () => import("@/app/components/DashboardCharts").then((m) => m.MonthlyBarChart),
  { ssr: false, loading: chartPlaceholder }
)
const CategoryDonutChart = dynamic(
  () => import("@/app/components/DashboardCharts").then((m) => m.CategoryDonutChart),
  { ssr: false, loading: chartPlaceholder }
)
const CategoryColumnChart = dynamic(
  () => import("@/app/components/DashboardCharts").then((m) => m.CategoryColumnChart),
  { ssr: false, loading: chartPlaceholder }
)

type Transaction = {
  id: string
  name: string
  amount: number
  date: string
  type: string
  category: string
  kind?: string | null
  envelope_id?: string | null
  created_at?: string | null
}

type PayCycle = {
  id: string
  name: string
  start_day: number
  end_day: number
}

type CategoryInfo = {
  name: string
  icon: string
  color?: string
}

type Asset = {
  id: string
  name: string
  asset_group: string
  value: number
}

type OpeningRow = {
  id: string
  amount: number
  entered_amount: number | null
  opening_date: string
  source: string
  leftover: number | null
  leftover_from: string | null
  created_at: string
}

type ProfileState = {
  carryover_pref: CarryoverPref | null
  last_period_decided: string | null
  income_prompt_dismissed: string | null
}

type IncomeSourceRow = IncomeSourceSchedule & { amount: number | string | null }

type DashboardEnvelope = EnvelopeRow & { carry_over: boolean; carry_over_since: string | null; created_at: string }

const COLORS = ["#1D9E75", "#D85A30", "#378ADD", "#F59E0B", "#8B5CF6", "#EC4899", "#6B7280"]

// แสดงเงินแบบมีเครื่องหมาย: ติดลบ -> -฿X, ใกล้ 0 (< 0.5) -> ฿0 ให้ตรงกับ roundZero ในสูตร
const signedMoney = (x: number): string =>
  Math.abs(x) < 0.5 ? "฿0" : x < 0 ? `-฿${formatAmount(Math.abs(x))}` : `฿${formatAmount(x)}`

const getScoreColor = (score: number) => {
  if (score >= 80) return { text: "text-[#1D9E75]", label: "ยอดเยี่ยม" }
  if (score >= 60) return { text: "text-[#378ADD]", label: "ดี" }
  if (score >= 40) return { text: "text-[#F59E0B]", label: "พอใช้" }
  return { text: "text-[#D85A30]", label: "ต้องปรับปรุง" }
}
export default function Dashboard() {
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [cycles, setCycles] = useState<PayCycle[]>([])
  const [assets, setAssets] = useState<Asset[]>([])
  const [liabilities, setLiabilities] = useState<{balance: number}[]>([])  // เพิ่มบรรทัดนี้
  const [chartMode, setChartMode] = useState<"bar" | "donut" | "column" | "table">("bar")
  const [loading, setLoading] = useState(true)
  const [categories, setCategories] = useState<CategoryInfo[]>([])
  const [incomeSources, setIncomeSources] = useState<IncomeSourceRow[]>([])
  const [targetDate, setTargetDate] = useState<string | null>(null)
  const [earlyPayday, setEarlyPayday] = useState<EarlyPayday | null>(null)
  const [openingRows, setOpeningRows] = useState<OpeningRow[]>([])
  const [openingLoaded, setOpeningLoaded] = useState(false)
  const [openingError, setOpeningError] = useState(false)
  const [dataError, setDataError] = useState(false)
  const [envelopeRows, setEnvelopeRows] = useState<DashboardEnvelope[]>([])
  const [envelopesLoaded, setEnvelopesLoaded] = useState(false)
  // เงินยกมาของซองในรอบ periodStart (null = ยังไม่ได้โหลด)
  // source = ชุดรายการที่ใช้คำนวณ (โหลดรายการใหม่ = ต้องคำนวณใหม่ก่อนตัดสินยกยอด)
  const [carry, setCarry] = useState<{ periodStart: string; key: string; map: Map<string, number>; ok: boolean; source: Transaction[] } | null>(null)
  const carryQueue = useRef<Promise<void>>(Promise.resolve()) // ต่อคิวกันอ่าน/เขียนซ้อน
  const carrySeq = useRef<number>(0) // รอบล่าสุดที่ขอคำนวณ
  const carryWriteWarned = useRef<boolean>(false)
  // แถว "วันนี้ไม่ได้ใช้เงิน" ของวันที่ day (null = ยังไม่โหลด/โหลดไม่สำเร็จ -> ซ่อนฟีเจอร์)
  const [noSpend, setNoSpend] = useState<{ day: string; recorded: boolean } | null>(null)
  const [noSpendSaving, setNoSpendSaving] = useState(false)
  const noSpendBusy = useRef<boolean>(false)
  // เพิ่มทุกครั้งที่กด/ยกเลิกสำเร็จ เพื่อไม่ให้ผลโหลดที่เริ่มก่อนหน้านั้นมาทับ
  const noSpendSeq = useRef<number>(0)
  const [retrying, setRetrying] = useState(false)
  const [adjustOpen, setAdjustOpen] = useState(false)
  const [dismissedId, setDismissedId] = useState<string | null>(null)
  const [dismissCheckedKey, setDismissCheckedKey] = useState<string | null>(null)
  const [profile, setProfile] = useState<ProfileState | null>(null)
  const [carryModalClosedFor, setCarryModalClosedFor] = useState<string | null>(null)
  const [carrySaving, setCarrySaving] = useState(false)
  const [incomeCheckSaving, setIncomeCheckSaving] = useState(false)
  const [noteDismissedKey, setNoteDismissedKey] = useState<string | null>(null)
  const [noteCheckedKey, setNoteCheckedKey] = useState<string | null>(null)
  const transitionBusy = useRef<boolean>(false)
  // ข้อมูลการ์ดเงินเก็บ/ลงทุน (null = ยังไม่โหลด/โหลดไม่สำเร็จ -> ซ่อนการ์ด ไม่กระทบทั้งหน้า)
  const [savingsProfile, setSavingsProfile] = useState<{ hide: boolean; savingStart: number; investmentStart: number } | null>(null)
  const [hideSaving, setHideSaving] = useState(false)

  const loadSavingsProfile = async (): Promise<void> => {
    try {
      const user = await getCurrentUser()
      if (!user) return
      const { data, error } = await supabase
        .from("financial_profile")
        .select("hide_savings, saving_start, investment_start")
        .eq("user_id", user.id)
        .maybeSingle()
      if (error) { setSavingsProfile(null); return }
      setSavingsProfile({
        hide: data?.hide_savings === true,
        savingStart: Number(data?.saving_start) || 0,
        investmentStart: Number(data?.investment_start) || 0,
      })
      setHideSaving(data?.hide_savings === true)
    } catch {
      setSavingsProfile(null)
    }
  }

  useEffect(() => {
    loadSavingsProfile()
  }, [])

  const hideSavingBusy = useRef<boolean>(false)
  const toggleHideSaving = async () => {
    if (hideSavingBusy.current) return
    hideSavingBusy.current = true
    const previous = hideSaving
    const next = !previous
    setHideSaving(next)
    try {
      const user = await getCurrentUser()
      if (!user) {
        setHideSaving(previous)
        showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
        return
      }
      const { error } = await supabase
        .from("financial_profile")
        .update({ hide_savings: next, updated_at: new Date().toISOString() })
        .eq("user_id", user.id)
      if (error) {
        setHideSaving(previous)
        showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
      }
    } catch {
      setHideSaving(previous)
      showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
    } finally {
      hideSavingBusy.current = false
    }
  }

  // วันนี้ตามเวลาไทย ใช้ร่วมกันทั้งหน้า
  const today = todayInBangkok()
  const savingsTotals = useMemo(
    () => computeSavingsTotals(transactions, { savingStart: savingsProfile?.savingStart ?? 0, investmentStart: savingsProfile?.investmentStart ?? 0, today }),
    [transactions, savingsProfile, today]
  )
  // แตะการ์ด: มีแต่เงินลงทุน -> เลือก "ลงทุน" ให้ นอกนั้น "เก็บเงิน"
  const savingsPresetKind: "saving" | "investment" =
    savingsTotals.saving < 0.5 && savingsTotals.investment > 0 ? "investment" : "saving"
  const showSavingsCard =
    savingsProfile !== null &&
    (transactions.some(t => isSavingKind(t.kind)) || savingsProfile.savingStart > 0 || savingsProfile.investmentStart > 0)

  // โหลดยอดเงินตั้งต้น (งาน 4: เก็บข้อมูลและจุดเข้าปรับยอดเท่านั้น ยังไม่ใช้คำนวณ)
  const fetchOpening = useCallback(async () => {
    try {
      const user = await getCurrentUser()
      if (!user) {
        setOpeningError(true)
        return
      }
      const { data, error } = await supabase
        .from("opening_balances")
        .select("id, amount, entered_amount, opening_date, source, leftover, leftover_from, created_at")
        .eq("user_id", user.id)
      if (error) {
        showToast("โหลดยอดเงินตั้งต้นไม่สำเร็จ", "error")
        setOpeningError(true)
        return
      }
      setOpeningRows(((data || []) as OpeningRow[]).map(r => ({ ...r, amount: Number(r.amount), entered_amount: r.entered_amount === null || r.entered_amount === undefined ? null : Number(r.entered_amount), leftover: r.leftover === null || r.leftover === undefined ? null : Number(r.leftover) })))
      setOpeningLoaded(true)
      setOpeningError(false)
    } catch {
      showToast("โหลดยอดเงินตั้งต้นไม่สำเร็จ", "error")
      setOpeningError(true)
    }
  }, [])

  useEffect(() => {
    fetchOpening()
  }, [fetchOpening])

  useEffect(() => {
    const handler = () => { fetchOpening() }
    window.addEventListener("openingBalanceChanged", handler)
    return () => window.removeEventListener("openingBalanceChanged", handler)
  }, [fetchOpening])

  const activeOpening = pickActiveOpening(openingRows)
  const dismissKey = activeOpening ? `backfillCardDismissed:${activeOpening.id}` : null
  useEffect(() => {
    if (!dismissKey) return
    const t = setTimeout(() => {
      let dismissed = false
      try {
        dismissed = !!localStorage.getItem(dismissKey)
      } catch {
        // localStorage ใช้ไม่ได้ (เช่น โหมดส่วนตัว) -> ถือว่ายังไม่เคยปิด
      }
      setDismissedId(dismissed ? dismissKey : null)
      setDismissCheckedKey(dismissKey)
    }, 0)
    return () => clearTimeout(t)
  }, [dismissKey])
  const showBackfillCard = !!activeOpening && activeOpening.source === "onboarding_backfill" && dismissCheckedKey === dismissKey && dismissedId !== dismissKey

  // ดึงข้อมูลทั้งหมด — แยกเป็น callback เพื่อเรียกซ้ำได้ตอนบันทึกรายการใหม่ (event transactionAdded)
  const fetchData = useCallback(async () => {
    try {
      const user = await getCurrentUser()
      if (!user) {
        setDataError(true)
        return
      }
      const day = todayInBangkok()
      const seq = noSpendSeq.current
      const [txRes, cycleRes, assetRes, liabRes, catRes, srcRes, profRes, envRes, noSpendRes] = await Promise.all([
        fetchAllRows(() => supabase.from("transactions").select("*").eq("user_id", user.id).order("date", { ascending: false }).order("id", { ascending: false })),
        supabase.from("pay_cycles").select("*").eq("user_id", user.id),
        supabase.from("assets").select("*").eq("user_id", user.id),
        supabase.from("liabilities_long").select("balance").eq("user_id", user.id),
        supabase.from("categories").select("name, icon, color").eq("user_id", user.id),
        supabase.from("income_sources").select("schedule_type, monthly_days, amount").eq("user_id", user.id),
        supabase.from("financial_profile").select("target_date, carryover_pref, last_period_decided, income_prompt_dismissed, early_payday, early_payday_for").eq("user_id", user.id).maybeSingle(),
        supabase.from("envelopes").select("*").eq("user_id", user.id).is("archived_at", null).order("sort_order", { ascending: true }).order("created_at", { ascending: true }),
        supabase.from("no_spend_days").select("id").eq("user_id", user.id).eq("day", day).limit(1),
      ])
      if (txRes.error || cycleRes.error || assetRes.error || liabRes.error || catRes.error || srcRes.error || profRes.error || envRes.error) {
        // โหลดไม่ครบ -> ไม่ทับข้อมูลเดิมด้วยค่าว่าง และไม่คำนวณยอดจากข้อมูลไม่ครบ
        showToast("โหลดข้อมูลไม่สำเร็จ", "error")
        setDataError(true)
        return
      }
      setIncomeSources((srcRes.data || []) as IncomeSourceRow[])
      const prof = profRes.data as (ProfileState & { target_date: string | null }) | null
      setTargetDate(prof?.target_date ?? null)
      setEarlyPayday(earlyPaydayFromProfile(profRes.data))
      setProfile({
        carryover_pref: prof?.carryover_pref ?? null,
        last_period_decided: prof?.last_period_decided ?? null,
        income_prompt_dismissed: prof?.income_prompt_dismissed ?? null,
      })
      setTransactions(txRes.data || [])
      setCycles(cycleRes.data || [])
      setAssets(assetRes.data || [])
      setLiabilities(liabRes.data || [])
      setCategories((catRes.data || []) as CategoryInfo[])
      setEnvelopeRows((envRes.data || []).map((r) => ({
        id: r.id as string,
        name: r.name as string,
        amount: Number(r.amount),
        sort_order: r.sort_order === null || r.sort_order === undefined ? null : Number(r.sort_order),
        carry_over: r.carry_over === true,
        // select("*") : ยังไม่ได้รัน SQL เพิ่มคอลัมน์ก็ไม่ error (ถือเป็น null)
        carry_over_since: (r.carry_over_since as string | null | undefined) ?? null,
        created_at: r.created_at as string,
      })))
      setEnvelopesLoaded(true)
      // โหลดไม่สำเร็จ -> ซ่อนแค่ปุ่มนี้ ไม่บล็อกหน้าแรก
      if (seq === noSpendSeq.current) {
        setNoSpend(noSpendRes.error ? null : { day, recorded: (noSpendRes.data ?? []).length > 0 })
      }
      setDataError(false)
    } catch {
      showToast("โหลดข้อมูลไม่สำเร็จ", "error")
      setDataError(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  // บันทึกรายการจาก FAB/ปุ่มด่วน -> โหลดใหม่ให้การ์ด "ใช้ได้วันนี้" อัปเดตทันที
  useEffect(() => {
    const handler = () => { fetchData() }
    window.addEventListener("transactionAdded", handler)
    window.addEventListener("incomeScheduleChanged", handler)
    return () => {
      window.removeEventListener("transactionAdded", handler)
      window.removeEventListener("incomeScheduleChanged", handler)
    }
  }, [fetchData])

  const now = new Date()
  const currentMonth = now.getMonth()
  const currentYear = now.getFullYear()

  // ---- ตัดสินช่วงรอบ "ที่เดียว" ให้ทุกส่วนของ Dashboard ใช้ร่วมกัน (วันเงินเข้าล่าสุด ถึงวันก่อนเงินเข้าครั้งถัดไป) ----
  const next = getNextIncomeDate(today, { incomeSources, payCycles: cycles, targetDate, earlyPayday })
  const prev = getPreviousIncomeDate(today, { incomeSources, payCycles: cycles, earlyPayday })
  const period = getCurrentPeriod(today, prev?.date ?? null, next.date, activeOpening?.opening_date ?? today)
  // รอบก่อนหน้า: จบวันก่อนเริ่มรอบนี้ เริ่มที่วันเงินเข้าครั้งก่อนหน้านั้น (ไม่มี -> วันแรกของเดือน)
  const prevEnd = addDays(period.start, -1)
  const prevStart = getPreviousIncomeDate(prevEnd, { incomeSources, payCycles: cycles, earlyPayday })?.date ?? `${prevEnd.slice(0, 7)}-01`

  // ---- ขึ้นรอบใหม่ (งาน 5c) ----
  const prevPaydayDate = prev?.date ?? null
  const prevPeriodStart = prevPaydayDate
    ? getPreviousIncomeDate(addDays(prevPaydayDate, -1), { incomeSources, payCycles: cycles, earlyPayday })?.date ?? null
    : null
  const loadFailed: boolean = dataError || openingError
  const transition: PeriodTransition = useMemo(() => {
    // ยังโหลดไม่ครบ หรือโหลดล้มเหลว (ยอดตั้งต้น/โปรไฟล์/รายการ) -> ไม่ทำอะไร ไม่ยกยอด ไม่เขียนข้อมูล
    if (loadFailed || retrying || loading || !openingLoaded || !profile || !activeOpening) return { kind: "none" }
    return getPeriodTransition({
      today,
      prevIncomeDate: prevPaydayDate,
      prevPeriodStart,
      opening: { amount: activeOpening.amount, opening_date: activeOpening.opening_date },
      transactions,
      lastPeriodDecided: profile.last_period_decided,
      incomePromptDismissed: profile.income_prompt_dismissed,
      pref: profile.carryover_pref,
    })
  }, [loadFailed, retrying, loading, openingLoaded, profile, activeOpening, today, prevPaydayDate, prevPeriodStart, transactions])

  // ---- ซองเงินรอบใหม่: โหลดเงินยกมา ถ้ารอบนี้ยังไม่มีแถวให้คำนวณแล้วบันทึก ----
  // ซองยังอยู่รอบก่อนจนกว่ารอบใหม่จะเริ่มจริง (ยังไม่จดเงินเดือน = ยังไม่เติมซอง)
  const { start: periodStart, prevStart: envPrevStart } = envelopePeriodStarts({
    today,
    incomeSources,
    payCycles: cycles,
    earlyPayday,
    transactions,
    lastPeriodDecided: profile?.last_period_decided ?? null,
    openingDate: activeOpening?.opening_date ?? null,
    fallbackStart: period.start,
  })
  // รอบก่อนติดลบ -> ซองไม่ยกเงินมา (ทั้งก่อนตัดสิน และหลังบันทึกแถว carryover แล้ว)
  // จำวันเงินเข้าที่เคยติดลบไว้ กันค่าเด้งเป็น false ช่วงที่โปรไฟล์อัปเดตแล้วแต่แถว carryover ยังโหลดไม่มา
  const [negativePayday, setNegativePayday] = useState<string | null>(null)
  useEffect(() => {
    if (transition.kind === "carry" && transition.action === "negative") setNegativePayday(transition.payday)
  }, [transition])
  const prevPeriodNegative: boolean =
    (transition.kind === "carry" && transition.action === "negative" && transition.payday === periodStart) ||
    negativePayday === periodStart ||
    openingRows.some((r) => r.source === "carryover" && r.opening_date === periodStart && r.leftover !== null && r.leftover < 0)
  const carryKey = `${periodStart}|${envelopeRows.filter((e) => e.carry_over).map((e) => e.id).sort().join(",")}|${prevPeriodNegative ? "neg" : ""}`
  useEffect(() => {
    if (loading || dataError || !envelopesLoaded || !openingLoaded || openingError) return
    const carryEnvelopes = envelopeRows.filter((e) => e.carry_over)
    if (carryEnvelopes.length === 0) return
    const key = carryKey
    const seq = ++carrySeq.current
    const run = async (): Promise<void> => {
      if (seq !== carrySeq.current) return // มีข้อมูลใหม่กว่ารอคิวอยู่
      const map = new Map<string, number>()
      let ok = false // true = รู้ยอดยกมาของรอบนี้ครบแล้ว
      try {
        const user = await getCurrentUser()
        if (!user) return
        const { data, error } = await supabase
          .from("envelope_period_balances")
          .select("envelope_id, period_start, carry_in")
          .eq("user_id", user.id)
          .in("period_start", [envPrevStart, periodStart])
        if (error) return // อ่านไม่ได้ = ถือว่าไม่มียอดยกมา และไม่เขียน
        const prevCarryIns = new Map<string, number>()
        for (const r of data || []) {
          const target = r.period_start === periodStart ? map : prevCarryIns
          target.set(r.envelope_id as string, Number(r.carry_in) || 0)
        }
        // คำนวณใหม่ทุกครั้ง (จดรายจ่ายย้อนหลังได้) แต่เขียนเฉพาะแถวที่ยอดเปลี่ยน
        const rows = reconcileCarryIns(
          map,
          computeCarryIns({ envelopes: carryEnvelopes, prevStart: envPrevStart, periodStart, prevCarryIns, transactions, prevPeriodNegative })
        )
        if (rows.length === 0) {
          ok = true
          return
        }
        if (seq !== carrySeq.current) return
        const { error: writeError } = await supabase
          .from("envelope_period_balances")
          .upsert(rows.map((r) => ({ user_id: user.id, ...r })), { onConflict: "envelope_id,period_start" })
        if (writeError) {
          if (!carryWriteWarned.current) {
            carryWriteWarned.current = true
            showToast("บันทึกเงินยกยอดของซองไม่สำเร็จ", "error")
          }
          return
        }
        for (const r of rows) map.set(r.envelope_id, r.carry_in)
        ok = true
      } catch {
        // อ่าน/เขียนไม่สำเร็จ -> ใช้เท่าที่โหลดได้
      } finally {
        if (seq === carrySeq.current) setCarry({ periodStart, key, map, ok, source: transactions })
      }
    }
    carryQueue.current = carryQueue.current.then(run)
  }, [loading, dataError, envelopesLoaded, envelopeRows, transactions, periodStart, envPrevStart, carryKey, prevPeriodNegative, openingLoaded, openingError])

  // ยังไม่รู้ยอดยกมาของรอบนี้ -> รอก่อน ไม่แสดงตัวเลขที่จะเปลี่ยนทีหลัง
  const carryPending: boolean = envelopeRows.some((e) => e.carry_over) && carry?.periodStart !== periodStart
  const envelopeCarryIn = (e: DashboardEnvelope): number =>
    e.carry_over && carry?.periodStart === periodStart ? (carry.map.get(e.id) ?? 0) : 0
  // รู้ยอดยกมาแน่นอนแล้ว (อ่าน/บันทึกสำเร็จ) — ก่อนหน้านั้นห้ามตัดสินยกยอด
  const carryFinal: boolean = !envelopeRows.some((e) => e.carry_over) || (carry?.key === carryKey && carry.ok && carry.source === transactions)
  const carryTotal: number = envelopeRows.reduce((sum, e) => sum + envelopeCarryIn(e), 0)
  // ยอดซองรอบใหม่รวมเงินยกมา (null = ไม่มีซอง)
  const envelopeRefill: number | null = envelopeRows.length > 0
    ? envelopeRows.reduce((sum, e) => sum + e.amount + envelopeCarryIn(e), 0)
    : null

  const spend = activeOpening
    ? calcSpendable({
        today,
        opening: { amount: activeOpening.amount, opening_date: activeOpening.opening_date },
        transactions,
        nextIncomeDate: next.date,
        // ไม่มีซอง = เรียกเหมือนเดิมทุกอย่าง
        ...(envelopeRows.length > 0
          ? { envelopes: envelopeRows.map((e) => ({ id: e.id, name: e.name, amount: e.amount, carryIn: envelopeCarryIn(e) })), periodStart }
          : {}),
      })
    : null
  // ยอดรอบนี้เป็น 0 พอดี (เช่น ขึ้นรอบใหม่แบบไม่ยกยอด) ไม่ใช่ใช้เกิน → แสดงเป็นข้อมูล ไม่ใช่ความผิดพลาด
  const zeroBalance: boolean = !!spend && spend.state === "negative" && Math.round(spend.overBy) === 0

  // บันทึกการตัดสินใจเรื่องยกยอด: mode "reset" = ไม่ยก (เพิ่มแถว carryover ยอด 0), "mark" = แค่จดว่าตัดสินแล้ว
  // คืน true เมื่อสำเร็จทั้งหมด; error ใดๆ แจ้ง toast แล้วคืน false
  const applyDecision = useCallback(async (
    payday: string,
    leftover: number,
    prevStart: string,
    mode: "reset" | "mark",
    remember: CarryoverPref | null,
    envelopeCarryTotal: number
  ): Promise<boolean> => {
    try {
      const user = await getCurrentUser()
      if (!user) {
        showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
        return false
      }
      if (mode === "reset") {
        // กันเพิ่มแถวซ้ำ: ถ้าเคยเพิ่มแถว carryover ของวันเงินเข้านี้แล้ว (แต่บันทึกโปรไฟล์พลาด) ข้ามการเพิ่ม
        const { data: existing, error: exError } = await supabase
          .from("opening_balances")
          .select("id")
          .eq("user_id", user.id)
          .eq("source", "carryover")
          .eq("opening_date", payday)
          .limit(1)
        if (exError) {
          showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
          return false
        }
        if (!existing || existing.length === 0) {
          // เงินที่ยกเข้าซองเป็นยอดตั้งต้นของรอบใหม่ ส่วนที่เหลือเก็บไว้
          const { openingAmount, parkedLeftover } = splitResetLeftover(leftover, envelopeCarryTotal)
          const { error: insError } = await supabase.from("opening_balances").insert({
            user_id: user.id,
            amount: openingAmount,
            entered_amount: openingAmount,
            opening_date: payday,
            source: "carryover",
            leftover: parkedLeftover,
            leftover_from: prevStart,
          })
          if (insError) {
            showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
            return false
          }
          window.dispatchEvent(new CustomEvent("openingBalanceChanged"))
        }
      }
      const patch: { last_period_decided: string; carryover_pref?: CarryoverPref } = { last_period_decided: payday }
      if (remember) patch.carryover_pref = remember
      const { error: profUpError } = await supabase.from("financial_profile").upsert(
        { user_id: user.id, ...patch, updated_at: new Date().toISOString() },
        { onConflict: "user_id" }
      )
      if (profUpError) {
        showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
        return false
      }
      setProfile(p => ({
        carryover_pref: remember ?? p?.carryover_pref ?? null,
        last_period_decided: payday,
        income_prompt_dismissed: p?.income_prompt_dismissed ?? null,
      }))
      return true
    } catch {
      showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
      return false
    }
  }, [])

  // ซองยกเงินเหลือไปหมดทั้งก้อน -> ไม่มีอะไรให้ตัดสิน ทำเหมือนยอดเหลือศูนย์ (แค่จด ไม่ถาม)
  const absorbedByEnvelopes: boolean =
    transition.kind === "carry" &&
    transition.leftover > 0 &&
    splitResetLeftover(transition.leftover, carryTotal).parkedLeftover < 0.5

  // การกระทำอัตโนมัติ (ไม่ต้องถามผู้ใช้): ยกยอดเสมอ / ไม่ยกเสมอ / ติดลบ / ศูนย์
  useEffect(() => {
    if (transition.kind !== "carry" || (transition.action === "ask" && !absorbedByEnvelopes)) return
    if (!carryFinal || transitionBusy.current) return
    transitionBusy.current = true
    const mode = !absorbedByEnvelopes && (transition.action === "auto-reset" || transition.action === "negative") ? "reset" : "mark"
    applyDecision(transition.payday, transition.leftover, transition.prevStart, mode, null, carryTotal).finally(() => {
      transitionBusy.current = false
    })
  }, [transition, applyDecision, carryFinal, carryTotal, absorbedByEnvelopes])

  const askCarry = carryFinal && !absorbedByEnvelopes && transition.kind === "carry" && transition.action === "ask" ? transition : null

  const handleCarryChoice = async (mode: "reset" | "mark", remember: boolean) => {
    if (!askCarry || transitionBusy.current) return
    transitionBusy.current = true
    setCarrySaving(true)
    try {
      const ok = await applyDecision(askCarry.payday, askCarry.leftover, askCarry.prevStart, mode, remember ? (mode === "reset" ? "reset" : "carry") : null, carryTotal)
      if (ok) showToast(mode === "reset" ? "เริ่มรอบใหม่โดยไม่ยกยอด" : "ยกยอดไปรอบนี้แล้ว", "success")
    } catch {
      showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
    } finally {
      transitionBusy.current = false
      setCarrySaving(false)
    }
  }

  // ขั้น "เงินเข้าแล้วหรือยัง"
  const incomeCheck = transition.kind === "income-check" ? transition : null
  const handleIncomeNotYet = async () => {
    if (!incomeCheck || incomeCheckSaving) return
    setIncomeCheckSaving(true)
    try {
      const user = await getCurrentUser()
      if (!user) {
        showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
        return
      }
      const { error } = await supabase.from("financial_profile").upsert(
        { user_id: user.id, income_prompt_dismissed: incomeCheck.payday, updated_at: new Date().toISOString() },
        { onConflict: "user_id" }
      )
      if (error) {
        showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
        return
      }
      setProfile(p => ({
        carryover_pref: p?.carryover_pref ?? null,
        last_period_decided: p?.last_period_decided ?? null,
        income_prompt_dismissed: incomeCheck.payday,
      }))
    } catch {
      showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
    } finally {
      setIncomeCheckSaving(false)
    }
  }
  const handleIncomeRecord = () => {
    if (!incomeCheck) return
    window.dispatchEvent(new CustomEvent("openQuickAdd", {
      detail: { amount: null, type: "income", date: incomeCheck.payday },
    }))
  }

  // รอบก่อนติดลบ: แสดงหมายเหตุที่ปิดได้ (เก็บการปิดใน localStorage ตามวันเริ่มรอบ)
  const negNoteKey =
    activeOpening && activeOpening.source === "carryover" && activeOpening.leftover !== null && activeOpening.leftover < 0
      ? `negativeNoteDismissed:${activeOpening.opening_date}`
      : null
  useEffect(() => {
    if (!negNoteKey) return
    const t = setTimeout(() => {
      let dismissed = false
      try {
        dismissed = !!localStorage.getItem(negNoteKey)
      } catch {
        // localStorage ใช้ไม่ได้ -> ถือว่ายังไม่เคยปิด
      }
      setNoteDismissedKey(dismissed ? negNoteKey : null)
      setNoteCheckedKey(negNoteKey)
    }, 0)
    return () => clearTimeout(t)
  }, [negNoteKey])
  const showNegNote = !!negNoteKey && !!activeOpening && activeOpening.opening_date === period.start && noteCheckedKey === negNoteKey && noteDismissedKey !== negNoteKey

  // รายการในรอบ — ใช้ช่วงวันที่เดียวกับ hero ทุกส่วนของ Dashboard จึงตัวเลขตรงกัน
  const cycleTransactions = transactions.filter(t => t.date >= period.start && t.date <= period.end && t.date <= today)
  const sumType = (txs: Transaction[], type: string): number =>
    txs.filter(t => t.type === type && !isSavingKind(t.kind)).reduce((s, t) => s + Number(t.amount), 0)

  const { income: cycleIncome, expense: cycleExpense } = summarizePeriod(transactions, period, today)
  const cycleBalance = cycleIncome - cycleExpense

  const insight = spend
    ? pickInsight(transactions, toLegacyBudget(spend, period, { income: cycleIncome, expense: cycleExpense, balance: cycleBalance }), today)
    : null
  const todayTransactions = transactions.filter(t => t.date === today)
  const todayTop3 = todayTransactions.slice(0, 3)
  const noSpendState = noSpendCardState(insight, todayTransactions.length > 0, noSpend?.day === today ? noSpend.recorded : null)
  const categoryByName = new Map(categories.map(c => [c.name, c]))
  // ยกมา = เงินตอนเริ่มรอบนี้ก่อนรายรับของรอบ (ไม่มียอดตั้งต้น -> ไม่แสดง)
  const carryIn: number | null = spend && activeOpening ? calcCarryIn(activeOpening, transactions, period.start) : null
  const spentPct = spend && spend.todayBudget > 0 ? Math.min(100, (spend.todayExpense / spend.todayBudget) * 100) : 100

  const totalLiabilities = liabilities.reduce((s, l) => s + Number(l.balance), 0)
  const { score: financialScore, details: scoreDetails } = calcFinancialScore(cycleIncome, cycleExpense, cycleBalance, assets, transactions, totalLiabilities, today)
  const scoreColor = getScoreColor(financialScore)

  const prevTx = transactions.filter(t => t.date >= prevStart && t.date <= prevEnd && t.date <= today)
  const prevIncome = sumType(prevTx, "income")
  const prevExpense = sumType(prevTx, "expense")

  const pctChange = (current: number, prev: number) => {
    if (prev === 0) return null
    return ((current - prev) / prev * 100).toFixed(1)
  }

  const expenseByCategory = Object.entries(
    cycleTransactions.filter(t => t.type === "expense" && !isSavingKind(t.kind))
      .reduce((acc, t) => {
        const key = t.category || "อื่นๆ"
        acc[key] = (acc[key] || 0) + Number(t.amount)
        return acc
      }, {} as Record<string, number>)
  ).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value)

  const totalExpenseForPct = expenseByCategory.reduce((s, c) => s + c.value, 0)

  const last6Months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(currentYear, currentMonth - 5 + i, 1)
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`
    const label = d.toLocaleDateString("th-TH", { month: "short" })
    const monthTx = transactions.filter(t => t.date?.startsWith(key))
    return {
      label, key,
      income: monthTx.filter(t => t.type === "income" && !isSavingKind(t.kind)).reduce((s, t) => s + Number(t.amount), 0),
      expense: monthTx.filter(t => t.type === "expense" && !isSavingKind(t.kind)).reduce((s, t) => s + Number(t.amount), 0),
    }
  })

  // ยอดคงเหลือไล่ย้อนจากยอดเดียวกับการ์ดหลัก (ไม่มียอดตั้งต้น -> "—")
  const latest5WithBalance = latestWithBalance(
    transactions,
    today,
    spend && activeOpening ? { balanceNow: spend.balanceNow, openingDate: activeOpening.opening_date } : null
  )

  const removeNoSpend = async (day: string): Promise<void> => {
    if (noSpendBusy.current) return
    noSpendBusy.current = true
    setNoSpendSaving(true)
    try {
      const user = await getCurrentUser()
      if (!user) {
        showToast("ยกเลิกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
        return
      }
      const { error } = await supabase.from("no_spend_days").delete().eq("user_id", user.id).eq("day", day)
      if (error) {
        showToast("ยกเลิกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
        return
      }
      noSpendSeq.current += 1
      setNoSpend({ day, recorded: false })
      showToast("ยกเลิกแล้ว")
    } catch {
      showToast("ยกเลิกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
    } finally {
      noSpendBusy.current = false
      setNoSpendSaving(false)
    }
  }

  const markNoSpend = async (): Promise<void> => {
    if (noSpendBusy.current) return
    noSpendBusy.current = true
    setNoSpendSaving(true)
    const day = todayInBangkok()
    try {
      const { error } = await supabase.from("no_spend_days").insert({ day })
      // 23505 = มีแถวของวันนี้อยู่แล้ว (เช่น กดจากอีกเครื่อง) ถือว่าสำเร็จ
      if (error && error.code !== "23505") {
        showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
        return
      }
      noSpendSeq.current += 1
      setNoSpend({ day, recorded: true })
      showToast("บันทึกแล้ว วันนี้ไม่ได้ใช้เงิน", "success", { label: "ยกเลิก", onClick: () => { removeNoSpend(day) } })
    } catch {
      showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
    } finally {
      noSpendBusy.current = false
      setNoSpendSaving(false)
    }
  }

  const handleRetry = async (): Promise<void> => {
    if (retrying) return
    setRetrying(true)
    try {
      await Promise.all([fetchOpening(), fetchData(), loadSavingsProfile()])
    } finally {
      setRetrying(false)
    }
  }

  if (loading || (!openingLoaded && !openingError) || (carryPending && !loadFailed)) {
    return (
      <div className="p-4 md:p-6 bg-gray-50 min-h-screen animate-pulse">
        <div className="h-7 w-32 bg-gray-200 rounded mb-6" />
        <div className="bg-gray-200 rounded-2xl h-44 mb-3 md:mb-4" />
        <div className="grid grid-cols-2 gap-3 md:gap-4 mb-3 md:mb-4">
          {Array.from({ length: 2 }).map((_, i) => (
            <div key={i} className="bg-white rounded-xl p-3 md:p-4 shadow-sm h-20">
              <div className="h-3 w-16 bg-gray-200 rounded mb-2" />
              <div className="h-5 w-20 bg-gray-200 rounded" />
            </div>
          ))}
          <div className="col-span-2 bg-white rounded-xl p-3 md:p-4 shadow-sm h-16">
            <div className="h-3 w-24 bg-gray-200 rounded mb-2" />
            <div className="h-5 w-28 bg-gray-200 rounded" />
          </div>
        </div>
        <div className="bg-white rounded-xl shadow-sm p-4 md:p-5 mb-6 h-40">
          <div className="h-4 w-32 bg-gray-200 rounded mb-4" />
          <div className="h-3 w-full bg-gray-200 rounded mb-3" />
          <div className="h-3 w-full bg-gray-200 rounded" />
        </div>
      </div>
    )
  }

  // โหลดข้อมูลไม่ครบ -> ไม่แสดงตัวเลขที่คำนวณจากข้อมูลไม่ครบ (กันโชว์ "ใช้ได้วันนี้" สูงเกินจริง)
  if (loadFailed || retrying) {
    return (
      <div className="p-4 md:p-6 bg-gray-50 min-h-screen">
        <h1 className="text-2xl font-bold text-gray-800 mb-3 md:mb-6">ภาพรวม</h1>
        <div className="bg-white rounded-xl p-4 md:p-6 shadow-sm flex flex-col items-start gap-2" role="alert">
          <p className="inline-flex items-center gap-2 text-base font-semibold text-gray-800">
            <TriangleAlert size={20} className="text-[#D85A30] shrink-0" />
            โหลดข้อมูลไม่ครบ ตัวเลขยังแสดงไม่ได้
          </p>
          <p className="text-sm text-gray-500">ตรวจอินเทอร์เน็ตแล้วลองใหม่</p>
          <button
            type="button"
            onClick={handleRetry}
            disabled={retrying}
            className="mt-2 inline-flex items-center justify-center gap-2 bg-[#1D9E75] text-white rounded-lg px-4 min-h-11 text-sm font-semibold hover:bg-[#178a64] disabled:opacity-50 transition-colors"
          >
            <RefreshCw size={16} className={retrying ? "animate-spin" : ""} />
            {retrying ? "กำลังโหลด..." : "ลองใหม่"}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="p-4 md:p-6 bg-gray-50 min-h-screen">
      <h1 className="text-2xl font-bold text-gray-800 mb-3 md:mb-6">ภาพรวม</h1>

      {/* ถึงวันเงินเข้าแล้วแต่ยังไม่มีรายรับ -> ถามว่าเงินเข้าแล้วหรือยัง */}
      {incomeCheck && (
        <div className="bg-white rounded-xl p-4 shadow-sm mb-3 md:mb-4 flex flex-col md:flex-row md:items-center gap-3">
          <p className="flex-1 text-sm text-gray-700 inline-flex items-center gap-2">
            <Wallet size={18} className="text-[#1D9E75] shrink-0" />
            วันที่ {formatThaiShortDate(incomeCheck.payday)} เงินเข้าแล้วหรือยัง?
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleIncomeRecord}
              className="flex-1 md:flex-none bg-[#1D9E75] text-white rounded-lg px-4 min-h-11 text-sm font-medium hover:bg-[#178a64] transition-colors"
            >
              บันทึกรายรับ
            </button>
            <button
              type="button"
              onClick={handleIncomeNotYet}
              disabled={incomeCheckSaving}
              className="flex-1 md:flex-none border border-gray-200 rounded-lg px-4 min-h-11 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50 transition-colors"
            >
              ยังไม่เข้า
            </button>
          </div>
        </div>
      )}

      {/* รอบก่อนติดลบ (ไม่หักจากรอบใหม่) */}
      {showNegNote && activeOpening && activeOpening.leftover !== null && (
        <div className="bg-white rounded-xl p-4 shadow-sm mb-3 md:mb-4 flex items-start gap-3">
          <TriangleAlert size={18} className="text-[#D85A30] shrink-0 mt-0.5" />
          <p className="flex-1 text-sm text-gray-700">
            รอบก่อนติดลบ ฿{formatAmount(Math.abs(activeOpening.leftover))} อาจลืมจดรายรับ
          </p>
          <button
            type="button"
            aria-label="ปิด"
            onClick={() => {
              if (negNoteKey) {
                try {
                  localStorage.setItem(negNoteKey, "1")
                } catch {
                  // บันทึกไม่ได้ก็ปิดแค่ในรอบนี้
                }
              }
              setNoteDismissedKey(negNoteKey)
            }}
            className="p-2 -mr-2 -mt-2 text-gray-400 hover:text-gray-600 rounded-lg shrink-0"
          >
            <X size={18} />
          </button>
        </div>
      )}

      {/* จดย้อนหลังเสร็จแล้ว ให้เช็คยอดจริง */}
      {showBackfillCard && (
        <div className="bg-white rounded-xl p-4 shadow-sm mb-3 md:mb-4 flex items-start md:items-center gap-3">
          <div className="flex-1 min-w-0 flex flex-col md:flex-row md:items-center gap-3">
            <p className="flex-1 text-sm text-gray-700">จดย้อนหลังเสร็จแล้ว? เช็คยอดจริงตอนนี้</p>
            <button
              type="button"
              onClick={() => setAdjustOpen(true)}
              className="self-start bg-[#1D9E75] text-white rounded-lg px-4 min-h-11 text-sm font-medium hover:bg-[#178a64] transition-colors"
            >
              ปรับยอดเงิน
            </button>
          </div>
          <button
            type="button"
            aria-label="ปิด"
            onClick={() => {
              if (dismissKey) {
                try {
                  localStorage.setItem(dismissKey, "1")
                } catch {
                  // บันทึกไม่ได้ก็ปิดแค่ในรอบนี้
                }
              }
              setDismissedId(dismissKey)
            }}
            className="p-2 -mr-2 -mt-1 md:mt-0 text-gray-400 hover:text-gray-600 rounded-lg shrink-0"
          >
            <X size={18} />
          </button>
        </div>
      )}


      {/* Hero + Insight — mobile เรียงบนลงล่าง, desktop (md+) ถ้ามี insight วางคู่กัน */}
      <div className={`grid grid-cols-1 ${insight ? "md:grid-cols-2" : ""} gap-3 md:gap-4 mb-3 md:mb-4`}>
        {/* Hero: ใช้ได้วันนี้ */}
        <div
          className="rounded-2xl p-4 md:p-6 text-white shadow-sm flex flex-col justify-between"
          style={{ backgroundColor: !spend ? "#378ADD" : zeroBalance ? "#378ADD" : spend.state === "ok" ? "#1D9E75" : "#D85A30" }}
        >
          {!spend ? (
            <>
              <p className="text-sm opacity-90">ใช้ได้วันนี้</p>
              <p className="text-[2rem] leading-tight font-bold mt-1">ตั้งยอดเงินก่อน</p>
              <p className="text-sm opacity-90 mt-2">ตั้งยอดเงินเพื่อดูว่าวันนี้ใช้ได้เท่าไหร่</p>
              {openingLoaded && (
                <button
                  type="button"
                  onClick={() => setAdjustOpen(true)}
                  className="self-start mt-3 bg-white text-[#378ADD] rounded-lg px-4 min-h-11 text-sm font-semibold hover:bg-white/90 transition-colors"
                >
                  ตั้งยอดเงิน
                </button>
              )}
            </>
          ) : spend.state === "negative" ? (
            zeroBalance ? (
              <>
                <p className="text-sm opacity-90">ใช้ได้วันนี้</p>
                <p className="text-[2rem] leading-tight font-bold mt-1">ยังไม่มีเงินรอบนี้</p>
                <p className="text-sm opacity-90 mt-3">จดรายรับเมื่อเงินเข้า</p>
              </>
            ) : (
              <>
                <p className="text-sm opacity-90">ใช้เกินไปแล้ว</p>
                <p className="text-[2.5rem] tabular-nums leading-tight font-bold mt-1">
                  {`฿${formatAmount(spend.overBy)}`}
                </p>
                <p className="text-sm opacity-90 mt-3">ถ้าตัวเลขไม่ตรงกับเงินจริง กด ปรับยอดเงิน ได้</p>
              </>
            )
          ) : (
            <>
              <p className="text-sm opacity-90">{spend.state === "over" ? "วันนี้ใช้เกินไป" : "ใช้ได้วันนี้"}</p>
              <p className="text-[2.5rem] leading-tight font-bold tabular-nums mt-1">
                {spend.state === "over"
                  ? `-฿${formatMoney(Math.max(1, spend.overBy))}`
                  : `฿${formatMoney(Math.max(0, spend.availableToday))}`}
              </p>
              <div className="h-2 bg-white/30 rounded-full mt-3" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(spentPct)}>
                <div className="h-2 rounded-full bg-white transition-all" style={{ width: `${spentPct}%` }} />
              </div>
              <p className="text-sm mt-3">
                วันนี้ใช้ไป <span className="font-semibold tabular-nums">฿{formatAmount(spend.todayExpense)}</span>
                {" "}จาก <span className="font-semibold tabular-nums">฿{formatMoney(Math.max(0, spend.todayBudget))}</span>
              </p>
              {spend.todayBillPayments > 0 && (
                <p className="text-xs opacity-90 mt-1">
                  จ่ายบิลวันนี้ <span className="font-semibold tabular-nums">฿{formatAmount(spend.todayBillPayments)}</span> (ไม่นับในใช้ไป)
                </p>
              )}
              {spend.todaySavingDeposits > 0 && (
                <p className="text-xs opacity-90 mt-1">
                  เก็บเงิน/ลงทุนวันนี้ <span className="font-semibold tabular-nums">฿{formatAmount(spend.todaySavingDeposits)}</span> (ไม่นับในใช้ไป)
                </p>
              )}
              <p className="text-sm opacity-90 mt-1">
                {spend.tomorrowBudget === null
                  ? "วันนี้เป็นวันสุดท้ายของรอบ"
                  : spend.tomorrowBudget > 0
                    ? <>พรุ่งนี้ใช้ได้ <span className="font-semibold tabular-nums">฿{formatMoney(spend.tomorrowBudget)}</span> · พอถึง {formatThaiShortDate(period.end)}</>
                    : "พรุ่งนี้ยังไม่มีงบเหลือ"}
                {next.source === "month_end" && (
                  <>
                    {" · "}
                    <Link href="/settings?tab=paycycles" className="underline underline-offset-2 hover:text-white">ตั้งวันเงินเข้า</Link>
                  </>
                )}
              </p>
            </>
          )}
          {spend && activeOpening && activeOpening.source === "carryover" && activeOpening.leftover !== null && activeOpening.leftover > 0 && activeOpening.opening_date === period.start && (
            <p className="text-xs opacity-90 mt-3">
              เหลือจากรอบที่แล้ว ({formatThaiShortDate(activeOpening.leftover_from ?? prevStart)} – {formatThaiShortDate(prevEnd)}){" "}
              <span className="font-semibold tabular-nums">฿{formatAmount(activeOpening.leftover)}</span>
            </p>
          )}
          {activeOpening && (
            <button
              type="button"
              onClick={() => setAdjustOpen(true)}
              className="self-start mt-3 text-xs text-white/90 underline underline-offset-2 hover:text-white inline-flex items-center gap-1"
            >
              <Scale size={12} /> ปรับยอดเงิน
            </button>
          )}
          {spend && spend.state === "negative" && next.source === "month_end" && (
            <Link href="/settings?tab=paycycles" className="self-start mt-2 text-xs text-white/90 underline underline-offset-2 hover:text-white">ตั้งวันเงินเข้า</Link>
          )}
        </div>

        {/* Insight */}
        {insight && (
          <div className="bg-white rounded-xl p-4 shadow-sm flex items-start gap-3">
            <span className="w-9 h-9 rounded-full bg-blue-50 text-[#378ADD] flex items-center justify-center shrink-0">
              <Lightbulb size={18} />
            </span>
            <div className="min-w-0">
              {/* กดไว้แล้ว: ซ่อนแค่ข้อความ "ยังไม่ได้บันทึก" ส่วน insight อื่นยังแสดง */}
              {!(noSpendState === "recorded" && insight.parts.some(p => p.text === NO_ENTRY_TODAY_TEXT)) && (
                <>
                  <p className="text-sm text-gray-700">
                    {insight.parts.map((p, i) => (
                      p.bold ? <span key={i} className="font-bold text-gray-900">{p.text}</span> : <span key={i}>{p.text}</span>
                    ))}
                  </p>
                  {insight.caption && <p className="text-xs text-gray-400 mt-1">{insight.caption}</p>}
                </>
              )}
              {noSpendState === "recorded" && (
                <>
                  <p className={`text-sm text-gray-700 ${insight.caption ? "mt-3" : ""}`}>วันนี้ไม่ได้ใช้เงิน</p>
                  <button
                    type="button"
                    onClick={() => removeNoSpend(today)}
                    disabled={noSpendSaving}
                    className="min-h-11 -mb-2 text-xs text-[#378ADD] underline underline-offset-2 disabled:opacity-50"
                  >
                    ยกเลิก
                  </button>
                </>
              )}
              {noSpendState === "offer" && (
                <button
                  type="button"
                  onClick={markNoSpend}
                  disabled={noSpendSaving}
                  className="mt-3 inline-flex items-center justify-center gap-2 min-h-[var(--btn-height)] border border-gray-200 rounded-lg px-4 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 transition-colors"
                >
                  <CircleCheck size={18} className="text-[#1D9E75] shrink-0" />
                  วันนี้ไม่ได้ใช้เงิน
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* รายรับ/รายจ่าย/คงเหลือรอบนี้ */}
      <div className="grid grid-cols-2 gap-3 md:gap-4 mb-3 md:mb-4">
        {[
          { label: "รายรับรอบนี้", value: cycleIncome, color: "text-[#1D9E75]", pct: pctChange(cycleIncome, prevIncome) },
          { label: "รายจ่ายรอบนี้", value: cycleExpense, color: "text-[#D85A30]", pct: pctChange(cycleExpense, prevExpense) },
        ].map((card) => (
          <div key={card.label} className="bg-white rounded-xl p-3 md:p-4 shadow-sm">
            <p className="text-xs text-gray-500 mb-1">{card.label}</p>
            <p className={`text-lg md:text-xl font-bold tabular-nums ${card.color}`}>฿{formatAmount(card.value)}</p>
            {card.pct !== null && (
              <p className={`text-xs mt-1 ${Number(card.pct) >= 0 ? "text-[#1D9E75]" : "text-[#D85A30]"}`}>
                {Number(card.pct) >= 0 ? "▲" : "▼"} {Math.abs(Number(card.pct))}% จากรอบก่อน
              </p>
            )}
          </div>
        ))}
        {spend && (
          <div className="col-span-2 bg-white rounded-xl p-3 md:p-4 shadow-sm">
            <p className="text-xs text-gray-500">คงเหลือรอบนี้</p>
            <p className={`text-lg md:text-xl font-bold tabular-nums ${spend.balanceNow < -0.5 ? "text-[#D85A30]" : "text-gray-800"}`}>{signedMoney(spend.balanceNow)}</p>
            {carryIn !== null && carryIn > 0.5 && (
              <p className="text-xs text-gray-400 mt-0.5">ยกมา <span className="tabular-nums">฿{formatAmount(carryIn)}</span></p>
            )}
          </div>
        )}
      </div>

      {/* ซองเงิน: มีซอง = การ์ดรายซอง, ไม่มีซอง = ลิงก์เล็กๆ ชวนแบ่งซอง */}
      {spend && spend.envelopes.length > 0 && (
        <div className="bg-white rounded-xl p-3 md:p-4 shadow-sm mb-3 md:mb-4">
          <div className="flex items-center gap-1.5 mb-2">
            <Mail size={16} className="text-[#378ADD] shrink-0" />
            <p className="text-xs text-gray-500">ซองเงิน</p>
          </div>
          <div className="flex flex-col gap-1">
            {spend.envelopes.map((e) => {
              const pct = e.allocation > 0 ? Math.min(100, Math.max(0, (e.remaining / e.allocation) * 100)) : 0
              const over = e.overBy >= 0.5
              return (
                <button
                  key={e.id}
                  type="button"
                  onClick={() => window.dispatchEvent(new CustomEvent("openQuickAdd", { detail: { amount: null, type: "expense", envelopeId: e.id, envelopeName: e.name } }))}
                  className="w-full text-left rounded-lg px-2 py-2 hover:bg-gray-50 transition-colors"
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-sm text-gray-800 truncate">{e.name}</span>
                    <span className={`text-sm font-semibold tabular-nums shrink-0 ${over ? "text-[#D85A30]" : "text-gray-800"}`}>฿{formatAmount(e.remaining)}</span>
                  </div>
                  <div className="h-1.5 bg-gray-100 rounded-full mt-1.5" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
                    <div className={`h-1.5 rounded-full ${over ? "bg-[#D85A30]" : "bg-[#1D9E75]"}`} style={{ width: `${pct}%` }} />
                  </div>
                  {over && <p className="text-xs text-[#D85A30] mt-1">ซอง {e.name} เกินไป ฿{formatAmount(e.overBy)}</p>}
                </button>
              )
            })}
          </div>
        </div>
      )}
      {spend && envelopesLoaded && envelopeRows.length === 0 && (
        <div className="mb-3 md:mb-4 -mt-1">
          <Link href="/settings?tab=envelopes" className="text-xs text-[#378ADD] hover:underline">แบ่งเงินเป็นซอง</Link>
        </div>
      )}

      {/* เงินเก็บและเงินลงทุน (แตะการ์ด = เปิดฟอร์มจดเงินเก็บ, ปุ่มตา = ซ่อน/แสดงยอด) */}
      {showSavingsCard && (
        <div
          role="button"
          tabIndex={0}
          onClick={() => window.dispatchEvent(new CustomEvent("openQuickAdd", { detail: { amount: null, type: "expense", kind: savingsPresetKind } }))}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault()
              window.dispatchEvent(new CustomEvent("openQuickAdd", { detail: { amount: null, type: "expense", kind: savingsPresetKind } }))
            }
          }}
          className="bg-white rounded-xl p-3 md:p-4 shadow-sm mb-3 md:mb-4 cursor-pointer"
        >
          <div className="flex items-center gap-1.5 mb-2">
            <PiggyBank size={16} className="text-[#378ADD] shrink-0" />
            <p className="text-xs text-gray-500">เงินเก็บและเงินลงทุน</p>
            <button
              type="button"
              aria-label={hideSaving ? "แสดงยอด" : "ซ่อนยอด"}
              onClick={(e) => { e.stopPropagation(); toggleHideSaving() }}
              onKeyDown={(e) => e.stopPropagation()}
              className="p-1.5 -m-0.5 text-gray-400 hover:text-gray-600 rounded-md"
            >
              {hideSaving ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="min-w-0">
              <p className="text-xs text-gray-500">เงินเก็บ</p>
              <p className="text-lg md:text-xl font-bold tabular-nums text-gray-800 truncate">{hideSaving ? "฿••••" : `฿${formatAmount(savingsTotals.saving)}`}</p>
            </div>
            <div className="min-w-0">
              <p className="text-xs text-gray-500">เงินลงทุน</p>
              <p className="text-lg md:text-xl font-bold tabular-nums text-gray-800 truncate">{hideSaving ? "฿••••" : `฿${formatAmount(savingsTotals.investment)}`}</p>
            </div>
          </div>
        </div>
      )}


      {/* รายการวันนี้ (ไม่มีรายการ -> ไม่แสดง เพราะ insight บอกอยู่แล้ว) */}
      {todayTop3.length > 0 && (
        <div className="bg-white rounded-xl shadow-sm overflow-hidden mb-6">
          <div className="flex items-center justify-between px-4 md:px-5 py-3 border-b border-gray-100">
            <h2 className="text-sm font-semibold text-gray-700">รายการวันนี้</h2>
            <Link href="/transaction" className="text-xs text-[#378ADD] hover:underline">ดูทั้งหมด</Link>
          </div>
          <div className="divide-y divide-gray-100">
            {todayTop3.map(t => {
              const cat = t.category ? categoryByName.get(t.category) : undefined
              return (
                <div key={t.id} className="flex items-center gap-3 px-4 md:px-5 py-3">
                  <CategoryIcon icon={cat?.icon} color={cat?.color} size="md" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-gray-800 flex items-center gap-1.5 min-w-0">
                      <span className="truncate">{t.name || t.category || (t.type === "income" ? "รายรับ" : "รายจ่าย")}</span>
                      <KindBadge kind={t.kind} type={t.type} />
                    </p>
                    {t.category && <p className="text-xs text-gray-400 truncate">{t.category}</p>}
                  </div>
                  <p className={`text-sm font-semibold tabular-nums ${t.type === "income" ? "text-[#1D9E75]" : "text-[#D85A30]"}`}>
                    {t.type === "income" ? "+" : "-"}฿{formatAmount(Number(t.amount))}
                  </p>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Financial Score — แก้ให้ fit มือถือ */}
      <div className="bg-white rounded-xl shadow-sm p-4 md:p-5 mb-6">
        <h2 className="text-sm font-semibold text-gray-700 mb-4">คะแนนสุขภาพการเงิน</h2>

        {/* วงกลมคะแนน + label อยู่บนสุด กึ่งกลาง */}
        <div className="flex flex-col items-center mb-4">
          <div className="relative w-24 h-24">
            <svg viewBox="0 0 36 36" className="w-24 h-24 -rotate-90">
              <circle cx="18" cy="18" r="15.9" fill="none" stroke="#f3f4f6" strokeWidth="3" />
              <circle cx="18" cy="18" r="15.9" fill="none" strokeWidth="3"
                strokeDasharray={`${financialScore} 100`} strokeLinecap="round"
                style={{ stroke: financialScore >= 80 ? "#1D9E75" : financialScore >= 60 ? "#378ADD" : financialScore >= 40 ? "#F59E0B" : "#D85A30" }}
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <p className={`text-2xl font-bold ${scoreColor.text}`}>{financialScore}</p>
              <p className="text-xs text-gray-400">/ 100</p>
            </div>
          </div>
          <p className={`text-base font-bold ${scoreColor.text} mt-2`}>{scoreColor.label}</p>
        </div>

        {/* progress bars แต่ละด้าน */}
        <div className="flex flex-col gap-3">
          {scoreDetails.map(d => (
            <div key={d.label}>
              <div className="flex justify-between text-xs text-gray-500 mb-0.5">
                <span>{d.label}</span>
                <span>{d.score}/{d.max}</span>
              </div>
              <div className="h-1.5 bg-gray-100 rounded-full">
                <div className="h-1.5 rounded-full transition-all"
                  style={{
  width: `${Math.max(0, Math.min(100, (d.score / d.max) * 100))}%`,
                    backgroundColor: d.score === d.max ? "#1D9E75" : d.score >= d.max * 0.5 ? "#F59E0B" : "#D85A30"
                  }}
                />
              </div>
              <p className="text-xs text-gray-400 mt-0.5">{d.tip}</p>
            </div>
          ))}
        </div>
      </div>

      {/* กราฟย้อนหลัง 6 เดือน */}
      <div className="bg-white rounded-xl p-4 md:p-5 shadow-sm mb-6">
        <h2 className="text-sm font-semibold text-gray-700 mb-4">รายรับ vs รายจ่าย ย้อนหลัง 6 เดือน</h2>
        <MonthlyBarChart data={last6Months} />
      </div>

              {/* กราฟรายจ่ายแบ่งหมวด */}
        <div className="bg-white rounded-xl p-4 md:p-5 shadow-sm mb-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-gray-700">รายจ่ายแบ่งหมวด</h2>
            <div className="flex gap-1">
              {(["bar", "donut", "column", "table"] as const).map((mode) => (
                <button key={mode} onClick={() => setChartMode(mode)}
                  className={`px-2 py-1 text-xs rounded-lg transition-colors ${chartMode === mode ? "bg-[#1D9E75] text-white" : "text-gray-500 hover:bg-gray-100"}`}>
                  {mode === "bar" ? "≡" : mode === "donut" ? "◎" : mode === "column" ? "▐" : "⊞"}
                </button>
              ))}
            </div>
          </div>
          {expenseByCategory.length === 0 ? (
            <div className="text-center py-8">
              <p className="text-sm text-gray-400">ยังไม่มีรายจ่ายในรอบนี้</p>
              <p className="text-xs text-gray-400 mt-1">กดปุ่ม + เพื่อบันทึกรายจ่ายแรกของคุณ</p>
            </div>
          ) : (
            <>
              {chartMode === "bar" && (
                <div className="flex flex-col gap-2">
                  {expenseByCategory.map((c, i) => (
                    <div key={c.name}>
                      <div className="flex justify-between text-xs text-gray-600 mb-1">
                        <span>{c.name}</span><span>฿{formatAmount(c.value)}</span>
                      </div>
                      <div className="h-2 bg-gray-100 rounded-full">
                        <div className="h-2 rounded-full" style={{ width: `${(c.value / totalExpenseForPct) * 100}%`, backgroundColor: COLORS[i % COLORS.length] }} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {chartMode === "donut" && (
                <CategoryDonutChart data={expenseByCategory} colors={COLORS} />
              )}
              {chartMode === "column" && (
                <CategoryColumnChart data={expenseByCategory} colors={COLORS} />
              )}
              {chartMode === "table" && (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-xs text-gray-500 border-b">
                      <th className="text-left py-2">หมวด</th>
                      <th className="text-right py-2">จำนวน</th>
                      <th className="text-right py-2">%</th>
                    </tr>
                  </thead>
                  <tbody>
                    {expenseByCategory.map((c, i) => (
                      <tr key={c.name} className="border-b border-gray-50">
                        <td className="py-2 flex items-center gap-2">
                          <span className="w-2 h-2 rounded-full inline-block" style={{ backgroundColor: COLORS[i % COLORS.length] }} />
                          {c.name}
                        </td>
                        <td className="py-2 text-right">฿{formatAmount(c.value)}</td>
                        <td className="py-2 text-right text-gray-500">{((c.value / totalExpenseForPct) * 100).toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          )}
        </div>

      {/* ตารางรายการล่าสุด — mobile แสดงแบบ card แทนตาราง */}
      <div className="bg-white rounded-xl shadow-sm overflow-hidden mb-6">
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100">
          <h2 className="text-sm font-semibold text-gray-700">รายการล่าสุด</h2>
          <Link href="/transaction" className="text-xs text-[#378ADD] hover:underline">ดูทั้งหมด →</Link>
        </div>

        {latest5WithBalance.length === 0 ? (
          <div className="text-center py-6">
            <p className="text-gray-400 text-sm">ยังไม่มีรายการ</p>
            <p className="text-xs text-gray-400 mt-1">เริ่มบันทึกรายรับ-รายจ่ายแรกของคุณผ่านปุ่ม + ด้านล่าง</p>
          </div>
        ) : (
          <>
            {/* Desktop — ตาราง */}
            <div className="hidden md:block">
              <table className="w-full text-sm">
                <thead className="bg-gray-50">
                  <tr>
                    {["วันที่", "รายการ", "ประเภท", "จำนวน", "คงเหลือ"].map(h => (
                      <th key={h} className="px-4 py-3 text-left text-xs font-semibold text-gray-500">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {latest5WithBalance.map((t) => (
                    <tr key={t.id} className="border-t border-gray-100 hover:bg-gray-50">
                      <td className="px-4 py-3 text-gray-500">{formatDate(t.date)}</td>
                      <td className="px-4 py-3 font-medium text-gray-800">{t.name}</td>
                      <td className="px-4 py-3">
                        <span className={`text-xs px-2 py-1 rounded-full ${t.type === "income" ? "bg-green-100 text-[#1D9E75]" : "bg-red-100 text-[#D85A30]"}`}>
                          {t.type === "income" ? "รายรับ" : "รายจ่าย"}
                        </span>
                      </td>
                      <td className={`px-4 py-3 font-semibold ${t.type === "income" ? "text-[#1D9E75]" : "text-[#D85A30]"}`}>
                        {t.type === "income" ? "+" : "-"}฿{formatAmount(Number(t.amount))}
                      </td>
                      <td className="px-4 py-3 text-gray-700">{t.balance === null ? "—" : signedMoney(t.balance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile — card list แทนตาราง */}
            <div className="md:hidden divide-y divide-gray-100">
              {latest5WithBalance.map((t) => (
                <div key={t.id} className="flex items-center justify-between px-4 py-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-gray-800 truncate">{t.name}</p>
                    <p className="text-xs text-gray-400">{formatDate(t.date)}</p>
                  </div>
                  <div className="text-right ml-3">
                    <p className={`text-sm font-semibold ${t.type === "income" ? "text-[#1D9E75]" : "text-[#D85A30]"}`}>
                      {t.type === "income" ? "+" : "-"}฿{formatAmount(Number(t.amount))}
                    </p>
                    <p className="text-xs text-gray-400">คงเหลือ {t.balance === null ? "—" : signedMoney(t.balance)}</p>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      <AdjustBalanceModal open={adjustOpen} onClose={() => setAdjustOpen(false)} />

      <CarryOverModal
        envelopeRefill={envelopeRefill}
        open={!!askCarry && carryModalClosedFor !== askCarry.payday}
        leftover={askCarry ? splitResetLeftover(askCarry.leftover, carryTotal).parkedLeftover : 0}
        prevRangeLabel={askCarry ? `${formatThaiShortDate(askCarry.prevStart)} – ${formatThaiShortDate(askCarry.prevEnd)}` : ""}
        saving={carrySaving}
        onCarry={(remember) => handleCarryChoice("mark", remember)}
        onReset={(remember) => handleCarryChoice("reset", remember)}
        onClose={() => { if (askCarry) setCarryModalClosedFor(askCarry.payday) }}
      />
    </div>
  )
}