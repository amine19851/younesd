# AGENTS.md — SuperPOS (pos_system)

## Ground truth (measured, do not re-derive)

- Node: >=24.16.0 <25 (`.nvmrc`), npm >=11, packageManager npm@11.13.0.
- The ONLY gate is: `npm run verify:ci`
  = typecheck:ratchet && lint && format:check && test:cov
- Ratchet: `scripts/typecheck-ratchet.mjs` + `quality-baseline.json` (tscErrors = 39).
  It is fail-closed and symmetric: regression fails, silent improvement fails
  (RATCHET_TIGHTEN_REQUIRED), unmeasurable fails (RATCHET_UNMEASURABLE).
- Known-good numbers on main @ 10a5a53:
  TSC_ERRORS=39 BASELINE=39 · Test Files 69 passed · Tests 284 passed | 1 skipped (285)
  Coverage: 48.61 Stmts | 35.97 Branch | 44.68 Funcs | 49.48 Lines · VERIFY_CI_EXIT=0
- `npm run verify` (non-ci) is structurally unsatisfiable today: it calls `tsc -b --force`
  which emits 39 errors by design. Never use it as a pass/fail signal.

## Hard rules

1. NEVER commit, push, merge, tag, or open a PR without explicit human instruction.
2. FORBIDDEN commands: `git commit --no-verify`, `--amend`, `--force`, any rebase,
   `npm audit fix`, global `prettier --write`, global `eslint --fix`.
3. Do NOT edit `quality-baseline.json` except to LOWER `tscErrors` in the same commit
   that actually removed those errors. Never raise it.
4. Do NOT lower coverage thresholds, skip tests, or mark tests `.skip` to make a gate pass.
5. One wave = one branch = one concern. Never mix a refactor with a fix.
6. Report numbers only from raw command output. If a command did not run, say
   "UNMEASURED" — never estimate, never infer, never round.
7. If a gate fails, stop and report the raw failing lines. Do not "work around" a gate.

## Repository map

- `src/` React 19 + Vite 8 + TypeScript ~6 frontend (Tailwind 4, Zustand, Dexie offline).
- `server/` Express 5 + better-sqlite3 backend (CommonJS). Money is stored in CENTS.
- `scripts/` gate tooling (ratchet). `__tests__/`, `e2e/` (Playwright).
- Root contains legacy one-off codemods (`batch*.cjs`, `fix_*.cjs`, `replace_any.cjs`, ...)
  and tracked generated artifacts (`lint-results.json` 3.2 MB, `lint-clean.json` 1.3 MB,
  `audit-stats.json`). Treat all of these as READ-ONLY legacy. Never run them.

## Financial invariants (highest risk area)

- All money is integer cents. Never introduce floats for money.
- Never write `COALESCE(cents, ROUND(decimal*100))`-style fallbacks; they are a known
  runtime-breaking pattern present at: server/posRoutes.js:56, server/reportRoutes.js:128,
  server/db.js:234, server/inventoryRoutes.js:511, :522, :1177. Do not copy that pattern.
- Any change touching sales, returns, refunds, or ledger REQUIRES a regression test
  proving idempotency (same idempotency key ⇒ zero duplicate rows) before it is proposed.

## Database rules

- SQLite schema baseline: `server/schema/0001_baseline.sql` (TABLES=17, INDEXES=13,
  TRIGGERS=2, REAL_COLUMNS=0, USER_VERSION=1, integrity_check=ok).
- Never modify a schema file that has already been applied. New change = new numbered file.
- Any DB operation must run `PRAGMA integrity_check` before and after, close the handle,
  replace atomically (temp + rename), and keep a rollback snapshot. No silent catch.

## Definition of done for ANY change

- `npm run verify:ci` exits 0, with TSC_ERRORS equal to BASELINE.
- Test file count did not decrease (69 baseline) and no test became skipped.
- `git status --short` shows only the files you intended to touch.
- You reported the raw last lines of each command, not a summary.
