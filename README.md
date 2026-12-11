# Finance — แอปการเงินส่วนตัวภาษาไทย

PWA ที่บอกว่า **"วันนี้ใช้เงินได้อีกเท่าไหร่"** จนถึงวันเงินเข้าครั้งถัดไป พร้อมจดรายจ่ายเร็ว (ฟอร์ม / พิมพ์บอก AI / สแกนสลิป) และแจ้งเตือนเมื่อลืมจด

- กฎการทำงาน การตัดสินใจ และประวัติทั้งหมด: [`CLAUDE.md`](CLAUDE.md)
- ภาพรวมโปรเจกต์ + พิมพ์เขียวสำหรับสร้างใหม่: [`docs/PROJECT_OVERVIEW.md`](docs/PROJECT_OVERVIEW.md)
- คู่มือสำหรับ AI ค่ายอื่น (GPT/Codex): [`AGENTS.md`](AGENTS.md) · รีวิวโดย Gemini: [`docs/REVIEW_PROMPT_GEMINI.md`](docs/REVIEW_PROMPT_GEMINI.md)

## Stack
Next.js 16.4.6 (App Router) · TypeScript · Tailwind CSS v4 · Supabase (Auth + Postgres + RLS) · Vercel (hosting + Cron) · Gemini 2.5 Flash · Typhoon OCR · Sentry · Vitest · Web Push

## รันในเครื่อง
```bash
npm install
npm run dev        # http://localhost:3000
npm test           # vitest
npx eslint .       # baseline 14 errors / 18 warnings (ห้ามเพิ่ม)
npm run build
npm run icons      # สร้างไอคอน PWA จาก public/icons/icon.svg
```

## Environment variables (ตั้งใน Vercel / เครื่อง — ห้าม commit)
| ตัวแปร | ใช้ที่ |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase client |
| `SUPABASE_SERVICE_ROLE_KEY` | cron แจ้งเตือนเท่านั้น (`lib/supabase-admin.ts`) |
| `GEMINI_API_KEY` | `/api/chat`, `/api/parse-transaction`, สำรอง `/api/ocr` |
| `TYPHOON_API_KEY` | `/api/ocr` |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Web Push |
| `CRON_SECRET` | `/api/cron/daily-reminder` |
| `NEXT_PUBLIC_SENTRY_DSN` | Sentry |

## ฐานข้อมูล
SQL ใหม่อยู่ใน `supabase/migrations/` — เจ้าของโปรเจกต์รันเองใน Supabase SQL editor (ตารางรุ่นแรกสร้างผ่าน dashboard ไม่มีไฟล์ migration)
