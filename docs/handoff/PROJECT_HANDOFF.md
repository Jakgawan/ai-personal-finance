# Project Handoff

Snapshot: 2026-12-24 (UTC).
Labels used in all handoff files: [V] verified in the handoff session, [R] reported
by CLAUDE.md or a sub-agent, [P] proposed, [U] unknown.

## Purpose

Thai-language personal finance PWA. Goal: people keep using it, not try it once.
Core value: show "how much can I spend today" within a minute of signing up. [R]

## Current status

- `main` = `e5ffeee` (merge of PR #18). [V] Deployed to production. [R: owner]
- PR #19, `claude/quickadd-ux-export` -> `main`, is open and not merged. [V]
  DO NOT MERGE until the blocking bug below is fixed.
- The PR branch includes `b65bfe4` (reverts the sticky save button) and `ddaf34d`
  (corrects the export screen wording), pushed together with these files.
- Commit `6aa46e1` (one lesson for CLAUDE.md, branch `claude/docs-merge-base-lesson`)
  was not pushed. Its content is covered in DEVELOPMENT_RULES.md.

## Completed [R unless marked]

- Auth, transactions (list, calendar, Excel/PDF export), planning, balance sheet
- Dashboard daily budget, onboarding, income schedule, carry-over, early/late payday
- Envelopes, savings/investment, bill payments, recurring transactions
- AI chat, text parsing, slip OCR
- PWA, web push, daily reminder with amount, no-spend day, batch entry
- The branches for no-spend day, reminder amount and batch entry are in `main`. [V]

## In progress: PR #19

- Date stepper in QuickAdd [V: browser-tested]
- JSON export of 13 tables [V: browser-tested in Chromium]
- Sticky save button: added, then reverted [V]
- Calculator in the amount field: cancelled by the owner; code deleted [V]

## Blockers

1. Confirmed bug: tapping a frequent item always saves with today's date and
   ignores the date chosen in the new stepper. [V: code read]
2. The owner has not yet approved the three fixes proposed in NEXT_TASK.md.
3. PR #19 has not been tested on a real iPhone. [U]

## Approved decisions

- The stepper cannot move into the future; the native date picker still can.
- Export excludes `push_subscriptions`, `businesses`, `business_transactions` and
  `chat_history`.
- Save stays directly below the amount field; the numeric keypad stays. This
  replaces Backlog item 2 (sticky save button) in CLAUDE.md.
- Thai time zone only. Business mode, goals, streaks and multi-language are parked.
- The debt feature must not be started.

## Next recommended task

Finish PR #19. See NEXT_TASK.md.

## Later candidates [P, each needs owner approval]

- Phase 1.6: borrowing, lending and credit cards, after 1-2 weeks of tester feedback
- UX writing review; Google/Facebook login; AI chat data entry
