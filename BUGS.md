# Known Bugs

## Flaky CI: Vitest 4 worker fork crash in core tests (Linux)

- Repro: nondeterministic — `pnpm test` on ubuntu CI occasionally fails with
  `[vitest-pool]: Worker forks emitted error. Caused by: Worker exited unexpectedly`
  after 66/67 core test files pass (first seen PR #11 run 27272772478; rerun passed).
- Expected: all 67 core test files complete.
- Actual: one worker fork dies (suspected better-sqlite3 native module crash or
  runner OOM under Vitest 4's forks pool). Never reproduced locally (macOS/arm64).
- File(s): packages/core vitest run; no specific test file identified yet.
- Workaround: `gh run rerun <id> --failed`. If it recurs, try
  `poolOptions: { forks: { singleFork: true } }` in core's vitest config on CI.

## Re-closing an already-closed position silently overwrites the exit

- Repro: `dhando portfolio close <id> --price X` twice (or the IPC
  `dhando:portfolio:close` twice) for the same investment.
- Expected: second close errors ("no ACTIVE position") and leaves the original
  `exited_at` / `exit_price` intact.
- Actual: `getPosition` doesn't filter on `exited_at IS NULL`, so
  `closePosition` re-runs the UPDATE and stamps a new exit date/price, and the
  journal outcome is re-resolved. Pre-existing core semantics (not introduced
  by the portfolio-completion branch); low impact, surfaced during the
  2026-06-12 CLI verification run.
- File(s): packages/core/src/portfolio/position-store.ts (`getPosition`,
  `closePosition`), portfolio-view.ts (`closePositionWithPostMortem`).

Record new bugs here as:

```
## <short title>
- Repro: …
- Expected: …
- Actual: …
- File(s): …
```
