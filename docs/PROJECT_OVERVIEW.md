# Finance — Project Overview & Blueprint

> สถานะ ณ 2026-12-11 · รายละเอียดการตัดสินใจทั้งหมดอยู่ใน `CLAUDE.md` (ไฟล์นี้เป็นสรุป)

## 1. แอปนี้คืออะไร
แอปการเงินส่วนตัวภาษาไทย (PWA) ตัวเลขหลักคือ **"วันนี้ใช้ได้อีกเท่าไหร่"** จนถึงวันที่เงินเข้าครั้งถัดไป เป้าหมายคือให้คนจดต่อเนื่อง ไม่ลองแล้วเลิก เริ่มใช้ได้ทันทีโดยไม่ต้องรอวันเงินเดือนออก

## 2. ทำอะไรไปแล้ว (สรุปตามช่วง)
| ช่วง | งาน |
|---|---|
| ฐาน | Auth (สมัคร/ล็อกอิน/ลืมรหัส/รีเซ็ต), รายการรับ-จ่าย (list/ปฏิทิน), Export Excel/PDF, วางแผนรายปี, งบการเงิน (สินทรัพย์/หนี้สิน/ตัวชี้วัด), แชท AI, หมวดหมู่ + ไอคอน Lucide, mobile navigation (bottom bar 3 ปุ่ม + ปุ่มเมนูลอย + MoreMenu 2 ชั้น), โหมด simple/full, ConfirmModal/Toast แทน native dialog |
| เฟส 0 ความน่าเชื่อถือ | เช็ค error ทุกการเขียน, recurring ไม่บันทึกซ้ำ (จองงวดก่อน insert), กันหารศูนย์, API AI เช็คล็อกอิน, ตรวจ RLS, Sentry, ซ่อนเมนูธุรกิจ/คอร์ส |
| เฟส 1 คนใช้ซ้ำ | Onboarding 2 หน้า, PWA (manifest + service worker), Web Push + Cron แจ้งเตือน 2 ทุ่มเมื่อยังไม่จด |
| เฟส 1.5 เริ่มจดได้ทันที | view วัดผล, รอบรายได้ (`income_sources`), ยอดตั้งต้น (`opening_balances`), สูตรใหม่ `lib/spendable.ts`, ขึ้นรอบใหม่ + ถามยกยอด, ฟอร์มจดเร็ว (จำนวนเงินบนสุด, รายการบ่อย) |
| งานแทรก | จ่ายบิล (ไม่นับวันนี้ใช้ไป), จัดหน้าแรกใหม่, แก้ปัญหาเปิดใน LINE/webview, ตารางวางแผนบนมือถือ, เก็บเงิน/ลงทุน (ฝาก/ถอน + ซ่อนยอด), สแกนสลิปด้วย Typhoon (+ Gemini สำรอง + ข้อความขอความยินยอม) |
| ซองเงิน | ขั้น 1 สูตร + ตาราง, ขั้น 2 หน้าตั้งค่า/การ์ดหน้าแรก/เลือกซองในฟอร์ม (ขั้น 3–4 ยังไม่ทำ) |
| 2026-12 | ทศนิยมทุกหน้า, Next 16.4.6, แชท AI ปลอดภัยขึ้น, สร้างหมวดจากฟอร์ม, แก้ XSS ใน PDF, Gemini key ใน header, proxy เช็คแค่ cookie, allowlist push endpoint, lazy-load กราฟ, เทสต์ 375 ตัว (บั๊กเก่า + กฎที่ซ่อน) |

## 3. ค้าง / ถัดไป
- รอเจ้าของ: รัน `supabase/migrations/20261211_push_and_amount_checks.sql`, ส่งผล `pg_policies`, ตั้ง Vercel region ใกล้โตเกียว, merge PR #10
- งานถัดไป: ลด `getUser()` 65 จุด, ซองเงินขั้น 3–4, งาน 6 (วันไม่ใช้เงิน / แจ้งเตือนบอกยอด / สรุปทั้งวัน), "จดฝากไว้ก่อน", เฟส 1.6 เงินยืม/บัตรเครดิต, เฟส 2 Free/Pro
- ความเสี่ยงที่รู้: อ่านธุรกรรมแบบไม่แบ่งหน้า (เพดาน 1,000 แถว), recurring อาจข้ามงวดถ้าเน็ตหลุดระหว่างจอง

## 4. โครงสร้าง (ปัจจุบัน)
- **หน้า** (`app/`): `/` หน้าแรก, `/transaction`, `/planning`, `/balance-sheet`, `/ai`, `/settings?tab=…` (profile, display, income/pay cycles, categories, recurring, notifications, savings, envelopes), `/onboarding`, auth pages, `/business` `/courses` (ซ่อนจากเมนู)
- **API** (`app/api/`): `chat`, `parse-transaction`, `ocr`, `push/test`, `cron/daily-reminder` — ทุกตัวเช็คล็อกอิน (cron เช็ค `CRON_SECRET`)
- **ตรรกะล้วน** (`lib/`, มี test): `spendable` (สูตรหลัก), `income-schedule`, `period-transition`, `period-carry-in`, `period-summary`, `savings`, `envelopes`, `quick-amounts`, `recurring`, `ocr-parse`, `typhoon-ocr`, `in-app-browser`, `daily-budget` (format), `html-escape`, `push-endpoint`
- **ตาราง**: `transactions`, `categories`, `financial_profile`, `opening_balances`, `income_sources`, `pay_cycles`, `recurring_transactions`, `envelopes`, `envelope_period_balances`, `assets`, `liabilities_long`, `planning_items`, `chat_history`, `push_subscriptions`, `businesses`, `business_transactions`; view `analytics.user_activation`

---

## 5. Blueprint prompt (สำหรับให้ AI ตัวอื่นสร้างแอปนี้ใหม่ทั้งหมด)

```
Build "Finance", a Thai-language personal finance Progressive Web App whose core promise is one number: "how much can I still spend today until my next income arrives". Mobile-first, UI text in Thai, Lucide icons only (no emoji), rem-based font sizes, colours: green #1D9E75 (primary/income), red #D85A30 (expense/negative), blue #378ADD (info).

STACK
Next.js (App Router) + TypeScript + Tailwind CSS v4 (design tokens as CSS custom properties with media queries, not @theme); Supabase (Auth + Postgres with Row Level Security "auth.uid() = user_id" on every table; the browser talks to Supabase directly); Vercel hosting + one daily Cron; Gemini 2.5 Flash (chat, text→transaction, OCR fallback); Typhoon OCR (typhoon-ocr) + Typhoon chat model for slip extraction; Sentry (errors only, no PII); Vitest unit tests; Web Push (web-push, VAPID); PWA (manifest + minimal service worker with push + notificationclick, no fetch caching).

DATA MODEL (all tables have user_id + RLS)
- transactions(id, name, amount numeric > 0, date, type 'income'|'expense', category text, kind 'regular'|'bill_payment'|'saving'|'investment', envelope_id null (only allowed when kind='regular'), cycle_id, note, created_at)
- categories(id, name, type, color, icon key)
- financial_profile(user_id PK, mode 'simple'|'full', show_floating_menu, monthly_income/expense/saving, occupation, target_date, carryover_pref, last_period_decided, income_prompt_dismissed, hide_savings, saving_start, investment_start)
- opening_balances(id, amount, entered_amount, opening_date, source 'onboarding'|'onboarding_backfill'|'adjust'|'carryover', leftover, leftover_from, created_at) — latest row is the active starting balance
- income_sources(id, schedule_type 'monthly_days', monthly_days int[], amount)
- pay_cycles(id, name, start_day, end_day) (legacy, fallback)
- recurring_transactions(id, name, amount, type, category, cycle, start_date, next_date, is_active, business_id)
- envelopes(id, name, amount per period, carry_over, sort_order, archived_at) + envelope_period_balances(envelope_id, period_start, carry_in)
- assets(name, asset_group 'liquid'|'investment'|'personal', value), liabilities_long(name, term 'ระยะสั้น'|'ระยะยาว', balance)
- planning_items(year, section, name, category, monthly_amount jsonb), chat_history(role, content), push_subscriptions(endpoint, p256dh, auth; unique user_id+endpoint)
- analytics.user_activation view (not exposed to the API): signup, first entry, days recorded in the first 7 days (Asia/Bangkok), excluding auto recurring rows.

CORE LOGIC (pure functions with unit tests; "today" is always a parameter = today in Asia/Bangkok)
- Period = last income date … day before next income date. Next income: income_sources monthly days (day 31 → last day of month) > pay_cycles > future target_date > 1st of next month.
- Money at start of today = opening amount + income − expenses since opening_date (future-dated rows ignored). Today's budget = (money at start of today − remaining envelope reservations) ÷ days left including today (min 1). "Spendable today" = today's budget − today's regular spending. "Tomorrow" = money now ÷ days left excluding today. Amounts below ฿0.5 count as zero.
- Bill payments and saving/investment deposits reduce money but are not "spent today"; withdrawals add money but are not income. Envelope spending comes out of the envelope; overspend beyond the envelope counts as spent today.
- New period: ask "has your income arrived?", then ask whether to carry over leftover (remember choice optional); a negative previous period is never deducted, only a dismissible note.
- Recurring items: claim each due occurrence with a conditional update of next_date (where next_date = current) BEFORE inserting; revert on insert failure; max 24 per item per run; month-end anchored to start day.
- Display: recorded amounts show 2 decimals only when non-integer; computed per-day budgets are whole baht; negatives as "-฿X".

SCREENS
- Dashboard: hero card (spendable today, progress bar, spent today, tomorrow's budget + until-date, adjust-balance link), income/expense of this period, balance + carried-in, savings/investment card with hide toggle, envelope card (remaining, over-limit warning) or "split into envelopes" link, today's items, financial health score, charts (lazy-loaded), recent transactions.
- Quick add (floating + button, bottom-sheet modal): tabs "form / tell AI / scan slip"; amount first with numeric keypad; expense/income; kind chips (regular, bill, saving, investment); frequent items (last 30 days, ≥2 times, top 6: tap = save instantly with undo toast, long-press = edit); optional envelope chips; collapsible details (date, name, category combobox that can create a new category, pay cycle). AI/slip results only fill the form — the user always presses save.
- Transactions (list + calendar, edit/delete, Excel/PDF export with HTML-escaped data), Planning (yearly table, sticky first column on mobile), Balance sheet, AI chat (context = this period's totals, per-category totals, 20 recent items; disclaimer; no images/links rendered from AI output), Settings (mobile = one section per full page with back button; desktop = horizontal tabs).
- Onboarding (2 steps): current spendable money (or backfill from last payday) + next income date. Default mode = simple.
- Mobile navigation: bottom bar always exactly 3 buttons [Overview] [+] [Transactions]; a small pill menu button fixed to the right edge, draggable vertically only, opening a centred 2-level menu.

API ROUTES (server)
- Every AI route verifies the Supabase user (getUser) before calling AI and validates/caps input size; Gemini key sent via the x-goog-api-key header; errors return non-200 and are never saved as chat history.
- /api/ocr: Typhoon OCR → Typhoon chat extracts {name (the RECIPIENT, not the sender), amount, date (convert Buddhist year), type, category from the user's own list}; fall back to Gemini vision only if Typhoon OCR fails; validate amount > 0, real calendar date, year ≤ current+1. Show a one-time consent notice before the first scan (the OCR provider may keep data).
- /api/cron/daily-reminder (daily ~20:00 Thai time): timing-safe CRON_SECRET check, page through subscriptions and transactions (no 1000-row cap), notify only users with no entry today, only to allow-listed push hosts (FCM, Apple, Mozilla, Windows).
- Middleware/proxy: cookie-presence redirect to /login for non-public pages (real auth enforced by RLS and API routes).

QUALITY RULES
Every Supabase write checks `error` and shows a red toast while keeping the user's input; reads check errors and show a retry card instead of wrong numbers. No native alert/confirm. Never log financial data or env values. Unit-test all money logic and keep regression tests for every fixed bug. Test mobile (390px) and desktop (1280px).
```
**ความหมาย prompt:** สั่งให้สร้างแอปเดียวกันทั้งหมด → stack และดีไซน์ → โครงตาราง → สูตรเงินและกติกาสำคัญ → หน้าจอแต่ละหน้า → API และความปลอดภัย → กฎคุณภาพ
