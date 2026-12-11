# AGENTS.md — Handoff for GPT / Codex and other AI agents

You are continuing development of **Finance**, a Thai-language personal-finance PWA. This file is written for AI agents other than Claude. Status as of 2026-12-11.

## Read first
1. `CLAUDE.md` is the source of truth for rules, product decisions and history. It is written in Thai and its rules apply to you too.
2. `docs/PROJECT_OVERVIEW.md` covers what the app does, what is done, its structure, and a full blueprint.
3. Repo: `github.com/Jakgawan/ai-personal-finance`
   - Working branch: `claude/sweet-hypatia-57gkw4`.
   - PR #10 into `main` is open and not merged.
   - Production is the Vercel build of `main`.

## Stack
- Next.js 16.4.6 (App Router; pages are client components) and TypeScript.
- Tailwind CSS v4, with design tokens as CSS variables in `app/globals.css`.
- Supabase: Auth, plus Postgres with RLS (region ap-northeast-1). The browser queries Supabase directly.
- Vercel for hosting, plus one daily Cron.
- AI:
  - Gemini 2.5 Flash: `/api/chat`, `/api/parse-transaction`, and the OCR fallback.
  - Typhoon (`typhoon-ocr` + `typhoon-v2.5-30b-a3b-instruct`): `/api/ocr`.
- Sentry for errors.
- Vitest: `npm test`, 375 tests.
- Web Push.

## Rules you must follow
- **Talk to the owner in Thai, content only.** No greetings, introductions, restating the task, progress narration or closing remarks. Short sentences; the owner will ask if something is unclear.
- **Prompts you write for the owner** must be in English, followed by a short Thai summary of what they instruct.
- **Read the rules before every task.** When the owner gives a new rule, record it in `CLAUDE.md` right away.
- **If something is unclear, ask. Never guess, never invent.**
- **Never push or merge** without the owner's explicit approval.
- **After the owner merges**, check that your latest commits are in `main` with `git merge-base --is-ancestor <sha> origin/main`.
- **Never run SQL yourself.** Write it in `supabase/migrations/`; the owner runs it in the Supabase SQL editor. Every new table needs RLS `auth.uid() = user_id`.
- **Never print environment variable values.** Only check that they are present.
- **Never call AI APIs during development or tests** unless the owner approves, and then at most 1–2 calls. This covers Gemini, Typhoon, `/api/chat`, `/api/ocr` and `/api/parse-transaction`; the owner is on free tiers. Never change AI model names without asking.
- **For browser testing, use only the test account** (env `TEST_USER_EMAIL` / `TEST_USER_PASSWORD`). The owner's real account must never be used. Prefer mocking `/rest/v1/**` so no real data is written.
- **Code rules:**
  - Every Supabase write checks `error`, shows a red toast (`showToast(msg, "error")`) and keeps the user's input.
  - Reads check errors too.
  - Money logic uses `todayInBangkok()`; forms use `todayLocal()`.
  - Lucide icons only, no emoji.
  - No native `alert()`/`confirm()`; use `ConfirmModal`/`Toast`.
  - Keep mobile and desktop layouts separate.
  - Keep the mobile navigation structure described in `CLAUDE.md`. The bottom bar always has exactly 3 buttons.
  - Money display: `formatAmount` for recorded amounts, `formatMoney` for computed per-day budgets.
- **Before every commit, all of these must pass:**
  - `npm run build`
  - `npm test`
  - `npx eslint .` (baseline 14 errors / 18 warnings; must not increase)
  - A browser check at 390px and 1280px
- **Commit style:** small commits, English messages.
- **Money logic:** add unit tests for any change, and add a regression test for every bug you fix.

## Done recently (on the branch / in PR #10)
- **Decimals:** `formatAmount` on all pages, and negatives shown as `-฿X`.
- **Security upgrade:** next 16.4.6.
- **AI chat:**
  - Disclaimer.
  - "Total debt" label.
  - Per-category totals in the context.
  - Loads the newest 50 messages.
  - No images or links rendered from AI output.
  - Input truncation.
  - Returns 502 on Gemini errors, and those errors are not saved.
- **QuickAdd:**
  - Create a category inline.
  - Switching type clears a category that doesn't fit.
  - Guard against double save.
  - Optional envelope chips.
- **Security:**
  - PDF export XSS fixed (`lib/html-escape.ts`).
  - Gemini key sent in the `x-goog-api-key` header.
  - `proxy.ts` does a cookie-only check.
  - Push endpoint allowlist (`lib/push-endpoint.ts`).
  - Cron pages past the 1,000-row limit.
  - Recurring amount must be > 0.
- **Performance:** recharts lazy-loaded; recurring processing deferred to idle.
- **Envelopes step 2:** Settings tab, dashboard card, envelope choice in QuickAdd.
- **Tests:** `lib/regressions.test.ts`, `lib/business-rules.test.ts`, `lib/hidden-rules.test.ts`, `lib/route-validation.test.ts`.

## Waiting on the owner
- Run `supabase/migrations/20261211_push_and_amount_checks.sql`. Run its pre-check queries first; all must return 0.
- Send the result of `select tablename, policyname, cmd, qual, with_check from pg_policies where schemaname='public' order by tablename;`. This lets you verify RLS on tables that have no migration in the repo.
- Set the Vercel function region near Tokyo (`hnd1`).
- Test PR #10 on the Vercel Preview, then merge it.

## Next tasks (send the owner a plan and get approval before coding each)
1. **Auth calls:** replace about 65 network `supabase.auth.getUser()` calls with a cached local-session helper. This touches auth, and mobile session sync has a history of issues (see Key Learnings in `CLAUDE.md`).
2. **Envelopes step 3:** envelope selection in AI parse, slip scan, the transaction page and frequent items.
3. **Envelopes step 4:** end-of-period rollover using `envelope_period_balances`.
4. **Task 6:** a "no spending today" button (new table `no_spend_days`), push notifications that show today's spendable amount (with a hide toggle), and an end-of-day summary mode.
5. **"จดฝากไว้ก่อน"** (capture now, confirm later). The UX is not decided yet, so ask the owner first.

## Known risks
- Transaction reads are not paginated, so they hit Supabase's 1,000-row cap. This must be fixed before any account reaches about 1,000 rows.
- `proxy.ts` no longer refreshes cookies. When the mobile app resumes after the token has expired, it may get a single 401.
- Recurring processing can skip an occurrence if the network drops between claiming it and inserting it. This is an accepted risk.
