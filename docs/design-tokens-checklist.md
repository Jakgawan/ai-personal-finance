# Design Token Rollout Checklist

Token ที่มีอยู่ (`app/globals.css`): `.text-heading-token`, `.text-body-token`, `.btn-height-token`, `.icon-token`, `.section-gap-token`, `.card-padding-token`

ค่า (mobile / desktop ≥768px):

| Token | Mobile | Desktop |
|---|---|---|
| heading | 2.25rem (36px) | 3rem (48px) |
| body | 1rem (16px) | 1rem (16px) |
| button height | 3rem (48px) | 2.75rem (44px) |
| icon | 1.375rem (22px) | 1.5rem (24px) |
| section gap | 48px | 96px |
| card padding | 16px | 24px |

heading/body/button/icon ใช้หน่วย **rem** (accessibility — รองรับการปรับขนาดตัวอักษรของ user) ส่วน section gap/card padding เป็นเรื่อง layout คงหน่วย **px** ตามเดิม

อัปเดตไฟล์นี้ทุกครั้งที่ apply token เพิ่ม เพื่อไม่ให้ตกหล่น

## Settings (ทำแล้ว)

- [x] `app/settings/page.tsx` — เช็คแล้ว ไม่ apply (h1 เป็น nav bar title ขนาดเล็ก ไม่ใช่ content heading)
- [x] `app/settings/components/ProfileSection.tsx`
- [x] `app/settings/components/PayCyclesSection.tsx`
- [x] `app/settings/components/CategoriesSection.tsx`
- [x] `app/settings/components/RecurringSection.tsx`
- [x] `app/settings/components/DisplaySection.tsx`
- [x] `app/settings/components/IncomeSourcesSection.tsx` (heading/button/card padding — ตรวจ 2026-12-11)
- [x] `app/settings/components/SavingsSection.tsx` (heading/button/card padding)
- [x] `app/settings/components/NotificationsSection.tsx` (heading/button/card padding)
- [x] `app/settings/components/EnvelopesSection.tsx` (heading/button/card padding)

## รอทำ (ทยอย apply ตอนแก้ไฟล์นั้นอยู่แล้ว)

- [ ] `app/components/QuickAddModal.tsx` (ใช้ `btn-height-token` บางจุดแล้ว — ยังไม่ครบ)
- [ ] `app/page.tsx` (Dashboard)
- [ ] `app/transaction/page.tsx`
- [ ] `app/planning/page.tsx`
- [ ] `app/balance-sheet/page.tsx`
- [ ] `app/business/page.tsx`
- [ ] `app/ai/page.tsx`
- [ ] `app/courses/page.tsx`
- [ ] `app/login/page.tsx`
- [ ] `app/register/page.tsx`
- [ ] `app/forgot-password/page.tsx`
- [ ] `app/reset-password/page.tsx`
- [ ] `app/components/Sidebar.tsx`
- [ ] `app/components/BottomNav.tsx`
- [ ] `app/components/MoreMenu.tsx`
- [ ] `app/components/FloatingMenuButton.tsx`
- [ ] `app/components/ConfirmModal.tsx`
- [ ] `app/components/Navbar.tsx`
- [ ] `app/components/ExportPDF.tsx`
- [ ] `app/components/ScanSlip.tsx`
- [ ] ไฟล์ใหม่ที่ยังไม่ได้ตรวจ: `AdjustBalanceModal.tsx`, `CarryOverModal.tsx`, `DashboardCharts.tsx`, `InAppBrowserNotice.tsx`, `KindSelector.tsx`, `KindBadge.tsx`, `SlipConsentNotice.tsx`, `app/onboarding/page.tsx`
- [ ] `app/layout.tsx` (ไม่มี UI ของตัวเอง — ไม่น่าต้อง apply)
