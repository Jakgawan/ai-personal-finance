"use client"

import { useState, useEffect } from "react"
import { supabase } from "@/lib/supabase"
import ExportPDF from "@/app/components/ExportPDF"
import { formatDate } from "@/lib/utils"
import ScanSlip from "@/app/components/ScanSlip"
import ConfirmModal from "@/app/components/ConfirmModal"
import { showToast } from "@/app/components/Toast"
import { BarChart2, CalendarDays, List, ChevronLeft, ChevronRight, Info, Mail } from "lucide-react"
import KindBadge from "@/app/components/KindBadge"
import KindSelector, { type FormKind } from "@/app/components/KindSelector"
import { useWithdrawWarning } from "@/app/components/useWithdrawWarning"
import { kindLabel } from "@/lib/kind-label"
import { pickActiveOpening } from "@/lib/opening-balance"
import { isSavingKind } from "@/lib/savings"
import { formatAmount } from "@/lib/daily-budget"
import { todayLocal } from "@/lib/recurring"
import { buildTxUpdatePayload } from "@/lib/tx-payload"
import { fetchAllRows } from "@/lib/fetch-all"

type Transaction = {
  id: string
  name: string
  amount: number
  date: string
  type: string
  category: string
  cycle_id: string | null
  note: string | null
  kind?: string | null
  envelope_id?: string | null
}

type EnvelopeInfo = { id: string; name: string; archived_at: string | null }

type Category = {
  id: string
  name: string
  type: string
  color: string
  icon: string
}

type PayCycle = {
  id: string
  name: string
  start_day: number
  end_day: number
}

const PAGE_SIZE = 10

export default function TransactionPage() {
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [cycles, setCycles] = useState<PayCycle[]>([])
  const [view, setView] = useState<"list" | "calendar">("list")

  const [search, setSearch] = useState("")
  const [filterMonth, setFilterMonth] = useState("")
  const [filterCycle, setFilterCycle] = useState("")
  const [filterType, setFilterType] = useState("")
  const [filterCategory, setFilterCategory] = useState("")
  const [page, setPage] = useState(1)

  const [showModal, setShowModal] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)

  const [name, setName] = useState("")
  const [amount, setAmount] = useState("")
  const [date, setDate] = useState("")
  const [type, setType] = useState("expense")
  const [category, setCategory] = useState("")
  const [cycleId, setCycleId] = useState("")
  const [note, setNote] = useState("")
  const [kind, setKind] = useState<FormKind>("regular")
  const [loading, setLoading] = useState(false)
  // ซองทั้งหมดรวมที่ลบแล้ว (ไว้แสดงชื่อ) — null = ยังไม่โหลด/โหลดพลาด -> ซ่อนชิปและป้าย
  const [envelopes, setEnvelopes] = useState<EnvelopeInfo[] | null>(null)
  const [envelopeId, setEnvelopeId] = useState("")

  const [initialLoading, setInitialLoading] = useState(true)
  const [openingDate, setOpeningDate] = useState<string | null>(null)

  const [calendarDate, setCalendarDate] = useState(new Date())
  const [selectedDay, setSelectedDay] = useState<string | null>(null)
  const [confirmState, setConfirmState] = useState<{ message: string; onConfirm: () => void } | null>(null)

  // ดึงข้อมูลจาก Supabase ทั้งหมด
  // สำคัญ: order by date DESC แล้วตามด้วย created_at DESC
  // เพื่อให้รายการล่าสุดอยู่บนสุดเสมอ แม้วันที่เดียวกัน
  const fetchAll = async () => {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return

    const [txRes, catRes, cycleRes, envRes] = await Promise.all([
      fetchAllRows(() =>
        supabase
          .from("transactions")
          .select("*")
          .eq("user_id", user.id)
          .order("date", { ascending: false })
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
      ),
      supabase.from("categories").select("*").eq("user_id", user.id),
      supabase.from("pay_cycles").select("*").eq("user_id", user.id),
      supabase
        .from("envelopes")
        .select("id, name, archived_at")
        .eq("user_id", user.id)
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true }),
    ])

    // setTransactions trigger re-render ทันทีที่ได้ข้อมูลใหม่
    // อ่านพลาด -> คงรายการเดิมไว้ ไม่ทับด้วยค่าว่าง
    if (txRes.error || catRes.error || cycleRes.error) {
      showToast("โหลดรายการไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
    }
    if (!txRes.error) setTransactions(txRes.data || [])
    if (!catRes.error) setCategories(catRes.data || [])
    if (!cycleRes.error) setCycles(cycleRes.data || [])
    // ซองโหลดพลาดไม่บล็อกการบันทึก: ไม่ส่ง envelope_id รายการเดิมจึงคงซองไว้
    setEnvelopes(envRes.error ? null : ((envRes.data || []) as EnvelopeInfo[]))
    setInitialLoading(false)
  }

  useEffect(() => { fetchAll() }, [])

  // ยอดตั้งต้นที่ใช้อยู่ (แถว created_at ล่าสุด) — ไว้ติดป้ายรายการที่อยู่ก่อนวันตั้งยอด
  useEffect(() => {
    const loadOpening = async () => {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return
      const { data, error } = await supabase
        .from("opening_balances")
        .select("opening_date, created_at")
        .eq("user_id", user.id)
      if (error) {
        showToast("โหลดยอดเงินตั้งต้นไม่สำเร็จ", "error")
        return
      }
      const active = pickActiveOpening((data || []) as { opening_date: string; created_at: string }[])
      setOpeningDate(active ? active.opening_date : null)
    }
    loadOpening()
    window.addEventListener("openingBalanceChanged", loadOpening)
    return () => window.removeEventListener("openingBalanceChanged", loadOpening)
  }, [])
  // ดักฟัง event "transactionAdded" จากปุ่ม FAB ใน Sidebar
  // เมื่อ FAB เพิ่มรายการเสร็จ → เรียก fetchAll เพื่อโหลดข้อมูลใหม่ทันที (real-time)
  useEffect(() => {
    const handler = () => fetchAll()
    window.addEventListener("transactionAdded", handler)
    return () => window.removeEventListener("transactionAdded", handler)
  }, [])

  const filtered = transactions.filter((t) => {
    const matchSearch = t.name.toLowerCase().includes(search.toLowerCase())
    const matchMonth = filterMonth ? t.date?.startsWith(filterMonth) : true
    const matchCycle = filterCycle ? t.cycle_id === filterCycle : true
    const matchType = filterType ? t.type === filterType : true
    const matchCat = filterCategory ? t.category === filterCategory : true
    return matchSearch && matchMonth && matchCycle && matchType && matchCat
  })

  const totalIncome = filtered.filter(t => t.type === "income" && !isSavingKind(t.kind)).reduce((s, t) => s + Number(t.amount), 0)
  const totalExpense = filtered.filter(t => t.type === "expense" && !isSavingKind(t.kind)).reduce((s, t) => s + Number(t.amount), 0)

  const totalPages = Math.ceil(filtered.length / PAGE_SIZE)

  // คำนวณ running balance โดยเริ่มจากรายการเก่าสุด → ใหม่สุด
  // เก็บเป็น { [id]: balance } เพื่อ lookup ตอน render ได้ถูกต้องเสมอ
  // ไม่ว่าจะ filter หรือเปลี่ยน page ก็ตาม
  const balanceMap = (() => {
    const sorted = [...filtered].sort((a, b) => a.date.localeCompare(b.date))
    let running = 0
    const map: Record<string, number> = {}
    sorted.forEach(t => {
      running += t.type === "income" ? Number(t.amount) : -Number(t.amount)
      map[t.id] = running
    })
    return map
  })()

  const paginated = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)

  // สลับรายจ่าย/รายรับด้วยมือ: ถ้าหมวดที่เลือกอยู่เป็นของอีกประเภท ให้ล้างหมวดทิ้ง
  const switchType = (next: "expense" | "income") => {
    if (next === type) return
    setType(next)
    if (next === "income" && kind === "bill_payment") setKind("regular")
    if (category) {
      const known = categories.some(c => c.name === category)
      const validForNext = categories.some(c => c.name === category && (!c.type || c.type === next))
      if (known && !validForNext) setCategory("")
    }
  }

  const openAddModal = () => {
    setEditId(null)
    setName(""); setAmount("")
    setDate(todayLocal())
    setType("expense")
    setCategory(""); setCycleId(""); setNote("")
    setKind("regular")
    setEnvelopeId("")
    setShowModal(true)
  }

  const openEditModal = (t: Transaction) => {
    setEditId(t.id)
    setName(t.name); setAmount(String(t.amount)); setDate(t.date)
    setType(t.type); setCategory(t.category); setCycleId(t.cycle_id || ""); setNote(t.note || "")
    setKind(
      t.kind === "bill_payment" || t.kind === "saving" || t.kind === "investment" ? t.kind : "regular"
    )
    setEnvelopeId(t.envelope_id || "")
    setShowModal(true)
  }

  // แก้ไข: await fetchAll() ก่อนปิด modal
  // ทำให้ข้อมูลใหม่โหลดเสร็จก่อนที่ modal จะปิด
  // ผู้ใช้เห็นรายการใหม่ทันทีโดยไม่ต้องรีเพจ
  const amountNum: number = Number(amount)
  const amountValid: boolean = amount.trim() !== "" && Number.isFinite(amountNum) && amountNum > 0

  const withdrawWarning: string = useWithdrawWarning({
    open: showModal,
    type: type === "income" ? "income" : "expense",
    kind,
    amount: amountNum,
    excludeId: editId,
  })

  const envelopeName = (id: string | null | undefined): string =>
    (id && envelopes?.find(e => e.id === id)?.name) || ""

  // ซองเดิมของรายการที่กำลังแก้ ("" = ไม่มี/กำลังเพิ่มใหม่)
  const originalEnvelopeId: string = (editId && transactions.find(t => t.id === editId)?.envelope_id) || ""
  const envelopeChoices: { id: string; name: string; archived: boolean }[] = (envelopes || [])
    .filter(e => !e.archived_at || e.id === originalEnvelopeId)
    .map(e => ({ id: e.id, name: e.name, archived: !!e.archived_at }))
  const showEnvelopeRow = type === "expense" && kind === "regular" && envelopeChoices.length > 0

  const handleSubmit = async () => {
    if (!name) return
    if (!amountValid || !date || (type !== "income" && type !== "expense")) {
      showToast("กรอกจำนวนเงินให้ถูกต้อง", "error")
      return
    }
    setLoading(true)
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) {
        showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
        return
      }

      const payload = buildTxUpdatePayload({
        name, amount: amountNum, date, type, category,
        cycle_id: cycleId || null, note: note || null, user_id: user.id,
        kind,
      })
      // payload ที่ไม่มีคีย์ envelope_id = รายจ่ายปกติ: ส่งซองเฉพาะเมื่อผู้ใช้เปลี่ยน (ไม่งั้นคงของเดิม)
      const row: Omit<typeof payload, "envelope_id"> & { envelope_id?: string | null } =
        !("envelope_id" in payload) && envelopes !== null && envelopeId !== originalEnvelopeId
          ? { ...payload, envelope_id: envelopeId || null }
          : payload

      if (editId) {
        const { error } = await supabase.from("transactions").update(row).eq("id", editId)
        if (error) {
          showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
          return
        }
      } else {
        const { error } = await supabase.from("transactions").insert(row)
        if (error) {
          showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
          return
        }
        if (payload.type === "income" && payload.kind === "regular") {
          window.dispatchEvent(new CustomEvent("incomeRecorded", { detail: { date: payload.date } }))
        }
      }

      await fetchAll()
      setShowModal(false)
    } catch {
      showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
    } finally {
      setLoading(false)
    }
  }

  const handleDelete = (id: string) => {
    setConfirmState({
      message: "ลบรายการนี้?",
      onConfirm: async () => {
        setConfirmState(null)
        const { error } = await supabase.from("transactions").delete().eq("id", id)
        if (error) {
          showToast("ลบไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
          return
        }
        await fetchAll()
      },
    })
  }

  const exportExcel = async () => {
    const XLSX = await import("xlsx")
    const sorted = [...filtered].sort((a, b) => a.date.localeCompare(b.date))
    let running = 0
    const rows = sorted.map(t => {
      running += t.type === "income" ? Number(t.amount) : -Number(t.amount)
      return {
        วันที่: t.date,
        รายการ: t.name,
        หมวด: t.category || "-",
        รายรับ: t.type === "income" ? Number(t.amount) : "",
        รายจ่าย: t.type === "expense" ? Number(t.amount) : "",
        คงเหลือ: running,
        หมายเหตุ: t.note || "-",
        ประเภท: kindLabel(t.kind, t.type),
      }
    })
    const totalRow = {
      วันที่: "", รายการ: "รวมทั้งหมด", หมวด: "",
      รายรับ: totalIncome, รายจ่าย: totalExpense,
      คงเหลือ: totalIncome - totalExpense, หมายเหตุ: "", ประเภท: "",
    }
    const ws = XLSX.utils.json_to_sheet([...rows, {}, totalRow])
    ws["!cols"] = [
      { wch: 14 }, { wch: 25 }, { wch: 15 },
      { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 20 }, { wch: 14 },
    ]
    rows.forEach((row, i) => {
      const rowIndex = i + 2
      if (row.รายรับ !== "") {
        const cellRef = XLSX.utils.encode_cell({ r: rowIndex - 1, c: 3 })
        ws[cellRef] = { v: row.รายรับ, t: "n", s: { font: { color: { rgb: "1D9E75" }, bold: true } } }
      }
      if (row.รายจ่าย !== "") {
        const cellRef = XLSX.utils.encode_cell({ r: rowIndex - 1, c: 4 })
        ws[cellRef] = { v: row.รายจ่าย, t: "n", s: { font: { color: { rgb: "D85A30" }, bold: true } } }
      }
      const balanceCellRef = XLSX.utils.encode_cell({ r: rowIndex - 1, c: 5 })
      ws[balanceCellRef] = {
        v: row.คงเหลือ, t: "n",
        s: { font: { color: { rgb: row.คงเหลือ >= 0 ? "1D9E75" : "D85A30" }, bold: true } }
      }
    })
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, "รายการ")
    XLSX.writeFile(wb, `transactions-${todayLocal()}.xlsx`)
  }

  const currentYear = new Date().getFullYear()
  const months = Array.from({ length: 12 }, (_, i) => {
    const m = String(i + 1).padStart(2, "0")
    const date = new Date(currentYear, i, 1)
    const label = date.toLocaleDateString("th-TH", { month: "long", year: "numeric" })
    return { value: `${currentYear}-${m}`, label }
  })

  const calYear = calendarDate.getFullYear()
  const calMonth = calendarDate.getMonth()
  const firstDay = new Date(calYear, calMonth, 1).getDay()
  const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate()

  const txByDay = transactions.reduce((acc, t) => {
    const d = t.date
    if (!acc[d]) acc[d] = []
    acc[d].push(t)
    return acc
  }, {} as Record<string, Transaction[]>)

  const selectedDayTx = selectedDay ? (txByDay[selectedDay] || []) : []

  const prevMonth = () => setCalendarDate(new Date(calYear, calMonth - 1, 1))
  const nextMonth = () => setCalendarDate(new Date(calYear, calMonth + 1, 1))

  if (initialLoading) {
    return (
      <div className="p-4 md:p-6 bg-gray-50 min-h-screen animate-pulse">
        <div className="h-7 w-24 bg-gray-200 rounded mb-6" />
        <div className="flex gap-2 mb-6">
          <div className="h-9 w-24 bg-gray-200 rounded-lg" />
          <div className="h-9 w-24 bg-gray-200 rounded-lg" />
        </div>
        <div className="bg-white rounded-xl shadow-sm p-4 md:p-5">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-12 border-b border-gray-100 last:border-0 flex items-center gap-4">
              <div className="h-4 w-24 bg-gray-200 rounded" />
              <div className="h-4 w-32 bg-gray-200 rounded flex-1" />
              <div className="h-4 w-16 bg-gray-200 rounded" />
            </div>
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className="p-4 md:p-6 bg-gray-50 min-h-screen">

      {/* Header — แยกเป็น 2 แถวบน mobile */}
      <div className="mb-6">

        {/* แถว 1 — ชื่อหน้า */}
        <div className="flex items-center justify-between mb-3">
          <h1 className="text-2xl font-bold text-gray-800">รายการ</h1>
        </div>

        {/* แถว 2 — ปุ่ม toggle + export */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex bg-white border border-gray-200 rounded-lg overflow-hidden">
            <button
              onClick={() => setView("list")}
              className={`px-3 py-2 text-sm inline-flex items-center gap-1 transition-colors ${view === "list" ? "bg-[#1D9E75] text-white" : "text-gray-500 hover:bg-gray-50"}`}
            >
              <List size={14} /> รายการ
            </button>
            <button
              onClick={() => setView("calendar")}
              className={`px-3 py-2 text-sm inline-flex items-center gap-1 transition-colors ${view === "calendar" ? "bg-[#1D9E75] text-white" : "text-gray-500 hover:bg-gray-50"}`}
            >
              <CalendarDays size={14} /> ปฏิทิน
            </button>
          </div>

          <div className="flex bg-white border border-gray-200 rounded-lg overflow-hidden">
            <button
              onClick={exportExcel}
              className="px-3 py-2 text-sm text-gray-600 hover:bg-gray-50 border-r border-gray-200 flex items-center gap-1"
            >
              <BarChart2 size={14} className="inline mr-1" /> Excel
            </button>
            <ExportPDF />
            <ScanSlip onSuccess={fetchAll} />
          </div>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 md:gap-4 mb-6">
        {[
          { label: "รายรับ", value: totalIncome, color: "text-[#1D9E75]" },
          { label: "รายจ่าย", value: totalExpense, color: "text-[#D85A30]" },
          { label: "ยอดคงเหลือ", value: totalIncome - totalExpense, color: (totalIncome - totalExpense) >= 0 ? "text-[#1D9E75]" : "text-[#D85A30]" },
          { label: "รายการทั้งหมด", value: filtered.length, color: "text-gray-800", unit: "รายการ" },
        ].map((card) => (
          <div key={card.label} className="bg-white rounded-xl p-4 shadow-sm">
            <p className="text-xs text-gray-500 mb-1">{card.label}</p>
            <p className={`text-xl font-bold ${card.color}`}>
              {card.unit ? `${card.value} ${card.unit}` : `${Number(card.value) < 0 ? "-" : ""}฿${formatAmount(Math.abs(Number(card.value)))}`}
            </p>
          </div>
        ))}
      </div>

      {/* LIST VIEW */}
      {view === "list" && (
        <>
          <div className="bg-white rounded-xl p-4 shadow-sm mb-4 flex flex-wrap gap-3">
            <input
              placeholder="ค้นหารายการ..."
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1) }}
              className="border border-gray-200 rounded-lg px-3 py-2 text-sm flex-1 min-w-40 focus:outline-none focus:ring-2 focus:ring-[#1D9E75] text-gray-800"
            />
            <select value={filterMonth} onChange={(e) => { setFilterMonth(e.target.value); setPage(1) }}
              className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none text-gray-800">
              <option value="">ทุกเดือน</option>
              {months.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
            <select value={filterCycle} onChange={(e) => { setFilterCycle(e.target.value); setPage(1) }}
              className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none text-gray-800">
              <option value="">ทุกรอบ</option>
              {cycles.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <select value={filterType} onChange={(e) => { setFilterType(e.target.value); setPage(1) }}
              className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none text-gray-800">
              <option value="">ทุกประเภท</option>
              <option value="income">รายรับ</option>
              <option value="expense">รายจ่าย</option>
            </select>
            <select value={filterCategory} onChange={(e) => { setFilterCategory(e.target.value); setPage(1) }}
              className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none text-gray-800">
              <option value="">ทุกหมวด</option>
              {categories.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
            </select>
          </div>

          <div className="bg-white rounded-xl shadow-sm overflow-hidden mb-4">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 border-b border-gray-200">
                  <tr>
                    {["#", "วันที่", "รายการ", "หมวด", "รายรับ (฿)", "รายจ่าย (฿)", "หมายเหตุ", "จัดการ"].map(h => (
                      <th key={h} className="px-4 py-3 text-left text-xs font-semibold text-gray-500 whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {paginated.length === 0 ? (
                    <tr><td colSpan={8} className="text-center py-8 text-gray-400">ไม่มีรายการ</td></tr>
                  ) : (
                    paginated.map((t, i) => (
                      <tr key={t.id} className="border-b border-gray-100 hover:bg-gray-50">
                        <td className="px-4 py-3 text-gray-400 whitespace-nowrap">{(page - 1) * PAGE_SIZE + i + 1}</td>
                        <td className="px-4 py-3 text-gray-600 whitespace-nowrap">{formatDate(t.date)}</td>
                        <td className="px-4 py-3 font-medium text-gray-800 min-w-[11rem]">
                          <span className="inline-flex items-center gap-1.5 flex-wrap">
                            {t.name}
                            <KindBadge kind={t.kind} type={t.type} />
                            {envelopeName(t.envelope_id) && (
                              <span className="inline-flex items-center gap-1 text-xs font-normal text-[#378ADD]">
                                <Mail size={12} className="shrink-0" /> {envelopeName(t.envelope_id)}
                              </span>
                            )}
                          </span>
                          {openingDate && t.date < openingDate && (
                            <span className="mt-0.5 flex items-center gap-1 text-xs font-normal text-gray-400">
                              <Info size={12} className="shrink-0" /> อยู่ก่อนยอดตั้งต้น ไม่นับในยอดใช้ได้
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-gray-500 whitespace-nowrap">{t.category || "-"}</td>
                        <td className="px-4 py-3 font-semibold text-[#1D9E75] whitespace-nowrap">
                          {t.type === "income" ? `฿${formatAmount(Number(t.amount))}` : ""}
                        </td>
                        <td className="px-4 py-3 font-semibold text-[#D85A30] whitespace-nowrap">
                          {t.type === "expense" ? `฿${formatAmount(Number(t.amount))}` : ""}
                        </td>
                        <td className="px-4 py-3 text-gray-400 text-xs min-w-[8rem]">{t.note || "-"}</td>
                        <td className="px-4 py-3 flex gap-2 whitespace-nowrap">
                          <button onClick={() => openEditModal(t)} className="text-xs text-[#378ADD] hover:underline">แก้ไข</button>
                          <button onClick={() => handleDelete(t.id)} className="text-xs text-[#D85A30] hover:underline">ลบ</button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                <tfoot className="bg-gray-50 border-t border-gray-200">
                  <tr>
                    <td colSpan={4} className="px-4 py-3 text-xs font-semibold text-gray-500">รวม</td>
                    <td className="px-4 py-3 text-sm font-bold text-[#1D9E75]">฿{formatAmount(totalIncome)}</td>
                    <td className="px-4 py-3 text-sm font-bold text-[#D85A30]">฿{formatAmount(totalExpense)}</td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {totalPages > 1 && (
            <div className="flex justify-center gap-2">
              <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}
                className="px-3 py-1 text-sm border rounded-lg disabled:opacity-40 hover:bg-gray-100 inline-flex items-center gap-1"><ChevronLeft size={14} /> ก่อนหน้า</button>
              <span className="px-3 py-1 text-sm text-gray-600">{page} / {totalPages}</span>
              <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}
                className="px-3 py-1 text-sm border rounded-lg disabled:opacity-40 hover:bg-gray-100 inline-flex items-center gap-1">ถัดไป <ChevronRight size={14} /></button>
            </div>
          )}
        </>
      )}

      {/* CALENDAR VIEW */}
      {view === "calendar" && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="md:col-span-2 bg-white rounded-xl shadow-sm p-5">
            <div className="flex items-center justify-between mb-4">
              <button onClick={prevMonth} aria-label="เดือนก่อน" className="px-3 py-1 border rounded-lg text-sm hover:bg-gray-100 inline-flex items-center justify-center h-8 min-w-8"><ChevronLeft size={18} /></button>
              <h2 className="text-sm font-semibold text-gray-700">
                {calendarDate.toLocaleDateString("th-TH", { month: "long", year: "numeric" })}
              </h2>
              <button onClick={nextMonth} aria-label="เดือนถัดไป" className="px-3 py-1 border rounded-lg text-sm hover:bg-gray-100 inline-flex items-center justify-center h-8 min-w-8"><ChevronRight size={18} /></button>
            </div>
            <div className="grid grid-cols-7 mb-2">
              {["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"].map(d => (
                <div key={d} className="text-center text-xs text-gray-400 py-1">{d}</div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {Array.from({ length: firstDay }).map((_, i) => (
                <div key={`empty-${i}`} />
              ))}
              {Array.from({ length: daysInMonth }, (_, i) => {
                const day = i + 1
                const dateStr = `${calYear}-${String(calMonth + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`
                const dayTx = txByDay[dateStr] || []
                const dayIncome = dayTx.filter(t => t.type === "income" && !isSavingKind(t.kind)).reduce((s, t) => s + Number(t.amount), 0)
                const dayExpense = dayTx.filter(t => t.type === "expense" && !isSavingKind(t.kind)).reduce((s, t) => s + Number(t.amount), 0)
                const isToday = dateStr === todayLocal()
                const isSelected = selectedDay === dateStr
                return (
                  <button
                    key={day}
                    onClick={() => setSelectedDay(isSelected ? null : dateStr)}
                    className={`rounded-xl p-1.5 text-center transition-colors min-h-14 flex flex-col items-center justify-start gap-0.5 ${isSelected ? "bg-[#1D9E75] text-white" : isToday ? "bg-green-50 border border-[#1D9E75]" : "hover:bg-gray-50"}`}
                  >
                    <p className={`text-xs font-semibold ${isSelected ? "text-white" : isToday ? "text-[#1D9E75]" : "text-gray-700"}`}>{day}</p>
                    {dayIncome > 0 && <p className={`text-xs ${isSelected ? "text-white" : "text-[#1D9E75]"}`}>+{formatAmount(dayIncome)}</p>}
                    {dayExpense > 0 && <p className={`text-xs ${isSelected ? "text-white" : "text-[#D85A30]"}`}>-{formatAmount(dayExpense)}</p>}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="bg-white rounded-xl shadow-sm p-5">
            <h2 className="text-sm font-semibold text-gray-700 mb-4">
              {selectedDay ? `รายการ ${formatDate(selectedDay)}` : "กดวันเพื่อดูรายการ"}
            </h2>
            {selectedDay && (
              <>
                <div className="flex gap-3 mb-4">
                  <div className="flex-1 bg-green-50 rounded-xl p-3 text-center">
                    <p className="text-xs text-gray-500">รายรับ</p>
                    <p className="text-sm font-bold text-[#1D9E75]">
                      ฿{formatAmount(selectedDayTx.filter(t => t.type === "income" && !isSavingKind(t.kind)).reduce((s, t) => s + Number(t.amount), 0))}
                    </p>
                  </div>
                  <div className="flex-1 bg-red-50 rounded-xl p-3 text-center">
                    <p className="text-xs text-gray-500">รายจ่าย</p>
                    <p className="text-sm font-bold text-[#D85A30]">
                      ฿{formatAmount(selectedDayTx.filter(t => t.type === "expense" && !isSavingKind(t.kind)).reduce((s, t) => s + Number(t.amount), 0))}
                    </p>
                  </div>
                </div>
                {selectedDayTx.length === 0 ? (
                  <p className="text-sm text-gray-400 text-center py-4">ไม่มีรายการวันนี้</p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {selectedDayTx.map(t => (
                      <div key={t.id} className="flex items-center justify-between py-2 border-b border-gray-100 last:border-0">
                        <div>
                          <p className="text-sm font-medium text-gray-800 flex items-center gap-1.5 flex-wrap">
                            {t.name}
                            <KindBadge kind={t.kind} type={t.type} />
                            {envelopeName(t.envelope_id) && (
                              <span className="inline-flex items-center gap-1 text-xs font-normal text-[#378ADD]">
                                <Mail size={12} className="shrink-0" /> {envelopeName(t.envelope_id)}
                              </span>
                            )}
                          </p>
                          <p className="text-xs text-gray-400">{t.category || "-"}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <p className={`text-sm font-semibold ${t.type === "income" ? "text-[#1D9E75]" : "text-[#D85A30]"}`}>
                            {t.type === "income" ? "+" : "-"}฿{formatAmount(Number(t.amount))}
                          </p>
                          <button onClick={() => openEditModal(t)} className="text-xs text-[#378ADD] hover:underline">แก้ไข</button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                <button
                  onClick={() => {
                    setEditId(null)
                    setName(""); setAmount("")
                    setDate(selectedDay!)
                    setType("expense")
                    setCategory(""); setCycleId(""); setNote("")
                    setKind("regular")
                    setEnvelopeId("")
                    setShowModal(true)
                  }}
                  className="w-full mt-4 border border-dashed border-gray-300 text-gray-500 rounded-lg py-2 text-sm hover:border-[#1D9E75] hover:text-[#1D9E75] transition-colors"
                >
                  + เพิ่มรายการวันนี้
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Modal */}
      {showModal && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl p-6 w-full max-w-md shadow-xl">
            <h2 className="text-lg font-semibold text-gray-800 mb-4">
              {editId ? "แก้ไขรายการ" : "เพิ่มรายการใหม่"}
            </h2>
            <div className="flex flex-col gap-3">
              <div className="flex gap-3">
                <button onClick={() => switchType("expense")}
                  className={`flex-1 py-2 rounded-lg text-sm font-medium border transition-colors ${type === "expense" ? "bg-[#D85A30] text-white border-[#D85A30]" : "border-gray-200 text-gray-600"}`}>
                  รายจ่าย
                </button>
                <button onClick={() => switchType("income")}
                  className={`flex-1 py-2 rounded-lg text-sm font-medium border transition-colors ${type === "income" ? "bg-[#1D9E75] text-white border-[#1D9E75]" : "border-gray-200 text-gray-600"}`}>
                  รายรับ
                </button>
              </div>
              <KindSelector type={type === "income" ? "income" : "expense"} kind={kind} onChange={setKind} />
              {showEnvelopeRow && (
                <div>
                  <p className="text-xs text-gray-500 mb-1 flex items-center gap-1"><Mail size={12} /> ซองเงิน</p>
                  <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="ซองเงิน">
                    {[{ id: "", name: "ไม่ใช้ซอง", archived: false }, ...envelopeChoices].map(e => {
                      const selected = envelopeId === e.id
                      return (
                        <button
                          key={e.id || "none"}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          disabled={e.archived}
                          onClick={() => setEnvelopeId(e.id)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[0.875rem] max-w-full disabled:opacity-60 ${
                            selected
                              ? "border bg-[#378ADD] border-[#378ADD] text-white"
                              : "border bg-white border-gray-200 text-gray-600"
                          }`}
                        >
                          <span className="truncate">{e.name}</span>
                          {e.archived && <span className="shrink-0">(ลบแล้ว)</span>}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
              <input placeholder="วันที่" type="date" value={date} onChange={(e) => setDate(e.target.value)}
                className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1D9E75] text-gray-800" />
              <input placeholder="ชื่อรายการ" value={name} onChange={(e) => setName(e.target.value)}
                className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1D9E75] text-gray-800" />
              <input placeholder="จำนวน (฿)" type="number" value={amount} onChange={(e) => setAmount(e.target.value)}
                className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1D9E75] text-gray-800" />
              {amount.trim() !== "" && !amountValid && (
                <p className="text-[0.75rem] text-[#D85A30] -mt-2">จำนวนเงินต้องมากกว่า 0</p>
              )}
              {amountValid && withdrawWarning && (
                <p className="text-[0.75rem] text-amber-600 -mt-2">{withdrawWarning}</p>
              )}
              <select value={category} onChange={(e) => setCategory(e.target.value)}
                className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none text-gray-800">
                  <option value="">-- หมวดหมู่ --</option>
                {categories.filter(c => !c.type || c.type === type).map(c => (
                  <option key={c.id} value={c.name}>{c.name}</option>
                ))}
              </select>
              <select value={cycleId} onChange={(e) => setCycleId(e.target.value)}
                className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none text-gray-800">
                <option value="">-- รอบเงินเดือน --</option>
                {cycles.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <input placeholder="หมายเหตุ (optional)" value={note} onChange={(e) => setNote(e.target.value)}
                className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1D9E75] text-gray-800" />
            </div>
            <div className="flex gap-3 mt-5">
              <button onClick={() => setShowModal(false)}
                className="flex-1 border border-gray-200 rounded-lg py-2 text-sm hover:bg-gray-50 text-gray-700">ยกเลิก</button>
              <button onClick={handleSubmit} disabled={loading || !name || !amountValid || !date}
                className="flex-1 bg-[#1D9E75] text-white rounded-lg py-2 text-sm hover:bg-[#178a64] disabled:opacity-50">
                {loading ? "กำลังบันทึก..." : "บันทึก"}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={!!confirmState}
        message={confirmState?.message || ""}
        onConfirm={() => confirmState?.onConfirm()}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  )
}