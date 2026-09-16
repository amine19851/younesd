# AGENTS.md — SuperPOS (pos_system)

## Source of truth

- `PROJECT_REFERENCE/STATE.json` is the single machine source of truth for repo facts,
  paths, gate numbers and the blocker registry. This file must NOT duplicate them.
- `PROJECT_REFERENCE/BLUEPRINT.md` is the master architectural constitution and the
  live feature roadmap. Read it before proposing any new feature or wave of work.
- `PROJECT_REFERENCE/11_DECISIONS.md` is the single source of truth for all project
  decisions. Notion registers are retired and frozen by `ADR-RESET-01`; Notion pages
  are a human mirror and are never read back as truth.
- This file holds only durable rules: things that stay true when a commit lands.

## Antigravity Local Execution Protocol (Retool AI Delegation)

- **Permanent Directive:** Whenever Antigravity (the local AI) is asked to build a major feature, it MUST NOT write the core feature code itself.
- It MUST delegate the architectural design and code generation to the **Retool Pro Workflow** (which contains the Cloud Architect and Strict Auditor).
- Antigravity's role is to act as the **Local Orchestrator**:
  1. Gather the necessary context (files, schema, rules).
  2. Write a highly detailed, professional Mega-Prompt.
  3. Execute `node scripts/trigger-retool-pro.mjs` to invoke the Retool AI.
  4. Verify the patched code locally using `npm run verify:ci`.
  5. Commit and push the result.
- Precedence: `[REMOTE@sha]` > `[LOCAL-RAW]` > `[LOCAL-DECISION@11_DECISIONS.md]`. `[AGENT-CLAIM]` carries
  no weight. Anything not measured must be written as `[UNMEASURED]`, never estimated.
- Never re-derive a number here. Read it from STATE.json, or measure it and say where.

## Gate

- `npm run verify:ci` requires `JWT_SECRET` for Playwright's server.
- CI injects it automatically.
- Local runs must inject a temporary process-scoped value.
- Never create/commit `.env` merely to satisfy tests.
- Never weaken the fail-closed environment validation.

- Node: >=24.16.0 <25 (`.nvmrc`), npm >=11, packageManager npm@11.13.0.
- The ONLY gate is: `npm run verify:ci`
  = npm run lint && npm run format:check && npm run test:cov && npm run typecheck:ratchet && npm run e2e
- `npm run verify:ci` injects the environment through `scripts/with-gate-env.mjs`; it is the
  same entry point CI uses, so a local pass and a CI pass mean the same thing.
- The hooks are NOT the gate. `verify:prepush` runs a narrower set of stages than
  `gate:stages`; a clean push does not prove a clean gate. Never report a hook pass as a
  gate pass.
- Ratchet: `scripts/typecheck-ratchet.mjs` + `quality-baseline.json`.
  It is fail-closed and symmetric: regression fails, silent improvement fails
  (RATCHET_TIGHTEN_REQUIRED), unmeasurable fails (RATCHET_UNMEASURABLE).
  The baseline value itself lives in STATE.json (`gate.baselineTscErrors`).
- Last measured gate output (test files, tests, coverage, duration, machine, timestamp)
  lives in STATE.json under `gate`. Do not copy it here; it goes stale within one merge.
- `npm run verify` (non-ci) is structurally unsatisfiable today: it calls `tsc -b --force`
  which emits the baseline errors by design. Never use it as a pass/fail signal.

## Branch protection is unavailable — the guard is in the repository

- Server-side branch protection is NOT available here. Measured 2026-08-20: `main` is
  `protected: false`, the repository is private, the owner is an organization, and the
  authenticated collaborator has `admin: true`. It is a plan limit, not a permissions
  problem and not an operator mistake. Tracked as `PROT-MAIN-01` in STATE.json.
- The compensating control is `PRO-GUARD-01`, in the repository itself:
  - `scripts/guard-git.mjs` blocks committing while `HEAD` is on `main`, direct pushes to
    `main`, deletion of `main`, and non-fast-forward pushes to `main`. It is wired through
    `.husky/pre-commit` and `.husky/pre-push`, and exposed as `npm run guard:commit` and
    `npm run guard:push`.
  - `.github/workflows/main-guard.yml` fails any push to `main` whose head commit did not
    arrive through a pull request.
- Declared limits of that control. Never describe it as protection:
  - the hooks are local and are bypassed by `--no-verify`, by a fresh clone with no
    `npm install`, and by the GitHub web UI;
  - the workflow reports after the push and cannot reject it;
  - no required status check can be configured while the plan forbids rulesets.
- A workflow run triggered by a push to `main` cannot be read by the agent: the available
  GitHub tools expose check runs only through a pull request. Such a result must be
  reported by the owner or written as `[UNMEASURED]`. Tracked as `CI-MAIN-UNREADABLE-01`.

## Hard rules

1. Autonomous execution authorized by owner (Decision: 2026-09-08): The agent is granted full operational permissions by the owner to commit, push, open PRs, and merge upon passing verification gates and green CI checks, maintaining all quality and financial invariants.
2. FORBIDDEN commands: `git commit --no-verify`, `--amend`, `--force`, any rebase,
   `npm audit fix`, global `prettier --write`, global `eslint --fix`.
3. Do NOT edit `quality-baseline.json` except to LOWER `tscErrors` in the same commit
   that actually removed those errors. Never raise it.
4. Do NOT lower coverage thresholds, skip tests, or mark tests `.skip` to make a gate pass.
5. One wave = one branch = one concern. Never mix a refactor with a fix.
6. Report numbers only from raw command output. If a command did not run, say
   "UNMEASURED" — never estimate, never infer, never round.
7. If a gate fails, stop and report the raw failing lines. Do not "work around" a gate.
8. This file and `docs/CODE_AUDIT.md` may be changed only when
   `rules.agentMayEditThisFile` in STATE.json permits it. When it is `pull_request_only`,
   the change goes through a pull request the owner merges — never a direct commit to main.
9. Write an ADR before changing the order of work, not after. An order that changed with no
   ADR is governance debt and must be recorded as a blocker.
10. One open channel at a time. A pull request is merged, or refused in writing with a
    reason, before the next one is opened.
11. NEVER delete a branch that has not been merged, and never close a pull request whose
    checks are green without a written decision. Deleted work can only be rebuilt as a new
    commit with a new SHA; it cannot be restored. Tracked as `GREEN-CHANNEL-CLOSED-01`.
12. A pull request is merged only after its own head SHA has both checks `success`. Read
    the checks and the `merged` field in the same turn as the decision.
13. Strict Arabic RTL Communication: All conversations, responses, summaries,
    walkthroughs, and user interactions MUST be strictly in Arabic with Right-to-Left (RTL)
    direction. Never communicate in English unless providing specific code symbols,
    file paths, terminal commands, or technical IDs. This rule is durable and applies
    across all sessions and after any application restart.

## Dependency security governance (Dependabot)

- `npm audit fix` is permanently FORBIDDEN (Rule 2). Dependabot pull requests do NOT
  bypass this prohibition.
- Dependabot alerts are handled exclusively via manual `overrides` entries in
  `package.json` (root and/or `server/package.json`), bumping the vulnerable transitive
  dependency to a safe version without modifying the lock file directly.
- Every security fix MUST pass the full gate (`npm run verify:ci` exit 0) before merging.
- A manual compatibility audit is required before accepting any Dependabot update: verify
  the bumped version does not introduce a breaking API change in the affected package.
- Never auto-merge Dependabot PRs blindly. Each alert must be triaged and resolved as a
  deliberate, tested code change on a dedicated branch.

## Repository map

- `src/` React 19 + Vite 8 + TypeScript ~6 frontend (Tailwind 4, Zustand, Dexie offline).
- `server/` Express 5 + better-sqlite3 backend (CommonJS).
  Route modules live in `server/routes/`, NOT directly under `server/`.
  Exact paths are recorded in STATE.json under `repoLayout`.
- `scripts/` gate tooling (ratchet, gate environment, git guard). `__tests__/`, `e2e/`
  (Playwright).
- Root contains legacy one-off codemods (`batch*.cjs`, `fix_*.cjs`, `replace_any.cjs`, ...)
  and tracked generated artifacts (`lint-results.json` 3.2 MB, `lint-clean.json` 1.3 MB,
  `audit-stats.json`). Treat all of these as READ-ONLY legacy. Never run them.
- `scripts/**` is excluded from ESLint by `eslint.config.js` but IS checked by
  `prettier --check .`. A script can therefore fail the gate on formatting only.

## Financial invariants (highest risk area)

- The integer-cents migration is COMPLETE as of PR #117. ALL paths — sales, treasury,
  loans, assets, expenses and the debit/credit ledger — now compute in integer cents
  through `server/money.js`. `TREASURY-NO-CENTS-01` is closed.
- Never introduce a new float money path. All code converts at the boundary and computes
  in integer cents.
- Never compare money with `===` or `!==` on floating-point sums; a balanced entry can be
  rejected and an unbalanced one accepted. Tracked as `MONEY-FLOAT-EQ-01`.
- Never write `COALESCE(cents, ROUND(decimal*100))`-style fallbacks; that pattern is known
  to break at runtime. Locate live occurrences by searching the tree — do not trust a
  stored line number, line numbers drift with every commit.
- Any change touching sales, returns, refunds, loans or the ledger REQUIRES a regression
  test proving idempotency (same idempotency key => zero duplicate rows) before it is
  proposed. An INSERT OR IGNORE followed by an unconditional balance UPDATE is a defect,
  not a pattern.

## Database rules

- There is no `server/schema/` directory; versioned schema changes live in
  `server/migrations/`.
- `0002_full_schema.sql` is the committed full-schema freeze.
- Migration files run through a numbered sequence. The current live `user_version` is
  always measured and stored in STATE.json — never hard-code it here.
- Presence of a migration file proves repository schema intent, not that a specific
  production database has applied it; live `user_version` must be measured.
- The database is currently still a singleton; DB injection is a future target, not implemented reality.
- Database restore is safe as of PR #110: the restore path uses `PRAGMA integrity_check`
  before and after, closes the handle, replaces atomically (temp + rename), and keeps a
  rollback snapshot. `TREASURY-UNSAFE-RESTORE-01` is closed.
- Never modify a schema file that has already been applied. New change = new numbered file.
- Any DB operation must run `PRAGMA integrity_check` before and after, close the handle,
  replace atomically (temp + rename), and keep a rollback snapshot. No silent catch.
- Measured facts about the live database (byte size, user_version, table/index/trigger
  counts, columns typed REAL) belong in STATE.json and the measurements register, not here.

## Definition of done for ANY change

- `npm run verify:ci` exits 0, with TSC_ERRORS equal to BASELINE.
- Test file count did not decrease and no test became skipped.
- `git status --short` shows only the files you intended to touch.
- You reported the raw last lines of each command, not a summary.
- STATE.json was updated from measured reads if the change moved any fact it records.
- The change landed through a pull request whose own head SHA showed both checks `success`.

## 🔒 قواعد معمارية إضافية (إلزامية بعد التدقيق الشامل)

- قبل تعديل أي backend route يتعامل مع بيانات موجودة في Dexie، يجب التحقق أولاً من `PROJECT_REFERENCE/SYNC_MAP.md` وتحديثه عند الحاجة.
- ممنوع كتابة منطق أعمال داخل `server/routes/*.js` — يجب استخدام/إنشاء service في `server/services/`.
- أي حقل مالي جديد في SQLite يُنشأ بصيغة `*Cents` (INTEGER) حصرًا؛ ممنوع القراءة/الكتابة على الأعمدة المالية القديمة (REAL).
- أي مكوّن React جديد يتعامل مع API يجب أن يمر عبر hook موحّد يتحقق من Dexie أولاً (offline-first)، لا استدعاء fetch/axios مباشر داخل المكوّنات.
