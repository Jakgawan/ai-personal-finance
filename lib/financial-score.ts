// ฟังก์ชันล้วน (pure) คำนวณคะแนนสุขภาพการเงินบนหน้าแรก
// ไม่เรียก Date.now เอง: "วันนี้" (เวลาไทย 'YYYY-MM-DD') ต้องส่งเข้ามาเป็นพารามิเตอร์

import { addDays } from "./income-schedule"

export type ScoreAsset = { asset_group: string; value: number | string }
export type ScoreTx = { date: string }
export type ScoreDetail = { label: string; score: number; max: number; tip: string }

export function calcFinancialScore(
  cycleIncome: number,
  cycleExpense: number,
  cycleBalance: number,
  assets: ScoreAsset[],
  transactions: ScoreTx[],
  liabilities: number,
  today: string
): { score: number; details: ScoreDetail[] } {
  let score = 0
  const details: ScoreDetail[] = []

  const savingRate = cycleIncome > 0 ? ((cycleIncome - cycleExpense) / cycleIncome) * 100 : 0
  const savingScore = Math.max(0, Math.min(25, Math.round((savingRate / 20) * 25)))
  const noActivity = cycleIncome === 0 && cycleExpense === 0
  details.push({
    label: "อัตราออม", score: savingScore, max: 25,
    tip: cycleExpense > cycleIncome ? "รายจ่ายมากกว่ารายรับ ควรปรับแผน"
      : noActivity ? "ยังไม่มีรายรับ-รายจ่ายในรอบนี้"
      : cycleIncome === cycleExpense ? "รายรับเท่ากับรายจ่าย ยังไม่มีเงินเหลือเก็บ"
      : savingRate >= 20 ? "ออมเงินได้ดีมาก!" : `ออมอยู่ ${savingRate.toFixed(1)}% เป้า 20%`
  })
  score += savingScore

  const annualIncome = cycleIncome * 12
  // ยังไม่มีรายรับในรอบนี้แต่มีหนี้ → หารด้วย 0 ไม่ได้ ให้คะแนนหนี้เป็น 0 แทนการแสดงว่าดีเยี่ยม
  const noIncomeWithDebt = annualIncome === 0 && liabilities > 0
  const debtRate = annualIncome > 0 ? (liabilities / annualIncome) * 100 : 0
  const debtScore = noIncomeWithDebt ? 0 : debtRate <= 35 ? 25 : debtRate <= 50 ? 15 : debtRate <= 70 ? 8 : 0
  details.push({
    label: "ภาระหนี้สิน", score: debtScore, max: 25,
    tip: noIncomeWithDebt
      ? "มีหนี้แต่ยังไม่มีรายรับในรอบนี้ บันทึกรายรับเพื่อคำนวณภาระหนี้"
      : debtRate <= 35 ? "ภาระหนี้อยู่ในเกณฑ์ดี" : `หนี้ ${debtRate.toFixed(1)}% ของรายได้ทั้งปี เป้า < 35%`
  })
  score += debtScore

  const liquidAssets = assets.filter(a => a.asset_group === "liquid").reduce((s, a) => s + Number(a.value), 0)
  // ยังไม่มีรายจ่ายในรอบ → ไม่รู้ว่าสำรองได้กี่เดือน ให้ 0 (ไม่หารด้วย 1)
  const hasExpense = cycleExpense > 0
  const emergencyMonths = hasExpense ? liquidAssets / cycleExpense : 0
  const emergencyScore = emergencyMonths >= 6 ? 20 : Math.round((emergencyMonths / 6) * 20)
  details.push({
    label: "เงินสำรองฉุกเฉิน", score: emergencyScore, max: 20,
    tip: !hasExpense
      ? "ยังไม่มีรายจ่ายในรอบนี้"
      : emergencyMonths >= 6 ? "มีเงินสำรองเพียงพอ!" : `มีเงินสำรอง ${emergencyMonths.toFixed(1)} เดือน เป้า 6 เดือน`
  })
  score += emergencyScore

  const cashflowScore = cycleBalance >= 0 ? 20 : 0
  details.push({
    label: "กระแสเงินสด", score: cashflowScore, max: 20,
    tip: cycleBalance > 0 ? "รายรับมากกว่ารายจ่าย ดีมาก!"
      : cycleBalance < 0 ? "รายจ่ายมากกว่ารายรับ ควรปรับแผน"
      : noActivity ? "ยังไม่มีรายรับ-รายจ่ายในรอบนี้" : "รายรับเท่ากับรายจ่าย"
  })
  score += cashflowScore

  const last7Days = Array.from({ length: 7 }, (_, i) => addDays(today, -i))
  const activeDays = last7Days.filter(day => transactions.some(t => t.date === day)).length
  const consistencyScore = Math.round((activeDays / 7) * 10)
  details.push({
    label: "ความสม่ำเสมอ", score: consistencyScore, max: 10,
    tip: activeDays >= 5 ? "บันทึกสม่ำเสมอมาก!" : `บันทึก ${activeDays}/7 วัน ลองบันทึกทุกวัน`
  })
  score += consistencyScore

  return { score: Math.max(0, Math.min(100, score)), details }
}
