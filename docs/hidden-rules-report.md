# Hidden rules audit

Rules: 127 - TRUE 121, FALSE 0, UNTESTABLE 6

| Rule | Where | Claimed | Actual | Verdict |
|---|---|---|---|---|
| abs(x) < 0.5 baht is zero in state: 0.49 = no money, 0.5 = ok | lib/spendable.ts:79 | abs(x) < 0.5 baht is zero in state: 0.49 = no money, 0.5 = ok | As claimed (boundary test passes) | TRUE |
| overspend of today's share under 0.5 is still ok | lib/spendable.ts:228 | overspend of today's share under 0.5 is still ok | As claimed (boundary test passes) | TRUE |
| days left has a minimum of 1 | lib/spendable.ts:215 | days left has a minimum of 1 | As claimed (boundary test passes) | TRUE |
| future-dated transactions are not counted | lib/spendable.ts:132 | future-dated transactions are not counted | As claimed (boundary test passes) | TRUE |
| entries before the opening date are excluded, opening date itself counts | lib/spendable.ts:116 | entries before the opening date are excluded, opening date itself counts | As claimed (boundary test passes) | TRUE |
| bill payment and saving deposit today reduce start-of-day money, not 'spent today' | lib/spendable.ts:153 | bill payment and saving deposit today reduce start-of-day money, not 'spent today' | As claimed (boundary test passes) | TRUE |
| envelope spend within allocation is not 'spent today', excess is | lib/spendable.ts:185 | envelope spend within allocation is not 'spent today', excess is | As claimed (boundary test passes) | TRUE |
| saving rows carrying an envelope_id are never charged to the envelope | lib/spendable.ts:74 | saving rows carrying an envelope_id are never charged to the envelope | As claimed (boundary test passes) | TRUE |
| envelope allocation = amount + carry-in, floored at 0 | lib/spendable.ts:68 | envelope allocation = amount + carry-in, floored at 0 | As claimed (boundary test passes) | TRUE |
| without periodStart, envelopes behave as if absent | lib/spendable.ts:100 | without periodStart, envelopes behave as if absent | As claimed (boundary test passes) | TRUE |
| tomorrow budget is null on the last day | lib/spendable.ts:219 | tomorrow budget is null on the last day | As claimed (boundary test passes) | TRUE |
| period start falls back to the 1st of the month without a previous payday | lib/spendable.ts:272 | period start falls back to the 1st of the month without a previous payday | As claimed (boundary test passes) | TRUE |
| a missing day of month clamps to the last day | lib/income-schedule.ts:74 | a missing day of month clamps to the last day | As claimed (boundary test passes) | TRUE |
| next income is strictly after today, previous includes today | lib/income-schedule.ts:75 | next income is strictly after today, previous includes today | As claimed (boundary test passes) | TRUE |
| days outside 1-31 or non-integers are ignored | lib/income-schedule.ts:58 | days outside 1-31 or non-integers are ignored | As claimed (boundary test passes) | TRUE |
| previous-payday search window is 3 months; monthly days are always found within ~1 month, target_date users get none | lib/income-schedule.ts:83 | Previous payday is searched only 3 months back | Code loops 3 months, but a monthly day is always found within about 1 month, so the bound never binds. target_date users get null (tested, holds) | UNTESTABLE (bound unreachable) |
| priority income_sources > pay_cycles > future target_date > 1st of next month | lib/income-schedule.ts:116 | priority income_sources > pay_cycles > future target_date > 1st of next month | As claimed (boundary test passes) | TRUE |
| early payday is accepted only 1-5 days before schedule | lib/income-schedule.ts:18 | early payday is accepted only 1-5 days before schedule | As claimed (boundary test passes) | TRUE |
| future-dated income, or answering on/after payday, is never asked | lib/income-schedule.ts:214 | future-dated income, or answering on/after payday, is never asked | As claimed (boundary test passes) | TRUE |
| an earlier 'no' does not silence a later income of the same round | lib/income-schedule.ts:223 | an earlier 'no' does not silence a later income of the same round | As claimed (boundary test passes) | TRUE |
| only one early pair is kept; it stops applying after the next scheduled payday | lib/income-schedule.ts:177 | only one early pair is kept; it stops applying after the next scheduled payday | As claimed (boundary test passes) | TRUE |
| 'today' is Bangkok time | lib/income-schedule.ts:50 | 'today' is Bangkok time | As claimed (boundary test passes) | TRUE |
| formatMoney rounds, never shows -0 or NaN | lib/daily-budget.ts:76 | formatMoney rounds, never shows -0 or NaN | As claimed (boundary test passes) | TRUE |
| formatAmount shows 2 decimals only when there is a fraction | lib/daily-budget.ts:83 | formatAmount shows 2 decimals only when there is a fraction | As claimed (boundary test passes) | TRUE |
| cycle days clamp to month length; today outside the cycle returns null | lib/daily-budget.ts:106 | cycle days clamp to month length; today outside the cycle returns null | As claimed (boundary test passes) | TRUE |
| insight compares the increase: needs +100 AND +20% | lib/daily-budget.ts:195 | insight compares the increase: needs +100 AND +20% | As claimed (boundary test passes) | TRUE |
| CLAUDE.md wording - the increase must be >= 100, a category total >= 100 is not enough | lib/daily-budget.ts:195 | CLAUDE.md wording - the increase must be >= 100, a category total >= 100 is not enough | CLAUDE.md wording corrected (was FALSE); now matches | TRUE |
| insight looks only at the single top category | lib/daily-budget.ts:191 | insight looks only at the single top category | As claimed (boundary test passes) | TRUE |
| insight excludes saving/investment | lib/daily-budget.ts:184 | insight excludes saving/investment | As claimed (boundary test passes) | TRUE |
| period summary: inside period, not after today, no saving/investment, bills included | lib/period-summary.ts:18 | period summary: inside period, not after today, no saving/investment, bills included | As claimed (boundary test passes) | TRUE |
| AI category list is top 10, blank category = อื่นๆ | lib/period-summary.ts:41 | AI category list is top 10, blank category = อื่นๆ | As claimed (boundary test passes) | TRUE |
| AI context carries at most 20 recent rows | lib/period-summary.ts:76 | AI context carries at most 20 recent rows | As claimed (boundary test passes) | TRUE |
| recent rows exclude the future; newest date then newest created_at | lib/period-summary.ts:109 | recent rows exclude the future; newest date then newest created_at | As claimed (boundary test passes) | TRUE |
| latest list shows 5 rows, no balance before the opening date | lib/latest-balance.ts:12 | latest list shows 5 rows, no balance before the opening date | As claimed (boundary test passes) | TRUE |
| top items window is 30 days including today | lib/quick-amounts.ts:26 | top items window is 30 days including today | As claimed (boundary test passes) | TRUE |
| top items need >= 2 entries and show at most 6 | lib/quick-amounts.ts:28 | top items need >= 2 entries and show at most 6 | As claimed (boundary test passes) | TRUE |
| top items group by trimmed name and amount rounded to satang; bills/savings excluded | lib/quick-amounts.ts:43 | top items group by trimmed name and amount rounded to satang; bills/savings excluded | As claimed (boundary test passes) | TRUE |
| ties go to the most recently recorded item: newer date, then newer created_at | lib/quick-amounts.ts:62 | ties go to the most recently recorded item: newer date, then newer created_at | Code fixed (was FALSE): newer created_at breaks same-date ties | TRUE |
| saving rate reaches full 25 points at 20%, floor 0 | lib/financial-score.ts:23 | saving rate reaches full 25 points at 20%, floor 0 | As claimed (boundary test passes) | TRUE |
| debt/annual income tiers 35 / 50 / 70 percent | lib/financial-score.ts:38 | debt/annual income tiers 35 / 50 / 70 percent | As claimed (boundary test passes) | TRUE |
| debt without income scores 0 | lib/financial-score.ts:36 | debt without income scores 0 | As claimed (boundary test passes) | TRUE |
| emergency fund full at 6 months; no expense = 0 | lib/financial-score.ts:51 | emergency fund full at 6 months; no expense = 0 | As claimed (boundary test passes) | TRUE |
| consistency counts the last 7 days including today | lib/financial-score.ts:69 | consistency counts the last 7 days including today | As claimed (boundary test passes) | TRUE |
| saving tip says expense exceeds income only when it does; 0/0 and equal have own texts | lib/financial-score.ts:27 | saving tip says expense exceeds income only when it does; 0/0 and equal have own texts | Code fixed (was FALSE): separate texts for 0/0 and equal | TRUE |
| cash-flow tip has separate texts for surplus, deficit, equal and 0/0 | lib/financial-score.ts:63 | cash-flow tip has separate texts for surplus, deficit, equal and 0/0 | As claimed (boundary test passes) | TRUE |
| leftover under 0.5 is 'zero' (no popup) | lib/period-transition.ts:60 | leftover under 0.5 is 'zero' (no popup) | As claimed (boundary test passes) | TRUE |
| no carry question until income is recorded; 'not yet' silences | lib/period-transition.ts:46 | no carry question until income is recorded; 'not yet' silences | As claimed (boundary test passes) | TRUE |
| opening set on or after payday means no transition | lib/period-transition.ts:39 | opening set on or after payday means no transition | As claimed (boundary test passes) | TRUE |
| carry-in: opening inside the period uses the typed amount, else rolls forward to period start | lib/period-carry-in.ts:18 | carry-in: opening inside the period uses the typed amount, else rolls forward to period start | As claimed (boundary test passes) | TRUE |
| money input strips commas/spaces; blank or non-number = null | lib/opening-balance.ts:4 | money input strips commas/spaces; blank or non-number = null | As claimed (boundary test passes) | TRUE |
| opening amount compensates today's entries; latest created_at wins | lib/opening-balance.ts:15 | opening amount compensates today's entries; latest created_at wins | As claimed (boundary test passes) | TRUE |
| savings totals are clamped to 0 for display, raw stays negative | lib/savings.ts:36 | savings totals are clamped to 0 for display, raw stays negative | As claimed (boundary test passes) | TRUE |
| overdraw warning only when strictly above the available amount | lib/savings.ts:46 | overdraw warning only when strictly above the available amount | As claimed (boundary test passes) | TRUE |
| net saved range is inclusive on both ends and may be negative | lib/savings.ts:51 | net saved range is inclusive on both ends and may be negative | As claimed (boundary test passes) | TRUE |
| pay-cycle day must be an integer 1-31 | lib/cycle-day.ts:2 | pay-cycle day must be an integer 1-31 | As claimed (boundary test passes) | TRUE |
| a date string must be a real calendar day | lib/date-valid.ts:2 | a date string must be a real calendar day | As claimed (boundary test passes) | TRUE |
| envelope name is trimmed, 1-40 chars | lib/envelopes.ts:47 | envelope name is trimmed, 1-40 chars | As claimed (boundary test passes) | TRUE |
| envelope amount must be finite and > 0 | lib/envelopes.ts:54 | envelope amount must be finite and > 0 | As claimed (boundary test passes) | TRUE |
| over-allocation warning ignores < 0.5 and treats negative money as 0 | lib/envelopes.ts:62 | over-allocation warning ignores < 0.5 and treats negative money as 0 | As claimed (boundary test passes) | TRUE |
| reserved after edit = new amount - already spent, floor 0 | lib/envelopes.ts:75 | reserved after edit = new amount - already spent, floor 0 | As claimed (boundary test passes) | TRUE |
| new envelope sorts last | lib/envelopes.ts:86 | new envelope sorts last | As claimed (boundary test passes) | TRUE |
| archive message mentions money returning only when remaining >= 0.5 | lib/envelopes.ts:92 | archive message mentions money returning only when remaining >= 0.5 | As claimed (boundary test passes) | TRUE |
| home-preset envelope blocks saving while the list is not loaded | lib/envelopes.ts:18 | home-preset envelope blocks saving while the list is not loaded | As claimed (boundary test passes) | TRUE |
| carry-in under 0.5 becomes 0, otherwise 2 decimals, never negative | lib/envelope-rollover.ts:113 | carry-in under 0.5 becomes 0, otherwise 2 decimals, never negative | As claimed (boundary test passes) | TRUE |
| negative previous period means no carry-over | lib/envelope-rollover.ts:113 | negative previous period means no carry-over | As claimed (boundary test passes) | TRUE |
| no carry for envelopes created or switched on inside the new period (Bangkok date) | lib/envelope-rollover.ts:95 | no carry for envelopes created or switched on inside the new period (Bangkok date) | As claimed (boundary test passes) | TRUE |
| stored carry-in is rewritten only if it differs by >= 0.5 | lib/envelope-rollover.ts:72 | stored carry-in is rewritten only if it differs by >= 0.5 | As claimed (boundary test passes) | TRUE |
| 'no carry' keeps only envelope carry money as opening, never more than the leftover | lib/envelope-rollover.ts:120 | 'no carry' keeps only envelope carry money as opening, never more than the leftover | As claimed (boundary test passes) | TRUE |
| envelopes roll over only when the new period really started | lib/envelope-rollover.ts:25 | envelopes roll over only when the new period really started | As claimed (boundary test passes) | TRUE |
| cycles clamp to month end but keep the anchor day | lib/recurring.ts:36 | cycles clamp to month end but keep the anchor day | As claimed (boundary test passes) | TRUE |
| first next_date is strictly after today | lib/recurring.ts:75 | first next_date is strictly after today | As claimed (boundary test passes) | TRUE |
| first next_date is after today even for a very old start date, no iteration cap | lib/recurring.ts:87 | first next_date is after today even for a very old start date, no iteration cap | Code fixed (was FALSE): iteration cap removed | TRUE |
| resume skips missed rounds and includes today | lib/recurring.ts:96 | resume skips missed rounds and includes today | As claimed (boundary test passes) | TRUE |
| at most 24 rounds per item per run; 24 due = all created | lib/recurring.ts:154 | at most 24 rounds per item per run; 24 due = all created | As claimed (boundary test passes) | TRUE |
| items with impossible dates are skipped | lib/recurring.ts:100 | items with impossible dates are skipped | As claimed (boundary test passes) | TRUE |
| a failed insert reverts next_date and stops that item | lib/recurring.ts:212 | a failed insert reverts next_date and stops that item | As claimed (boundary test passes) | TRUE |
| analytics view tells recurring rows apart by the exact note text | lib/recurring.ts:207 | analytics view tells recurring rows apart by the exact note text | As claimed (boundary test passes) | TRUE |
| pages of 1000 until a short page | lib/fetch-all.ts:3 | pages of 1000 until a short page | As claimed (boundary test passes) | TRUE |
| 50 page cap: 49,999 rows ok, 50,000 is an error | lib/fetch-all.ts:4 | 50 page cap: 49,999 rows ok, 50,000 is an error | As claimed (boundary test passes) | TRUE |
| any failed page returns no partial data | lib/fetch-all.ts:26 | any failed page returns no partial data | As claimed (boundary test passes) | TRUE |
| push endpoint: https, known host or subdomain, no port or credentials | lib/push-endpoint.ts:11 | push endpoint: https, known host or subdomain, no port or credentials | As claimed (boundary test passes) | TRUE |
| capPerUser keeps the first N per user | lib/push-endpoint.ts:26 | capPerUser keeps the first N per user | As claimed (boundary test passes) | TRUE |
| hidden amount or no opening balance = generic body | lib/reminder-message.ts:96 | hidden amount or no opening balance = generic body | As claimed (boundary test passes) | TRUE |
| over-today shows at least 1 baht; zero money is not 'overspent' | lib/reminder-message.ts:108 | over-today shows at least 1 baht; zero money is not 'overspent' | As claimed (boundary test passes) | TRUE |
| transactions are needed from the opening date | lib/reminder-message.ts:41 | transactions are needed from the opening date | As claimed (boundary test passes) | TRUE |
| cron calculation honours a confirmed early payday | lib/reminder-message.ts:60 | cron calculation honours a confirmed early payday | CLAUDE.md updated (was FALSE): cron supports early payday | TRUE |
| cron requires the exact bearer secret | app/api/cron/daily-reminder/route.ts:172 | cron requires the exact bearer secret | As claimed (boundary test passes) | TRUE |
| cron sends to at most 5 devices per user | app/api/cron/daily-reminder/route.ts:24 | cron sends to at most 5 devices per user | As claimed (boundary test passes) | TRUE |
| 'already recorded' = dated today OR created today in Thai time (includes recurring/backdated) | app/api/cron/daily-reminder/route.ts:220 | 'already recorded' = dated today OR created today in Thai time (includes recurring/backdated) | As claimed (boundary test passes) | TRUE |
| missing no_spend_days table is ignored; other errors send nothing | app/api/cron/daily-reminder/route.ts:238 | missing no_spend_days table is ignored; other errors send nothing | As claimed (boundary test passes) | TRUE |
| amount lookup failure falls back to the generic message | app/api/cron/daily-reminder/route.ts:259 | amount lookup failure falls back to the generic message | As claimed (boundary test passes) | TRUE |
| amount lookup longer than 20 s falls back to the generic message | app/api/cron/daily-reminder/route.ts:23 | amount lookup longer than 20 s falls back to the generic message | As claimed (boundary test passes) | TRUE |
| chat keeps 10 messages, 4000 chars each, 20000 chars context | app/api/chat/route.ts:22 | chat keeps 10 messages, 4000 chars each, 20000 chars context | As claimed (boundary test passes) | TRUE |
| chat: Gemini error = 502, timeout = 504, not logged in = 401 | app/api/chat/route.ts:64 | chat: Gemini error = 502, timeout = 504, not logged in = 401 | As claimed (boundary test passes) | TRUE |
| parse text must be 1-1000 chars | app/api/parse-transaction/route.ts:24 | parse text must be 1-1000 chars | As claimed (boundary test passes) | TRUE |
| categories are loaded only in full mode, envelopes only when client sends some | app/api/parse-transaction/route.ts:33 | categories are loaded only in full mode, envelopes only when client sends some | As claimed (boundary test passes) | TRUE |
| at most 50 envelopes (name <= 100) and 200 categories in the prompt | lib/parse-transaction-validate.ts:11 | at most 50 envelopes (name <= 100) and 200 categories in the prompt | As claimed (boundary test passes) | TRUE |
| envelope suggestion only for expenses with an exact name | lib/parse-transaction-validate.ts:23 | envelope suggestion only for expenses with an exact name | As claimed (boundary test passes) | TRUE |
| parsed amount: negative/0/non-number = null, numeric string accepted | lib/parse-transaction-validate.ts:42 | parsed amount: negative/0/non-number = null, numeric string accepted | As claimed (boundary test passes) | TRUE |
| parsed category must match a user category of the same type; unknown type = expense; name 100 chars | lib/parse-transaction-validate.ts:49 | parsed category must match a user category of the same type; unknown type = expense; name 100 chars | As claimed (boundary test passes) | TRUE |
| OCR text fields are trimmed and cut at 100 chars | lib/ocr-parse.ts:28 | OCR text fields are trimmed and cut at 100 chars | As claimed (boundary test passes) | TRUE |
| OCR amount > 0 after rounding to satang; commas allowed | lib/ocr-parse.ts:33 | OCR amount > 0 after rounding to satang; commas allowed | As claimed (boundary test passes) | TRUE |
| OCR year may be at most current+1, no lower bound | lib/ocr-parse.ts:44 | OCR year may be at most current+1, no lower bound | As claimed (boundary test passes) | TRUE |
| a JSON code fence is stripped | lib/ocr-parse.ts:100 | a JSON code fence is stripped | As claimed (boundary test passes) | TRUE |
| slip category must equal a user category of the same type, else empty | lib/typhoon-ocr.ts:48 | slip category must equal a user category of the same type, else empty | As claimed (boundary test passes) | TRUE |
| image limit: base64 of 6,000,000 accepted, 6,000,001 rejected; maxDuration 60 | app/api/ocr/route.ts:153 | image limit: base64 of 6,000,000 accepted, 6,000,001 rejected; maxDuration 60 | As claimed (boundary test passes) | TRUE |
| Typhoon reads only png/jpeg; other types and missing key go to Gemini | app/api/ocr/route.ts:158 | Typhoon reads only png/jpeg; other types and missing key go to Gemini | As claimed (boundary test passes) | TRUE |
| Typhoon chat failure does not fall back to Gemini | app/api/ocr/route.ts:185 | Typhoon chat failure does not fall back to Gemini | As claimed (boundary test passes) | TRUE |
| push test reads at most 5 subscriptions, before the host allowlist | app/api/push/test/route.ts:15 | push test reads at most 5 subscriptions, before the host allowlist | As claimed (boundary test passes) | TRUE |
| Sentry drops ui.* breadcrumbs and strips fetch query strings | lib/sentry-scrub.ts:6 | Sentry drops ui.* breadcrumbs and strips fetch query strings | As claimed (boundary test passes) | TRUE |
| installed PWA is never treated as an in-app browser | lib/in-app-browser.ts:10 | installed PWA is never treated as an in-app browser | As claimed (boundary test passes) | TRUE |
| external-open URL helpers keep other params; intent has a fallback | lib/in-app-browser.ts:34 | external-open URL helpers keep other params; intent has a fallback | As claimed (boundary test passes) | TRUE |
| no-spend button hidden when entries exist or state unknown | lib/no-spend.ts:8 | no-spend button hidden when entries exist or state unknown | As claimed (boundary test passes) | TRUE |
| batch total excludes bills and savings; merge dedupes by id | lib/batch-entry.ts:9 | batch total excludes bills and savings; merge dedupes by id | As claimed (boundary test passes) | TRUE |
| income cannot be a bill; income or non-regular clears the envelope | lib/tx-payload.ts:18 | income cannot be a bill; income or non-regular clears the envelope | As claimed (boundary test passes) | TRUE |
| income of kind saving is labelled withdrawal | lib/kind-label.ts:4 | income of kind saving is labelled withdrawal | As claimed (boundary test passes) | TRUE |
| short date is DD/MM/YY, empty = '-' | lib/utils.ts:3 | short date is DD/MM/YY, empty = '-' | As claimed (boundary test passes) | TRUE |
| HTML escape covers & < > quotes and keeps 0 | lib/html-escape.ts:2 | HTML escape covers & < > quotes and keeps 0 | As claimed (boundary test passes) | TRUE |
| unreadable storage counts as no slip consent | lib/slip-consent.ts:4 | unreadable storage counts as no slip consent | As claimed (boundary test passes) | TRUE |
| slip image is downscaled to max side 1800, JPEG 0.9, never upscaled | lib/slip-image.ts:3 | slip image is downscaled to max side 1800, JPEG 0.9, never upscaled | As claimed (boundary test passes) | TRUE |
| sign-out waits at most 2 s for push cleanup | lib/push-client.ts:19 | sign-out waits at most 2 s for push cleanup | As claimed (boundary test passes) | TRUE |
| 24 category icons; legacy/unknown key = undefined | lib/category-icons.ts:37 | 24 category icons; legacy/unknown key = undefined | As claimed (boundary test passes) | TRUE |
| Category chips = top 4 of last 200 | app/components/QuickAddModal.tsx:123,453 | as stated | Inline in component, no render harness. By reading: matches; the 200 rows are shared by income and expense, unused categories fill the remaining slots | UNTESTABLE |
| Frequent items load: 30 days, max 500 rows, device date; long press 500 ms | app/components/QuickAddModal.tsx:132-150 | as stated | Inline in component. By reading: matches | UNTESTABLE |
| Early payday asked only for recordings that emit incomeRecorded; "yes" re-checks a regular income still exists | app/components/EarlyPaydayPrompt.tsx | as stated | Component effect, not executed | UNTESTABLE |
| Analytics view: active = >= 3 days in first 7 days, recurring excluded | supabase/migrations/*.sql | as stated | Needs Postgres; only the recurring note string is tested | UNTESTABLE |
| Recurring amount must be > 0 | app/settings/components/RecurringSection.tsx:114 | as stated | Inline in component. By reading: matches in the form; processDueRecurring itself does not check | UNTESTABLE |

## Notes (behaviour matches the code; worth a decision)
- `lib/savings.ts` computeSavingsTotals has no date filter: a future-dated saving entry is in the savings total but not yet deducted by calcSpendable.
- `lib/daily-budget.ts` calcDailyBudget counts future-dated rows in the cycle totals. No app code calls it any more.
- `app/api/push/test/route.ts` applies limit 5 before the host allowlist; 5 disallowed rows would hide valid ones.
- `app/api/ocr/route.ts` allows 6,000,000 base64 chars, above the ~4.5 MB Vercel body limit named in `lib/slip-image.ts` (platform limit not verified here).
- `lib/fetch-all.ts` fails at exactly 50,000 rows (limit is effectively 49,999).
- `lib/daily-budget.ts` pickInsight checks only the top category; bill payments count toward it.
