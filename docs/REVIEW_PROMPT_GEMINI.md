# Review prompt for Gemini (Antigravity)

## ขั้นเตรียม (ทำก่อนวาง prompt)
Antigravity ต้องเปิดโฟลเดอร์ของ repo นี้เป็น workspace ก่อน ไม่งั้นจะหาไฟล์ไม่เจอ
1. เปิด Terminal (Windows: PowerShell) แล้วรัน:
   ```
   cd D:\
   git clone -b claude/sweet-hypatia-57gkw4 https://github.com/Jakgawan/ai-personal-finance.git
   ```
   (ถ้า repo เป็น private: Antigravity/git จะขอ login GitHub — login ด้วยบัญชีของคุณ)
2. ใน Antigravity: File → Open Folder → เลือก `D:\ai-personal-finance`
3. เปิดแชทใหม่ แล้ววาง prompt ด้านล่าง

## Prompt

```
You are a senior reviewer for "Finance", a Thai-language personal-finance PWA (repo github.com/Jakgawan/ai-personal-finance, branch claude/sweet-hypatia-57gkw4).

Stack:
- Next.js 16 App Router; pages are client components.
- TypeScript.
- Supabase Auth + Postgres with RLS. The browser queries Supabase directly.
- Next.js API routes that call Gemini 2.5 Flash and Typhoon.
- Vercel Cron + Web Push.
- Vitest: 375 tests, run with `npm test`.

STEP 0 — WORKSPACE CHECK
Confirm that CLAUDE.md, AGENTS.md and docs/PROJECT_OVERVIEW.md exist in the open workspace, and that `git branch --show-current` prints claude/sweet-hypatia-57gkw4. If not, stop and tell me in Thai, in one line, what is missing. Do not search other folders.
Then run `npm ci` once, so the tests can run.

Read CLAUDE.md first. It is in Thai and holds the rules, the decisions and the known or accepted risks. Then read docs/PROJECT_OVERVIEW.md and AGENTS.md.

HARD RULES
- Do not modify, commit, push or merge anything. This is a review only.
- Never print environment variable values.
- Never call Gemini, Typhoon, Supabase, push services or the app's /api routes.
- You may run only: `git branch --show-current`, `npm ci`, `npm test`, `npx tsc --noEmit`, `npx eslint .`
- Report only what you verified in the code, with file:line. Mark anything you could not verify as UNCERTAIN and say exactly how to confirm it.
- Do not report style nits.
- Do not repeat items CLAUDE.md already lists as known or accepted, unless you have a new angle.

TASKS
1. BUGS
Find correctness bugs, especially in the money logic:
- lib/spendable.ts
- lib/period-transition.ts
- lib/income-schedule.ts
- lib/recurring.ts
- lib/savings.ts
- lib/envelopes.ts
- lib/period-summary.ts
- lib/quick-amounts.ts
- data loading in app/page.tsx, app/components/QuickAddModal.tsx and app/settings/components/*
For EVERY bug give:
(a) the exact fix, as a code diff or precise steps;
(b) a Vitest regression test (full test code) that fails on the current code and passes after the fix.

2. SECURITY
Find vulnerabilities in:
- app/api/** (auth, input validation, cost abuse, prompt injection)
- proxy.ts
- client-side Supabase writes that rely on RLS
- XSS (ExportPDF, react-markdown)
- push subscription and cron flow
- secrets or financial data in client bundles or logs
- dependency risks
For each, give the exploit scenario, the fix, and a test that proves the fix where it can be unit-tested.

3. HIDDEN RULES
List every implicit business rule the code enforces: thresholds, caps, fallbacks, ordering, rounding, timezone handling. Also list every rule CLAUDE.md states.
For each rule:
- Say whether it is TRUE in the code.
- Prove it with a Vitest test, or show a counter-example.
- Mark rules that are documented but not enforced, and rules that are enforced but not documented.
Existing tests in lib/*.test.ts already cover some of them. Note any gaps.

4. PERFORMANCE ("100x faster")
- Explain honestly what limits speed: network round-trips to Supabase, JS bundle size, waterfalls (supabase.auth.getUser() called about 65 times), proxy.ts on every navigation, unpaginated `select("*")`, duplicate queries, Vercel region vs Supabase region (ap-northeast-1).
- Give a ranked plan. For each item: expected gain in ms or KB, effort, and risk.
- Say what a realistic speed-up is, and what architecture change (server components, RPC/aggregates, caching) would be needed to get closest to "100x".
- Do not inflate numbers.

5. "DELETE HALF THE CODE WITHOUT BREAKING ANYTHING"
Identify code that could be removed or merged without changing behaviour for current users, such as:
- dead code and unused exports, components, deps and routes;
- hidden pages (business, courses);
- duplicated logic (e.g. legacy lib/daily-budget formulas vs lib/spendable);
- legacy pay_cycles paths;
- repeated fetch code;
- unused packages (@supabase/auth-helpers-nextjs, direct jspdf/jspdf-autotable imports, etc.).
For each candidate give:
- file/lines and approximate line count;
- why it is safe, and how you verified it is unused (grep evidence);
- what must be kept;
- the order to remove it in;
- which tests or checks prove nothing broke.
Add up the total lines that could be removed safely. Be explicit when it is less than half.

OUTPUT
- Write the report to me in THAI. Keep code, test code, file paths and identifiers in English.
- Content only: no greetings, no introductions, no restating the task, no closing remarks, no generic advice. Short sentences. If something is unclear, ask instead of guessing.
- Do not narrate your progress while working; give only the final report.
- Section 1 Bugs and Section 2 Security: each finding ranked Critical / High / Medium / Low, written as:
  `file:line` — problem — failure/exploit scenario — fix — regression test code
- Section 3: hidden-rules table, with columns rule | where | documented? | true? | test.
- Section 4: performance plan.
- Section 5: deletion plan.
- End with a short "top 5 things to do first" list.
```

**ความหมาย (สรุป):**
- **ให้ตรวจอย่างเดียว:** ห้ามแก้, ห้าม push, ห้ามแสดงค่า env, ห้ามเรียก AI หรือฐานข้อมูล รันได้แค่ test/tsc/lint
- **งาน 5 ข้อ:**
  1. หาบั๊ก พร้อมวิธีแก้และเทสต์ดักทุกตัว
  2. หาช่องโหว่ พร้อมวิธีแก้และเทสต์
  3. หากฎที่ซ่อนอยู่ทั้งหมด และพิสูจน์ด้วยเทสต์ว่าจริงหรือไม่
  4. แผนทำให้เร็วขึ้น พร้อมบอกตามจริงว่าเร็วได้แค่ไหน และต้องเปลี่ยนโครงสร้างอะไรถ้าจะเข้าใกล้ 100 เท่า
  5. ถ้าจะลบโค้ดให้ได้ครึ่งหนึ่งโดยแอปไม่พัง จะลบตรงไหน มีหลักฐานว่าไม่ได้ใช้ และลบได้จริงกี่บรรทัด
- **ขั้น 0:** เช็คก่อนว่าเปิด repo ถูกโฟลเดอร์/branch ถ้าไม่ใช่ให้หยุดแล้วบอกเป็นภาษาไทย 1 บรรทัด จากนั้นรัน `npm ci`
- **รูปแบบรายงาน:** ภาษาไทย มีแต่เนื้อ ไม่มีคำทักทาย/เกริ่น/สรุปท้ายที่ไม่จำเป็น, เรียงตามความรุนแรง พร้อมไฟล์และบรรทัด, โค้ดและเทสต์คงเป็นภาษาอังกฤษ
