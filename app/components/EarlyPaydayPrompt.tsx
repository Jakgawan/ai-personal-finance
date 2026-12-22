"use client"

import { useEffect, useRef, useState } from "react"
import { supabase } from "@/lib/supabase"
import { showToast } from "@/app/components/Toast"
import { formatThaiShortDate } from "@/lib/daily-budget"
import { shouldAskEarlyPayday, todayInBangkok } from "@/lib/income-schedule"

type Question = { userId: string; date: string; scheduled: string }

// ถามหลังบันทึกรายรับ (event incomeRecorded) ว่าเงินเดือนรอบหน้าออกก่อนใช่ไหม
export default function EarlyPaydayPrompt() {
  const [question, setQuestion] = useState<Question | null>(null)
  const [saving, setSaving] = useState<boolean>(false)
  const busy = useRef<boolean>(false)

  useEffect(() => {
    const check = async (date: string): Promise<void> => {
      try {
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return
        const [srcRes, cycRes, profRes] = await Promise.all([
          supabase.from("income_sources").select("schedule_type, monthly_days").eq("user_id", user.id),
          supabase.from("pay_cycles").select("start_day").eq("user_id", user.id),
          supabase.from("financial_profile").select("early_payday_for, early_payday_asked_for").eq("user_id", user.id).maybeSingle(),
        ])
        // โหลดไม่ครบ -> ไม่ถาม (ไม่ขัดการบันทึกที่สำเร็จไปแล้ว)
        if (srcRes.error || cycRes.error || profRes.error) return
        const ask = shouldAskEarlyPayday({
          incomeDate: date,
          today: todayInBangkok(),
          incomeSources: (srcRes.data || []) as { schedule_type: string; monthly_days: number[] | null }[],
          payCycles: (cycRes.data || []) as { start_day: number }[],
          answeredFor: (profRes.data?.early_payday_asked_for as string | null | undefined) ?? null,
          appliedFor: (profRes.data?.early_payday_for as string | null | undefined) ?? null,
        })
        if (ask) setQuestion({ userId: user.id, date, scheduled: ask.scheduled })
      } catch {
        // โหลดไม่สำเร็จ -> ไม่ถาม
      }
    }
    const handler = (e: Event): void => {
      const date = (e as CustomEvent<{ date?: string }>).detail?.date
      if (date) check(date)
    }
    window.addEventListener("incomeRecorded", handler)
    return () => window.removeEventListener("incomeRecorded", handler)
  }, [])

  const answer = async (yes: boolean): Promise<void> => {
    if (!question || busy.current) return
    busy.current = true
    setSaving(true)
    try {
      if (yes) {
        // รายรับอาจถูกยกเลิก/ลบไปแล้วระหว่างรอคำตอบ -> ไม่เริ่มรอบใหม่
        const { data: income, error: incomeError } = await supabase
          .from("transactions")
          .select("id")
          .eq("user_id", question.userId)
          .eq("type", "income")
          .eq("date", question.date)
          .or("kind.is.null,kind.eq.regular")
          .limit(1)
        if (incomeError) {
          showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
          return
        }
        if (!income || income.length === 0) {
          setQuestion(null)
          return
        }
      }
      const { data: updated, error } = await supabase
        .from("financial_profile")
        .update({
          // คู่ที่ใช้อยู่ (early_payday + early_payday_for) เขียนเฉพาะตอนตอบ "ใช่" — "ไม่ใช่" ไม่แตะของเดิม
          ...(yes ? { early_payday: question.date, early_payday_for: question.scheduled } : {}),
          early_payday_asked_for: question.date,
          updated_at: new Date().toISOString(),
        })
        .eq("user_id", question.userId)
        .select("user_id")
      if (error) {
        showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
        return
      }
      setQuestion(null)
      // ยังไม่มีแถว financial_profile -> ปิดเงียบๆ
      if (!updated || updated.length === 0) return
      window.dispatchEvent(new CustomEvent("incomeScheduleChanged"))
    } catch {
      showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  if (!question) return null

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-[60] p-4">
      <div className="bg-white rounded-2xl w-full max-w-sm shadow-xl p-6" role="dialog" aria-modal="true">
        <h2 className="text-base font-semibold text-gray-800 mb-2">เงินเดือนรอบหน้าออกก่อนใช่ไหม</h2>
        <p className="text-sm text-gray-600 mb-5">
          วันที่ตั้งไว้ {formatThaiShortDate(question.scheduled)} — ถ้าใช่ รอบใหม่จะเริ่มวันที่ {formatThaiShortDate(question.date)} และยกเงินเหลือจากรอบก่อนตามที่ตั้งค่าไว้
        </p>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={() => answer(false)}
            disabled={saving}
            className="flex-1 border border-gray-200 rounded-lg py-2.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            ไม่ใช่
          </button>
          <button
            type="button"
            onClick={() => answer(true)}
            disabled={saving}
            className="flex-1 rounded-lg py-2.5 text-sm font-medium text-white bg-[#1D9E75] hover:bg-[#178a64] disabled:opacity-50 transition-colors"
          >
            ใช่ เริ่มรอบใหม่
          </button>
        </div>
        {/* ปิดไว้ก่อน ไม่บันทึกคำตอบ — จะถามอีกเมื่อบันทึกรายรับที่เข้าเงื่อนไขครั้งถัดไป */}
        <button
          type="button"
          onClick={() => setQuestion(null)}
          disabled={saving}
          className="w-full mt-2 min-h-11 text-sm text-gray-500 hover:text-gray-700 disabled:opacity-50"
        >
          ไว้ทีหลัง
        </button>
      </div>
    </div>
  )
}
