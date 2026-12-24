"use client"

import { useState } from "react"
import { Download, Loader2 } from "lucide-react"
import { supabase, getCurrentUser } from "@/lib/supabase"
import { showToast } from "@/app/components/Toast"
import { exportAllData, EXPORT_TABLES } from "@/lib/export-data"

export default function DataSection() {
  const [downloading, setDownloading] = useState(false)

  const handleDownload = async () => {
    if (downloading) return
    setDownloading(true)
    try {
      const user = await getCurrentUser()
      if (!user) {
        showToast("กรุณาเข้าสู่ระบบใหม่", "error")
        return
      }
      const result = await exportAllData(supabase, user.id)
      if (!result.ok) {
        showToast(`ดาวน์โหลดไม่สำเร็จ (${result.failedTable})`, "error")
        return
      }
      const blob = new Blob([JSON.stringify(result.payload, null, 2)], { type: "application/json" })
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = result.filename
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
      showToast("ดาวน์โหลดไฟล์แล้ว", "success")
    } catch {
      showToast("ดาวน์โหลดไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
    } finally {
      setDownloading(false)
    }
  }

  return (
    <div className="flex flex-col gap-4 max-w-2xl">
      <section className="bg-white rounded-xl border border-gray-200 card-padding-token flex flex-col gap-3">
        <h2 className="text-base font-semibold text-gray-800">ส่งออกข้อมูลการเงินส่วนตัว</h2>
        <p className="text-sm text-gray-600">
          ดาวน์โหลดข้อมูลการเงินของคุณเป็นไฟล์ JSON หนึ่งไฟล์
          เก็บไว้เอง หรือเปิดกับโปรแกรมอื่นได้
        </p>
        <p className="text-xs text-gray-500">
          รวม: รายการ หมวดหมู่ โปรไฟล์การเงิน รอบเงิน ยอดตั้งต้น
          สินทรัพย์และหนี้สิน ซองเงิน วันที่ไม่ใช้เงิน รายการซ้ำ และตารางวางแผน
          — รวม {EXPORT_TABLES.length} ตาราง
        </p>
        <p className="text-xs text-gray-400">
          ไม่รวม: ข้อมูลธุรกิจ ข้อมูลการแจ้งเตือนในเครื่อง และประวัติแชท AI
        </p>
        <button
          type="button"
          onClick={handleDownload}
          disabled={downloading}
          className="inline-flex items-center justify-center gap-2 bg-[#1D9E75] text-white rounded-lg btn-height-token px-4 text-sm font-medium hover:bg-[#178a64] disabled:opacity-50 transition-colors w-fit"
        >
          {downloading ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
          <span>{downloading ? "กำลังเตรียมไฟล์..." : "ดาวน์โหลด JSON"}</span>
        </button>
      </section>
    </div>
  )
}
