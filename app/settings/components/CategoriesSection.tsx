"use client"

import { useState, useEffect } from "react"
import { supabase, getCurrentUser } from "@/lib/supabase"
import { Lightbulb, ClipboardList } from "lucide-react"
import ConfirmModal from "@/app/components/ConfirmModal"
import CategoryIcon from "@/app/components/CategoryIcon"
import { CATEGORY_ICONS, CATEGORY_COLORS } from "@/lib/category-icons"
import { showToast } from "@/app/components/Toast"

type Category = {
  id: string
  name: string
  type: string
  color: string
  icon: string
}

const COLORS = CATEGORY_COLORS

export default function CategoriesSection() {
  const [categories, setCategories] = useState<Category[]>([])
  const [name, setName] = useState("")
  const [type, setType] = useState("expense")
  const [color, setColor] = useState(COLORS[0])
  const [icon, setIcon] = useState("")
  const [editId, setEditId] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [confirmState, setConfirmState] = useState<{ message: string; onConfirm: () => void; confirmLabel: string; danger: boolean } | null>(null)
  const DEFAULT_CATEGORIES = [
  { name: "อาหาร", type: "expense", color: "#D85A30", icon: "utensils" },
  { name: "เดินทาง", type: "expense", color: "#F59E0B", icon: "car" },
  { name: "ที่พัก", type: "expense", color: "#8B5CF6", icon: "house" },
  { name: "สุขภาพ", type: "expense", color: "#EC4899", icon: "heart-pulse" },
  { name: "บันเทิง", type: "expense", color: "#378ADD", icon: "film" },
  { name: "ช้อปปิ้ง", type: "expense", color: "#6B7280", icon: "shopping-bag" },
  { name: "ชำระหนี้", type: "expense", color: "#D85A30", icon: "credit-card" },
  { name: "สาธารณูปโภค", type: "expense", color: "#F59E0B", icon: "zap" },
  { name: "ประกัน", type: "expense", color: "#8B5CF6", icon: "shield" },
  { name: "ออมเงิน", type: "expense", color: "#1D9E75", icon: "piggy-bank" },
  { name: "อื่นๆ", type: "expense", color: "#6B7280", icon: "tag" },
  { name: "เงินเดือน", type: "income", color: "#1D9E75", icon: "wallet" },
  { name: "รายได้เสริม", type: "income", color: "#1D9E75", icon: "coins" },
]

const handleLoadTemplate = () => {
  setConfirmState({
    message: "โหลด template หมวดหมู่? (จะเพิ่มเข้าไปในรายการที่มีอยู่)",
    onConfirm: async () => {
      setConfirmState(null)
      const user = await getCurrentUser()
      if (!user) return

      const { error } = await supabase.from("categories").insert(
        DEFAULT_CATEGORIES.map(c => ({ ...c, user_id: user.id }))
      )
      if (error) {
        showToast("โหลด template ไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
        return
      }
      window.dispatchEvent(new CustomEvent("categoriesChanged"))
      fetchCategories()
    },
    confirmLabel: "โหลดเลย",
    danger: false,
  })
}

  const fetchCategories = async () => {
    const user = await getCurrentUser()
    if (!user) return
    const { data, error } = await supabase
      .from("categories")
      .select("*")
      .eq("user_id", user.id)
      .order("type")
    if (error) {
      showToast("โหลดข้อมูลไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
      return
    }
    setCategories(data || [])
  }

  useEffect(() => { fetchCategories() }, [])

  const handleSave = async () => {
    if (!name) return
    setLoading(true)
    try {
      const user = await getCurrentUser()
      if (!user) {
        showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
        return
      }

      if (editId) {
        const { error } = await supabase.from("categories").update({ name, type, color, icon }).eq("id", editId)
        if (error) {
          showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
          return
        }
        setEditId(null)
      } else {
        const { error } = await supabase.from("categories").insert({ user_id: user.id, name, type, color, icon })
        if (error) {
          showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
          return
        }
      }

      window.dispatchEvent(new CustomEvent("categoriesChanged"))
      setName(""); setIcon(""); setColor(COLORS[0]); setType("expense")
      fetchCategories()
    } catch {
      showToast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
    } finally {
      setLoading(false)
    }
  }

  const handleEdit = (cat: Category) => {
    setEditId(cat.id)
    setName(cat.name)
    setType(cat.type)
    setColor(cat.color || COLORS[0])
    setIcon(cat.icon || "")
  }

  const handleDelete = (cat: Category) => {
    setConfirmState({
      message: `ลบหมวดหมู่ "${cat.name}"? รายการที่ใช้หมวดนี้จะไม่ถูกลบ`,
      onConfirm: async () => {
        setConfirmState(null)
        const { error } = await supabase.from("categories").delete().eq("id", cat.id)
        if (error) {
          showToast("ลบไม่สำเร็จ ลองใหม่อีกครั้ง", "error")
          return
        }
        window.dispatchEvent(new CustomEvent("categoriesChanged"))
        fetchCategories()
      },
      confirmLabel: "ลบ",
      danger: true,
    })
  }

  const income = categories.filter(c => c.type === "income")
  const expense = categories.filter(c => c.type === "expense")

  return (
    <div className="max-w-lg">
      <h2 className="text-heading-token text-gray-800 mb-6">หมวดหมู่รายการ</h2>

      {/* Form */}
      <div className="bg-white rounded-xl card-padding-token shadow-sm mb-6">
        <h3 className="text-sm font-medium text-gray-700 mb-4">
          {editId ? "แก้ไขหมวดหมู่" : "เพิ่มหมวดหมู่ใหม่"}
        </h3>
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-3">
            <CategoryIcon icon={icon} color={color} size="lg" />
            <div>
              <p className="text-sm text-gray-800">{name || "ชื่อหมวดหมู่"}</p>
              <p className="text-xs text-gray-400">ตัวอย่างที่จะแสดงในแอป</p>
            </div>
          </div>

          <input
            placeholder="ชื่อหมวดหมู่"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1D9E75]"
          />

          <div>
            <p className="text-xs text-gray-500 mb-2">ไอคอน</p>
            <div className="grid grid-cols-6 gap-2">
              {CATEGORY_ICONS.map(({ key, label, Icon }) => {
                const selected = icon === key
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setIcon(selected ? "" : key)}
                    aria-label={label}
                    aria-pressed={selected}
                    className={`aspect-square rounded-lg border flex items-center justify-center transition-colors ${
                      selected ? "border-transparent" : "border-gray-200 text-gray-500 hover:bg-gray-50"
                    }`}
                    style={selected ? { backgroundColor: color } : undefined}
                  >
                    <Icon size={16} color={selected ? "#fff" : undefined} />
                  </button>
                )
              })}
            </div>
          </div>

          <select
            value={type}
            onChange={(e) => setType(e.target.value)}
            className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1D9E75]"
          >
            <option value="expense">รายจ่าย</option>
            <option value="income">รายรับ</option>
          </select>

          <div>
            <p className="text-xs text-gray-500 mb-2">สี</p>
            <div className="flex gap-2">
              {COLORS.map((c) => (
                <button
                  key={c}
                  onClick={() => setColor(c)}
                  style={{ backgroundColor: c }}
                  className={`w-7 h-7 rounded-full transition-transform ${color === c ? "scale-125 ring-2 ring-offset-1 ring-gray-400" : ""}`}
                />
              ))}
            </div>
          </div>

          <div className="flex gap-2">
            <button
              onClick={handleSave}
              disabled={loading || !name}
              className="flex-1 bg-[#1D9E75] text-white rounded-lg px-4 btn-height-token flex items-center justify-center text-sm hover:bg-[#178a64] disabled:opacity-50 transition-colors"
            >
              {editId ? "บันทึกการแก้ไข" : "เพิ่มหมวดหมู่"}
            </button>
            {editId && (
              <button
                onClick={() => { setEditId(null); setName(""); setIcon(""); setColor(COLORS[0]); setType("expense") }}
                className="px-4 py-2 text-sm border border-gray-200 rounded-lg hover:bg-gray-50"
              >
                ยกเลิก
              </button>
            )}
          </div>
        </div>
      </div>
      <button
  onClick={handleLoadTemplate}
  className="w-full border border-dashed border-gray-300 text-gray-500 rounded-lg px-4 py-2 text-sm hover:bg-gray-50 mb-4"
>
  <span className="flex items-center justify-center gap-1.5">
  <ClipboardList size={14} />
  โหลด template หมวดหมู่เริ่มต้น
</span>
</button>

      {/* Lists */}
      {[{ label: "รายจ่าย", items: expense }, { label: "รายรับ", items: income }].map(({ label, items }) => (
        <div key={label} className="bg-white rounded-xl shadow-sm overflow-hidden mb-4">
          <div className="px-6 py-3 bg-gray-50 border-b border-gray-100">
            <p className="text-xs font-semibold text-gray-500 uppercase">{label}</p>
          </div>
          {items.length === 0 ? (
            <p className="text-sm text-gray-400 p-6">ยังไม่มีหมวดหมู่</p>
          ) : (
            items.map((cat) => (
              <div key={cat.id} className="flex items-center justify-between px-6 py-3 border-b border-gray-100 last:border-0">
                <div className="flex items-center gap-3">
                  <CategoryIcon icon={cat.icon} color={cat.color} size="md" />
                  <p className="text-sm text-gray-800">{cat.name}</p>
                </div>
                <div className="flex gap-2">
                  <button onClick={() => handleEdit(cat)} className="text-xs text-[#378ADD] hover:underline">แก้ไข</button>
                  <button onClick={() => handleDelete(cat)} className="text-xs text-[#D85A30] hover:underline">ลบ</button>
                </div>
              </div>
            ))
          )}
        </div>
      ))}

      <ConfirmModal
        open={!!confirmState}
        message={confirmState?.message || ""}
        onConfirm={() => confirmState?.onConfirm()}
        onCancel={() => setConfirmState(null)}
        confirmLabel={confirmState?.confirmLabel}
        danger={confirmState?.danger}
      />
    </div>
  )
}