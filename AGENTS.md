# AGENTS.md — SuperPOS (pos_system)

## Source of truth

- `PROJECT_REFERENCE/STATE.json` is the single machine source of truth for repo facts, paths, gate numbers and the blocker registry. This file must NOT duplicate them.
- `PROJECT_REFERENCE/BLUEPRINT.md` is the master architectural constitution and the live feature roadmap. Read it before proposing any new feature or wave of work.
- `PROJECT_REFERENCE/11_DECISIONS.md` is the single source of truth for all project decisions. Notion registers are retired and frozen by `ADR-RESET-01`; Notion pages are a human mirror and are never read back as truth.
- This file holds only durable rules: things that stay true when a commit lands.

## Antigravity Local Execution Protocol (Retool AI Delegation — AMENDED)

- **Default path:** When the architecture review session (Claude) has already supplied a complete, ready-to-paste implementation, Antigravity MUST apply it directly — never regenerate it via Retool Pro Workflow. Adjust only syntax/paths to match real, already-verified schema/files; fix only genuine environment-specific issues; never re-architect.
- **Fallback path (SUSPENDED 2026-09-29, ADR-BUILD-01):** Retool delegation is SUSPENDED by owner decision. Antigravity executes directly under the Hard Rules; do not invoke Retool workflows. If the owner ever re-enables it, it is available ONLY for undesigned, open-ended, low-risk requests with no prior architecture review, NEVER for money.js, ledger.service.js, checkout flows, auth/session logic, or migrations, and never with empty `ai_context`/`db_schema` (a missing context is a hard stop). Commit and push to a feature branch only; never merge without explicit sign-off (see Hard Rule 1).
- Precedence: `[REMOTE@sha]` > `[LOCAL-RAW]` > `[LOCAL-DECISION@11_DECISIONS.md]`. `[AGENT-CLAIM]` carries no weight. Anything not measured is `[UNMEASURED]`.

## Gate

- `npm run verify:ci` requires `JWT_SECRET` for Playwright's server.
- CI injects it automatically.
- Local runs must inject a temporary process-scoped value.
- Never create/commit `.env` merely to satisfy tests.
- Never weaken the fail-closed environment validation.
- Node: >=24.16.0 <25 (`.nvmrc`), npm >=11, packageManager npm@11.13.0.
- The ONLY gate is: `npm run verify:ci` = `npm run lint && npm run format:check && npm run test:cov && npm run test:mobile && npm run typecheck:ratchet && npm run e2e`.
- The 4 mandatory GitHub Actions PR checks are: `Audit PR changes`, `desktop`, `mobile`, and `server`.
- `npm run verify:ci` injects the environment through `scripts/with-gate-env.mjs`; it is the same entry point CI uses, so a local pass and a CI pass mean the same thing.
- The hooks are NOT the gate. `verify:prepush` runs a narrower set of stages than `gate:stages`; a clean push does not prove a clean gate. Never report a hook pass as a gate pass.
- Ratchet: `scripts/typecheck-ratchet.mjs` + `quality-baseline.json`. It is fail-closed and symmetric: regression fails, silent improvement fails (RATCHET_TIGHTEN_REQUIRED), unmeasurable fails (RATCHET_UNMEASURABLE). The baseline value itself lives in STATE.json (`gate.baselineTscErrors`).
- Last measured gate output (test files, tests, coverage, duration, machine, timestamp) lives in STATE.json under `gate`. Do not copy it here; it goes stale within one merge.
- `npm run verify` (non-ci) is structurally unsatisfiable today: it calls `tsc -b --force` which emits the baseline errors by design. Never use it as a pass/fail signal.

## Branch protection is unavailable — the guard is in the repository

- Server-side branch protection is NOT enabled on `main` (`protected: false`). The repository is **public** under the personal owner account (`User: amine19851/younesd`) with unlimited GitHub Actions CI across all 4 workflows (`Audit PR changes`, `desktop`, `mobile`, `server`) plus cloud Android APK signing (`mobile-build.yml`). Tracked as `PROT-MAIN-01` in STATE.json.
- The compensating control is `PRO-GUARD-01`, in the repository itself:
  - `scripts/guard-git.mjs` blocks committing while `HEAD` is on `main`, direct pushes to `main`, deletion of `main`, and non-fast-forward pushes to `main`. It is wired through `.husky/pre-commit` and `.husky/pre-push`, and exposed as `npm run guard:commit` and `npm run guard:push`.
  - `.github/workflows/main-guard.yml` fails any push to `main` whose head commit did not arrive through a pull request, and `.github/workflows/pr-guard.yml` (`Audit PR changes`) requires the `owner-approved` label on protected governance/workflow files and blocks added `.skip`/`.only` tests.
- Declared limits of that control. Never describe it as protection:
  - the hooks are local and are bypassed by `--no-verify`, by a fresh clone with no `npm install`, and by the GitHub web UI;
  - the workflow reports after the push and cannot reject it;
  - no required status check can be configured while the plan forbids rulesets.
- A workflow run triggered by a push to `main` cannot be read by the agent: the available GitHub tools expose check runs only through a pull request. Such a result must be reported by the owner or written as `[UNMEASURED]`. Tracked as `CI-MAIN-UNREADABLE-01`.

## Hard rules

1. Autonomous execution authorized by owner (Decision: 2026-09-08, AMENDED): The agent may commit, push, and open PRs autonomously upon green CI. **Merging is excluded from this autonomy for any change touching money.js, ledger.service.js, session/auth logic, or a schema migration** — these require the architecture review session's explicit written sign-off before merge, regardless of CI status. `gh pr merge` must NEVER include `--auto`; GitHub's "Enable auto-merge" toggle must never be enabled on such PRs. (Incidents: PR #148 and PR #151 both merged via auto-merge without this sign-off; this amendment closes that gap.)
2. FORBIDDEN commands: `git commit --no-verify`, `--amend`, `--force`, any rebase, `npm audit fix`, global `prettier --write`, global `eslint --fix`.
3. Do NOT edit `quality-baseline.json` except to LOWER `tscErrors` in the same commit that actually removed those errors. Never raise it.
4. Do NOT lower coverage thresholds, skip tests, or mark tests `.skip` to make a gate pass.
5. One wave = one branch = one concern. Never mix a refactor with a fix.
6. Report numbers only from raw command output. If a command did not run, say "UNMEASURED" — never estimate, never infer, never round.
7. If a gate fails, stop and report the raw failing lines. Do not "work around" a gate.
8. This file and `docs/CODE_AUDIT.md` may be changed only when `rules.agentMayEditThisFile` in STATE.json permits it. When it is `pull_request_only`, the change goes through a pull request the owner merges — never a direct commit to main.
9. Write an ADR before changing the order of work, not after. An order that changed with no ADR is governance debt and must be recorded as a blocker.
10. One open channel at a time. A pull request is merged, or refused in writing with a reason, before the next one is opened.
11. NEVER delete a branch that has not been merged, and never close a pull request whose checks are green without a written decision. Deleted work can only be rebuilt as a new commit with a new SHA; it cannot be restored. Tracked as `GREEN-CHANNEL-CLOSED-01`.
12. A pull request is merged only after its own head SHA has all 4 required CI checks `success` (`Audit PR changes`, `desktop`, `mobile`, `server`). Read the checks and the `merged` field in the same turn as the decision.
13. Strict Arabic RTL Communication: All conversations, responses, summaries, walkthroughs, and user interactions MUST be strictly in Arabic with Right-to-Left (RTL) direction. Never communicate in English unless providing specific code symbols, file paths, terminal commands, or technical IDs. This rule is durable and applies across all sessions and after any application restart.

14. Bypassing a failing or red CI check via `--admin`, `--force`, or any administrative override is FORBIDDEN unconditionally — including when the agent believes the failure is a false positive. The correct response to any gate failure is: stop, report the raw failure, and wait for explicit human sign-off on either fixing the code or fixing the gate itself. No exceptions, no unilateral judgment calls on "this failure doesn't count."

## Multi-machine work & reproducible build (shop + home)

1. GitHub (feature branch) is the ONLY carrier of work between machines. Never copy the project folder, zip it, use USB, or sync the working tree through a cloud drive. The "copy the folder" instruction in `project_handoff.md` is retired.
2. One active machine per branch at a time.
   - Session start: `git fetch origin` -> `git status -sb` -> `git pull --ff-only`.
   - If the result is diverged or not fast-forward: STOP, report the raw output, wait for the owner. No rebase, no force, no merge without owner approval.
   - Session end: the tree is clean, or work is committed on the feature branch and pushed with a normal push (hooks on). Never leave a machine with unpushed commits.
3. Machine parity: Node per `.nvmrc`, npm per `packageManager`, install with `npm ci` only (never `npm install`). Any accidental `package-lock.json` change is restored.
4. Encoding and line endings: `.gitattributes` must set `* text=auto eol=lf`. Every tracked text config file (including `.gitignore`) is UTF-8 without BOM.
5. Databases and secrets are machine-local. `*.db`, `*.sqlite`, `-wal`, `-shm` and `.env*` (except `*.example`) are never tracked and never copied between machines, except through the verified restore path with owner approval. A build must never read or write the production data directory (`userData`).
6. Build output must not depend on a machine-local `.env`. No LAN address (for example `192.168.x.x`) may be baked into `dist`. The server address is runtime configuration.
7. Installers & shop releases: built by documented scripts from a clean tree at a pushed `main` commit SHA, with `--publish never`. Never publish from a local machine and never keep `GH_TOKEN` in a local environment.
   - **Windows desktop installer (`SuperPOS-Setup-1.1.1.exe`):** built on the home development factory via `npm run dist:win` and verified by `node scripts/smoke-packaged-desktop.mjs` (all `9/9` checks PASS).
   - **Android companion APK (`YounesPOS.apk`):** built and signed on GitHub Actions via `mobile-build.yml` (`apksigner verify` mandatory; shipping `unsigned.apk` is strictly forbidden).
8. Every build report states: machine label (`shop` or `home`), commit SHA, `node -v`, `npm -v`, and the raw last lines of `npm run verify:ci:full`. A build from a dirty tree or an unpushed commit is `[UNMEASURED]` for release purposes.
9. Toolchain dependencies (electron, electron-builder, Capacitor/Android tooling) change only in their own wave and PR, with exact pinned versions, reviewed by the owner (AI Constraint 8). `electron` and `electron-builder` are pre-approved by the owner for the packaging wave (ADR-BUILD-02); `electron-updater` is not.
10. `npm run verify:ci` is the gate. A release additionally requires `npm run verify:ci:full` (adds `build`). `docs/QUALITY_GATE_MAP.md` must not tell anyone to run `npm run verify`.

## Dependency security governance (Dependabot)

- `npm audit fix` is permanently FORBIDDEN (Rule 2). Dependabot pull requests do NOT bypass this prohibition.
- Dependabot alerts are handled exclusively via manual `overrides` entries in `package.json` (root and/or `server/package.json`), bumping the vulnerable transitive dependency to a safe version without modifying the lock file directly.
- Every security fix MUST pass the full gate (`npm run verify:ci` exit 0) before merging.
- A manual compatibility audit is required before accepting any Dependabot update: verify the bumped version does not introduce a breaking API change in the affected package.
- Never auto-merge Dependabot PRs blindly. Each alert must be triaged and resolved as a deliberate, tested code change on a dedicated branch.

## Repository map

- `src/` React 19 + Vite 8 + TypeScript ~6 frontend (Tailwind 4, Zustand, Dexie offline).
- `server/` Express 5 + better-sqlite3 backend (CommonJS). Route modules live in `server/routes/`, NOT directly under `server/`. Exact paths are recorded in STATE.json under `repoLayout`.
- `mobile/` Expo 57 + React Native 0.86 + SQLite FTS5 + Outbox companion Android application (`YounesPOS Mobile`), tested via `npm run test:mobile`, `npm run typecheck:mobile`, and `node scripts/mobile-audit-gate.mjs`.
- `scripts/` gate tooling (ratchet, gate environment, git guard, packaged desktop smoke gate, state sync). `__tests__/`, `e2e/` (Playwright).
- `scripts/**` is excluded from ESLint by `eslint.config.js` but IS checked by `prettier --check .`. A script can therefore fail the gate on formatting only.

## Inventory, Mobile Companion & Workspace Hygiene Rules

1. **Mobile Companion Constitution (`mobile/`):** Every wave touching `mobile/` must pass `npm run test:mobile`, `npm run typecheck:mobile`, and `node scripts/mobile-audit-gate.mjs`, bump `expo.version` + `package.json` `version` + `expo.android.versionCode` monotonically before shipping a new shop APK, enforce `apksigner verify` (never ship `unsigned.apk`), and preserve the `dbEpoch` Go-Live reset quarantine guard.
2. **360° Inventory & Batch Invariants:** Every inventory valuation/adjustment/purchase/write-off path must maintain balanced double-entry GL (`SUM(debitCents) === SUM(creditCents)`), keep active per-location `product_batches` equal to positive location stock, isolate composite SKUs (`isComposite`) from direct stock/batch/merge/write-off mutations, and treat explicit `minStock === 0` as low-stock alerts disabled (never coerced to `10`).
3. **Temp Disk Hygiene (`%TEMP%`) & Windows PowerShell 5.1:** Automated test wrappers (`scripts/prepush-fast.mjs`, `scripts/with-gate-env.mjs`) sweep stale `superpos-test-*` worker temp directories after Vitest exits so Windows `C:` never fills up from SQLite test runs. On Windows PowerShell 5.1, chain commands with `;` and explicit `$LASTEXITCODE` checks (never `&&` or `||`).
4. **Coverage Ratchet Awareness:** Any wave adding production lines in `src/` or `server/` must ship targeted unit/UI tests in the same wave so `RATCHET_MODE=full` (`COV_LINES` tolerance) passes on the first CI run.
5. **360° Audit First:** Before planning fixes for a core domain (POS, Inventory, Purchases, Mobile Sync), inspect the entire chain (`Mobile` ↔ `Routes/Services/SQLite` ↔ `Desktop UI/Outbox` ↔ `GL Ledger`) in one unified study to eliminate piecemeal regressions.

## Financial invariants (highest risk area)

- The integer-cents migration is COMPLETE as of PR #117. ALL paths — sales, treasury, loans, assets, expenses and the debit/credit ledger — now compute in integer cents through `server/money.js`. `TREASURY-NO-CENTS-01` is closed.
- Never introduce a new float money path. All code converts at the boundary and computes in integer cents.
- Never compare money with `===` or `!==` on floating-point sums; a balanced entry can be rejected and an unbalanced one accepted. Tracked as `MONEY-FLOAT-EQ-01`.
- Never write `COALESCE(cents, ROUND(decimal*100))`-style fallbacks; that pattern is known to break at runtime. **Incident: `trg_money_cents_*_ai` triggers in `0002_full_schema.sql` did exactly this — unconditionally recomputing `*Cents` from the legacy `REAL` mirror on every INSERT, discarding exact sub-dinar precision. Fixed in `0025_fix_money_cents_triggers.sql` via `WHEN NEW.*Cents IS NULL` guards.** Locate live occurrences by searching the tree — do not trust a stored line number.
- Any change touching sales, returns, refunds, loans, shifts, suspended carts, or the ledger REQUIRES a regression test proving idempotency (same idempotency key => zero duplicate rows, or same status-guarded transition => zero duplicate side effects) before it is proposed. An INSERT OR IGNORE followed by an unconditional balance UPDATE is a defect, not a pattern.

## Database rules

- Legacy `REAL` money columns (`amount`, `debit`, `credit`) are NOT yet fully retired. `server/services/statsService.js` now delegates directly to `profitService.calculateProfit()` (integer-cents), and `parseSupplier`, `invoiceCancellationService.js`, and `profitService.js` strictly prefer `*Cents != null` over legacy floats (as of `M-P6`). Remaining bounded read-fallbacks when `*Cents` is absent are tracked under `MONEY-LEGACY-READ-01` (`server/routes/inventoryRoutes.js` `readMoneyCents`, `src/shared/utils/parseProduct.ts`). New code must NEVER add a new fallback of this kind; existing ones are tracked debt, not precedent.

- There is no `server/schema/` directory; versioned schema changes live in `server/migrations/`.
- `0002_full_schema.sql` is the committed full-schema freeze.
- Migration files run through a numbered sequence. The current live `user_version` is always measured and stored in STATE.json — never hard-code it here.
- Presence of a migration file proves repository schema intent, not that a specific production database has applied it; live `user_version` must be measured.
- The database is currently still a singleton; DB injection is a future target, not implemented reality.
- Database restore is safe as of PR #110: the restore path uses `PRAGMA integrity_check` before and after, closes the handle, replaces atomically (temp + rename), and keeps a rollback snapshot. `TREASURY-UNSAFE-RESTORE-01` is closed.
- Never modify a schema file that has already been applied. New change = new numbered file.
- Any DB operation must run `PRAGMA integrity_check` before and after, close the handle, replace atomically (temp + rename), and keep a rollback snapshot. No silent catch.
- Measured facts about the live database (byte size, user_version, table/index/trigger counts, columns typed REAL) belong in STATE.json and the measurements register, not here.

## Definition of done for ANY change

- `npm run verify:ci` exits 0, with TSC_ERRORS equal to BASELINE.
- Test file count did not decrease and no test became skipped.
- `git status --short` shows only the files you intended to touch.
- You reported the raw last lines of each command, not a summary.
- STATE.json was updated from measured reads if the change moved any fact it records.
- The change landed through a pull request whose own head SHA showed all 4 required CI checks `success` (`Audit PR changes`, `desktop`, `mobile`, `server`).

## 🔒 قواعد معمارية إضافية (إلزامية بعد التدقيق الشامل)

- قبل تعديل أي backend route يتعامل مع بيانات موجودة في Dexie، يجب التحقق أولاً من `PROJECT_REFERENCE/SYNC_MAP.md` وتحديثه عند الحاجة.
- ممنوع كتابة منطق أعمال داخل `server/routes/*.js` — يجب استخدام/إنشاء service في `server/services/`.
- أي حقل مالي جديد في SQLite يُنشأ بصيغة `*Cents` (INTEGER) حصرًا؛ ممنوع القراءة/الكتابة على الأعمدة المالية القديمة (REAL).
- أي مكوّن React جديد يتعامل مع API يجب أن يمر عبر hook موحّد يتحقق من Dexie أولاً (offline-first)، لا استدعاء fetch/axios مباشر داخل المكوّنات.

## AI Execution Constraints (Added from Retool Architecture Audit)

1. **Financial Review Required:** Any change touching money.js, ledger.service.js, checkout flows, shift.service.js, or suspended-cart flows requires explicit architecture-review sign-off before merging, despite green CI tests.
2. **Terminal Destructive Operations:** The agent is forbidden from running `rm -rf` on project directories, dropping schemas, deleting superpos.db, or performing irreversible migrations without explicit human confirmation.
3. **Forward-Only Migrations:** Never modify a previously applied migration file. Any subsequent schema fix must be applied via a new sequentially numbered migration file.
4. **Mandatory DB Backup:** A backup strategy (e.g. VACUUM INTO) should precede critical schema alterations.
5. **Determinism:** Do not use Date.now() or Math.random() directly inside critical service logic. Pass them in as injected dependencies (e.g. clock, idGenerator) to ensure deterministic testing.
6. **Concurrency Testing:** Database locks and constraints designed to prevent negative balances or negative stock must be tested via concurrent scenarios (e.g. Promise.all).
7. **Traceability:** Autonomous AI commits should ideally be traceable with a signature like Generated-By: Antigravity/Gemini-3.1-Pro.
8. **Supply Chain:** The agent must not `npm install` new production packages blindly; package.json changes require explicit human review to prevent supply-chain attacks.
9. **Protected Branches:** The agent works exclusively on feature branches and does not push directly to main without human consent or a pull request gate.
10. **Secrets Handling:** Never construct a command that interpolates a live secret value as plaintext (e.g. `$env:API_KEY="..."; command`). Scripts must read secrets exclusively from `.env`. If a secret is ever exposed in any log, command, or chat transcript, treat it as compromised immediately: the owner rotates it at the source before any related work continues — local masking alone is not sufficient.
