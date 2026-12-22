"use client"

import { useState, useEffect, useCallback } from "react"
import { Plus, Pencil, Archive } from "lucide-react"
import { supabase, getCurrentUser } from "@/lib/supabase"
import { showToast } from "@/app/components/Toast"
import ConfirmModal from "@/app/components/ConfirmModal"
import { formatAmount } from "@/lib/daily-budget"
import { fetchAllRows } from "@/lib/fetch-all"
import { todayInBangkok, earlyPaydayFromProfile } from "@/lib/income-schedule"
import {
  ENVELOPE_NAME_MAX,
  ENVELOPE_RECOMMENDED,
  archiveMessage,
  cleanEnvelopeName,
  computeEnvelopeView,
  envelopeOverage,
  nextSortOrder,
  parseEnvelopeAmount,
  reservedAfterEdit,
  type EnvelopeRow,
  type EnvelopeView,
} from "@/lib/envelopes"

// รับเฉพาะตัวเลขกับจุดทศนิยม 1 จุด ทศนิยมไม่เกิน 2 ตำแหน่ง
function sanitize(raw: string): string {
  const cleaned = raw.replace(/[^0-9.]/g, "")
  const firstDot = cleaned.indexOf(".")
  if (firstDot === -1) return cleaned
  return `${cleaned.slice(0, firstDot)}.${cleaned.slice(firstDot + 1).replace(/\./g, "").slice(0, 2)}`
}

type FormState = { id: string | null; name: string; amount: string; carryOver: boolean }
type SectionRow = EnvelopeRow & { carry_over: boolean }

export default function EnvelopesSection() {
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [rows, setRows] = useState<SectionRow[]>([])
  const [view, setView] = useState<EnvelopeView | null>(null)
  const [carryById, setCarryById] = useState<Map<string, number>>(new Map())
  const [form, setForm] = useState<FormState | null>(null)
  const [saving, setSaving] = useState(false)
  const [archiveTarget, setArchiveTarget] = useState<SectionRow | null>(null)
  const [archiving, setArchiving] = useState(false)

  const load = useCallback(async (): Promise<void> => {
    try {
      const user = await getCurrentUser()
      if (!user) {
        setLoadError(true)
        return
      }
      const [envRes, txRes, openRes, srcRes, cycRes, profRes] = await Promise.all([
        supabase.from("envelopes").select("id, name, amount, sort_order, carry_over").eq("user_id", user.id).is("archived_at", null).order("sort_order", { ascending: true }).order("created_at", { ascending: true }),
        fetchAllRows(() => supabase.from("transactions").select("id, date, type, amount, kind, envelope_id").eq("user_id", user.id).order("id", { ascending: true })),
        supabase.from("opening_balances").select("amount, opening_date, created_at").eq("user_id", user.id),
        supabase.from("income_sources").select("schedule_type, monthly_days").eq("user_id", user.id),
        supabase.from("pay_cycles").select("start_day").eq("user_id", user.id),
        supabase.from("financial_profile").select("target_date, early_payday, early_payday_for, last_period_decided").eq("user_id", user.id).maybeSingle(),
      ])
      if (envRes.error) {
        setLoadError(true)
        return
      }
      const envRows: SectionRow[] = (envRes.data || []).map((r) => ({
        id: r.id as string,
        name: r.name as string,
        amount: Number(r.amount),
        sort_order: r.sort_order === null || r.sort_order === undefined ? null : Number(r.sort_order),
        carry_over: r.carry_over === true,
      }))
      setRows(envRows)
      setLoadError(false)
      // อ่านข้อมูลคำนวณยอดคงเหลือไม่ครบ -> ไม่แสดงยอดคงเหลือ/คำเตือน (ซองยังจัดการได้ตามปกติ)
      if (txRes.error || openRes.error || srcRes.error || cycRes.error || profRes.error) {
        setView(null)
        return
      }
      const viewInput = {
        today: todayInBangkok(),
        openingRows: (openRes.data || []).map((o) => ({
          amount: Number(o.amount),
          opening_date: o.opening_date as string,
          created_at: o.created_at as string,
        })),
        transactions: (txRes.data || []) as { date: string; type: string; amount: number | string; kind?: string | null; envelope_id?: string | null }[],
        incomeSources: (srcRes.data || []) as { schedule_type: string; monthly_days: number[] | null }[],
        payCycles: (cycRes.data || []) as { start_day: number }[],
        targetDate: (profRes.data?.target_date as string | null | undefined) ?? null,
        envelopes: envRows,
        earlyPayday: earlyPaydayFromProfile(profRes.data),
        lastPeriodDecided: (profRes.data?.last_period_decided as string | null | undefined) ?? null,
      }
      let nextView = computeEnvelopeView(viewInput)
      // เงินยกมาของรอบนี้ (หน้าแรกเป็นคนบันทึก) อ่านไม่ได้ = ถือว่า 0
      const carryMap = new Map<string, number>()
      if (nextView && envRows.some((e) => e.carry_over)) {
        const { data: balData, error: balError } = await supabase
          .from("envelope_period_balances")
          .select("envelope_id, carry_in")
          .eq("user_id", user.id)
          .eq("period_start", nextView.period.start)
        if (!balError) {
          for (const b of balData || []) {
            const id = b.envelope_id as string
            if (envRows.some((e) => e.id === id && e.carry_over)) carryMap.set(id, Number(b.carry_in) || 0)
          }
        }
        if (carryMap.size > 0) {
          nextView = computeEnvelopeView({
            ...viewInput,
            envelopes: envRows.map((e) => ({ ...e, amount: e.amount + (carryMap.get(e.id) ?? 0) })),
          })
        }
      }
      setCarryById(carryMap)
      setView(nextView)
    } catch {
      setLoadError(true)
    } finally {
      setLoaded(true)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const statusById = new Map((view?.statuses ?? []).map((s) => [s.id, s]))
  const amountNum = form ? parseEnvelopeAmount(form.amount) : null
  const nameClean = form ? cleanEnvelopeName(form.name) : null
  const canSave = !!form && !saving && amountNum !== null && nameClean !== null

  const overBy =
    form && amountNum !== null && view
      ? envelopeOverage(
          reservedAfterEdit(view.statuses, form.id, amountNum + (form.carryOver && form.id ? (carryById.get(form.id) ?? 0) : 0)),
          view.moneyNow
        )
      : 0

  const handleSave = async () => {
    if (!form || !canSave || amountNum === null || nameClean === null) return
    setSaving(true)
    const user = await getCurrentUser()
    if (!user) {
      setSaving(false)
      showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
      return
    }
    // จดวันที่เปิดยกยอดเฉพาะตอนสวิตช์เปลี่ยน (เปิด = วันนี้, ปิด = null)
    const wasCarry = rows.find((r) => r.id === form.id)?.carry_over ?? false
    const since: { carry_over_since?: string | null } =
      form.carryOver === wasCarry ? {} : { carry_over_since: form.carryOver ? todayInBangkok() : null }
    const fields = { name: nameClean, amount: amountNum, carry_over: form.carryOver }
    const write = (extra: { carry_over_since?: string | null }) =>
      form.id
        ? supabase.from("envelopes").update({ ...fields, ...extra }).eq("id", form.id).eq("user_id", user.id)
        : supabase.from("envelopes").insert({ user_id: user.id, ...fields, ...extra, sort_order: nextSortOrder(rows) })
    let { error } = await write(since)
    // ยังไม่ได้รัน SQL เพิ่มคอลัมน์ carry_over_since -> บันทึกแบบไม่มีคอลัมน์นี้
    if (error && "carry_over_since" in since && (error.code === "42703" || error.code === "PGRST204")) {
      ({ error } = await write({}))
    }
    setSaving(false)
    if (error) {
      showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
      return
    }
    showToast("บันทึกแล้ว", "success")
    setForm(null)
    window.dispatchEvent(new CustomEvent("envelopesChanged"))
    await load()
  }

  const handleArchive = async () => {
    if (!archiveTarget || archiving) return
    setArchiving(true)
    const user = await getCurrentUser()
    if (!user) {
      setArchiving(false)
      showToast("เก็บซองไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
      return
    }
    const { error } = await supabase
      .from("envelopes")
      .update({ archived_at: new Date().toISOString() })
      .eq("id", archiveTarget.id)
      .eq("user_id", user.id)
    setArchiving(false)
    if (error) {
      showToast("เก็บซองไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
      return
    }
    setArchiveTarget(null)
    showToast("เก็บซองแล้ว", "success")
    window.dispatchEvent(new CustomEvent("envelopesChanged"))
    await load()
  }

  const inputClass = "w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1D9E75] text-gray-800"

  const archiveRemaining = archiveTarget ? (statusById.get(archiveTarget.id)?.remaining ?? 0) : 0

  return (
    <div className="max-w-lg">
      <h2 className="text-heading-token text-gray-800 mb-2">ซองเงิน</h2>
      <p className="text-sm text-gray-500 mb-6">
        กันเงินไว้ใช้เฉพาะเรื่อง เช่น ค่าอาหาร ค่าเดินทาง เงินในซองจะไม่รวมในยอดใช้ได้วันนี้ · {ENVELOPE_RECOMMENDED}
      </p>

      {!loaded ? null : loadError ? (
        <div className="bg-white rounded-xl card-padding-token shadow-sm">
          <p className="text-sm text-[#D85A30]">โหลดข้อมูลไม่สำเร็จ ลองเปิดหน้านี้ใหม่อีกครั้ง</p>
        </div>
      ) : (
        <>
          {rows.length === 0 && !form && (
            <div className="bg-white rounded-xl card-padding-token shadow-sm mb-4">
              <p className="text-sm text-gray-500">ยังไม่มีซองเงิน กดปุ่มด้านล่างเพื่อสร้างซองแรก</p>
            </div>
          )}

          {rows.length > 0 && (
            <div className="bg-white rounded-xl shadow-sm divide-y divide-gray-100 mb-4">
              {rows.map((r) => {
                const st = statusById.get(r.id)
                return (
                  <div key={r.id} className="flex items-center gap-3 px-4 py-3">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-gray-800 truncate">{r.name}</p>
                      <p className="text-xs text-gray-500">
                        ซองละ ฿{formatAmount(r.amount)} ต่อรอบ
                        {st && (
                          st.overBy >= 0.5 ? (
                            <span className="text-[#D85A30]"> · เกินไป ฿{formatAmount(st.overBy)}</span>
                          ) : (
                            <span> · เหลือ ฿{formatAmount(st.remaining)}</span>
                          )
                        )}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label={`แก้ไขซอง ${r.name}`}
                      onClick={() => setForm({ id: r.id, name: r.name, amount: String(r.amount), carryOver: r.carry_over })}
                      className="p-2 text-gray-400 hover:text-gray-600 rounded-lg"
                    >
                      <Pencil size={16} />
                    </button>
                    <button
                      type="button"
                      aria-label={`เก็บซอง ${r.name}`}
                      onClick={() => setArchiveTarget(r)}
                      className="p-2 text-gray-400 hover:text-[#D85A30] rounded-lg"
                    >
                      <Archive size={16} />
                    </button>
                  </div>
                )
              })}
            </div>
          )}

          {form ? (
            <div className="bg-white rounded-xl card-padding-token shadow-sm flex flex-col gap-4">
              <p className="text-sm font-semibold text-gray-800">{form.id ? "แก้ไขซอง" : "สร้างซองใหม่"}</p>
              <div>
                <label className="block text-sm text-gray-600 mb-1">ชื่อซอง</label>
                <input
                  type="text"
                  value={form.name}
                  maxLength={ENVELOPE_NAME_MAX}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="เช่น ค่าอาหาร"
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-sm text-gray-600 mb-1">ยอดต่อรอบ (฿)</label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={form.amount}
                  onChange={(e) => setForm({ ...form, amount: sanitize(e.target.value) })}
                  placeholder="0"
                  className={inputClass}
                />
                {form.amount !== "" && amountNum === null && (
                  <p className="text-xs text-[#D85A30] mt-1">ยอดต้องมากกว่า 0</p>
                )}
                {overBy > 0 && (
                  <p className="text-xs text-amber-600 mt-1">ซองรวมเกินเงินที่มีอยู่ ฿{formatAmount(overBy)}</p>
                )}
                {form.id && (
                  <p className="text-xs text-gray-400 mt-1">แก้ยอดกลางรอบ: เงินที่เหลือ = ยอดใหม่ − ที่ใช้ไปแล้วในรอบนี้</p>
                )}
              </div>
              <div className="flex items-center gap-3">
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-gray-600">ยกเงินเหลือไปรอบหน้า</p>
                  <p className="text-xs text-gray-400">ปิดไว้ = เงินเหลือกลับเข้าเงินใช้ได้เมื่อขึ้นรอบใหม่</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={form.carryOver}
                  aria-label="ยกเงินเหลือไปรอบหน้า"
                  onClick={() => setForm({ ...form, carryOver: !form.carryOver })}
                  className={`relative w-11 h-6 rounded-full shrink-0 transition-colors ${form.carryOver ? "bg-[#1D9E75]" : "bg-gray-300"}`}
                >
                  <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${form.carryOver ? "translate-x-5" : ""}`} />
                </button>
              </div>
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => setForm(null)}
                  disabled={saving}
                  className="flex-1 border border-gray-200 rounded-lg btn-height-token text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={!canSave}
                  className="flex-1 bg-[#1D9E75] text-white rounded-lg btn-height-token text-sm hover:bg-[#178a64] disabled:opacity-50 transition-colors"
                >
                  {saving ? "กำลังบันทึก..." : "บันทึก"}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setForm({ id: null, name: "", amount: "", carryOver: false })}
              className="w-full bg-[#1D9E75] text-white rounded-lg px-4 btn-height-token flex items-center justify-center gap-1.5 text-sm hover:bg-[#178a64] transition-colors"
            >
              <Plus size={16} /> สร้างซองใหม่
            </button>
          )}
        </>
      )}

      <ConfirmModal
        open={!!archiveTarget}
        message={archiveTarget ? archiveMessage(archiveTarget.name, view ? archiveRemaining : null, formatAmount(archiveRemaining)) : ""}
        onConfirm={handleArchive}
        onCancel={() => { if (!archiving) setArchiveTarget(null) }}
        confirmLabel="เก็บซอง"
      />
    </div>
  )
}
