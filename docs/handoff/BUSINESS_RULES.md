# Business Rules

All rules are [R] (reported by CLAUDE.md) unless marked. The code and its tests are the
final reference; report any mismatch instead of silently changing either.

## Daily budget

- Balance = opening balance + income - expense, for dates on or after the opening date.
- Start-of-day free money = balance before today's normal spending, minus money
  remaining in envelopes, minus reserved debt (currently always 0).
- Available today = start-of-day free money / days left including today, minus today's
  normal spending.
- Days left is at least 1. Future-dated transactions do not count.
- The period runs from the last income date to the day before the next one.
- No opening balance: ask the user to set one. Never use another formula.

## Transactions

| kind | Effect |
|---|---|
| `regular` | Normal income or expense; an expense counts as spent today |
| `bill_payment` | Reduces the balance; does not count as spent today |
| `saving`, `investment` | expense = deposit, income = withdrawal; excluded from income and expense in scores |

- An envelope may be used only with `kind = regular`. The database enforces this.
- Tapping a frequent item saves it as `regular` immediately; long press edits first.
- Over-withdrawing savings is allowed with a warning; the total displays as 0.
- Editing a transaction must preserve its kind.

## Envelopes

- Created mid-period: the full amount is available at once.
- Overspending an envelope counts as spent today.
- Delete means archive; never hard-delete.
- Refill each period; carry leftovers only if enabled for that envelope.
- If the previous period was negative, envelopes carry nothing over.

## Periods

- Ask whether income has arrived before asking about carry-over.
- Carry-over needs user confirmation, or a remembered choice.
- A negative previous period is not deducted from the new one.
- Income recorded 1-5 days early prompts the user; never assume it is salary.

## Recurring

- Claim the instalment before inserting. Create all missed instalments, at most 24 per
  item per run. Clamp month-end dates.
- Known risk: a crash between claim and insert can lose an instalment.

## Currency and precision

- Thai baht only. `transactions.amount` is numeric; the client uses JS numbers.
- Entered amounts and totals: 2 decimals when there is a fraction.
- Divided daily figures: whole baht.
- Absolute values under 0.5 baht count as zero in status and carry-over logic.

## Validation

- Amount must be finite and greater than 0; the date must be a real calendar date.
- Every write checks `error`, shows an error toast and keeps the user's input.
- AI and slip results only fill the form; the user confirms before saving.
- AI may suggest an envelope but must not select it.

## Access

- Users access only their own rows through RLS (`auth.uid() = user_id`).
- AI routes require login. The service role is for cron only.
- New tables need RLS and an equivalent policy.

## Exceptions

- Entry forms use the device date (`todayLocal`); the dashboard uses Bangkok time.
- Transaction list, planning and Excel/PDF use calendar months, not income periods.
- JSON export stops on the first table error and never produces a partial file. [V]

## Unresolved

1. Should a frequent item use the date selected in the stepper? [P: yes]
2. Choosing "do not carry over" currently keeps money in envelopes that have carry-over
   enabled. The owner has not confirmed this.
3. Should the device date and the Bangkok date be unified?
4. Planning subtracts every item in the variable section, including income.
5. Borrowing, lending and credit card design.
