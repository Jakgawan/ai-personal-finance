# Next Task: make PR #19 safe to merge

Status: PROPOSED. Get owner approval for the work below before editing.
Labels: [V] verified, [R] reported, [P] proposed, [U] unknown.

## Required inputs

- Repository access and the current head of `claude/quickadd-ux-export`
- The owner's approval of steps 1-3
- A test account supplied through environment variables, never in chat

## Work

1. Frequent items: save with the selected date instead of `todayLocal()`. Use the same
   date for `incomeRecorded`. In batch mode, add the row to today's list only when the
   date is today. If the date is not today, include it in the toast. Prevent saving when
   the date is empty.
2. Export text: replace the long-term-debt wording with `สินทรัพย์และหนี้สิน`.
3. Export download: delay `URL.revokeObjectURL` by 60 seconds.

Already done on this branch, do not repeat: Save is back below the amount field
(`b65bfe4`), and the export screen says business data is not included (`ddaf34d`).

## Relevant files

- `app/components/QuickAddModal.tsx`: `handleQuickSave` and the frequent-item buttons
- `app/settings/components/DataSection.tsx`
- `lib/date-stepper.ts`, `lib/batch-entry.ts` and related tests

## Dependencies

No SQL, new package or environment change. Phone testing depends on the owner.

## Acceptance criteria

- Yesterday + frequent item sends yesterday's date; today still sends today's.
- An income item passes the selected date to `incomeRecorded`.
- A past item in batch mode does not appear in today's list or total.
- An empty date cannot be saved. Undo still deletes the new row.
- Envelope and duplicate-tap protection still work.
- The date regression check fails on the old code and passes on the new code.
- Tests, TypeScript and build pass; lint does not exceed 12 errors / 16 warnings.
- Browser checks pass at 390px and 1280px with writes mocked.
- Independent review passes.
- The PR #19 description is updated: it still advertises the sticky save button.
- Before merge, the owner confirms on an iPhone that Save is reachable with the keypad
  open and that the JSON file downloads.

## Risks

- A wrong date changes the daily budget and period totals.
- The iOS download issue is suspected, not proven; the delay may not be enough.

## Rollback

- Before merge: revert the individual commit.
- After merge: revert the PR #19 merge through a new PR.
- No database rollback is needed; wrongly dated rows would need manual correction.

## Pending owner checks, separate from this task

CLAUDE.md lists these migrations as waiting. Live status needs confirmation:

- `20261211_push_and_amount_checks.sql` [U]
- `20261222_early_payday.sql` [U]
- `20261222_no_spend_days.sql`: the table exists in the project used for testing [V];
  whether that project is production, and whether the view was updated, is [U]
- `20261223_reminder_hide_amount.sql` [U]
- `20261223_envelope_carry_since.sql` [U]
