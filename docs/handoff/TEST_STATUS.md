# Test Status

Labels: [V] verified, [R] reported, [P] proposed, [U] unknown.

## Latest results: PR #19 code at `ddaf34d`

| Check | Result | Evidence |
|---|---|---|
| Unit tests | 995 passed, 40 files | [V] |
| TypeScript | Clean | [V] |
| ESLint, whole repo | 12 errors, 16 warnings; all allowed by the documented 14/18 baseline | [V] |
| Production build | Exit 0 | [V] |
| Browser, 390px and 1280px, Chromium | Passed | [V] |
| Vercel Preview | Success for `dc6f31c`; check again for the newest commit | [V] |

`npx eslint .` exits with code 1 because of the existing errors. Compare the counts, not
the exit code.

Browser checks covered: Save 12px below the amount in normal and batch mode; stepper
back, forward and future block; the mobile menu path to export; a downloaded file with
13 tables. The export used a test account containing little data.

## Known issues

| Severity | Issue | Status |
|---|---|---|
| Blocking | Frequent item ignores the stepper date | [V], not fixed |
| Minor | Export text mentions long-term debt only | [V], not fixed |
| Suspected | Blob URL revoked right after the click may break iOS download | [U] |
| Minor | With an empty date, the stepper arrows are enabled but do nothing | [R] |
| Older | Recurring can lose an instalment after a crash | [R] |
| Older | Planning: a slow response for an old year can overwrite the current year | [R] |

## Regression coverage [R]

Money formulas, periods, carry-over, envelopes, OCR parsing, route validation, past bugs,
hidden rules and static guards (native dialogs, emoji, console logs, AI route auth,
unchecked writes, tables without RLS).

The frequent-item date bug has no automated test.

## Not tested

- Real iPhone or Android: keypad overlap, export download, safe-area spacing
- Export above 1,000 rows in a browser
- Actual push delivery from the sandbox

## Commands

```bash
npm ci
```

```bash
npm test
```

```bash
npx tsc --noEmit
```

```bash
npx eslint .
```

```bash
npm run build
```

```bash
npx next start -p 3100
```

The last command connects to the configured Supabase project. Use a test account and mock
writes. Do not call the AI routes without owner approval. Restart the server after every
build, and never run two builds at once.
