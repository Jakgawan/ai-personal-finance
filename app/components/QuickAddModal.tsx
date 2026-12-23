"use client"

import { useState, useEffect, useRef, useCallback } from "react"
import { supabase, getCurrentUser } from "@/lib/supabase"
import { Plus, Loader2, X, ChevronDown, ChevronUp, ChevronLeft, ChevronRight, Camera, Mail } from "lucide-react"
import { stepDate, labelForDate } from "@/lib/date-stepper"
import KindSelector, { type FormKind } from "./KindSelector"
import { useWithdrawWarning } from "./useWithdrawWarning"
import { showToast } from "./Toast"
import CategoryIcon from "./CategoryIcon"
import { todayLocal } from "@/lib/recurring"
import { CATEGORY_COLORS } from "@/lib/category-icons"
import { topItems, type TopItem } from "@/lib/quick-amounts"
import { isValidDateString } from "@/lib/date-valid"
import { prepareSlipImage } from "@/lib/slip-image"
import { MAX_SLIP_BASE64_LENGTH, SLIP_TOO_LARGE_MESSAGE } from "@/lib/slip-limits"
import { hasSlipConsent, setSlipConsent } from "@/lib/slip-consent"
import { formatAmount } from "@/lib/daily-budget"
import { mergeBatchRows, sumBatchExpense, type BatchRow } from "@/lib/batch-entry"
import { kindLabel } from "@/lib/kind-label"
import SlipConsentNotice from "./SlipConsentNotice"
import { isSavingKind } from "@/lib/savings"
import { rememberedEnvelopeId, resolveEffectiveEnvelopeId, type EnvelopeLoadState } from "@/lib/envelopes"

type Category = { id: string; name: string; type: string; icon: string; color?: string }
type Cycle = { id: string; name: string }

type Props = {
  open: boolean
  onClose: () => void
  mode: "simple" | "full"
  categories: Category[]
  cycles: Cycle[]
  // ค่าเริ่มต้นจากปุ่มบันทึกด่วน (ไม่ส่ง = เปิดจาก FAB แบบปกติ)
  initialAmount?: number | null
  initialType?: "expense" | "income"
  initialDate?: string | null
  initialKind?: "saving" | "investment" | null
  // จากการแตะซองบนหน้าแรก: เลือกซอง + ตั้งชื่อรายการเป็นชื่อซอง
  initialEnvelopeId?: string | null
  initialEnvelopeName?: string | null
  // โหมดจดต่อเนื่อง (เปิดจากการแจ้งเตือน): บันทึกแล้วไม่ปิด + แสดงรายการวันนี้
  batch?: boolean
}

// รับเฉพาะตัวเลขกับจุดทศนิยม 1 จุด, ทศนิยมไม่เกิน 2 ตำแหน่ง
function sanitizeAmount(raw: string): string {
  const cleaned = raw.replace(/[^0-9.]/g, "")
  const firstDot = cleaned.indexOf(".")
  if (firstDot === -1) return cleaned
  const intPart = cleaned.slice(0, firstDot)
  const decPart = cleaned.slice(firstDot + 1).replace(/\./g, "").slice(0, 2)
  return `${intPart}.${decPart}`
}

export default function QuickAddModal({ open, onClose, mode, categories, cycles, initialAmount, initialType, initialDate, initialKind, initialEnvelopeId, initialEnvelopeName, batch = false }: Props) {
  const [name, setName] = useState("")
  const [amount, setAmount] = useState("")
  const [date, setDate] = useState(todayLocal())
  const [type, setType] = useState<"expense" | "income">("expense")
  const [category, setCategory] = useState("")
  const [cycleId, setCycleId] = useState("")
  const [loading, setLoading] = useState(false)

  const [inputMode, setInputMode] = useState<"form" | "ai" | "slip">("form")
  const [aiText, setAiText] = useState("")
  const [aiLoading, setAiLoading] = useState(false)
  const [aiError, setAiError] = useState("")

  // แท็บสแกนสลิป
  const [slipScanning, setSlipScanning] = useState(false)
  const [slipError, setSlipError] = useState("")
  const [slipConsented, setSlipConsented] = useState<boolean>(() => hasSlipConsent())
  const [amountHint, setAmountHint] = useState("")
  const [dateHint, setDateHint] = useState("")
  const slipFileRef = useRef<HTMLInputElement>(null)
  const slipScanIdRef = useRef<number>(0)
  const slipAbortRef = useRef<AbortController | null>(null)

  const [showDetails, setShowDetails] = useState(false)
  const [showAllCategories, setShowAllCategories] = useState(false)
  const [categorySearch, setCategorySearch] = useState("")
  const [categoryDropdownOpen, setCategoryDropdownOpen] = useState(false)
  const [creatingCategory, setCreatingCategory] = useState(false)
  const createReqRef = useRef(0)
  // หมวดที่เพิ่งสร้างในฟอร์มนี้ — แสดงทันทีก่อน Sidebar โหลดหมวดใหม่มาให้
  const [extraCategories, setExtraCategories] = useState<Category[]>([])
  const [categoryUsage, setCategoryUsage] = useState<{ category: string; type: string }[]>([])

  const [kind, setKind] = useState<FormKind>("regular")
  // ซองเงินที่ใช้งานอยู่ (โหลดตอนเปิดฟอร์ม; error = ซ่อนแถวซอง) และซองที่เลือก ("" = ไม่ใช้ซอง)
  const [envelopes, setEnvelopes] = useState<{ id: string; name: string }[]>([])
  const [envelopeId, setEnvelopeId] = useState("")
  const [envelopeLoad, setEnvelopeLoad] = useState<EnvelopeLoadState>("loading")
  // ซองที่ AI แนะนำ — แค่เน้นชิป ไม่เลือกให้
  const [suggestedId, setSuggestedId] = useState<string | null>(null)
  // โหมดจดต่อเนื่อง
  const [todayTx, setTodayTx] = useState<BatchRow[]>([])
  const [todayStatus, setTodayStatus] = useState<"loading" | "ok" | "error">("loading")
  const [todayTruncated, setTodayTruncated] = useState(false) // โหลดชนเพดาน = ยอดรวมไม่ครบ
  const deletedIdsRef = useRef<Set<string>>(new Set()) // รายการที่กดยกเลิกแล้ว กันผลโหลดที่ตอบช้าใส่กลับ
  const [savedCount, setSavedCount] = useState(0) // ให้คำเตือนถอนเกินโหลดยอดใหม่หลังบันทึก
  const batchSessionRef = useRef(0) // เพิ่มทุกครั้งที่ปิดฟอร์ม กันผลบันทึกที่ตอบช้าไปแก้ฟอร์มรอบใหม่
  const amountRef = useRef<HTMLInputElement>(null)
  const withdrawWarning = useWithdrawWarning({ open, type, kind, amount: Number(amount), refreshKey: savedCount })

  type RecentTx = { name: string | null; amount: number | string; type: string; date: string; category: string | null; kind?: string | null; envelope_id?: string | null; created_at?: string | null }
  const [recentTx, setRecentTx] = useState<RecentTx[]>([])
  // กดค้างบนรายการบ่อย: timer + ธงบอกว่ากดค้างครบแล้ว (กัน click ตามมาบันทึก)
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const longPressed = useRef(false)
  const savingRef = useRef(false)

  useEffect(() => {
    if (!open || mode !== "full") return
    const loadUsage = async () => {
      const user = await getCurrentUser()
      if (!user) return
      const { data } = await supabase
        .from("transactions")
        .select("category, type")
        .eq("user_id", user.id)
        .not("category", "is", null)
        .order("date", { ascending: false })
        .limit(200)
      setCategoryUsage((data || []) as { category: string; type: string }[])
    }
    loadUsage()
  }, [open, mode])

  // รายการบ่อย: โหลดรายการ 30 วันล่าสุด (ทุก mode) ถ้า error ก็แค่ไม่แสดง
  useEffect(() => {
    if (!open) return
    let cancelled = false
    const loadRecent = async () => {
      const user = await getCurrentUser()
      if (!user || cancelled) return
      const d = new Date()
      d.setDate(d.getDate() - 29)
      const from = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
      const { data, error } = await supabase
        .from("transactions")
        .select("name, amount, type, date, category, kind, envelope_id, created_at")
        .eq("user_id", user.id)
        .gte("date", from)
        .order("date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(500)
      if (cancelled) return
      if (error) {
        setRecentTx([])
        return
      }
      // topItems กรองจ่ายบิล/ชำระหนี้ออกเอง
      setRecentTx((data || []) as RecentTx[])
    }
    loadRecent()
    return () => { cancelled = true }
  }, [open])

  // ซองเงิน: โหลดตอนเปิดฟอร์ม ถ้า error ก็แค่ไม่แสดงแถวซอง
  useEffect(() => {
    if (!open) return
    let cancelled = false
    const loadEnvelopes = async () => {
      try {
        const user = await getCurrentUser()
        if (cancelled) return
        if (!user) {
          setEnvelopeLoad("error")
          return
        }
        const { data, error } = await supabase
          .from("envelopes")
          .select("id, name")
          .eq("user_id", user.id)
          .is("archived_at", null)
          .order("sort_order", { ascending: true })
          .order("created_at", { ascending: true })
        if (cancelled) return
        if (error) {
          setEnvelopes([])
          setEnvelopeLoad("error")
          return
        }
        setEnvelopes((data || []) as { id: string; name: string }[])
        setEnvelopeLoad("ok")
      } catch {
        if (!cancelled) setEnvelopeLoad("error")
      }
    }
    loadEnvelopes()
    return () => { cancelled = true }
  }, [open])

  // โหลดซองไม่สำเร็จทั้งที่เลือกซองมาจากหน้าแรก -> บอกผู้ใช้ว่าทำไมปุ่มบันทึกถูกปิด
  useEffect(() => {
    if (open && initialEnvelopeId && envelopeLoad === "error") {
      showToast("โหลดซองเงินไม่สำเร็จ เลือกไม่ใช้ซอง หรือปิดแล้วเปิดใหม่", "error")
    }
  }, [open, initialEnvelopeId, envelopeLoad])

  // โหมดจดต่อเนื่อง: โหลดรายการของวันนี้ตอนเปิด (error = แสดงข้อความเล็กๆ ยังบันทึกได้)
  useEffect(() => {
    if (!open || !batch) return
    let cancelled = false
    const loadToday = async () => {
      const user = await getCurrentUser()
      if (cancelled) return
      if (!user) {
        setTodayStatus("error")
        return
      }
      const { data, error } = await supabase
        .from("transactions")
        .select("id, name, amount, type, kind, created_at")
        .eq("user_id", user.id)
        .eq("date", todayLocal())
        .order("created_at", { ascending: false })
        .limit(50)
      if (cancelled) return
      if (error) {
        setTodayStatus("error")
        return
      }
      const loaded = (data || []) as BatchRow[]
      setTodayTruncated(loaded.length >= 50)
      // แถวที่เพิ่งบันทึกระหว่างรอโหลดอยู่บนสุด ไม่ซ้ำกับที่โหลดมา
      setTodayTx(prev => mergeBatchRows(prev, loaded.filter(l => !deletedIdsRef.current.has(l.id))))
      setTodayStatus("ok")
    }
    loadToday()
    return () => { cancelled = true }
  }, [open, batch])

  // ซองใช้ได้เฉพาะรายจ่ายปกติ (DB check ห้ามซองคู่กับประเภทอื่น) -> เปลี่ยนไปประเภทอื่นแล้วล้างซอง
  useEffect(() => {
    if (envelopeId && (type !== "expense" || kind !== "regular")) setEnvelopeId("")
  }, [type, kind, envelopeId])

  // เปิดพร้อมค่าเริ่มต้น -> ไปแท็บฟอร์ม ใส่ประเภท/จำนวนให้ (ไม่ focus อะไร)
  useEffect(() => {
    if (!open) return
    if (initialType === undefined && (initialAmount === undefined || initialAmount === null) && !initialDate && !initialKind && !initialEnvelopeId) return
    setInputMode("form")
    if (initialEnvelopeId) {
      setEnvelopeId(initialEnvelopeId)
      setName(initialEnvelopeName ?? "")
      setKind("regular")
    }
    if (initialType) setType(initialType)
    if (initialKind) setKind(initialKind)
    if (initialDate) {
      setDate(initialDate)
      if (initialDate !== todayLocal()) setShowDetails(true)
    }
    if (initialAmount !== undefined && initialAmount !== null) setAmount(sanitizeAmount(String(initialAmount)))
  }, [open, initialAmount, initialType, initialDate, initialKind, initialEnvelopeId, initialEnvelopeName])

  // ยกเลิกการสแกนที่ค้างอยู่ ผลที่ตอบกลับมาทีหลังจะถูกทิ้ง
  const cancelSlip = useCallback(() => {
    slipAbortRef.current?.abort()
    slipAbortRef.current = null
    slipScanIdRef.current += 1
    setSlipScanning(false)
  }, [])

  useEffect(() => {
    return () => cancelSlip()
  }, [cancelSlip])

  const clearPressTimer = () => {
    if (pressTimer.current) {
      clearTimeout(pressTimer.current)
      pressTimer.current = null
    }
  }

  useEffect(() => {
    if (open) return () => clearPressTimer()
    clearPressTimer()
    setName(""); setAmount(""); setDate(todayLocal())
    setType("expense"); setCategory(""); setCycleId("")
    setKind("regular")
    setEnvelopeId(""); setEnvelopes([]); setEnvelopeLoad("loading"); setSuggestedId(null)
    setInputMode("form"); setAiText(""); setAiError(""); setShowAllCategories(false)
    setShowDetails(false)
    setRecentTx([])
    setCategorySearch(""); setCategoryDropdownOpen(false)
    setExtraCategories([]); setCreatingCategory(false)
    createReqRef.current += 1
    cancelSlip(); setSlipError(""); setAmountHint(""); setDateHint("")
    setTodayTx([]); setTodayStatus("loading"); setSavedCount(0)
    setTodayTruncated(false); deletedIdsRef.current.clear()
    batchSessionRef.current += 1
  }, [open, cancelSlip])

  if (!open) return null

  const amountNum = Number(amount)
  const amountInvalid = !Number.isFinite(amountNum) || amountNum <= 0
  // "." อย่างเดียวไม่ขึ้นข้อความแดง แค่ปิดปุ่ม
  const amountError = amount !== "" && amount !== "." && amountInvalid ? "จำนวนเงินต้องมากกว่า 0" : ""
  // ซองที่จะบันทึกจริง: ต้องเป็นรายจ่ายปกติ และซองยังใช้งานอยู่ในรายการที่โหลดมา
  const { envelopeId: effectiveEnvelopeId, blocked: envelopeBlocked } = resolveEffectiveEnvelopeId({
    selectedId: envelopeId,
    presetId: initialEnvelopeId,
    type,
    kind,
    loadState: envelopeLoad,
    envelopes,
  })
  const canSave = !loading && !amountInvalid && !!date && !envelopeBlocked

  // The date stepper already shows the date; only warn here when it is empty
  const detailsSummary = !date ? "ยังไม่ได้เลือกวันที่" : mode === "full" ? category : ""

  // โหลดซองพลาดทั้งที่มีซองจากหน้าแรก -> ยังต้องแสดงแถวซองให้กด "ไม่ใช้ซอง" ได้
  const envelopeLoadFailed = envelopeLoad === "error" && !!initialEnvelopeId
  const envelopeChoices: { id: string; name: string }[] =
    envelopeLoadFailed && initialEnvelopeId
      ? [{ id: initialEnvelopeId, name: initialEnvelopeName ?? "ซองเงิน" }]
      : envelopes
  const showEnvelopeRow = type === "expense" && kind === "regular" && envelopeChoices.length > 0

  const frequentItems: TopItem[] = topItems(recentTx, type, todayLocal())

  // รวมรายจ่ายของวันนี้ (รวมที่จ่ายจากซอง จึงอาจไม่ตรงกับ "วันนี้ใช้ไป" บนหน้าแรก)
  const todayExpenseTotal: number = sumBatchExpense(todayTx)

  const formatBaht = (x: number): string =>
    `฿${x.toLocaleString("th-TH", { minimumFractionDigits: Number.isInteger(x) ? 0 : 2, maximumFractionDigits: 2 })}`

  const itemLabel = (item: TopItem): string => item.name || item.category || "ไม่มีชื่อ"

  // กดค้างครบ -> เติมฟอร์มให้แก้ก่อนบันทึก
  const startPress = (item: TopItem) => {
    longPressed.current = false
    clearPressTimer()
    pressTimer.current = setTimeout(() => {
      pressTimer.current = null
      longPressed.current = true
      setAmount(sanitizeAmount(String(item.amount)))
      setAmountHint("")
      setName(item.name)
      setCategory(item.category || "")
      // เลือกซองที่รายการนี้จำไว้; ไม่มีซอง = ไม่ใช้ซอง (ยกเว้นเปิดฟอร์มจากการแตะซอง คงซองนั้นไว้)
      const remembered = rememberedEnvelopeId(item.envelopeId, type, envelopes)
      if (remembered || !initialEnvelopeId) setEnvelopeId(remembered)
      setSuggestedId(null)
      setShowDetails(true)
    }, 500)
  }

  // แตะ -> บันทึกทันที + Toast ให้ยกเลิกได้
  const handleQuickSave = async (item: TopItem) => {
    if (longPressed.current) {
      longPressed.current = false
      return
    }
    if (loading || savingRef.current) return
    savingRef.current = true
    const session = batchSessionRef.current
    try {
      setLoading(true)
      const user = await getCurrentUser()
      if (!user) {
        showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
        return
      }
      const itemEnvelopeId = rememberedEnvelopeId(item.envelopeId, type, envelopes)
      // โหลดซองพลาด = ตรวจไม่ได้ว่าซองยังใช้อยู่ -> บันทึกแบบไม่ใช้ซอง แต่ต้องบอกผู้ใช้
      const envelopeSkipped = type === "expense" && !!item.envelopeId && envelopeLoad === "error"
      const { data, error } = await supabase.from("transactions").insert({
        user_id: user.id,
        name: item.name,
        amount: item.amount,
        date: todayLocal(),
        type,
        category: item.category,
        cycle_id: null,
        kind: "regular",
        ...(itemEnvelopeId ? { envelope_id: itemEnvelopeId } : {}),
      }).select("id").single()
      if (error || !data) {
        showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
        return
      }
      const newId: string = (data as { id: string }).id
      window.dispatchEvent(new CustomEvent("transactionAdded"))
      if (type === "income") window.dispatchEvent(new CustomEvent("incomeRecorded", { detail: { date: todayLocal() } }))
      setLoading(false)
      if (!batch) {
        onClose()
      } else if (session === batchSessionRef.current) {
        setTodayTx(prev => [{ id: newId, name: item.name, amount: item.amount, type, kind: "regular" }, ...prev])
        setSavedCount(n => n + 1)
      }
      showToast(`บันทึก ${itemLabel(item)} ${formatBaht(item.amount)} แล้ว${envelopeSkipped ? " (ไม่ได้หักจากซอง เพราะโหลดซองไม่สำเร็จ)" : ""}`, "success", {
        label: "ยกเลิก",
        onClick: async () => {
          const { error: delError } = await supabase.from("transactions").delete().eq("id", newId)
          if (delError) {
            showToast("ยกเลิกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
            return
          }
          deletedIdsRef.current.add(newId)
          setTodayTx(prev => prev.filter(r => r.id !== newId))
          window.dispatchEvent(new CustomEvent("transactionAdded"))
          showToast("ยกเลิกแล้ว")
        },
      })
    } catch {
      showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
    } finally {
      setLoading(false)
      savingRef.current = false
    }
  }

  const allCategories: Category[] = [
    ...categories,
    ...extraCategories.filter(x => !categories.some(c => c.id === x.id)),
  ]
  const categoriesForType = allCategories.filter(c => !c.type || c.type === type)

  // สลับรายจ่าย/รายรับด้วยมือ: ถ้าหมวดที่เลือกอยู่เป็นของอีกประเภท ให้ล้างหมวดทิ้ง
  const switchType = (next: "expense" | "income") => {
    if (next === type) return
    setType(next)
    if (next === "income" && kind === "bill_payment") setKind("regular")
    if (category) {
      const known = allCategories.some(c => c.name === category)
      const validForNext = allCategories.some(c => c.name === category && (!c.type || c.type === next))
      if (known && !validForNext) {
        setCategory("")
        setCategorySearch("")
      }
    }
  }

  const topCategories = (() => {
    const counts = new Map<string, number>()
    categoryUsage.filter(u => u.type === type).forEach(u => {
      counts.set(u.category, (counts.get(u.category) || 0) + 1)
    })
    const used = categoriesForType.filter(c => counts.has(c.name)).sort((a, b) => (counts.get(b.name) || 0) - (counts.get(a.name) || 0))
    const unused = categoriesForType.filter(c => !counts.has(c.name))
    return [...used, ...unused].slice(0, 4)
  })()

  const filteredCategories = categoriesForType.filter(c =>
    c.name.toLowerCase().includes(categorySearch.toLowerCase())
  )

  const trimmedSearch = categorySearch.trim()
  const canCreateCategory =
    trimmedSearch !== "" &&
    !categoriesForType.some(c => c.name.trim().toLowerCase() === trimmedSearch.toLowerCase())

  const handleCreateCategory = async () => {
    if (creatingCategory || !trimmedSearch) return
    createReqRef.current += 1
    const myId = createReqRef.current
    setCreatingCategory(true)
    const newName = trimmedSearch
    const user = await getCurrentUser()
    if (myId !== createReqRef.current) return
    if (!user) {
      showToast("สร้างหมวดไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
      setCreatingCategory(false)
      return
    }
    const { data, error } = await supabase
      .from("categories")
      .insert({
        user_id: user.id,
        name: newName,
        type,
        color: CATEGORY_COLORS[allCategories.length % CATEGORY_COLORS.length],
        icon: "",
      })
      .select()
      .single()
    if (myId !== createReqRef.current) {
      // ปิดฟอร์ม/มีคำขอใหม่ระหว่างรอ — ถ้าสร้างสำเร็จให้ Sidebar โหลดใหม่ แต่ไม่เลือก/ไม่ toast
      if (!error && data) window.dispatchEvent(new CustomEvent("categoriesChanged"))
      return
    }
    if (error || !data) {
      showToast("สร้างหมวดไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
      setCreatingCategory(false)
      return
    }
    setExtraCategories(prev => [...prev, data as Category])
    setCategory(newName)
    setCategorySearch(newName)
    setCategoryDropdownOpen(false)
    window.dispatchEvent(new CustomEvent("categoriesChanged"))
    showToast(`สร้างหมวด "${newName}" แล้ว`)
    setCreatingCategory(false)
  }

  const handleParseAI = async () => {
    if (!aiText.trim()) return
    setAiLoading(true)
    setAiError("")
    setSuggestedId(null)
    const session = batchSessionRef.current
    try {
      const res = await fetch("/api/parse-transaction", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: aiText,
          mode,
          categories: mode === "full" ? categories.map(c => ({ name: c.name, type: c.type })) : [],
          envelopes: envelopes.map(e => ({ name: e.name })),
        }),
      })
      const data = await res.json()
      if (data.error) {
        setAiError("แปลงข้อความไม่สำเร็จ กรุณาลองใหม่")
        return
      }
      setName(data.name || "")
      setAmount(data.amount ? sanitizeAmount(String(data.amount)) : "")
      setAmountHint("")
      const aiType: "expense" | "income" = data.type === "income" ? "income" : "expense"
      setType(aiType)
      // จ่ายบิลใช้ได้เฉพาะรายจ่าย; ประเภทอื่นคงที่ผู้ใช้เลือกไว้
      if (aiType === "income") setKind(prev => (prev === "bill_payment" ? "regular" : prev))
      setCategory(mode === "full" ? (data.category || "") : "")
      // ไม่เลือกซองให้เอง: กลับเป็น "ไม่ใช้ซอง" (หรือซองที่ผู้ใช้แตะมาจากหน้าแรก) ซองที่ AI แนะนำแค่เน้นไว้
      setEnvelopeId(initialEnvelopeId ?? "")
      // ฟอร์มถูกปิดระหว่างรอ = ไม่เก็บคำแนะนำไว้ไปโผล่รอบหน้า
      if (session === batchSessionRef.current) {
        setSuggestedId(typeof data.suggestedEnvelopeId === "string" ? data.suggestedEnvelopeId : null)
      }
      setInputMode("form")
      if (data.name || (mode === "full" && data.category)) setShowDetails(true)
    } catch {
      setAiError("แปลงข้อความไม่สำเร็จ กรุณาลองใหม่")
    } finally {
      setAiLoading(false)
    }
  }

  const switchTab = (next: "form" | "ai" | "slip") => {
    if (inputMode === "slip" && next !== "slip") {
      cancelSlip()
      setSlipError("")
    }
    setInputMode(next)
  }

  const handleSlipFile = async (file: File) => {
    slipAbortRef.current?.abort()
    const controller = new AbortController()
    slipAbortRef.current = controller
    slipScanIdRef.current += 1
    const myId = slipScanIdRef.current
    const isCurrent = (): boolean => myId === slipScanIdRef.current
    setSlipScanning(true)
    setSlipError("")

    const fail = () => {
      if (isCurrent()) setSlipError("อ่านสลิปไม่สำเร็จ ลองรูปอื่นหรือกรอกเอง")
    }

    try {
      const prepared = await prepareSlipImage(file)
      if (!isCurrent()) return
      if (prepared.base64.length > MAX_SLIP_BASE64_LENGTH) {
        setSlipError(SLIP_TOO_LARGE_MESSAGE)
        return
      }
      const res = await fetch("/api/ocr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageBase64: prepared.base64, mimeType: prepared.mimeType }),
        signal: controller.signal,
      })
      if (!isCurrent()) return
      if (!res.ok) {
        fail()
        return
      }
      const json = await res.json()
      if (!isCurrent()) return
      if (json?.success !== true || !json.data) {
        fail()
        return
      }
      const d = json.data
      const newType: "expense" | "income" = d.type === "income" ? "income" : "expense"
      const ocrAmount = Number(d.amount)
      if (d.amount !== null && d.amount !== undefined && Number.isFinite(ocrAmount) && ocrAmount > 0) {
        setAmount(sanitizeAmount(String(ocrAmount)))
        setAmountHint("")
      } else {
        setAmount("")
        setAmountHint("อ่านยอดเงินจากสลิปไม่ได้ กรอกเอง")
      }
      if (isValidDateString(d.date)) {
        setDate(d.date)
        setDateHint("")
      } else {
        setDate(todayLocal())
        setDateHint("อ่านวันที่จากสลิปไม่ได้ ใช้วันนี้แทน ตรวจก่อนบันทึก")
      }
      setType(newType)
      setName(typeof d.name === "string" ? d.name : "")
      // ใส่หมวดเฉพาะที่ตรงกับหมวดของผู้ใช้เท่านั้น (AI อาจตอบชื่อที่ไม่มีอยู่จริง)
      let matched = ""
      if (mode === "full" && typeof d.category === "string") {
        const wanted = d.category.trim().toLowerCase()
        const hit = wanted
          ? categories.find(c => (!c.type || c.type === newType) && c.name.trim().toLowerCase() === wanted)
          : undefined
        if (hit) matched = hit.name
      }
      setCategory(matched)
      setSuggestedId(null)
      if (newType === "income") setKind(prev => (prev === "bill_payment" ? "regular" : prev))
      setShowDetails(true)
      setInputMode("form")
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) fail()
    } finally {
      if (isCurrent()) setSlipScanning(false)
    }
  }

  const handleSave = async () => {
    if (!Number.isFinite(amountNum) || amountNum <= 0 || !date || envelopeBlocked) return
    if (savingRef.current) return
    savingRef.current = true
    const session = batchSessionRef.current
    try {
      setLoading(true)
      const user = await getCurrentUser()
      if (!user) {
        showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
        return
      }
      const savedKind: FormKind = type === "income" && kind === "bill_payment" ? "regular" : kind
      const insert = supabase.from("transactions").insert({
        user_id: user.id,
        name,
        amount: amountNum,
        date,
        type,
        category: category || null,
        cycle_id: cycleId || null,
        kind: savedKind,
        // ไม่ใช้ซอง = ไม่ส่งคอลัมน์นี้ (insert เหมือนเดิม)
        ...(effectiveEnvelopeId ? { envelope_id: effectiveEnvelopeId } : {}),
      })
      // โหมดจดต่อเนื่องต้องได้ id กลับมาเพื่อใส่ในรายการวันนี้
      const { data, error } = batch ? await insert.select("id").single() : await insert
      if (error) {
        showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
        return
      }
      window.dispatchEvent(new CustomEvent("transactionAdded"))
      // income + bill_payment ถูกบันทึกเป็น regular (ดู kind ด้านบน)
      if (type === "income" && !isSavingKind(kind)) window.dispatchEvent(new CustomEvent("incomeRecorded", { detail: { date } }))
      setLoading(false)
      if (!batch) {
        onClose()
      } else if (session === batchSessionRef.current) {
        const newId: string | undefined = (data as { id: string } | null)?.id
        // รายการย้อนหลัง/ล่วงหน้าไม่ใส่ในรายการของวันนี้
        if (newId && date === todayLocal()) {
          setTodayTx(prev => [{ id: newId, name, amount: amountNum, type, kind: savedKind }, ...prev])
        }
        setSavedCount(n => n + 1)
        // ล้างเฉพาะข้อมูลของรายการ — คงประเภท/วันที่/สถานะกางรายละเอียดไว้จดต่อ
        setAmount(""); setName(""); setEnvelopeId(""); setSuggestedId(null)
        setCategory(""); setCategorySearch(""); setCategoryDropdownOpen(false); setShowAllCategories(false)
        setAmountHint(""); setDateHint("")
        amountRef.current?.focus()
      }
      showToast("บันทึกสำเร็จ")
    } catch {
      showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
    } finally {
      setLoading(false)
      savingRef.current = false
    }
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-end md:items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl w-full max-w-md shadow-xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="flex-1 min-h-0 overflow-y-auto">
        <div className="flex items-center justify-between px-6 pt-5 pb-3">
          <div>
            <h2 className="text-lg font-semibold text-gray-800">{batch ? "จดรายการของวันนี้" : "บันทึกรายการ"}</h2>
            {batch && <p className="text-xs text-gray-500">บันทึกแล้วจดต่อได้เลย</p>}
          </div>
          <button onClick={onClose} aria-label="ปิด" className="text-gray-400 hover:text-gray-600"><X size={20} /></button>
        </div>

        <div className="px-6 flex gap-1.5 mb-3">
          <button onClick={() => switchTab("form")}
            className={`flex-1 py-2 px-1 whitespace-nowrap rounded-lg text-sm font-medium border transition-colors ${inputMode === "form" ? "bg-gray-800 text-white border-gray-800" : "border-gray-200 text-gray-600"}`}>
            กรอกฟอร์ม
          </button>
          <button onClick={() => switchTab("ai")}
            className={`flex-1 py-2 px-1 whitespace-nowrap rounded-lg text-sm font-medium border transition-colors ${inputMode === "ai" ? "bg-gray-800 text-white border-gray-800" : "border-gray-200 text-gray-600"}`}>
            พิมพ์บอก AI
          </button>
          <button onClick={() => switchTab("slip")}
            className={`flex-1 py-2 px-1 whitespace-nowrap rounded-lg text-sm font-medium border transition-colors flex items-center justify-center gap-1 ${inputMode === "slip" ? "bg-gray-800 text-white border-gray-800" : "border-gray-200 text-gray-600"}`}>
            <Camera size={14} className="hidden min-[390px]:inline-block" />
            สแกนสลิป
          </button>
        </div>

        {inputMode === "slip" && (
          <div className="px-6 pb-6 flex flex-col gap-2">
            {!slipConsented && (
              <SlipConsentNotice
                onAccept={() => {
                  setSlipConsent()
                  setSlipConsented(true)
                  slipFileRef.current?.click()
                }}
              />
            )}
            {slipConsented && (
            <button
              type="button"
              disabled={slipScanning}
              onClick={() => slipFileRef.current?.click()}
              className={`w-full border-2 border-dashed border-gray-200 rounded-xl p-6 text-center transition-colors ${slipScanning ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:border-[#1D9E75]"}`}
            >
              <Camera size={32} className="text-gray-400 mx-auto mb-2" />
              <p className="text-sm text-gray-500">กดเพื่อเลือกรูปสลิป</p>
              <p className="text-xs text-gray-400 mt-1">รองรับ JPG, PNG</p>
            </button>
            )}
            <input
              ref={slipFileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={e => {
                const file = e.target.files?.[0]
                e.target.value = ""
                if (file) handleSlipFile(file)
              }}
            />
            {slipScanning && (
              <p className="text-sm text-gray-500 flex items-center justify-center gap-1.5 py-1">
                <Loader2 size={14} className="animate-spin" />
                กำลังอ่านสลิป...
              </p>
            )}
            {slipError && <p className="text-xs text-[#D85A30]">{slipError}</p>}
            <p className="text-xs text-gray-400">อ่านเสร็จแล้วตรวจสอบผลลัพธ์ก่อนกดบันทึก</p>
          </div>
        )}

        {inputMode === "ai" && (
          <div className="px-6 pb-4 flex flex-col gap-2">
            <textarea
              value={aiText}
              onChange={e => setAiText(e.target.value)}
              placeholder="เช่น ค่าข้าวเที่ยง 60 บาท"
              rows={2}
              disabled={aiLoading}
              className="border border-gray-200 rounded-lg px-3 py-2.5 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-[#1D9E75] text-gray-800 disabled:bg-gray-50 disabled:text-gray-400"
            />
            {aiError && <p className="text-xs text-[#D85A30]">{aiError}</p>}
            <button
              onClick={handleParseAI}
              disabled={aiLoading || !aiText.trim()}
              className="w-full bg-gray-800 text-white rounded-lg py-2.5 text-sm font-medium hover:bg-gray-700 disabled:opacity-50 transition-colors"
            >
              {aiLoading ? (
                <span className="flex items-center justify-center gap-1.5">
                  <Loader2 size={14} className="animate-spin" />
                  กำลังแปล...
                </span>
              ) : "แปลงข้อความ"}
            </button>
            <p className="text-xs text-gray-400">กด &quot;แปลงข้อความ&quot; แล้วตรวจสอบผลลัพธ์ก่อนบันทึก</p>
          </div>
        )}

        {inputMode === "form" && (
          <div className="px-6 pb-6 flex flex-col gap-3">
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
            <KindSelector type={type} kind={kind} onChange={setKind} />
            <div>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[1.5rem] font-semibold text-gray-400 pointer-events-none">฿</span>
                <input
                  ref={amountRef}
                  placeholder="0"
                  type="text"
                  inputMode="decimal"
                  autoFocus
                  value={amount}
                  onChange={e => { setAmount(sanitizeAmount(e.target.value)); setAmountHint("") }}
                  onKeyDown={e => {
                    if (e.key === "Enter" && canSave) handleSave()
                  }}
                  className={`w-full border rounded-lg pl-10 pr-3 py-2.5 text-[1.5rem] font-semibold focus:outline-none focus:ring-2 text-gray-800 ${amountError ? "border-[#D85A30] focus:ring-[#D85A30]" : "border-gray-200 focus:ring-[#1D9E75]"}`}
                />
              </div>
              {amountError && <p className="text-xs text-[#D85A30] mt-1">{amountError}</p>}
              {!amountError && amountHint && <p className="text-xs text-gray-500 mt-1">{amountHint}</p>}
              {!amountError && withdrawWarning && <p className="text-xs text-amber-600 mt-1">{withdrawWarning}</p>}
            </div>

            {showEnvelopeRow && (
              <div>
                <p className="text-xs text-gray-500 mb-1 flex items-center gap-1"><Mail size={12} /> ซองเงิน</p>
                <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="ซองเงิน">
                  {[{ id: "", name: "ไม่ใช้ซอง" }, ...envelopeChoices].map(e => {
                    // ระหว่างที่ยังบันทึกไม่ได้ ให้ชิปแสดงตามที่เลือกไว้
                    const selected = (envelopeBlocked ? envelopeId : effectiveEnvelopeId) === e.id
                    const suggested = e.id !== "" && e.id === suggestedId
                    return (
                      <button
                        key={e.id || "none"}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setEnvelopeId(e.id)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[0.875rem] max-w-full ${
                          selected
                            ? "border bg-[#378ADD] border-[#378ADD] text-white"
                            : suggested
                              ? "border-2 bg-white border-[#378ADD] text-gray-800"
                              : "border bg-white border-gray-200 text-gray-600"
                        }`}
                      >
                        <span className="truncate">{e.name}</span>
                        {suggested && (
                          <span className={`shrink-0 text-[0.75rem] font-medium ${selected ? "text-white" : "text-[#378ADD]"}`}>แนะนำ</span>
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            {frequentItems.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <p className="text-xs font-medium text-gray-500">รายการที่จดบ่อย</p>
                <p className="text-xs text-gray-400">แตะเพื่อบันทึกทันที · กดค้างเพื่อแก้ยอด</p>
                <div className="grid grid-cols-2 gap-2">
                  {frequentItems.map(item => (
                    <button
                      key={`${item.name}|${item.amount}|${item.category ?? ""}`}
                      type="button"
                      // รอรู้ก่อนว่าซองที่จำไว้ยังใช้อยู่ไหม ไม่งั้นซองหายเงียบๆ
                      disabled={loading || (type === "expense" && !!item.envelopeId && envelopeLoad === "loading")}
                      aria-label={`บันทึก ${itemLabel(item)} ${formatBaht(item.amount)}`}
                      onPointerDown={() => startPress(item)}
                      onPointerUp={clearPressTimer}
                      onPointerLeave={clearPressTimer}
                      onPointerCancel={clearPressTimer}
                      onContextMenu={e => e.preventDefault()}
                      onClick={() => handleQuickSave(item)}
                      style={{ WebkitTouchCallout: "none" }}
                      className="min-h-[44px] px-3 py-1.5 rounded-lg border border-gray-200 text-left select-none hover:bg-gray-50 disabled:opacity-50 transition-colors"
                    >
                      <span className="block text-sm font-medium text-gray-800 truncate">{itemLabel(item)}</span>
                      <span className="block text-xs text-gray-500 truncate">
                        {formatBaht(item.amount)}{item.category ? ` · ${item.category}` : ""}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => { setDate(stepDate(date, -1)); setDateHint("") }}
                aria-label="ย้อนไปอีกวัน"
                className="w-10 h-10 flex items-center justify-center rounded-full border border-gray-200 text-gray-600 hover:bg-gray-50"
              >
                <ChevronLeft size={18} />
              </button>
              <button
                type="button"
                onClick={() => setShowDetails(true)}
                aria-label="เลือกวันที่"
                className="flex-1 text-center text-sm font-medium text-gray-800 py-2 rounded-lg hover:bg-gray-50"
              >
                {labelForDate(date, todayLocal()) || date || "เลือกวันที่"}
              </button>
              <button
                type="button"
                disabled={date >= todayLocal()}
                onClick={() => { setDate(stepDate(date, +1)); setDateHint("") }}
                aria-label="ไปอีกวัน"
                className="w-10 h-10 flex items-center justify-center rounded-full border border-gray-200 text-gray-600 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <ChevronRight size={18} />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowDetails(v => !v)}
              aria-expanded={showDetails}
              className="flex items-center gap-1.5 text-sm text-gray-600 hover:text-gray-800"
            >
              {showDetails ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              <span>เพิ่มรายละเอียด</span>
              {!showDetails && <span className={`text-xs ${date ? "text-gray-400" : "text-[#D85A30]"}`}>{detailsSummary}</span>}
            </button>

            {showDetails && (
              <div className="flex flex-col gap-3">
            <input
              type="date"
              value={date}
              onChange={e => { setDate(e.target.value); setDateHint("") }}
              className="border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1D9E75] text-gray-800"
            />
            {dateHint && <p className="text-xs text-gray-500 -mt-2">{dateHint}</p>}
            <input
              placeholder="ชื่อรายการ เช่น ข้าวเที่ยง (ไม่บังคับ)"
              value={name}
              onChange={e => setName(e.target.value)}
              className="border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1D9E75] text-gray-800"
            />
            {mode === "full" && (
              <div className="flex flex-col gap-2">
                <div className="flex gap-2 flex-wrap items-center">
                  {topCategories.map(c => (
                    <button
                      key={c.id}
                      onClick={() => setCategory(category === c.name ? "" : c.name)}
                      className={`flex items-center gap-1 px-3 py-1.5 rounded-full text-sm border transition-colors ${category === c.name ? "bg-[#1D9E75] text-white border-[#1D9E75]" : "border-gray-200 text-gray-600"}`}
                    >
                      <CategoryIcon icon={c.icon} color={c.color} size="sm" selected={category === c.name} />
                      <span>{c.name}</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    aria-label="ค้นหาหรือเพิ่มหมวดหมู่"
                    onClick={() => {
                      setShowAllCategories(v => !v)
                      setCategorySearch(category)
                    }}
                    className="w-8 h-8 flex items-center justify-center rounded-full border border-gray-200 text-gray-500 hover:bg-gray-50 shrink-0"
                  >
                    <Plus size={16} />
                  </button>
                </div>
                {showAllCategories && (
                  <div className="relative">
                    <input
                      type="text"
                      disabled={creatingCategory}
                      value={categorySearch}
                      onChange={e => { setCategorySearch(e.target.value); setCategoryDropdownOpen(true); if (category) setCategory("") }}
                      onFocus={() => setCategoryDropdownOpen(true)}
                      onBlur={() => setTimeout(() => setCategoryDropdownOpen(false), 150)}
                      placeholder="ค้นหา หรือพิมพ์ชื่อหมวดใหม่..."
                      className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1D9E75] text-gray-800"
                    />
                    {categoryDropdownOpen && (
                      <div className="absolute z-10 mt-1 w-full max-h-48 overflow-y-auto bg-white border border-gray-200 rounded-lg shadow-lg">
                        {filteredCategories.length === 0 && !canCreateCategory ? (
                          <p className="px-3 py-2 text-sm text-gray-400">ไม่พบหมวดหมู่</p>
                        ) : (
                          filteredCategories.map(c => (
                            <button
                              key={c.id}
                              type="button"
                              onMouseDown={e => e.preventDefault()}
                              onClick={() => {
                                setCategory(c.name)
                                setCategorySearch(c.name)
                                setCategoryDropdownOpen(false)
                              }}
                              className={`w-full text-left px-3 py-2 text-sm hover:bg-gray-50 flex items-center gap-2 ${category === c.name ? "bg-green-50 text-[#1D9E75]" : "text-gray-700"}`}
                            >
                              <CategoryIcon icon={c.icon} color={c.color} size="sm" />
                              <span>{c.name}</span>
                            </button>
                          ))
                        )}
                        {canCreateCategory && (
                          <button
                            type="button"
                            disabled={creatingCategory}
                            onMouseDown={e => e.preventDefault()}
                            onClick={handleCreateCategory}
                            className={`w-full text-left px-3 py-2 text-sm hover:bg-gray-50 flex items-center gap-2 text-[#1D9E75] font-medium disabled:opacity-60 ${filteredCategories.length > 0 ? "border-t border-gray-100" : ""}`}
                          >
                            {creatingCategory ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />}
                            <span>สร้างหมวด &quot;{trimmedSearch}&quot;</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <div>
              <select
                value={cycleId}
                onChange={e => setCycleId(e.target.value)}
                className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none text-gray-800"
              >
                <option value="">-- รอบเงินเดือน --</option>
                {cycles.map(c => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              <p className="text-xs text-gray-400 mt-1">ไม่บังคับ — เลือกไว้เพื่อดูสรุปแยกตามรอบเงินเดือน</p>
            </div>
              </div>
            )}

            {batch && (
              <div className="flex flex-col gap-2 border-t border-gray-100 pt-3">
                <p className="text-xs font-medium text-gray-500">รายการวันนี้</p>
                {todayStatus === "error" && <p className="text-xs text-[#D85A30]">โหลดรายการวันนี้ไม่สำเร็จ</p>}
                {todayStatus === "loading" && <p className="text-xs text-gray-400">กำลังโหลด...</p>}
                {todayStatus === "ok" && todayTx.length === 0 && <p className="text-xs text-gray-400">ยังไม่มีรายการ</p>}
                {todayTx.length > 0 && (
                  <ul className="flex flex-col divide-y divide-gray-100">
                    {todayTx.map(t => (
                      <li key={t.id} className="flex items-center justify-between gap-3 py-2">
                        <span className="min-w-0 truncate text-sm text-gray-800">
                          {t.name || kindLabel(t.kind, t.type) || (t.type === "income" ? "รายรับ" : "รายจ่าย")}
                        </span>
                        <span className={`shrink-0 text-sm font-semibold ${t.type === "income" ? "text-[#1D9E75]" : "text-[#D85A30]"}`}>
                          {t.type === "income" ? "+" : "-"}฿{formatAmount(Number(t.amount))}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {/* โหลดไม่สำเร็จ หรือชนเพดาน 50 แถว = ไม่แสดงยอดรวม เพราะจะไม่ครบ */}
                {todayStatus === "ok" && !todayTruncated && (
                  <p className="text-sm font-semibold text-gray-800">รวมรายจ่ายวันนี้ ฿{formatAmount(todayExpenseTotal)}</p>
                )}
              </div>
            )}
          </div>
        )}
        </div>

        {inputMode === "form" && (
          <div className="shrink-0 border-t border-gray-100 bg-white px-6 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex flex-col gap-2">
            <button
              onClick={handleSave}
              disabled={!canSave}
              className="w-full bg-[#1D9E75] text-white rounded-lg btn-height-token text-sm font-medium hover:bg-[#178a64] disabled:opacity-50 transition-colors"
            >
              {loading ? "กำลังบันทึก..." : "บันทึก"}
            </button>
            {batch && (
              <button
                type="button"
                onClick={onClose}
                className="w-full border border-[#1D9E75] text-[#1D9E75] rounded-lg btn-height-token text-sm font-medium hover:bg-green-50 transition-colors"
              >
                เสร็จ
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
