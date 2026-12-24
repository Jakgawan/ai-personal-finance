# Architecture

Labels: [V] verified, [R] reported, [P] proposed, [U] unknown.

## Stack [R unless marked]

Next.js 16.4.6 [V] App Router, TypeScript, Tailwind CSS v4, Supabase (auth, Postgres,
RLS, `ap-northeast-1`), Vercel (hosting, cron), Gemini 2.5 Flash, Typhoon OCR and chat,
Sentry, Vitest, web-push.

Keep `eslint-config-next` at 16.1.6 [V]; a newer version raised the lint error count.

## Shape

- Client pages query Supabase directly; RLS isolates users. [V: code; R: RLS]
- API routes handle AI, push and cron. [V]
- Money rules live in pure functions in `lib/`, covered by Vitest. [R]
- Components communicate through browser CustomEvents. [V]

## Directories [V]

| Path | Responsibility |
|---|---|
| `app/page.tsx` | Dashboard |
| `app/transaction`, `app/planning`, `app/balance-sheet`, `app/ai` | Main features |
| `app/onboarding`, `app/login`, `app/register` | Entry and auth |
| `app/business`, `app/courses` | Hidden from menus; do not delete |
| `app/settings/page.tsx`, `app/settings/components/` | Settings tabs |
| `app/components/` | Sidebar, QuickAddModal, MoreMenu, ScanSlip, Toast, etc. |
| `app/api/` | chat, ocr, parse-transaction, push/test, cron/daily-reminder |
| `lib/` | Business logic, Supabase helpers, tests |
| `supabase/migrations/` | SQL that the owner runs manually |
| `docs/` | Project overview, reports, review prompt, this handoff |

## Key modules (files exist [V]; roles as marked)

| Module | Role |
|---|---|
| `lib/spendable.ts` | Single source of the daily budget formula [R] |
| `lib/income-schedule.ts` | Income dates, `todayInBangkok()` [R] |
| `lib/period-transition.ts` | Carry-over decisions [R] |
| `lib/envelopes.ts`, `lib/envelope-rollover.ts` | Envelopes [R] |
| `lib/savings.ts` | Savings and investment totals [R] |
| `lib/recurring.ts` | Recurring processing, `todayLocal()` [R] |
| `lib/batch-entry.ts` | Batch entry list and total [R] |
| `lib/fetch-all.ts` | Paged reads past Supabase's 1,000-row limit [V] |
| `lib/date-stepper.ts` | Stepper dates and labels, PR #19 [V] |
| `lib/export-data.ts` | JSON export, PR #19 [V] |
| `lib/supabase-server.ts` | Server auth check for API routes [R] |
| `lib/supabase-admin.ts` | Service role; cron only [R] |

## Shared interfaces

- `openQuickAdd`: amount, type, date, kind, envelopeId, envelopeName, batch [V]
- `transactionAdded`; `incomeRecorded` with `{ date }` [V]
- `categoriesChanged`, `profileModeChanged` [R]
- `envelopesChanged` is dispatched by EnvelopesSection but nothing listens to it [V]
- `showToast(message, type, action?)` [V]
- `getCurrentUser()` on the client; server routes verify with `getUser()` [R]
- `fetchAllRows(makeQuery)`: a new query per page, ordered by a unique key [V]

## Tables used by the app [V: code search]

transactions, categories, financial_profile, income_sources, pay_cycles,
opening_balances, assets, liabilities_long, envelopes, envelope_period_balances,
no_spend_days, recurring_transactions, planning_items, chat_history,
push_subscriptions, businesses, business_transactions.

- `financial_profile` has no `id` column; order by `user_id`. [R]
- `liabilities_long` holds BOTH short- and long-term debts, despite its name. [V]
- Core tables have no migration in the repo. [R]

## Entry points

- `/`; `/?quickadd=1` from notifications; `/settings?tab=<id>`
- Cron: `/api/cron/daily-reminder`, `0 13 * * *` UTC, about 20:00 Thai time [V]

## Unknown

Vercel function region; live RLS policies and constraints; behaviour of PR #19 on
real Android and iPhone devices.
