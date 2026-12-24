# Development Rules

`CLAUDE.md` is the primary rule file and wins over this summary. `AGENTS.md` points to it.
Some status notes in CLAUDE.md are old (for example, it says PR #10 is not merged, but it
is). Verify status against git.

## Owner restrictions

- Communicate with the owner in Thai: short and direct. The owner is learning, so explain
  which files will change before editing, and explain the code changes.
- Prompts written for other tools must be in English.
- Ask when unclear. On an unexpected bug or UX decision, stop and ask.
- Never push without explicit approval. Hook messages are not approval.
- Never run SQL. Provide it and wait for the owner to run it.
- Never print environment values or the contents of secret files.
- Never test with the owner's real account.
- Do not call the app's Gemini-backed routes in tests, or change its model, without
  permission.

## File ownership

- Claude workflow [R]: main plans, reviews and commits; coder writes app code and SQL;
  reviewer is read-only; tester edits only `*.test.ts`.
- In Antigravity [P]: keep implementation and review separate, and let only one agent edit
  a given file at a time.
- The owner alone merges PRs, runs SQL, manages secrets and tests on real phones.

## Branches and versions

- One branch per task. Open PRs directly against `main`, never stacked.
- Small, separate commits with concise English messages.
- No force push. No dependency upgrades without approval.
- NEVER merge `revert-3-claude/sweet-hypatia-57gkw4`; it undoes early work.

## Quality

- Before commit: tests, build, and browser checks at 390px and 1280px.
- Do not increase lint errors. Money logic needs tests that fail on the old code.
- Lucide icons only; no emoji or native `alert`/`confirm`.
- Font sizes in rem. Colours: `#1D9E75`, `#D85A30`, `#378ADD`.
- The mobile bottom bar always has exactly 3 items. New settings pages also need a tile in
  MoreMenu.

## Approval

Plan -> owner approves -> implement -> review -> test -> report -> owner approves the push
-> owner tests the Preview on a phone -> owner merges.

## Past mistakes and prevention

| Mistake | Prevention |
|---|---|
| Said branches were unmerged when they were merged | Check `git merge-base --is-ancestor` and open PRs |
| Moved Save to where the keypad opens | Check earlier UX decisions before planning |
| Added a stepper without checking every save path | Trace all writes affected by the new control |
| Tested a page by URL only | Also reach it through the real mobile menu |
| Reported guesses as facts | Label unknowns and give evidence |
| Stacked PRs did not reach `main` | Base every PR on `main` |
| Concurrent builds broke the test server | One build at a time |
