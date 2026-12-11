"use client"

import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer,
  PieChart, Pie, Cell, Legend
} from "recharts"
import { formatAmount } from "@/lib/daily-budget"

export type MonthlyPoint = {
  label: string
  key: string
  income: number
  expense: number
}

export type CategoryPoint = {
  name: string
  value: number
}

// กราฟแท่งรายรับ vs รายจ่าย ย้อนหลัง 6 เดือน
export function MonthlyBarChart({ data }: { data: MonthlyPoint[] }) {
  return (
    <ResponsiveContainer width="100%" height={220}>
      <BarChart data={data} barGap={4}>
        <XAxis dataKey="label" tick={{ fontSize: 11 }} />
        <YAxis tick={{ fontSize: 11 }} />
        <Tooltip formatter={(v) => `฿${formatAmount(Number(v ?? 0))}`} />
        <Bar dataKey="income" name="รายรับ" fill="#1D9E75" radius={[4, 4, 0, 0]} />
        <Bar dataKey="expense" name="รายจ่าย" fill="#D85A30" radius={[4, 4, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  )
}

// กราฟโดนัทรายจ่ายแบ่งหมวด
export function CategoryDonutChart({ data, colors }: { data: CategoryPoint[]; colors: string[] }) {
  return (
    <ResponsiveContainer width="100%" height={220}>
      <PieChart>
        <Pie data={data} cx="50%" cy="50%" innerRadius={60} outerRadius={90} dataKey="value">
          {data.map((_, i) => <Cell key={i} fill={colors[i % colors.length]} />)}
        </Pie>
        <Legend />
        <Tooltip formatter={(v) => `฿${formatAmount(Number(v ?? 0))}`} />
      </PieChart>
    </ResponsiveContainer>
  )
}

// กราฟแท่งรายจ่ายแบ่งหมวด
export function CategoryColumnChart({ data, colors }: { data: CategoryPoint[]; colors: string[] }) {
  return (
    <ResponsiveContainer width="100%" height={220}>
      <BarChart data={data}>
        <XAxis dataKey="name" tick={{ fontSize: 11 }} />
        <YAxis tick={{ fontSize: 11 }} />
        <Tooltip formatter={(v) => `฿${formatAmount(Number(v ?? 0))}`} />
        <Bar dataKey="value" radius={[4, 4, 0, 0]}>
          {data.map((_, i) => <Cell key={i} fill={colors[i % colors.length]} />)}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  )
}
