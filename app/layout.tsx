"use client"

import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import Sidebar from "@/app/components/Sidebar"
import Toast from "@/app/components/Toast"
import EarlyPaydayPrompt from "@/app/components/EarlyPaydayPrompt"
import ServiceWorkerRegister from "@/app/components/ServiceWorkerRegister"
import InAppBrowserNotice from "@/app/components/InAppBrowserNotice"
import { APP_NAME } from "@/app/manifest"
import { useEffect } from "react"
import { processDueRecurring } from "@/lib/recurring"

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

function RecurringProcessor() {
  useEffect(() => {
    // ประมวลผลรายการซ้ำที่ถึงกำหนดแล้ว (มี guard กันสร้างซ้ำ + โชว์ toast เองถ้ามี error อยู่ใน lib/recurring.ts)
    // เลื่อนไปทำตอนเบราว์เซอร์ว่าง เพื่อไม่แย่ง query แรกของหน้า
    const run = (): void => {
      processDueRecurring()
        .then((r) => { if (r.created.length > 0) window.dispatchEvent(new CustomEvent("transactionAdded")) })
        .catch(() => {})
    }
    let idleId: number | undefined
    let timeoutId: ReturnType<typeof setTimeout> | undefined
    if (typeof window.requestIdleCallback === "function") {
      idleId = window.requestIdleCallback(run, { timeout: 3000 })
    } else {
      timeoutId = setTimeout(run, 1500)
    }
    return () => {
      if (idleId !== undefined) window.cancelIdleCallback(idleId)
      if (timeoutId !== undefined) clearTimeout(timeoutId)
    }
  }, [])

  return null
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <head>
        <meta name="theme-color" content="#1D9E75" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-title" content={APP_NAME} />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
      </head>
      <body className={`${geistSans.variable} ${geistMono.variable} antialiased`}>
        <RecurringProcessor />
        <ServiceWorkerRegister />
        <InAppBrowserNotice />
        <Sidebar>{children}</Sidebar>
        <EarlyPaydayPrompt />
        <Toast />
      </body>
    </html>
  );
}