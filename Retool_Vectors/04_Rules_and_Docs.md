# Rules & Documentation

<!-- vector-sync: commit=7a21798 | date=2026-09-17T17:03:00.865Z | branch=feat/pro-cart-panel-v2 -->

## File: .github/workflows/ci.yml

```yaml
name: CI

on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

permissions:
  contents: read

concurrency:
  group: ci-${{ github.ref }}
  cancel-in-progress: true

# CI-TEETH-01 — ما تحرسه كل وظيفة، مقيسًا لا مفترضًا:
#   desktop → الحارس الحقيقي: typecheck:ratchet + lint + format:check + test:cov ثم build.
#   server  → حارس ضيّق جدًا: فحص نحوي لـ index.js وحده + npm audit على قفل الخادم الإنتاجي.
#             لا يشغّل أي اختبار إطلاقًا. خضرته ليست دليلًا على سلامة المنطق.
# main غير محمي حتى الآن ⇒ لا وظيفة إلزامية. جعل desktop إلزاميًا يتم من إعدادات جيتهب لا من هذا الملف.

jobs:
  desktop:
    name: desktop (real gate - typecheck, lint, format, tests, coverage, build)
    runs-on: ubuntu-latest
    timeout-minutes: 20
    env:
      JWT_SECRET: ci-dummy-secret-not-real-min-32-characters
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version-file: .nvmrc
          cache: npm
      - run: node -v
      - run: npm ci

      - name: '🛡️ Fail-Fast Guard: No Floats in DB Schema'
        run: |
          echo "Scanning for REAL, FLOAT, or DOUBLE in migrations (excluding historical 0002 freeze and 0017 qty)..."
          if grep -iE 'REAL|FLOAT|DOUBLE' --exclude="0002_full_schema.sql" --exclude="0017_product_daily_sales.sql" server/migrations/*.sql; then
            echo "❌ CRITICAL VIOLATION: Floating point money paths detected! Use INTEGER (cents) instead."
            echo "See AGENTS.md #Financial invariants"
            exit 1
          fi
          echo "✅ Database Schema complies with integer-cents rule."

      - name: '🛡️ Fail-Fast Guard: No Accidental Jest Imports'
        run: |
          echo "Scanning for accidental Jest imports..."
          if grep -rnw 'src/' -e "import .* from 'jest'"; then
            echo "❌ CRITICAL VIOLATION: Found Jest import! Use Vitest."
            exit 1
          fi
          echo "✅ Testing framework complies with Vitest."

      - name: Get Playwright version
        id: playwright-version
        run: echo "version=$(npx playwright --version)" >> $GITHUB_OUTPUT

      - name: Cache Playwright Browsers
        id: playwright-cache
        uses: actions/cache@v4
        with:
          path: ~/.cache/ms-playwright
          key: ${{ runner.os }}-playwright-${{ steps.playwright-version.outputs.version }}

      - name: Install Playwright Browsers
        if: steps.playwright-cache.outputs.cache-hit != 'true'
        timeout-minutes: 6
        run: |
          sudo apt-get clean
          sudo apt-get update -o Acquire::Retries=3 || true
          npx playwright install --with-deps chromium

      - name: Install Playwright system dependencies
        if: steps.playwright-cache.outputs.cache-hit == 'true'
        run: |
          sudo apt-get clean
          sudo apt-get update -o Acquire::Retries=3 || true
          npx playwright install-deps chromium

      - run: npm run verify:ci:full

      - name: Upload Playwright Failure Artifacts
        uses: actions/upload-artifact@v4
        if: failure()
        with:
          name: playwright-failure-report
          path: |
            playwright-report/
            test-results/
          retention-days: 7

  server:
    name: server (narrow - syntax of index.js + prod audit, runs no tests)
    runs-on: ubuntu-latest
    timeout-minutes: 15
    defaults:
      run:
        working-directory: server
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version-file: .nvmrc
          cache: npm
          cache-dependency-path: server/package-lock.json
      - run: node -v
      - run: npm ci
      - run: npm run check
        env:
          JWT_SECRET: ci-dummy-secret-not-real-min-32-characters

```

## File: .github/workflows/main-guard.yml

```yaml
name: main-guard

on:
  push:
    branches: [main]

permissions:
  contents: read

concurrency:
  group: main-guard-${{ github.ref }}
  cancel-in-progress: false

# PRO-GUARD-01 — الطبقة التي لا تُتجاوز بـ --no-verify.
# حماية الفروع غير متاحة لهذا المستودع الخاص على الخطة الحالية (مقيس 2026-08-20: protected=false)،
# فهذه الوظيفة تكشف أي التزام وصل إلى main بغير Pull Request وتفشل بصوت عالٍ.
# تنبيه صريح: هذه كشف بعد الوقوع لا منع قبله. المنع الحقيقي يحتاج خطة مدفوعة.

jobs:
  no-direct-push:
    name: main-guard (rejects commits that did not arrive through a pull request)
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 2
      - name: Verify the new head arrived through a pull request
        env:
          HEAD_SHA: ${{ github.sha }}
        run: |
          subject="$(git log -1 --format=%s "$HEAD_SHA")"
          parents="$(git log -1 --format=%P "$HEAD_SHA" | wc -w)"
          echo "head:     $HEAD_SHA"
          echo "subject:  $subject"
          echo "parents:  $parents"
          if [ "$parents" -ge 2 ] && printf '%s' "$subject" | grep -Eq '^Merge pull request #[0-9]+'; then
            echo "OK: merge commit produced by a pull request."
            exit 0
          fi
          if printf '%s' "$subject" | grep -Eq '\(#[0-9]+\)$'; then
            echo "OK: squash merge produced by a pull request."
            exit 0
          fi
          echo "BLOCKED: this commit reached main without a pull request."
          echo "Revert it, or reland the change through a pull request with two green checks."
          exit 1

```

## File: .github/workflows/sentinel.yml

```yaml
name: Proactive Sentinel 👁️

on:
  push:
    branches:
      - 'dev/**'

jobs:
  sentinel-audit:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout Code
        uses: actions/checkout@v4

      - name: Setup Node
        uses: actions/setup-node@v4
        with:
          node-version-file: '.nvmrc'
          cache: 'npm'

      - name: Install Dependencies
        run: npm ci

      - name: Install Playwright Browsers
        run: npx playwright install --with-deps chromium

      - name: '🛡️ Fail-Fast Guard: No Floats in DB Schema'
        run: |
          echo "Scanning for REAL, FLOAT, or DOUBLE in migrations (excluding historical 0002 freeze and 0017 qty)..."
          if grep -iE 'REAL|FLOAT|DOUBLE' --exclude="0002_full_schema.sql" --exclude="0017_product_daily_sales.sql" server/migrations/*.sql; then
            echo "❌ CRITICAL VIOLATION: Floating point money paths detected! Use INTEGER (cents) instead."
            echo "See AGENTS.md #Financial invariants"
            exit 1
          fi
          echo "✅ Database Schema complies with integer-cents rule."

      - name: '🛡️ Rule Check: Jest vs Vitest'
        run: |
          echo "Scanning for accidental Jest imports..."
          if grep -rnw 'src/' -e "import .* from 'jest'"; then
            echo "❌ CRITICAL VIOLATION: Found Jest import! Use Vitest."
            exit 1
          fi
          echo "✅ Testing framework complies with Vitest."

      - name: '🧪 Gate: Run CI Ratchet'
        run: npm run verify:ci
        env:
          JWT_SECRET: 'ci-sentinel-secret-key-123'

      - name: 📢 Report Sentinel Success
        if: success()
        run: echo "Sentinel Audit Passed! The project architecture is safe."

```

## File: AGENTS.md

```markdown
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

```

## File: PROJECT_REFERENCE/00_OVERVIEW.md

```markdown
# SuperPOS Project Overview

## 1. What is SuperPOS?

SuperPOS is a comprehensive Point-of-Sale (POS) and mini-ERP system built with a robust **offline-first** architecture. The core paradigm is "One PC = Server, Many Clients = Offline-First". It is designed to handle sales, inventory management, supplier returns, and reports across multiple devices locally on a network, while ensuring data consistency through server-authoritative synchronization.

The system incorporates AI assistants for natural language processing (Voice Commands), Restock Analysis, Sales insights, and OCR-based invoice ingestion.

## 2. Core Components

### A. Backend Server (`D:\SUPERPOS\server`)

- **Role:** The central source of truth. Handles data persistence, complex transactional logic (ACID), security, and AI integrations.
- **Port:** HTTP/WebSocket `http://127.0.0.1:3000`
- **Tech Stack:**
  - Node.js & Express (v5.2.1)
  - `better-sqlite3` (v12.10.0) with WAL mode for performance.
  - `socket.io` (v4.8.3) for real-time delta updates.
  - `@google/generative-ai` (v0.24.1) for AI features.
  - `jsonwebtoken` (v9.0.3) & `bcryptjs` (v3.0.3) for Auth.

### B. Desktop Cashier (`D:\SUPERPOS`)

- **Role:** The primary POS terminal and management dashboard. Operates seamlessly offline.
- **Port:** HTTP `http://192.168.1.9:5173` (Vite dev server usually, or served statically)
- **Tech Stack:**
  - React (v19.2.6) & Vite
  - Zustand (v5.0.14) for global state management.
  - Dexie.js (v4.4.3) for local IndexedDB storage (Offline Cache).
  - TailwindCSS (v4.3.0) & Framer Motion for UI/Aesthetics.
  - Playwright & Vitest for testing.

### C. Mobile App (`D:\SUPERPOS-MOBILE`)

- **Role:** Companion app for inventory adjustments, barcode scanning, and remote management.
- **Port:** HTTP `http://192.168.1.9:5174`
- **Tech Stack:**
  - Capacitor (v8.4.1) for native features.
  - `@capacitor-mlkit/barcode-scanning` (v8.1.0) for high-performance barcode reading.
  - React (v19.2.7) & TailwindCSS (v4.3.2)
  - Dexie.js & Zustand for local state mirroring the Desktop app.

## 3. Main Data Flow

1. **Initial Load (Hydration):** When a client (Desktop/Mobile) starts, it loads its entire state from local IndexedDB (Dexie).
2. **Delta Sync:** The client connects to the Server via HTTP/WebSocket. It requests a Delta Sync (`/api/sync/products?since=...`) to update its local Dexie database with changes made while it was offline.
3. **Local Interaction:** Users perform actions (Sales, Returns). The frontend computes expected totals, updates its local Zustand state, and allows the user to continue immediately (Optimistic UI).
4. **Outbox Queuing:** Actions are placed in an Outbox queue with a unique `idempotencyKey`.
5. **Server Reconciliation:** The Outbox engine sends the payload to the Server. The Server performs strict validation, handles stock logic, writes to the ledger, and returns the final state.
6. **Real-time Broadcast:** The Server emits a WebSocket event (e.g., `products_delta`, `ledger_updated`) to all connected clients to ensure everyone remains in sync.

```

## File: PROJECT_REFERENCE/01_ARCHITECTURE.md

```markdown
# Architecture

## High-Level Diagram

```text
+-------------------------------------------------------------+
|                     SERVER (D:\SUPERPOS\server)             |
|                                                             |
|   +----------------+    +--------------------------+        |
|   | SQLite (WAL)   |    | Express Server (:3000)   |        |
|   | db.js          |<-->| Routes, Guards, Idemp.   |        |
|   +----------------+    +--------------------------+        |
|                               ^      ^                      |
+-------------------------------|------|----------------------+
                      HTTP/REST |      | WebSocket
                                v      v
+--------------------------------+   +--------------------------------+
| DESKTOP CASHIER (D:\SUPERPOS)  |   | MOBILE APP (D:\SUPERPOS-MOBILE)|
| Port: 5173                     |   | Port: 5174 / Capacitor         |
|                                |   |                                |
|   +------------------------+   |   |   +------------------------+   |
|   | Zustand Store          |   |   |   | Zustand Store          |   |
|   | (In-memory UI state)   |   |   |   | (In-memory UI state)   |   |
|   +------------------------+   |   |   +------------------------+   |
|               ^                |   |               ^                |
|               v                |   |               v                |
|   +------------------------+   |   |   +------------------------+   |
|   | Dexie.js (IndexedDB)   |   |   |   | Dexie.js (IndexedDB)   |   |
|   | (Offline Local Cache)  |   |   |   | (Offline Local Cache)  |   |
|   +------------------------+   |   |   +------------------------+   |
|               ^                |   |               ^                |
|               v                |   |               v                |
|   +------------------------+   |   |   +------------------------+   |
|   | Outbox Queue           |   |   |   | Outbox Queue           |   |
|   | (idempotencyKey)       |   |   |   | (idempotencyKey)       |   |
|   +------------------------+   |   |   +------------------------+   |
+--------------------------------+   +--------------------------------+
```

## Network Communication

- **Server Address:** Typically `http://192.168.1.9:3000` (or `127.0.0.1:3000` for local testing).
- **Desktop Address:** Hosted via Vite on `5173`.
- **Mobile Address:** Hosted via Vite on `5174` (accessed via local IP over Wi-Fi).
- **Protocols:**
  - **HTTP:** For stateless operations, mutations (Sales, Adjustments), and initial bulk fetching.
  - **WebSocket (Socket.io):** For real-time broadcasts (e.g., `products_delta`, `ledger_updated`).

## Authentication Flow

1. User enters `username` and `password`.
2. Frontend sends `POST /api/auth/login`.
3. Backend verifies against `app_users` table using `bcryptjs`.
4. Backend issues a JWT signed with `JWT_SECRET`.
5. Frontend stores the token locally and attaches it as `Authorization: Bearer <token>` via the local API client.
6. Backend verifies the token using `authMiddleware`. Route-level roles are checked using `requireRole('admin', 'manager')`.

## Offline-First & Sync Model

- **Optimistic UI:** When a user creates a sale, it is immediately computed locally and added to the Zustand store, creating a seamless UX without waiting for a network response.
- **Outbox Pattern:** The transaction is saved into the local `Outbox` table in Dexie with a unique `idempotencyKey`.
- **Temporary IDs:** Newly created items (e.g., new customers or draft products) in offline mode are assigned temporary IDs (e.g., `tmp_UUID`).
- **Server Reconciliation:** When the network is available, the Outbox payload is pushed. The server resolves conflicts, executes logic transactionally (ACID), maps temporary IDs to real database IDs (`idMap`), and returns them.
- **Idempotency Engine:** The Server checks the `idempotencyKey` against the `idempotency_keys` table. If a request is received twice, the server returns the cached response instead of duplicating the database transaction.
- **Delta Sync (`GET /api/sync/products`):** Uses an `updated_at` timestamp tracking system. Clients periodically request only records modified after their last sync timestamp, merging them into Dexie.

```

## File: PROJECT_REFERENCE/02_FOLDER_STRUCTURE.md

```markdown
# Folder Structure

## A. Backend Server (`D:\SUPERPOS\server`)

```text
D:\SUPERPOS\server
├── backups/           # Automated SQLite database backups
├── config/            # Environment and config loaders
├── logs/              # Server execution logs (if any)
├── middleware/        # Express middlewares (auth.js for JWT & Roles, asyncHandler)
├── routes/            # Express route handlers
│   ├── authRoutes.js      # Login and password management
│   ├── inventoryRoutes.js # Products, Customers, Adjustments
│   ├── posRoutes.js       # Checkout, Returns, Sales stats
│   ├── syncRoutes.js      # Delta Sync for offline clients
│   └── reportRoutes.js    # Financial and inventory reports
├── services/          # External or shared services
│   ├── socketService.js   # WebSocket logic for real-time broadcasts
│   └── idempotencyService.js # Idempotency key tracking
├── utils/             # Helper utilities
├── db.js              # SQLite database initialization, Schema, and Triggers
├── index.js           # Main Express server entry point
├── checkoutLogic.js   # ACID transaction logic for sales
├── checkoutGuards.js  # Validation logic (prevent negative stock)
└── package.json       # Backend dependencies (express, better-sqlite3, socket.io)
```

## B. Desktop Cashier (`D:\SUPERPOS`)

```text
D:\SUPERPOS
├── docs/              # Project documentation and codebase exports
├── e2e/               # Playwright end-to-end tests
├── src/
│   ├── ai/            # AI Agents (SalesAgent, RestockAgent, OCR)
│   ├── api/           # Local HTTP client (client.ts) adding JWT headers
│   ├── components/    # Reusable global UI components
│   ├── core/          # Core modules (auth, db/repository, errors, financial, sync)
│   ├── db/            # Dexie.js setup (database.ts) and Outbox queue (outbox.ts)
│   ├── modules/       # Domain-driven features (Pages/Screens)
│   │   ├── Inventory/ # Product management
│   │   ├── Reports/   # Analytical dashboards
│   │   ├── Sales/     # POS interface
│   │   └── Settings/  # Configuration and UsersTab
│   ├── shared/        # Shared components, types (index.ts), and utilities
│   └── store/         # Zustand global state (useStore.ts)
├── index.html         # Main HTML entry point
├── package.json       # Frontend dependencies (React, Vite, Tailwind, Dexie)
└── vite.config.ts     # Vite configuration (port 5173)
```

## C. Mobile App (`D:\SUPERPOS-MOBILE`)

```text
D:\SUPERPOS-MOBILE
├── android/           # Generated Android native project
├── src/
│   ├── api/           # Mobile API client
│   ├── components/    # Reusable UI (ui folder for generic components)
│   ├── config/        # Mobile specific configurations
│   ├── core/          # Core utilities
│   ├── db/            # Dexie.js setup for Mobile
│   ├── screens/       # Mobile app views (e.g. Scanner, Adjustments)
│   └── store/         # Zustand global state (mirrors desktop logic)
├── capacitor.config.ts # Capacitor config for native bridge
├── package.json       # Mobile dependencies (React, Capacitor, ML Kit)
└── vite.config.ts     # Vite configuration (port 5174)
```

```

## File: PROJECT_REFERENCE/03_BACKEND_API.md

```markdown
# Backend API Reference

## Authentication (`routes/authRoutes.js`)

| Method | Path                        | Auth | Idempotent | Description                                              |
| ------ | --------------------------- | ---- | ---------- | -------------------------------------------------------- |
| `POST` | `/api/auth/login`           | No   | No         | Returns JWT and role based on `username` and `password`. |
| `GET`  | `/api/auth/me`              | Yes  | No         | Returns current user info from the JWT token.            |
| `POST` | `/api/auth/change-password` | Yes  | No         | Changes the user's password.                             |

## POS & Sales (`routes/posRoutes.js`)

| Method | Path               | Auth | Idempotent | Description                                                                                                                                                                                                                   |
| ------ | ------------------ | ---- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST` | `/api/checkout`    | Yes  | **Yes**    | **ACID Transaction.** Submits a cart. Validates stock, updates `products`, creates a `document`, creates multiple `ledger` and `stock_ledger` entries. Resolves temporary customer IDs. Returns `idMap` and broadcasts delta. |
| `POST` | `/api/returns`     | Yes  | **Yes**    | **ACID Transaction.** Processes sales returns. Reverses ledger entries (Sales/COGS/AR), updates `products`, and creates a return `document`.                                                                                  |
| `GET`  | `/api/sales/today` | No   | No         | Returns total sales amount and count for the current day from `stock_ledger`.                                                                                                                                                 |

## Inventory & Customers (`routes/inventoryRoutes.js`)

| Method   | Path                         | Auth        | Idempotent | Description                                                                                                                                                                           |
| -------- | ---------------------------- | ----------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/products`              | Yes         | No         | Fetch all products.                                                                                                                                                                   |
| `POST`   | `/api/products`              | Yes (Admin) | **Yes**    | Create a new product. Maps temporary IDs. Broadcasts delta.                                                                                                                           |
| `PUT`    | `/api/products/:id`          | Yes (Admin) | No         | Update a product.                                                                                                                                                                     |
| `DELETE` | `/api/products/:id`          | Yes (Admin) | No         | Delete a product.                                                                                                                                                                     |
| `POST`   | `/api/inventory/adjust`      | Yes (Admin) | **Yes**    | **ACID Transaction.** Records a physical count adjustment. Updates `products.shopStock`, logs to `inventory_adjustments`, and makes financial entries to `ledger` and `stock_ledger`. |
| `POST`   | `/api/inventory/reconcile`   | Yes (Admin) | No         | Bulk inventory reconciliation.                                                                                                                                                        |
| `POST`   | `/api/inventory/pack-unpack` | Yes (Admin) | No         | Transfer stock between warehouse and shop.                                                                                                                                            |
| `GET`    | `/api/inventory/low-stock`   | Yes         | No         | Returns products where total stock < `minStock`.                                                                                                                                      |
| `GET`    | `/api/customers`             | Yes         | No         | Fetch all customers with their debts.                                                                                                                                                 |
| `POST`   | `/api/customers`             | Yes         | **Yes**    | Create a new customer.                                                                                                                                                                |
| `POST`   | `/api/customers/:id/payment` | Yes         | **Yes**    | **ACID Transaction.** Registers a debt payment for a customer.                                                                                                                        |
| `GET`    | `/api/customers/:id/ledger`  | Yes         | No         | Fetches a detailed statement (ledger entries) for a specific customer.                                                                                                                |
| `POST`   | `/api/purchase`              | Yes (Admin) | **Yes**    | **ACID Transaction.** Records an incoming purchase/supply. Updates costs via WAC, creates `documents`, and updates `ledger` (Inventory/AP).                                           |

## Ledger & Documents

| Method | Path                    | Auth        | Idempotent | Description                                      |
| ------ | ----------------------- | ----------- | ---------- | ------------------------------------------------ |
| `GET`  | `/api/ledger`           | Yes (Admin) | No         | Fetch the general financial ledger (latest 200). |
| `GET`  | `/api/documents`        | Yes         | No         | Fetch ERP documents (sales, returns, purchases). |
| `GET`  | `/api/inventory/ledger` | Yes (Admin) | No         | Fetch the `stock_ledger` (qty movements).        |

## Sync (`routes/syncRoutes.js`)

| Method | Path                         | Auth | Idempotent | Description                                                  |
| ------ | ---------------------------- | ---- | ---------- | ------------------------------------------------------------ |
| `GET`  | `/api/sync/products?since=X` | Yes  | No         | Fetch products modified after `since`. Returns `serverTime`. |

## Reporting (`routes/reportRoutes.js`)

| Method | Path                        | Auth        | Idempotent | Description                              |
| ------ | --------------------------- | ----------- | ---------- | ---------------------------------------- |
| `GET`  | `/api/reports/summary`      | Yes (Admin) | No         | Financial summary (sales, COGS, profit). |
| `GET`  | `/api/reports/valuation`    | Yes (Admin) | No         | Total value of current inventory.        |
| `GET`  | `/api/reports/movements`    | Yes (Admin) | No         | Stock movement history.                  |
| `GET`  | `/api/reports/top-products` | Yes (Admin) | No         | Best selling products.                   |

> **Note on Authentication:** All routes under `/api/*` are globally protected by `authMiddleware` in `index.js`. Role-based access control (RBAC) is applied specifically per route using `requireRole('admin', 'manager')`.

```

## File: PROJECT_REFERENCE/04_DATABASE_SCHEMA.md

```markdown
# Database Schema (SQLite)

The backend uses `better-sqlite3` in WAL (Write-Ahead Logging) mode.

## 1. Core Tables

### `products`

The master record for items.

- `id` (INTEGER PK AUTOINCREMENT)
- `barcode`, `wholesaleBarcode` (TEXT)
- `name` (TEXT)
- `shopStock`, `warehouseStock` (INTEGER DEFAULT 0)
- `buyPrice`, `sellPrice`, `wholesalePrice`, `creditPrice` (REAL)
- `expiryBatches`, `salesHistory`, `metadata` (TEXT/JSON)
- `updated_at` (TEXT) — managed by SQLite Triggers.
- `idempotencyKey` (TEXT)

### `customers`

Tracks client data and debt balances.

- `id` (INTEGER PK AUTOINCREMENT)
- `name`, `phone`, `address` (TEXT)
- `creditLimit`, `currentDebt`, `creditBalance`, `lifetimeValue` (REAL)
- `blacklist` (INTEGER BOOLEAN)

### `app_users`

System authentication and roles.

- `id` (INTEGER PK AUTOINCREMENT)
- `username` (TEXT UNIQUE NOT NULL)
- `password_hash` (TEXT NOT NULL) — bcrypt hashes.
- `role` (TEXT NOT NULL DEFAULT 'cashier')
- `must_change_password` (INTEGER DEFAULT 0)

## 2. Transactional & Accounting Tables

### `documents`

Stores immutable snapshots of business events (Sales, Returns, Purchases).

- `id` (TEXT PK) — UUID format (e.g., `DOC-SAL-...`)
- `type` (TEXT) — 'sale', 'return', 'purchase', 'payment'.
- `date` (TEXT)
- `amount` (REAL)
- `details` (TEXT/JSON) — Full cart arrays or return item arrays.
- `metadata` (TEXT/JSON) — E.g., `{ customerId: 4 }`.

### `ledger`

The general financial ledger (Double-entry accounting format).

- `id` (TEXT PK)
- `date` (TEXT)
- `account` (TEXT) — E.g., 'Cash', 'AccountsReceivable', 'SalesRevenue', 'COGS', 'Inventory'.
- `debit`, `credit` (REAL DEFAULT 0)
- `description` (TEXT)
- `documentRef` (TEXT) — Links back to `documents.id`.

### `stock_ledger`

Detailed inventory movement log (FIFO/WAC tracking).

- `id` (INTEGER PK AUTOINCREMENT)
- `product_id` (INTEGER NOT NULL, FK to products)
- `location` (TEXT) — 'shop' or 'warehouse'.
- `qty_change` (REAL NOT NULL) — Negative for sales, positive for purchases/returns.
- `valuation_rate` (REAL NOT NULL) — The `buyPrice` at the time of movement.
- `voucher_type` (TEXT) — Source type.
- `voucher_ref` (TEXT) — Links to `documents.id`.

### `inventory_adjustments`

Records physical inventory counts and shrinkages.

- `id` (INTEGER PK AUTOINCREMENT)
- `productId` (INTEGER NOT NULL)
- `oldShop`, `oldWarehouse`, `countedShop`, `countedWarehouse`, `diffShop`, `diffWarehouse` (INTEGER)
- `valueDiff` (REAL) — Financial value of the shrinkage/gain.
- `idempotencyKey` (TEXT UNIQUE)
- `sessionId` (TEXT)

## 3. System Tables

### `idempotency_keys` / `processed_ops`

Ensures that network retries don't duplicate transactions.

- `idempotency_keys`: `key` (PK), `document_id`
- `processed_ops`: `op_id` (PK), `result_payload` (Caches full HTTP response for exact playback).

## Triggers

- `products_set_updated_at`: `AFTER UPDATE ON products` updates `updated_at = datetime('now')`.
- `products_set_updated_at_insert`: `AFTER INSERT ON products` sets `updated_at`.

## Migration Strategy

Migrations are handled dynamically on boot inside `db.js` using `PRAGMA table_info` checks. Example:

```javascript
const cols = db
  .prepare(`PRAGMA table_info(app_users)`)
  .all()
  .map(c => c.name);
if (!cols.includes('must_change_password')) {
  db.exec(`ALTER TABLE app_users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0`);
}
```

```

## File: PROJECT_REFERENCE/05_FRONTEND_DESKTOP.md

```markdown
# Frontend Desktop Reference

## Overview

The Desktop application (`D:\SUPERPOS`) is a robust Point-of-Sale (POS) and management dashboard. It uses React 19 and Vite, wrapped in Electron or run as a standalone PWA on a local network.

## Key Technologies

- **UI Framework:** React 19, TailwindCSS v4, Framer Motion for micro-animations.
- **State Management:** Zustand (`store/useStore.ts`)
- **Offline Storage:** Dexie.js (IndexedDB wrapper)
- **Routing:** React Router DOM (typically `HashRouter` for Electron support).

## Domain Modules (`src/modules/`)

The application is structured into strictly isolated feature domains:

- **`Sales/`**: The core POS checkout interface, barcode scanning, cart logic.
- **`Returns/`**: Processing sales returns, linking to original `DOC-SAL-*` IDs.
- **`Inventory/`**: Product management, adjustments, barcode generation.
- **`Purchases/`**: Supplier invoices, purchase orders, OCR ingestion.
- **`Reports/`**: Data visualization (Charts, data tables) using `Recharts`.
- **`Settings/`**: Configuration, users management, DB backup/restore.
- **`Treasury/`**, **`Expenses/`**, **`Assets/`**, **`Loans/`**: Financial modules tracking ledger entries.

## State Management (`useStore.ts`)

The Zustand store acts as the memory layer, preventing UI blocks during slow local DB reads.

- **Hydration:** `loadData()` reads all collections from Dexie into Zustand arrays on startup.
- **Delta Updates:** `updateProductsDelta(changedProducts)` merges changes emitted by WebSockets into both Zustand and Dexie.
- **Optimistic Methods:** `upsertProduct`, `setLedger`, `setDocuments` immediately update Zustand to keep the UI instant, then persist to Dexie.

## API & Sync Layer (`src/api/` & `src/core/`)

- **`client.ts`**: Axios/Fetch wrapper that reads the local JWT token and automatically appends the `Authorization: Bearer <token>` header to all outgoing requests.
- **`outbox.ts`**: Enqueues offline mutations. Automatically retries requests with an `idempotencyKey` when the network reconnects.

## Reusable Components (`src/components/` & `src/shared/components/`)

- **`ReportFilterBar`**: Reusable date and category filter for all report views.
- **`FactoryResetModal`**: High-security modal requiring "DELETE" confirmation to clear Dexie and reset the client state.
- **`DiagnosticsScreen`**: Internal UI to view Sync status, Outbox queue length, and WebSocket connection state.

```

## File: PROJECT_REFERENCE/06_FRONTEND_MOBILE.md

```markdown
# Frontend Mobile Reference

## Overview

The Mobile application (`D:\SUPERPOS-MOBILE`) acts as a companion device to the main POS server. It uses Capacitor to compile the React web app into a native Android APK.

## Key Technologies

- **UI Framework:** React 19, TailwindCSS v4
- **Native Wrapper:** Capacitor v8.4.1
- **Barcode Scanning:** `@capacitor-mlkit/barcode-scanning` (High-performance native camera integration)
- **State Management:** Zustand
- **Storage:** Dexie.js

## Architecture & Security

- **Lock Screen Mechanism:** The app implements a strict security policy for local network devices. When the app goes to the background (`visibilitychange` event), the `useLock` store triggers, enforcing a PIN LockScreen (`src/screens/LockScreen.tsx`) before the app can be used again.
- **Auth Flow:** Uses `useAuth` to store JWT tokens securely.

## Screens (`src/screens/`)

- **`Login`**: Standard username/password login connecting to the backend.
- **`Home`**: Dashboard with quick actions.
- **`Inventory`**: The primary screen utilizing ML Kit. Allows scanning a barcode natively to pull product info, count stock physically, and send an adjustment request.
- **`Reports`**: Mobile-optimized views of daily sales and low stock.
- **`Settings`**: Configure Server IP Address, setup PIN, and sync data.

## Barcode Integration

Instead of relying on web-based WebRTC scanners (which are slow), the app uses native ML Kit bindings. This provides near-instant decoding even in low-light conditions, critical for warehouse stock counting.

## Current State / Gap Analysis

_Note: Currently, the Mobile app is structurally setup (packages, routing, lock screen) but the actual screen logic (Inventory/Reports) is mostly a placeholder waiting to be fully implemented._

```

## File: PROJECT_REFERENCE/07_AI_AGENTS.md

```markdown
# AI Agents & Automation

SuperPOS utilizes Google's Gemini API (`@google/generative-ai`) and local ML solutions to augment operations.

## 1. AI Agents (`D:\SUPERPOS\src\ai\agents\`)

### `SalesAgent.ts`

- **Purpose:** Analyzes daily/weekly sales data and provides actionable insights (e.g., "These products are selling 20% faster than last week").
- **Inputs:** JSON representations of the `stock_ledger` and `documents`.
- **Outputs:** Formatted Markdown reports displayed in the AI chat UI.

### `RestockAgent.ts`

- **Purpose:** Predicts inventory depletion and generates purchase order proposals.
- **Inputs:** `products.shopStock`, `products.minStock`, and recent sales velocity.
- **Outputs:** An array of suggested restock items with quantities, which can be instantly converted into a draft Purchase Order.

### `AssistantAgent.ts`

- **Purpose:** A general-purpose conversational UI for the user. Parses natural language intents (e.g., "Show me today's sales") and triggers application routing or calls other specific agents.

## 2. Document Processing (OCR)

- **Purpose:** Ingests physical paper supplier invoices.
- **Tools:** Uses Google Gemini Pro Vision (or Tesseract locally) to extract rows of products, quantities, and prices from an image.
- **Integration:** Results are passed to `useStore.ts` -> `ingestOcrInvoice()`, which performs WAC (Weighted Average Cost) calculations and queues an idempotent `POST /api/purchase` payload.

## 3. Key Handling

- **Server:** Keys are loaded via `dotenv` in `config/env.js`.
- **Client:** `VITE_GEMINI_API_KEY` can be used for client-side evaluation, but best practice delegates heavy/secure AI prompts to the server.

```

## File: PROJECT_REFERENCE/08_ENV_AND_CONFIG.md

```markdown
# Environment Variables & Configuration

> **CRITICAL:** Real values must never be documented here or committed. Use `<REDACTED>` for keys.

## Backend (`D:\SUPERPOS\server\.env`)

- `PORT` = `3000` (The Express server port)
- `JWT_SECRET` = `<REDACTED>` (Used for signing Auth tokens)
- `GEMINI_API_KEY` = `<REDACTED>` (For server-side AI processing)
- `DATABASE_DIR` = `.` (Path to store the SQLite DB)
- `ADMIN_INITIAL_PASSWORD` = `<REDACTED>` (Default password generated on first boot)

## Desktop Frontend (`D:\SUPERPOS\.env`)

- `VITE_API_URL` = `http://192.168.1.9:3000` (Base URL for all backend requests)
- `VITE_SOCKET_URL` = `ws://192.168.1.9:3000` (Base URL for Socket.io)
- `VITE_GEMINI_API_KEY` = `<REDACTED>` (Optional: client-side fallback key)

## Mobile Frontend (`D:\SUPERPOS-MOBILE\.env`)

- `VITE_API_URL` = `http://192.168.1.9:3000`
- `VITE_SOCKET_URL` = `ws://192.168.1.9:3000`

## Ports Configuration (`package.json`)

The `dev` scripts use Vite's `--strictPort` flag to ensure environments don't accidentally swap ports, which would break CORS policies on the backend:

- **Server:** 3000
- **Desktop:** 5173
- **Mobile:** 5174

```

## File: PROJECT_REFERENCE/09_KNOWN_ISSUES.md

```markdown
# Known Issues & Technical Debt

## 1. Missing Client Sync Loop (Medium Risk)

- **Status:** The backend is fully equipped for Delta Sync (`GET /api/sync/products?since=X`), and the frontend uses WebSockets for real-time `products_delta`.
- **Gap:** If the Desktop app is offline while another device makes changes, and reconnects, it relies on manually calling `loadData()` or the websocket `delta` missing the gap period. A robust polling sync engine running in the background (`setInterval`) comparing `updated_at` timestamps needs to be finalized in `useStore.ts`.

## 2. Mobile Application Incomplete (High Risk)

- **Status:** The Mobile repository is initialized. The Lock Screen and Auth stores exist.
- **Gap:** The core `Inventory` scanner UI using ML Kit is not wired to the `POST /api/inventory/adjust` backend route. The mobile app is structurally sound but functionally empty.

## 3. Server Route Duplication / Orphaned Code

- **Status:** `posRoutes.js` contains a local `broadcastLiveTicker()` function which duplicates logic found in `index.js` or `socketService.js`.
- **Gap:** Minor refactoring needed to unify socket broadcasts entirely into `services/socketService.js` to prevent memory leaks or double-firing events.

## 4. Reports API Not Consumed

- **Status:** Backend `reportRoutes.js` implements 5 endpoints (`/summary`, `/valuation`, `/low-stock`, `/movements`, `/top-products`).
- **Gap:** The Desktop `Reports` module currently calculates these metrics locally from Zustand state instead of relying on the server endpoints. This is fine for offline mode, but for massive datasets, the server endpoints should be used to avoid memory bloat.

```

## File: PROJECT_REFERENCE/10_GLOSSARY.md

```markdown
# Glossary

| Term                            | Definition                                                                                                                                                                                                                           |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **ACID**                        | Atomicity, Consistency, Isolation, Durability. Ensures database transactions either complete fully or roll back completely (used in `checkoutLogic.js`).                                                                             |
| **Delta Sync**                  | Fetching only the data that changed since the last sync timestamp (`updated_at`), rather than downloading the entire database.                                                                                                       |
| **Dexie.js**                    | A wrapper library for IndexedDB, used as the local offline database in the browser/Electron for caching data.                                                                                                                        |
| **IdempotencyKey**              | A unique UUID attached to mutation requests (like sales or adjustments). The server checks this key against the `idempotency_keys` table to ensure the transaction is processed exactly once, even if the network fails and retries. |
| **Ledger (Double-Entry)**       | The `ledger` table records every financial event with balancing Debits and Credits (e.g., Debit Cash, Credit SalesRevenue).                                                                                                          |
| **Outbox Pattern**              | An offline-first design pattern where actions are saved locally into a queue ("Outbox") and continuously attempted to be synced with the server in the background.                                                                   |
| **WAC (Weighted Average Cost)** | An inventory valuation method. When new stock arrives at a different price, the `buyPrice` of the product is recalculated as a weighted average of old and new stock costs.                                                          |
| **Zustand**                     | A fast, small state management library used in React to hold the in-memory cache of the UI.                                                                                                                                          |

```

## File: PROJECT_REFERENCE/11_DECISIONS.md

```markdown
# 11 — Decision log (ADR)

This file is the source of truth for **decisions**. `STATE.json` is the source of truth for
**measured machine facts**. Nothing else outranks these two.

Rules for this file:

- Append-only. Never rewrite or delete a past decision; supersede it with a new one.
- One decision per section, newest at the bottom.
- Every entry carries: ID, date, status, who accepted it, context, decision, consequences.
- An order of work may only change through an entry here, written **before** the change.

---

## ADR-RESET-01 — Retire the Notion registers; one order, in one place

- Date: 2026-07-30
- Status: **Accepted**
- Accepted by: owner (BEL AMINE), 2026-07-30 10:42 +01:00
- Supersedes: `ADR-W1G-FIRST`
- Closes: `ADR-RESET-01`, `REGISTER-ACCESS-01` (both tracked in `STATE.json`)

### Context (measured, not asserted)

1. The Notion registers that were declared the decision source of truth cannot be read by
   the agent. Measured three times on 2026-07-30, at 09:55, 10:17 and 10:38. Each attempt
   returned an insufficient-permissions error. The owner granted access verbally twice; the
   grant is a Notion sharing action and did not take effect.
2. This is not new. The page `W-MERGE-CLOSE-02` records that on 2026-07-27 the same refusal
   occurred and that the rows of that night were written as page prose instead of as
   register rows. The failure is three days old and was worked around, never fixed.
3. The registers are duplicated. Measured distinct collection identifiers behind titles that
   look like a single register:
   - waves: `5b1b8edd-7709-832a-a3aa-87923576e36b`
   - risks: `401b8edd-7709-82ca-9853-07eaf4ed9b1e` and `6b7b8edd-7709-83d8-808a-07214eedd8fe`
   - decisions: `657b8edd-7709-826e-829c-877795be8dd3` and `1e6b8edd-7709-8256-a1e2-07cf6ea05535`
   - closures: `8adb8edd-7709-83a8-9649-079d93d4a35d`
     Debts and measurements likewise appear under more than one page. A register that exists
     twice is not a register; it is two answers to the same question.
4. The measurable damage: items that lived only in those registers fell out of the working
   order without anyone deciding to drop them — `W-SEC-01` (a high-severity dependency
   upgrade), the zero-byte backup risk, the schema baseline work, `U1`, `U2`, `W3-SEED`.
   Over three days the order moved from `ADR-W1G-FIRST` to a money-and-truth track with no
   superseding decision written anywhere. That is the defect this entry repairs.

### Decision

1. The Notion registers **cease to be authoritative**, effective immediately. No decision,
   risk, debt or wave state may be cited from them.
2. Decisions live in this file. Measured machine facts live in `PROJECT_REFERENCE/STATE.json`.
   Open work items live in `STATE.json.blockers`.
3. The Notion Command Center remains as a **human-readable mirror**. It is written from
   GitHub, never read as truth. Where it disagrees with this repository, the repository wins.
4. The registers are **frozen, not deleted**. They stay in place as historical archive. Only
   the owner can read them; if a row still matters it must be copied here by hand.
5. Precedence is unchanged and remains: `[REMOTE@sha]` > `[LOCAL-RAW]` > `[NOTION-DECISION]`,
   with `[AGENT-CLAIM]` carrying no weight and `[UNMEASURED]` always declared as such.

### Binding order of work (supersedes the order in ADR-W1G-FIRST)

1. Merge the AGENTS.md correction (PR 36) — removes four false claims from the file agents read first.
2. This decision (PR 37).
3. Decide `D1-DINAR-DECIMALS-01` — how many decimal places the dinar uses. Hard prerequisite;
   nothing in the money track may start before it.
4. `PR-B` — carry integer cents through treasury, loans, assets, expenses and the ledger.
   Closes `TREASURY-NO-CENTS-01`, `MONEY-FLOAT-EQ-01`, `LOAN-PAYMENT-DOUBLE-01`.
5. `POS-JSON-PARSE-01` — guard the unguarded parse at `posRoutes.js:421`. Cheap, and there is
   live runtime evidence of it firing.
6. `W-SEC-01` — fast-uri to 3.1.4 (CVE-2026-16221, high).
7. `BACKUP-ZERO-BYTE-01` — prove a restore actually works before any schema work touches data.
8. `SCHEMA-DRIFT-01` — a committed baseline plus a migration runner, so the live database
   shape becomes reproducible from the repository.
9. `CI-TEETH-01` — e2e in CI, a real server test script, a coverage ratchet. Needs a separate
   order and the withheld `workflows` token scope.
10. Cleanup — prune the three merged-but-undeleted branches, trim `docs/CODE_AUDIT.md`.

An item may be reordered only by a new entry in this file.

### Recovered inventory (partial — read this before assuming nothing was lost)

The registers could not be opened, so their contents were recovered indirectly through the
workspace search index. Search returns fragments, not rows. The following items are confirmed
to have existed in the registers:

- Waves: `W1-G — بوابة واحدة صادقة`, plus an unfilled template row.
- Risks: `RISK-BACKUP-ZERO-BYTE`, `RISK-CI-NODE-MISMATCH-AND-RED-GATES-ON-PR32`,
  `TEST-BASELINE-P1-001`, `RISK-DIRECT-PUSH-HISTORY`, plus an unfilled template row.
- Decisions: `ADR-W1G-FIRST`, `ADR-DATA-DISPOSABLE`, `ADR-BASELINE-CUTOVER-SPLIT`,
  and `ADR-W3A0-GREENFIELD-SCHEMA` (referenced by another row, never read directly).
- Closures: `W0-RESTORE-TRUTH-GATE-01`, `W1-A-BACKEND-LINT-ZERO-01`,
  `W2-A-AUTH-TEST-BYPASS-01`.
- Debts: `DEBT-TOKEN-OVERSCOPED`, `DEBT-CI-RUN-UNPROVEN`, `DEBT-REGISTERS-UNREACHABLE`
  (named on an audit page, not read from the register itself).

The substantive open items above are already carried in `STATE.json.blockers`.

### Declared loss

Any register row that the search index did not surface is **not** in this file and is **not**
in `STATE.json`. This is stated plainly rather than hidden: retiring a register the agent
cannot read cannot be a lossless migration. The registers remain frozen and readable by the
owner, so the loss is recoverable by hand — but it is real until someone does that.

### Consequences

- One order, in one place, versioned, diffable, and readable by both the owner and any agent.
- A decision can no longer change silently: changing it requires a commit and a merge.
- Cost: the convenience of Notion database views, filters and rollups is gone. Losing views
  that nobody could open is not a loss.
- Risk accepted: this file can rot exactly as `AGENTS.md` did. The guard is rule 9 in
  `AGENTS.md` — an order change with no entry here is governance debt and must be filed as a
  blocker.

---

## ADR-D1-DINAR-DECIMALS-01 — Whole dinars at the boundary, minor units in storage

- Date: 2026-07-30
- Status: **Accepted**
- Accepted by: owner (BEL AMINE), 2026-07-30 12:34 +01:00. The owner delegated the choice to
  the agent's recommendation; the recommendation and its evidence are recorded below so the
  delegation is auditable.
- Resolves: `D1-DINAR-DECIMALS-01` (step 3 of the binding order in `ADR-RESET-01`)
- Unblocks: `PR-B` (step 4)

### Context (measured on main @ 0ed3f87f)

1. `server/money.js` defines `const MINOR = 100`. All arithmetic helpers (`toCents`,
   `fromCents`, `addCents`, `subCents`, `mulCents`, `roundHalfAwayFromZero`) are built on
   that constant, and the file header requires it to stay logically identical to its twin
   `src/core/financial/money.ts`.
2. `formatMoney(cents, lang)` prints through `Intl.NumberFormat` with
   `minimumFractionDigits: 2` and `maximumFractionDigits: 2`, in `ar-DZ` or `fr-DZ`, with the
   symbol `د.ج` or `DZD`. Two decimal places are therefore user-visible today.
3. `normalizeSalePriceDinars` is `Math.ceil(num / 5) * 5`. Sale prices are already snapped
   upward to the nearest 5 dinars, so on the selling side the sub-dinar range is unused by
   business rule, not by accident.
4. `docs/money-cents-migration-audit.md` declares migration stages M1 through M6 complete
   under "Option A (Legacy REAL Deprecated)": nullable INTEGER `*Cents` columns added beside
   the existing REAL columns, an idempotent backfill, SQLite triggers mirroring every REAL
   write into its cents column, and cents-preferred reads in `posRoutes`, `inventoryRoutes`,
   `reportRoutes` and `statsService`. The live database measurement agrees on shape: 34
   triggers present, 7 tables still carrying REAL money columns.
5. Two earlier claims are therefore both wrong as written, and are corrected here. The old
   `AGENTS.md` line "Money is stored in CENTS" was incomplete, and the PR 36 wording that
   treasury and friends "still hold raw decimals" was also incomplete. The measured state is
   a deliberate hybrid: integer cents in the core, REAL columns retained and trigger-mirrored,
   decimal floats at the HTTP boundary, and treasury write paths still on the legacy side.

### Decision

1. **Storage and computation keep `MINOR = 100`.** No storage migration, no column rewrite,
   no trigger rewrite. Every existing `*Cents` column, the backfill and the mirroring triggers
   stay exactly as they are.
2. **The dinar has no centimes at the boundary.** Every money value entering the system —
   HTTP request body, form field, import — must resolve to a whole number of dinars. The
   validation rule is exact and cheap: after `toCents`, reject when `cents % 100 !== 0`, with
   a 400 and a named error code. Silent rounding of user input is forbidden.
3. **Sale prices keep the stricter rule.** `normalizeSalePriceDinars` stays: upward to the
   nearest 5 dinars, and still required to exceed `buyPrice`. Rule 2 is the floor, this is the
   ceiling on top of it.
4. **Internal remainders round once, at the point of storage.** Percentage discounts, splits
   and proration may compute in minor units, but any value that becomes a stored amount is
   rounded to a whole dinar with `roundHalfAwayFromZero` at that boundary and nowhere else.
5. **Display drops to zero fraction digits.** `formatMoney` moves to
   `minimumFractionDigits: 0` and `maximumFractionDigits: 0`, in `server/money.js` and its
   twin `src/core/financial/money.ts`, in the same commit. A price shown as `1 250,00 د.ج`
   becomes `1 250 د.ج`. This is a visible change to every screen and receipt and is stated
   here rather than discovered later.

### Alternative rejected

Integer dinars (`MINOR = 1`) was rejected. It would require dividing every `*Cents` column by
100, rewriting all mirroring triggers, changing the meaning of every JSON cents key already in
flight (`priceCents`, `costCents`, `lineRefundCents`, `lineCogsCents`), and re-testing the
whole money path — a large breaking migration whose only gain is deleting two zeroes that the
user never sees once rule 5 is applied. The functional outcome of rules 2 to 5 is identical,
at a fraction of the risk.

### Consequences

- `PR-B` is unblocked and stays a code change, not a data migration.
- New blocker to file: `MONEY-STRAY-CENTIMES-01`. Rows written before this decision may hold
  non-whole dinar amounts. The count is `[UNMEASURED]`; it must be measured with a read-only
  query before rule 2 is enforced, because enforcement without a cleanup plan would make such
  rows uneditable.
- The two money files must change together in one commit, or they drift and the header
  contract in `money.js` becomes false.
- Anyone later needing sub-dinar precision must supersede this entry; the storage layer can
  already carry it, so that reversal is cheap by construction.

---

## ADR-RETURNS-SPLIT-REMAINDER-01 — Refunds split in whole dinars, largest remainder first

- Date: 2026-07-30
- Status: **Accepted**
- Accepted by: owner (BEL AMINE), 2026-07-30 20:27 +01:00. The owner delegated the choice to
  the agent and granted the authority to write this entry. The reasoning and every measured
  fact behind the delegation are recorded below so the delegation is auditable.
- Extends: `ADR-D1-DINAR-DECIMALS-01` rule 4 ("internal remainders round once") to the
  partial-return path, which that entry did not name.
- Resolves: `RETURNS-SPLIT-REMAINDER-01`, `REFUND-FRACTION-CONTRACT-01`
- Unblocks: `PR-D`
- Required by: `AGENTS.md` rule 9. `PR-D` changes assertions in a currently green test, so the
  decision must exist before the code, not alongside it.

### Context (measured on main @ f3f953fe)

1. The sale path no longer emits centimes. `settleTotalCents` settles any fractional payable
   total to the nearest 5 DA and the signed adjustment is allocated back across the lines, so
   `effectiveLineTotalCents` sums exactly to the amount the till actually took. Measured green
   on `main`: `Test Files 72 passed (72)`, `Tests 310 passed | 1 skipped (311)`,
   `TSC_ERRORS=39 BASELINE=39`, `VERIFY_CI_EXIT=0`.
2. The return path was deliberately left untouched by that change and still divides:

   ```js
   const refundedBeforeCents = Math.round((paidLineTotalCents * priorReturnedQty) / originalQty);
   refundedAfterCents = Math.round((paidLineTotalCents * cumulativeQty) / originalQty);
   let lineRefundCents = refundedAfterCents - refundedBeforeCents;
   ```

   `Math.round` on a cent quantity produces whole cents, not whole dinars. Returning one of
   three units bought for 59 DA therefore yields `1967` cents — 19.67 DA. That is an amount no
   cashier can hand over, and it is generated by the server, not typed by a human, so the 400
   rejection introduced by `MONEY-REJECT-CENTIMES-01` cannot catch it.

3. The current contract is asserted, not accidental. `server/__tests__/posRoutesRefundM4.test.js`
   pins it with six assertions across three cases: `1967`, `1966` (test 2), `833`, `834`
   (test 5) and `3333` (test 12). Those numbers encode the defect as the expected behaviour,
   which is why the defect cannot be fixed without an entry in this file.
4. The invariant those tests protect is genuine and must survive: across many partial returns
   the refunded total must equal the amount collected exactly, with no drift and no leak. The
   division exists to guarantee that. Replacing it requires an allocator with the same
   guarantee, not a naive rounding of each line.
5. `server/discountAllocation.js` already implements exactly such an allocator —
   `allocateDiscountCents`, largest remainder, ties to the larger subtotal, sum exact by
   construction. It refuses negative inputs, so the magnitude is allocated and the sign
   re-applied, the same technique already used and tested in `allocateAdjustmentCents`.

### Decision

1. **A refund paid to a customer is always a whole number of dinars.** No refund line and no
   refund total may carry centimes. This is the return-side mirror of
   `ADR-D1-DINAR-DECIMALS-01` rule 2.
2. **The split uses largest remainder, and the extra dinar goes to the earliest line.** Where
   an exact division is impossible, the whole-dinar shares that sum to the total are computed
   by largest remainder; ties are broken in favour of the line that appears first in the
   document. Worked example, already agreed under `D2-SPLIT-REMAINDER-01`: 59 DA over three
   units becomes `20 / 20 / 19`, never `19.67 / 19.67 / 19.66`.
3. **The last return of a line settles the balance exactly.** When the cumulative returned
   quantity reaches the original quantity, the final refund is whatever remains of the amount
   actually collected for that line. This makes the zero-drift invariant a property of the
   algorithm rather than a hope, and it is the rule that keeps rounding from accumulating.
4. **A refund can never exceed what was collected.** The existing clamp stays. The reference
   amount is `effectiveLineTotalCents` — the settled figure the till took — never the
   pre-settlement subtotal.
5. **COGS is not settled.** `totalCogsRefunded` and every internal cost figure keep exact cent
   precision. COGS is an accounting cost, not money handed across a counter, and rounding it
   would corrupt margin reporting to buy nothing. The `3333` assertion in test 12 therefore
   stays as it is; only the customer-facing figures move.
6. **The six pinned assertions are declared wrong and will be changed by `PR-D`.** They are
   changed because they encode an unpayable amount, and each new value must be justified in
   the pull request body by the rule above, not merely made to pass. The invariant assertions
   around them — zero drift, four ledger rows, idempotency — must not be weakened, and no test
   may be deleted or skipped.

### Alternative rejected

Settling the refund to the nearest 5 DA, as the sale path does, was rejected. A sale total is
a price the shop announces and may round; a refund is the return of money already collected.
Rounding a refund up would hand out cash the till never received, and rounding it down would
keep money that belongs to the customer. Whole dinars are the smallest unit that is actually
payable, so that is where the return path stops. This asymmetry between the two paths is
deliberate and is recorded here so it is not later mistaken for an inconsistency.

### Consequences

- `PR-D` is unblocked and is a code change plus a justified test change, in one branch, one
  concern, per `AGENTS.md` rule 5.
- A regression test proving idempotency across repeated partial returns is mandatory, per the
  standing rule in `AGENTS.md`. The existing ten-partial-return drift test is the natural
  place to extend.
- Refund amounts visible in history for documents created before `PR-D` keep their old cent
  values. No data migration is ordered here; the count of affected rows is `[UNMEASURED]` and
  must be measured read-only before anyone proposes one.
- The ledger still stores dinars while the balance guard is cent-shaped (`LEDGER-UNIT-MIX-01`).
  `PR-D` must not silently widen into that repair; unifying the ledger on integer cents stays
  a separate wave and needs its own entry here.

## ADR-POS-V2-AND-RATCHET-TIGHTEN-01

**Date:** 2026-09-11
**Decision:** Tighten the Ratchet Baseline and Re-architect POS UI (V2)
**Context:**

1. PR #124 and PR #123 successfully added comprehensive Shift backend features, FEFO batch systems, and mobile health endpoints. The test count naturally increased by 7 tests and 3 test files (to 668 tests and 126 test files).
2. The CI gate (scripts/typecheck-ratchet.mjs) failed strictly on the symmetric fail-closed rule (RATCHET_TIGHTEN_REQUIRED), demonstrating the gate successfully prevents silent improvements from being lost.
3. The current POS UI design was identified as needing an enterprise-grade UX/UI upgrade to match world-class SaaS solutions. The layout must switch to a right-aligned cart (RTL flipped), with large touch-friendly buttons, embedded Numpad, and prominent Shift integration.

**Decision:**

1. Update quality-baseline.json to lock in the new standard: 126 testFiles and 668 tests.
2. Advance STATE.json to reflect user_version = 16.
3. Adopt the POS V2 redesign concept (Sprint 1: Shift Bar, Flipped Layout, Big Payment Buttons) and execute it safely as the immediate next phase.

## ADR-POS-V2-PHASE-3-4-01 - Idempotency and POS Cart V2

**Date:** 2026-09-17
**Decision:** Implement strict Idempotency (Phase 4) and POS V2 Cart (Phase 3)
**Context:**

1. The POS required a layout flip and UI/UX modernization (Phase 3) including a unified cashier shift bar, larger cart layout, and removal of old layout components.
2. Network retries during checkout and refunds posed a risk of double-billing and duplicate inventory deductions, which violates our strict financial invariants.

**Decision:**

1. Adopt the layout flip and unified cashier bar from PR #138.
2. Implement Phase 4 Idempotency by introducing a unique `idempotencyKey` column to the `documents` table via migration `0018_idempotency.sql`.
3. Add `idempotencyKey` checks to `posService.createSale` and `refundRoutes.js` using a `SELECT id FROM documents WHERE idempotencyKey = ?` mechanism.
4. Front-end hooks (`useCheckoutSubmit.ts`) securely generate and append `crypto.randomUUID()` on checkout attempts.
5. The quality ratchet was successfully maintained and tests passed exactly as required (721 tests passed).

```

## File: PROJECT_REFERENCE/AI_CONTEXT.md

```markdown
# AI_CONTEXT.md (Auto-maintained)

## Last Updated: 2026-09-11 (Status: Retool Multi-Agent Architecture Documented)

## 📌 Active Decisions & Status:

- **Integer Cents Migration 100%**: All financial paths (Sales, Treasury, Loans, Assets, Expenses, Ledger) use integer cents (`server/money.js`). `TREASURY-NO-CENTS-01` closed.
- **Master Blueprint v1.0**: Established in `PROJECT_REFERENCE/BLUEPRINT.md` as constitutional architecture.
- **Shifts & Z-Report Ready**: Migrations `0015_shifts.sql`, `shiftRoutes.js`, and cash reconciliation implemented on backend.
- **FEFO Batch Tracking**: Migration `0016_batches.sql` and `fefoService.js` active for expiry tracking.
- **Mobile Inventory App**: React Native Expo app with offline SQLite, barcode scanner, and Hub-and-Spoke Outbox (`0013`, `0014`).
- **POS V2 Sprint 1 Complete**: RTL layout flipped (Cart on right, Products on left), 4 big touch-friendly payment buttons (Cash, Card, Split, Credit), larger cart cards, and e2e tests green.
- **Testing & Quality Gate**: 126 test files, 668 tests passing 100%, 0 tsc errors enforced via Vitest CI Ratchet.

## 🚀 Active Roadmap:

1. **POS V2 Sprint 2**: Soft UI redesign for `ProductGrid.tsx` (smooth shadows, modern typography, card hover states). — NEXT IMMEDIATE TASK.
2. **POS V2 Sprint 3**: Connect `ShiftStatusBar` to live `shiftRoutes.js` API + build `CloseShiftModal` / Z-Report printing view.
3. **Hardware Integration**: ESC/POS thermal printing & cash drawer trigger direct hardening.

## 🤖 Retool Multi-Agent Workflow Architecture:

- **Workflow URL**: `https://amineclickdz.retool.com/workflows/7fea5677-0619-438c-a187-3fc02278374f`
- **Architect Agent**: Claude Sonnet (reads Retool Vectors, proposes Surgical Patches only — never full file rewrites).
- **Auditor Agent**: OpenAI GPT (strict financial invariants enforcement: `MONEY-FLOAT-EQ-01`, `TREASURY-NO-CENTS-01`).
- **Self-Healing Loop**: `Sanitize_JSON` → `check_approval` → optional `architect_ai_v2` rebuttal → `auditor_ai_v2` arbitration.
- **Vectors Source**: `Retool_Vectors/01_Frontend.md`, `02_Backend.md`, `03_Database.md`, `04_Rules_and_Docs.md` (regenerated via `node scripts/sync-vectors.mjs`).
- **Planned Upgrades**: Surgical Patches schema, Live Git Context Injection in startTrigger, Right-of-Rebuttal logic, GitHub task saving (replace `query1` block), Escalation Webhook (Telegram/WhatsApp) on `FAILED_AUDIT`.

## 🗄️ Archived Milestones:

- 2026-09-08: Integer Cents migration completed (PR #117).
- 2026-09-09: Master Blueprint v1.0 landed (PR #118).
- 2026-09-10: Mobile App Phase 1-4 completed (PRs #121, #122, #123).
- 2026-09-11: Shifts (0015) & FEFO (0016) landed (PR #124); Ratchet tightened to 126 files / 668 tests (PR #126); POS V2 Sprint 1 landed (PR #127); Retool Vectors synchronized (PR #128); Retool Multi-Agent architecture documented & Golden Upgrades advisory issued.

```

## File: PROJECT_REFERENCE/BLUEPRINT.md

```markdown
# 📘 الوثيقة المرجعية الكبرى لمشروع SuperPOS

## Master Audit & Architectural Blueprint — v1.0

**إعداد واعتماد مشترك: كبير المهندسين (Architect_Agent) والمدقق العام (Auditor_Agent)**
**تاريخ التوثيق:** 2026-09-09 | **Commit الأساس:** `1551473` | **حالة البوابة:** 655 اختباراً / 120 ملفاً / 0 أخطاء TS

---

## 0. المنهجية وحوكمة المشروع (Governance & Methodology)

وفقاً لدستور المشروع الموثق في `AGENTS.md` وقرارات الحوكمة الصارمة:

- **مصدر الحقيقة الوحيد (Single Source of Truth):** هو `PROJECT_REFERENCE/STATE.json` وقيم الاختبارات المقاسة من المخرجات الفعلية (`[LOCAL-RAW]` و `[REMOTE@sha]`).
- **قاعدة الأرقام الصارمة:** لا يتم تخمين أي رقم، بل يُقاس من مخرجات الأوامر مباشرة.
- **استمرارية الوثيقة:** تُحفظ هذه الوثيقة كدستور مرجعي حي في `PROJECT_REFERENCE/BLUEPRINT.md` ويُرجع إليها في كل دورة عمل.

---

## 1. لقطة الحالة الراهنة المقاسة (Current State Snapshot)

| البند                             | القياس الفعلي المؤكد              |    الحالة     | الملاحظات الميدانية                          |
| --------------------------------- | --------------------------------- | :-----------: | -------------------------------------------- |
| **فرع الإنتاج الرئيسي**           | `main` عند Commit `1551473`       |   ✅ متزامن   | مدمج به PRs من #107 إلى #117                 |
| **حزمة الاختبارات الشاملة**       | 721 اختباراً عبر 146 ملف اختبار   | ✅ ناجحة 100% | Exit code 0 (لا يوجد أي اختبار متجاوز .skip) |
| **معيار TypeScript Ratchet**      | `TSC_ERRORS = 0` / `BASELINE = 0` |   ✅ متطابق   | صرامة تامة في الأنواع (TS Strict)            |
| **إصدار قاعدة البيانات (SQLite)** | `PRAGMA user_version = 12`        |    ✅ سليم    | سلامة B-Tree صفحات `integrity_check = ok`    |
| **الوحدة النقدية الأساسية**       | السنتيمات الصحيحة (Integer Cents) |   ✅ مكتمل    | المبيعات، الموردين، والخزينة (PR #117)       |
| **دعم العتاد والطباعة**           | ESC/POS Thermal Printing + Drawer |    ✅ مدمج    | يدعم طابعات 58mm/80mm وفتح درج النقود        |

---

## 2. تدقيق الثغرات والنقاط العمياء (Gaps & Blind Spots Audit)

### 2.1 السلامة المالية ودفتر الأستاذ (Financial Invariants & Ledger)

- **F1 - Idempotency الحقيقية:** تم تدعيم مسارات الـ POS والموردين بجدول `idempotency_log`، ويجب التأكد دائماً من وجود Unique Constraint يمنع ازدواجية القيود في حالات الـ Concurrency المتزامنة.
- **F2 - حدود الائتمان (Credit Limits):** فحص سقف ديون الزبائن يجب أن يتم دائماً كـ Pre-check داخل المعاملة الذرية (Atomic Transaction) لمنع تجاوز السقف عند تنفيذ عمليتي بيع متزامنتين لنفس الزبون.
- **F3 - بواقي تقسيم السنتيم في الدفع المجزأ (Split Payment Rounding):** عند تجزئة مبالغ فردية (مثل 1001 سنتيم) على وسيلتي دفع، يجب تحميل كسر السنتيم دائماً على الدفعة النقدية الأولى بشكل حتمي ومختبر.
- **F4 - حارس تاريخ الإقفال (`lockDateGuard`):** التأكد من أن أي عملية تعديل أو استرجاع أو قيد تسوية تخضع إلزامياً لحارس `lockDate` لمنع تعديل الفترات المالية المقفلة.
- **F5 - منع الحذف المالي:** يُمنع منعاً باتاً تنفيذ `DELETE` على أي سجل في `ledger`؛ أي تصحيح يتم حصراً عبر قيد عكسي جديد (Reversal Entry).

### 2.2 تجربة نقطة البيع والعتاد بالمحل (POS UX & Hardware)

- **H1 - طابور معالجة انقطاع الطابعة:** عند انتهاء الورق أو انقطاع كابل USB أثناء الطباعة، يجب وضع أمر الطباعة في Retry Queue بدلاً من إهماله أو تعليق واجهة الكاشير.
- **H2 - معالجة النصوص العربية على طابعات ESC/POS:** طابعات الإيصالات الشائعة في الجزائر (Xprinter، إلخ) تتطلب في كثير من الأحيان تحويل النصوص العربية إلى Bitmap Raster أو استخدام ترميز CP864 لضمان عدم ظهور الحروف مقطعة أو معكوسة.
- **H3 - سرعة استجابة قارئ الباركود (Barcode Latency):** دعم المسح السريع المتتابع (Fast Scanning) مع منع الـ Race Conditions عند تدفق عدة قراءات باركود متتالية في أجزاء من الثانية.
- **H4 - استعادة حالة السلة عند الانهيار (Crash Recovery):** حفظ السلة النشطة محلياً في `localStorage` حتى إذا أُغلق المتصفح بالخطأ أو انقطعت الكهرباء، تعود السلة فور إعادة الفتح.

### 2.3 إدارة المخزون وتكلفة البضاعة (Inventory & Costing)

- **I1 - تتبع الدُفعات وتواريخ الصلاحية (Batch & Expiry Tracking):** ثغرة حرجة للمحلات الغذائية والمواد الاستهلاكية؛ نحتاج لإضافة تتبع رقم الدفعة وتاريخ الصلاحية وتطبيق قاعدة FEFO (الأقرب انتهاءً يباع أولاً).
- **I2 - تسعير الجملة والتجزئة التلقائي:** توفير تسعير ديناميكي يتبدل تلقائياً في شاشة الـ POS بحسب نوع الزبون (زبون عادي، تجزئة، نصف جملة، جملة).
- **I3 - سياسة المخزون السالب (Negative Stock):** تحديد خيار إداري واضح: هل يُسمح بالبيع بالسالب عند الضرورة لتفادي تعطيل الزبون، مع وسمه كـ "عجز مخزني" يُسوى لاحقاً.
- **I4 - حساب تكلفة البضاعة المباعة (COGS FIFO):** احتساب أرباح كل عملية بيع بدقة بناءً على تكلفة دفعة الشراء الفعلية وليس مجرد متوسط تقديري.

### 2.4 المزامنة وقاعدة البيانات (Sync & Database Concurrency)

- **D1 - استئناف طابور الـ Outbox:** ضمان استئناف مزامنة المعاملات المعلقة فور عودة الاتصال دون أي تكرار محاسبي.
- **D2 - سلامة التزامن في SQLite:** تشغيل نمط `PRAGMA journal_mode = WAL` وصيانة دورية لحجم ملف الـ WAL لمنع تضخمه على الأجهزة ذات المساحات المحدودة.

---

## 3. خزينة الابتكار لكبير المهندسين (Chief Engineer Innovation Vault)

### 3.1 الذكاء الاصطناعي المحلي الخفيف (بدون توكنز وبدون إنترنت)

> **المبدأ الهندسي:** 95% من ذكاء نقاط البيع هو تحليل إحصائي ورياضي سريع يُحسب محلياً داخل السيرفر ومحرك SQLite دون إرسال توكنز للسحابة ودون الحاجة لإنترنت.

1. **محرك توقع النواقص المحلي (Local Stockout Predictor):**
   - حساب معدل الاستهلاك اليومي لكل منتج: `(مبيعات آخر 14 يوماً ÷ 14)`.
   - حساب أيام النفاد المتبقية: `(الرصيد الحالي ÷ معدل الاستهلاك)`.
   - تنبيه صاحب المحل تلقائياً قبل نفاد المنتج بوقت كافٍ لطلبه من المورد.
2. **تقرير الأرباح الذكي وهامش الربح الحقيقي (Smart Margin Analyzer):**
   - كشف المنتجات الأكثر تحقيقاً للربح الصافي الفعلي (بدلاً من الاكتفاء بالأكثر مبيعاً).
   - تنبيه المنتجات ذات الهامش السالب (عندما يرتفع سعر الشراء من المورد دون تحديث سعر البيع).
3. **اكتشاف الشذوذ اليومي للصندوق (Anomaly Detection):**
   - مقارنة إيراد الصندوق اليومي مع متوسط مبيعات نفس اليوم من الأسابيع السابقة، والتنبيه في حال وجود انحرافات غير معتادة.

### 3.2 ميزات مخصصة لواقع المحل اليومي في السوق الجزائري

1. **شاشة عرض الزبون (Customer-Facing Display):**
   - شاشة ثانوية موجهة للمشتري تعرض تفاصيل المشتريات والإجمالي ورسائل الترحيب لحظياً عبر تقنية `BroadcastChannel` خفيفة جداً وسريعة (<50ms).
2. **إيصالات واتساب الفورية (WhatsApp Direct Receipts):**
   - إرسال الفاتورة للعميل بضغطة زر عبر رابط `wa.me` منسق أو صورة إيصال، كبديل أو مكمل للطباعة الورقية، ومثالي لدفتر الكريدي.
3. **وضع الكشك والسرعة الفائقة (Kiosk Speed Mode):**
   - واجهة مبسطة بأزرار لمسية كبيرة للمنتجات الأكثر طلباً مخصصة لساعات الذروة والازدحام الشديد لتقليل وقت خدمة الزبون.
4. **نظام الورديات وتقرير الصندوق الرسمي (Z-Report & Shift Closing):**
   - إلزام الكاشير بعدّ الكاش الفعلي عند نهاية الوردية، ومقارنته تلقائياً بالمبيعات المسجلة لكشف أي عجز أو زيادة وتوثيقه رسمياً.

---

## 4. الخطة التنفيذية المرحلية الكبرى (Phased Master Roadmap)

```mermaid
graph TD
    P1[المرحلة 1: تثبيت الأساسات والعتاد الميداني بالمحل] --> P2[المرحلة 2: التميز التجاري والمخزون العميق]
    P2 --> P3[المرحلة 3: التوسع والذكاء الخفيف وتعدد الفروع]
```

### 🟢 المرحلة 1 — تثبيت الأساسات والعتاد الميداني بالمحل (الأولوية الفورية الحالية)

**الهدف:** استقرار تشغيلي تام في المحل بدون إنترنت، وعتاد فيزيائي يعمل بكفاءة 100%.

| #       | المهمة                                      | الملفات المستهدفة                                          | معيار القبول (Definition of Done)                                                           |
| ------- | ------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| **1.1** | **اختبار وتدريع الطباعة الحرارية المباشرة** | `src/core/hardware/escpos.ts`, `printerService.ts`         | طباعة إيصال حقيقي على طابعة المحل بنصوص عربية واضحة وفتح درج النقود تلقائياً.               |
| **1.2** | **إعادة تصميم واجهة الإعدادات الجديدة**     | `src/modules/Settings/components/`, `tabs/`                | تفعيل محاكي الفاتورة المباشر (58/80mm)، وشريط الحفظ العائم SaveBar، وبطاقة الهوية الجبائية. |
| **1.3** | **نظام الورديات وتقرير الصندوق (Z-Report)** | `server/routes/treasuryRoutes.js`, `src/modules/Treasury/` | تسجيل رصيد افتتاح وإقفال الصندوق، حساب الفارق الفعلي، وطباعة تقرير Z ملخص.                  |
| **1.4** | **حفظ واستعادة السلة عند الطوارئ**          | `src/modules/Sales/POS/hooks/useCartLogic.ts`              | استعادة المنتجات في السلة تلقائياً لو انقطعت الكهرباء أو أُغلق المتصفح.                     |

### 🔵 المرحلة 2 — التميز التجاري والمخزون العميق

**الهدف:** كفاءة تجارية تنافسية، تسعير متعدد، وإدارة دقيقة للمنتجات سريعة التلف.

| #       | المهمة                                          | الملفات المستهدفة                                                   | معيار القبول (Definition of Done)                                                 |
| ------- | ----------------------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| **2.1** | **إدارة الدُفعات والصلاحية (Batches & Expiry)** | `server/migrations/0013_batch_expiry.sql`, `src/modules/Inventory/` | تخصيص رقم دفعة وتاريخ انتهاء للمنتجات، وتنبيه تلقائي قبل 30/60 يوماً من الانتهاء. |
| **2.2** | **تسعير متعدد (جملة / نصف جملة / تجزئة)**       | `src/modules/Sales/POS/`, `server/checkoutLogic.js`                 | تبديل الأسعار تلقائياً عند تغيير نوع العميل أو الوصول لكمية محددة.                |
| **2.3** | **شاشة عرض الزبون (Customer Display)**          | `src/modules/Sales/POS/components/CustomerDisplay.tsx`              | شاشة ثانية مستقلة تعرض السلة للزبون وتتحدث في أقل من 50 ميلي ثانية.               |
| **2.4** | **إرسال الفواتير عبر WhatsApp**                 | `src/modules/Sales/POS/components/CartPanel.tsx`                    | توليد رابط `wa.me` بضغطة زر لإرسال تفاصيل الفاتورة أو كشف حساب الكريدي.           |

### 🟣 المرحلة 3 — التوسع والذكاء الخفيف وتعدد الفروع

**الهدف:** إدارة شبكة محلات ومزامنة مركزية ذكية دون التضحية بالعمل دون اتصال.

| #       | المهمة                                 | الملفات المستهدفة                    | معيار القبول (Definition of Done)                                            |
| ------- | -------------------------------------- | ------------------------------------ | ---------------------------------------------------------------------------- |
| **3.1** | **محرك توقع النواقص المحلي**           | `server/services/forecastService.js` | حساب مؤشر أيام النفاد محلياً وتنبيه المدير بالمنتجات المطلوب شراؤها.         |
| **3.2** | **تقرير الأرباح الذكي والهامش السالب** | `server/services/marginService.js`   | تقرير أسبوعي يوضح الأرباح الصافية الحقيقية ويكشف أخطاء تسعير الشراء.         |
| **3.3** | **المزامنة المركزية متعددة الفروع**    | `src/core/sync/syncEngine.ts`        | إمكانية ربط أكثر من محل بسيرفر مركزي لمزامنة الأسعار وتجميع تقارير المبيعات. |

---

## 5. ميثاق الجودة الصارم (Quality Non-Negotiables)

للحفاظ على استقرار النظام ومنع أي تراجع:

1. **قاعدة البوابة الإلزامية:** أي تعديل في أي مرحلة يجب ألا يخفض عدد الاختبارات (الحالي: 655 اختباراً عبر 120 ملفاً)، ويجب أن يحافظ على `TSC_ERRORS = 0`.
2. **الحفاظ على وحدة السنتيمات:** يُمنع كتابة أي مسار مالي جديد يتعامل بالكسور العائمة (Float)، كل الحسابات الداخلية بالسنتيمات الصحيحة (Integer Cents).
3. **التوثيق الدائم:** عند إنجاز أي خطوة من هذه الخطة، يتم تحديث `STATE.json` و `PROJECT_REFERENCE/BLUEPRINT.md` لتبقى الرؤية واضحة لكافة المطورين في المحل والمنزل.

## 6. المرحلة السادسة (V2): تطبيق جرد المخزون للهواتف الذكية (Mobile Inventory App)

**الهدف: حل مشكلة التزامن والاتصال وتحرير العمل من القيود المكانية.**

### 6.1 عنق الزجاجة (The Bottleneck)

التصميم الحالي يعتمد على `better-sqlite3` في `Node.js` بنمط مركزي (Single-Node). هذا يتطلب اتصالاً مباشراً (0ms network latency) ويخلق عنق زجاجة للكتابة المتزامنة.
الاعتماد على شبكة الـ Wi-Fi المحلية لجرد المخزون يعرض النظام للتعارض وفقدان البيانات عند انقطاع الاتصال.

### 6.2 هندسة التزامن عبر الأحداث (Hub-and-Spoke Event Sourcing)

للخروج من قيود SQLite المركزية، سنتبنى نمط مزامنة الأحداث (Sync Events / Outbox Pattern):

- في السيرفر (نقطة البيع الرئيسية): إنشاء جدول `sync_events`.
- في التطبيق (Mobile App): اعتماد قاعدة بيانات محلية (Offline-First) مثل WatermelonDB أو expo-sqlite.
- التطبيق يكتب التعديلات محلياً في أي وقت، وبمجرد عودة اتصال الـ Wi-Fi، يتم دفع الأحداث للسيرفر دفعة واحدة (Batch Push).
- السيرفر يحل التعارضات بناءً على أحدث طابع زمني (Last-Write-Wins with Timestamp).

### 6.3 مميزات تطبيق الجرد القادم

1. **الجرد الدوري (Cycle Counting):** جرد المنتجات في الرفوف دون إيقاف المبيعات.
2. **قراءة الباركود السريعة:** مسح سريع متتابع للمنتجات باستخدام كاميرا الهاتف المحمول.
3. **تنبيهات النواقص:** إشعارات محلية عند انخفاض مخزون أي منتج لتسريع إعادة الطلب.

### 6.4 المخاطر وطرق تخفيفها (Risks & Mitigations)

| الخطر                              | طريقة التخفيف (Mitigation)                                        |
| ---------------------------------- | ----------------------------------------------------------------- |
| **تعارض التزامن (Sync Conflicts)** | قفل ناعم (Soft Lock) للكميات أثناء التعديل أو دمج تدريجي للمخزون. |
| **فقدان الاتصال أثناء المزامنة**   | نظام Tokens وتجزئة البيانات (Pagination) لضمان عدم ضياع الحزم.    |
| **قفل قاعدة البيانات الرئيسية**    | تفعيل `PRAGMA WAL` وتوزيع أحمال الكتابة لتقليل أوقات القفل.       |

### 6.5 مراحل تنفيذ تطبيق الجرد (Mobile App Roadmap)

| المرحلة                                          | المدة التقديرية | التفاصيل                                                          |
| ------------------------------------------------ | --------------- | ----------------------------------------------------------------- |
| **المرحلة 0: تجهيز السيرفر للمزامنة**            | أسبوع           | إنشاء جداول `sync_events` وضبط إعدادات SQLite للتزامن غير المتصل. |
| **المرحلة 1: بناء واجهة برمجة التطبيقات (API)**  | أسبوعان         | تصميم بوابة API للموبايل واختبار تحملها لعمليات المزامنة الكثيفة. |
| **المرحلة 2: واجهة التطبيق (React Native/Expo)** | 4 أسابيع        | تصميم وتطوير تطبيق الموبايل مع التركيز على تجربة المستخدم (UX).   |
| **المرحلة 3: النشر والاختبار الميداني**          | أسبوع           | تجربة التطبيق في بيئة عمل حقيقية وتدقيق مزامنة البيانات.          |

## 🗺️ خارطة الطريق المعمارية (Architectural Roadmap) — تحديث التدقيق الشامل

### قواعد إلزامية قبل أي تعديل جديد

1. ممنوع اتصال UI مباشر بـ API؛ يجب المرور عبر hook موحّد يتحقق أولاً من Dexie.
2. ممنوع وضع منطق أعمال داخل `server/routes/*.js`؛ يُنقل إلى `server/services/*.js`.
3. أي حقل مالي جديد = `*Cents` فقط، ممنوع الكتابة على الأعمدة المالية القديمة (`amount`, `debit`, `credit`).
4. أي صفحة Settings جديدة يجب أن تستخدم Zod schema مشترك من `shared/schemas/`.
5. قبل تعديل أي route خلفي يمس بيانات offline، يجب مراجعة/تحديث `PROJECT_REFERENCE/SYNC_MAP.md`.

### جدول المراحل المتبقية

| #   | المرحلة                              | الهدف                                           | معيار القبول                                                  |
| --- | ------------------------------------ | ----------------------------------------------- | ------------------------------------------------------------- |
| 1   | توحيد طبقة الأموال (Cents Migration) | إزالة ازدواج amount/amountCents في كل الجداول   | لا استخدام مباشر لعمود REAL مالي؛ اختبار vitest يمنع الانحدار |
| 2   | بناء Service Layer خلفي              | فصل منطق الأعمال عن Express routes              | كل route ≤30 سطر، الاختبارات تستهدف service مباشرة            |
| 3   | توثيق SYNC_MAP (Dexie↔SQLite)        | تعريف استراتيجية التعارض لكل جدول offline       | ملف SYNC_MAP.md يغطي 100% من جداول Dexie                      |
| 4   | عقد API موحّد (Shared Zod Schemas)   | توافق نوع البيانات بين Settings UI والـ backend | كل صفحة settings تستورد نفس الـ schema                        |
| 5   | معالجة تعارض المخزون Offline         | stock_ledger كمصدر حقيقة وحيد (Event Sourcing)  | كل تعديل مخزون يمر عبر stock_ledger أولاً                     |
| 6   | اختبارات تكامل Import Center         | ضمان rollback كامل عند فشل جزئي في الاستيراد    | اختبار vitest يحاكي فشل منتصف العملية                         |
| 7   | توسعة CI Ratchet                     | منع fetch مباشر داخل React components           | فشل verify:ci عند أي fetch( خارج hooks المعتمدة               |
| 8   | تجميد التوثيق                        | تثبيت القواعد أعلاه كقانون معماري               | مراجعة القسم جزء من قالب كل PR                                |

> ترتيب التنفيذ إلزامي: المرحلتان (4) و(5) لا تبدآن قبل إتمام (1) و(2).

```

## File: PROJECT_REFERENCE/STATE.json

```json
{
  "schemaVersion": 1,
  "updatedAt": "2026-08-20T10:32:00Z",
  "sourceOfTruth": {
    "codeState": "github",
    "decisions": "PROJECT_REFERENCE/11_DECISIONS.md",
    "authority": "owner",
    "agentClaims": "none",
    "machineTruthFile": "PROJECT_REFERENCE/STATE.json",
    "precedence": [
      "[REMOTE@sha]",
      "[LOCAL-RAW]",
      "[NOTION-DECISION]",
      "[AGENT-CLAIM] weightless",
      "[UNMEASURED] declared"
    ],
    "note": "STATE.json is the single machine source of truth for repo facts and paths; PROJECT_REFERENCE/11_DECISIONS.md is the single source of truth for decisions. The Notion registers are retired and frozen by ADR-RESET-01 (pull request 37); the Notion pages are a human mirror written from GitHub and are never read back as truth. AGENTS.md was trimmed and unlocked to pull_request_only in pull request 36; docs/CODE_AUDIT.md is not yet trimmed."
  },
  "remote": {
    "repo": "amine19851/younesd",
    "repoPrivate": true,
    "repoOwnerType": "Organization",
    "defaultBranch": "main",
    "mainSha": "0d4bcb7427bd80e920a17b0ea59134caf3ecacdd",
    "mainShaMeasuredAt": "2026-08-20T10:19:00Z",
    "mainProtected": false,
    "mainProtectedMeasuredAt": "2026-08-20T10:19:00Z",
    "mainProtectedNote": "Server-side protection and rulesets are unavailable for a private repository on the current plan. The authenticated collaborator was measured with admin: true, so this is a plan limit, not a permissions problem. Compensated in-repo by PRO-GUARD-01.",
    "openPullRequests": 0,
    "openPullRequestsMeasuredAt": "2026-08-20T10:20:00Z",
    "remoteBranchCount": 11,
    "branchListMeasuredAt": "2026-08-20T10:19:00Z",
    "lastMerge": {
      "pr": 142,
      "mergeCommit": "0d4bcb7427bd80e920a17b0ea59134caf3ecacdd",
      "base": "0ecf732f1130fa82df5ad43b6b8d8e33794010b0",
      "head": "361e84a7c3ab64371a91405b7d84797cedf73d9f",
      "mergedAt": "2026-09-17T14:56:11.477Z",
      "mergedBy": "phonebip17-hash",
      "title": "feat(pos): implement customer display and whatsapp receipt",
      "changedFiles": 5,
      "additions": 152,
      "deletions": 1,
      "runId": 32356650706,
      "desktopCiConclusion": "success",
      "serverCiConclusion": "success",
      "checksCompletedAt": "2026-08-20T10:02:36Z",
      "mergeConditionRespected": true
    },
    "previousMerges": [
      {
        "pr": 93,
        "mergeCommit": "0ecf732f1130fa82df5ad43b6b8d8e33794010b0",
        "head": "9064981a5d0fe013d01b9d064b3b5d091c758601",
        "mergedAt": "2026-08-20T09:25:46Z",
        "mergedBy": "phonebip17-hash",
        "title": "GATE-BOOTSTRAP-02, rebuild of the content of closed pull request 92",
        "changedFiles": 5,
        "additions": 71,
        "deletions": 9,
        "runId": 32352983390,
        "desktopCiConclusion": "success",
        "serverCiConclusion": "success"
      },
      {
        "pr": 90,
        "mergeCommit": "1ae70900e51ff18962790612e47d4e15b3b30c6a",
        "title": "Salvage/full recovery 2026 08 18",
        "mergedAt": "2026-08-18T22:18:20Z",
        "included": "STORE refactor, AUTH token-version work, migrations 0007/0008 and tests"
      },
      {
        "pr": 74,
        "mergeCommit": "1942537127e05c8df1372c171efdf682e29e75ff",
        "mergedAt": "2026-08-08T10:15:21Z",
        "title": "feat(db): freeze effective schema with independent parity proof",
        "size": "5 files, +907 -192"
      },
      {
        "pr": 73,
        "mergeCommit": "559899759c1aa63f73035eac13f055075cfdf34f",
        "size": "PR #73 merge commit"
      },
      {
        "pr": 72,
        "mergeCommit": "9fc2ec141c369a0e0a7aba9a060237a53b2b05e5",
        "mergedAt": "2026-08-07T22:09:00Z",
        "title": "test(db): measure effective fresh schema",
        "size": "2 files, +287 -0"
      },
      {
        "pr": 71,
        "mergeCommit": "85e96b9dc5fec38700184649875384eccedfba97",
        "size": "W3-A0 static schema audit"
      },
      {
        "pr": 70,
        "mergeCommit": "92e6a2c49e2360a0f8a838d85641177041873908",
        "size": "whole-dinar settled return lines"
      },
      {
        "pr": 69,
        "mergeCommit": "b07ec149c931abb978e479ac8b58be07d16fed9e",
        "size": "platform-stable test ratchet"
      },
      {
        "pr": 68,
        "mergeCommit": "c142fbc0608e4b51f3eac3302bc298d922f24087",
        "size": "versioned SQLite migration runner"
      },
      {
        "pr": 67,
        "mergeCommit": "731031ec6d236ca202463d7b9e957f76fa7a3ed0",
        "size": "multidimensional quality ratchet"
      },
      {
        "pr": 66,
        "mergeCommit": "d141b7b0d9ed53f7a61ec783e8e1efe814e2c251",
        "size": "STATE sync through #65"
      },
      {
        "pr": 64,
        "mergeCommit": "4d67bb5b6f306d298874e33908ec9c2ad9e72a65",
        "mergedAt": "2026-08-06T12:27:01Z",
        "size": "STATE sync Wave D through PR #62"
      },
      {
        "pr": 62,
        "mergeCommit": "d7a768f4921353ec06c625085e5fd3511fbea82a",
        "mergedAt": "2026-08-06T11:23:32Z",
        "size": "2 files, +8 -8"
      },
      {
        "pr": 61,
        "mergeCommit": "d7698442683a5f6ea46f9cfc80b51fe01ed0fb4d",
        "mergedAt": "2026-08-06T10:16:00Z",
        "size": "4 files, +206 -2"
      },
      {
        "pr": 60,
        "mergeCommit": "bb629e5dd6264cf7713451d9e6fe347bafbba050",
        "mergedAt": "2026-08-06T09:00:44Z",
        "size": "2 files, +274 -1"
      },
      {
        "pr": 59,
        "mergeCommit": "0be7b0cc918590fe7771e2a56dfa3d405e45eeb4",
        "mergedAt": "2026-08-06T06:28:55Z",
        "size": "1 file, +208 -58"
      },
      {
        "pr": 58,
        "mergeCommit": "e97d7a6635ed55e61eca9cd57158519e12b6007d",
        "mergedAt": "2026-08-05T22:24:46Z",
        "size": "8 files, +317 -20"
      },
      {
        "pr": 57,
        "mergeCommit": "7d01917a8ef0a97b6f16733819c3d4810476ee18",
        "mergedAt": "2026-08-05T11:26:55Z",
        "size": "6 files, +282 -10"
      },
      {
        "pr": 56,
        "mergeCommit": "f4077ad9e5060fa1c0ed1ae96ccefe449338f4e8",
        "mergedAt": "2026-08-05T09:23:52Z",
        "size": "2 files, +113 -3"
      },
      {
        "pr": 55,
        "mergeCommit": "509e7c0602ec80ff505df836d5d31013e2d0a404",
        "mergedAt": "2026-08-04T21:30:59Z",
        "size": "1 file, +6 -6"
      },
      {
        "pr": 54,
        "mergeCommit": "ea4ea135ddc543e391a7c0046d78f2880e499870",
        "mergedAt": "2026-08-04T17:53:23Z",
        "size": "2 files, +102 -1"
      },
      {
        "pr": 53,
        "mergeCommit": "5c5ab32fd3b8f1b585b07373a6c9ac7a4348fd40",
        "mergedAt": "2026-08-03T12:10:56Z",
        "size": "4 files, +266 -3"
      },
      {
        "pr": 52,
        "mergeCommit": "51ca92e601f3fbc4146d2a86cb6fc9091202f8b9",
        "mergedAt": "2026-08-02T22:00:38Z",
        "size": "3 files, +372 -1"
      },
      {
        "pr": 51,
        "mergeCommit": "cc62486bd20b2d7a14ce8c539b0b7524d575a167",
        "mergedAt": "2026-08-02T12:00:41Z",
        "size": "1 file, +223 -96"
      },
      {
        "pr": 50,
        "mergeCommit": "faa2addbd444c59db1cc288a84f7ae8eaf07c93d",
        "mergedAt": "2026-08-02T08:34:18Z",
        "size": "3 files, +150 -1"
      }
    ],
    "closedUnmerged": [
      {
        "pr": 92,
        "branch": "chore/gate-bootstrap-01",
        "head": "b836a0dd695da8be725ec61d9394656f47e8e8e6",
        "closedAt": "2026-08-20T08:52:26Z",
        "checksAtClose": "both success",
        "branchDeleted": true,
        "rebuiltIn": 93
      },
      {
        "pr": 91,
        "branch": "chore/pro-reset-01-r1",
        "head": "f684531a6130ea9a588d229075abc0610df53323",
        "closedAt": "2026-08-19T19:10:51Z",
        "checksAtClose": "success",
        "branchDeleted": true,
        "rebuiltIn": "this revision (PRO-RESET-01-R7)"
      },
      {
        "pr": 89,
        "branch": "chore/truth-reset-2026-08-18",
        "head": "77a4914f654344b9462fb48ead6d9b7f26741443",
        "branchDeleted": false
      }
    ],
    "mergedButUndeletedBranches": [],
    "remoteBranches": {
      "main": "0d4bcb7427bd80e920a17b0ea59134caf3ecacdd",
      "chore/handoff": "12b4b5dca951676aa3e8ca3ad31fddda5f5f95d6",
      "chore/state-sync-pr74": "dbb43830d8a8f8ad5fe6d0dc480aa89daed65e98",
      "chore/truth-reset-2026-08-18": "77a4914f654344b9462fb48ead6d9b7f26741443",
      "fix/pricing-safety-override": "998b79072baaeeb50560c94427a4fc3d0b01c413",
      "rescue/ad42bb80-audited-baseline": "ad42bb80d63d8345f1279a4216d73531c16e06db",
      "rescue/c66287b-a1-plus-test-isolation": "c66287b6357e2e2407de87f584dc992e992aaaff",
      "rescue/db-whole-dinar-check-s2": "ebc840ce06ce6fbc118ffcddf3d2e7b0e454b222",
      "rescue/shop-good-inventory-2026-07-09": "91aebfe73ddc2d27ddf48a8734e56f859b72a689",
      "rescue/467de9d-app-factory": "467de9dfdaff6b64e27b996131b1551ac9bbc2b6",
      "rescue/8732f51-a1-candidate": "8732f51d8de7475aa6ee6db9261bda79cf32b4e4"
    },
    "stateSyncPr": {
      "id": "PRO-RESET-01-R7",
      "number": "[UNMEASURED]",
      "mergeCommit": "[UNMEASURED]",
      "note": "This revision cannot contain its own pull request number or its future merge SHA (STATE-SELF-LAG-01). It rebuilds the content of closed pull request 91 on top of main@0d4bcb7."
    }
  },
  "identity": {
    "scope": "local",
    "userName": "phonebip17-hash",
    "userEmail": "297226945+phonebip17-hash@users.noreply.github.com",
    "setAt": "2026-07-28T22:09:00+01:00"
  },
  "repoLayout": {
    "measuredAt": "2026-08-08T11:29:04+01:00",
    "measuredFrom": "[LOCAL-RAW@3adec22]",
    "routesDir": "server/routes/",
    "routeFiles": {
      "reportRoutes": "server/routes/reportRoutes.js",
      "treasuryRoutes": "server/routes/treasuryRoutes.js",
      "posRoutes": "server/routes/posRoutes.js",
      "inventoryRoutes": "server/routes/inventoryRoutes.js"
    },
    "serverTestDirs": ["server/tests/", "server/__tests__/"],
    "serverPackageScripts": ["check"],
    "serverEntryPoint": "server/index.js",
    "schemaDirExists": false,
    "note": "0001 is the historical marker migration. 0002_full_schema.sql is the full-schema freeze merged through PR #74. PR #72 measured the pre-freeze marker_plus_legacy_bootstrap state.",
    "migrationsDir": "server/migrations/",
    "migrationFiles": [
      "server/migrations/0001_baseline.sql",
      "server/migrations/0002_full_schema.sql",
      "server/migrations/0003_money_cents_extensions.sql",
      "server/migrations/0004_suppliers_purchases.sql",
      "server/migrations/0005_database_integrity.sql",
      "server/migrations/0006_audit_logs.sql",
      "server/migrations/0007_performance_indexes.sql",
      "server/migrations/0008_user_token_version.sql",
      "server/migrations/0009_update_suppliers_schema.sql",
      "server/migrations/0010_cancel_invoice.sql",
      "server/migrations/0011_ai_token_optimization.sql",
      "server/migrations/0012_idempotency_log.sql",
      "server/migrations/0013_mobile_sync.sql",
      "server/migrations/0014_pending_mobile_counts.sql",
      "server/migrations/0015_shifts.sql",
      "server/migrations/0016_batches.sql",
      "server/migrations/0017_product_daily_sales.sql",
      "server/migrations/0018_idempotency.sql"
    ],
    "migrationRunner": "server/migrate.js",
    "schemaAuditScripts": [
      "scripts/w3a0-schema-audit.mjs",
      "scripts/w3a0-effective-schema-audit.mjs"
    ],
    "gateScriptsOnMain": {
      "measuredAt": "2026-08-20T10:20:00Z",
      "measuredFrom": "[REMOTE@0d4bcb7]",
      "scripts/guard-git.mjs": "5fa8c17d7fb8b7ef84f1107450a314bbbba813a4",
      "scripts/with-gate-env.mjs": "13d3c7e8d47df07822358c2f15827b32e94cb938",
      "scripts/check-merge-state.mjs": "dfe9002a589ba66c14ecb6a5ccac456067105ed8",
      "scripts/typecheck-ratchet.mjs": "091e9f6dfc39ce669a0884aba49a39fd59413486",
      "scripts/w3a0-schema-audit.mjs": "6b03e55732e9c6a8cfe0e7b779d94f431cce8244",
      ".github/workflows/ci.yml": "68cc245c83e52f403917852399525972db1f28f8",
      ".github/workflows/main-guard.yml": "c9048c30e3918706b93eb1241ecac2edfb86da1e"
    }
  },
  "agentWriteChannel": {
    "provider": "notion-github-mcp",
    "unlockedAt": "2026-07-30T07:09:00+01:00",
    "tokenScope": "contents:write, pull_requests:write, metadata:read",
    "workflowsPermission": "write (proven by pull request 94)",
    "gateRunsLocally": false,
    "gateRunsInCiOnPr": true,
    "toolLimits": [
      "no tool can read or set branch protection or rulesets; only list_branches.protected is readable",
      "no tool can read workflow runs outside a pull request context",
      "a deleted branch cannot be restored; lost work must be re-pushed as a new commit"
    ],
    "limits": [
      "one branch per fix; zero direct commits to main",
      "human presses merge; agent never merges without explicit owner word",
      "declared file/line/ETA/CONFIDENCE budget before each PR",
      "on failure: relay raw failing lines and stop; zero self-fix retries",
      "never touch ci.yml, .husky, or quality-baseline.json without a separate explicit order",
      "verify every fact against GitHub before writing it into a Notion page",
      "never state that a pull request is awaiting merge without reading its merged field in the same turn",
      "re-read the pull request state in the same turn that a measurement order naming its branch is issued (MERGE-RACE-01)",
      "one open channel at a time; merged or refused in writing before the next is opened",
      "never close a green pull request or delete an unmerged branch without a written decision"
    ]
  },
  "guard": {
    "id": "PRO-GUARD-01",
    "reason": "server-side branch protection is unavailable on the current plan (PROT-MAIN-01)",
    "mergedInPr": 94,
    "mergeCommit": "0d4bcb7427bd80e920a17b0ea59134caf3ecacdd",
    "mergedAt": "2026-08-20T10:14:52Z",
    "script": "scripts/guard-git.mjs",
    "scriptBlob": "5fa8c17d7fb8b7ef84f1107450a314bbbba813a4",
    "workflow": ".github/workflows/main-guard.yml",
    "workflowBlob": "c9048c30e3918706b93eb1241ecac2edfb86da1e",
    "protectedBranches": ["main"],
    "npmScripts": ["guard:commit", "guard:push"],
    "preCommitHook": "node scripts/guard-git.mjs commit, then npm run verify:precommit",
    "prePushHook": "node scripts/guard-git.mjs push, then npm run verify:prepush",
    "blocks": [
      "commit while HEAD is on a protected branch",
      "direct push to a protected branch",
      "deletion of a protected branch",
      "non-fast-forward push to a protected branch"
    ],
    "declaredLimits": [
      "the hooks are local; --no-verify, a fresh clone without npm install, or the web UI bypass them",
      "the workflow reports after the push and cannot reject it",
      "no required status check is configurable while rulesets are unavailable",
      "no unit test covers scripts/guard-git.mjs yet (GUARD-UNTESTED-01)",
      "prepush:stages is narrower than gate:stages, so a clean push is not a clean gate"
    ],
    "firstRunOnMainResult": "[UNMEASURED]",
    "firstRunOnMainNote": "the first main-guard run is the merge commit of pull request 94; no available tool can read it (CI-MAIN-UNREADABLE-01)"
  },
  "gate": {
    "command": "npm run verify:ci",
    "ciCommand": "npm run verify:ci:full",
    "stages": "lint && format:check && test:cov && typecheck:ratchet && e2e",
    "prepushStages": "typecheck:ratchet && test",
    "envInjector": "scripts/with-gate-env.mjs",
    "preCommitHook": "node scripts/guard-git.mjs commit, then npm run verify:precommit",
    "prePushHook": "node scripts/guard-git.mjs push, then npm run verify:prepush",
    "hooksPath": ".husky/_",
    "prePushShimPresent": true,
    "gitInvocationProven": true,
    "provenOnMainAt": "2026-07-28T22:11:00+01:00",
    "baselineTscErrors": 0,
    "measuredTscErrors": 0,
    "testFiles": 146,
    "tests": 721,
    "testsSkipped": 0,
    "coverageLines": 62.28,
    "coverageStatements": 62.33,
    "coverageFunctions": 57.03,
    "coverageBranches": 50.31,
    "durationMs": 180000,
    "machine": "AGENT",
    "timestamp": "2026-09-11T14:08:17.551Z",
    "coverageMeasuredAtSha": "[LOCAL-RAW]",
    "coverageNote": "Tightened after Treasury Cents Migration",
    "lastVerifyCiExit": 0,
    "lastMeasuredAt": "2026-09-17T14:56:11.478Z",
    "lastMeasuredOn": "[LOCAL-RAW]",
    "lastMeasuredSha": "[LOCAL-RAW]",
    "note": "local verify:ci passed cleanly (exit code 0) across all stages: lint, format:check, test:cov, typecheck:ratchet, e2e. Implemented Treasury Cents Migration with strict balance calculation and whole dinar checks.",
    "coverageTolerance": 0.85,
    "e2eTestsPassed": 3,
    "e2eDurationSeconds": 25.4,
    "ciBrowsers": "chromium only (npx playwright install --with-deps chromium)"
  },
  "rules": {
    "file": "AGENTS.md",
    "neverBypass": ["--no-verify", "--force", "--amend", "rebase"],
    "globalFormattersForbidden": true,
    "agentMayEditThisFile": "pull_request_only",
    "agentMayEditThisFileGrantedAt": "2026-07-30T10:15:00+01:00",
    "agentMayEditThisFileGrantedBy": "owner",
    "noDirectMainCommit": true,
    "noJqInPowershell": true,
    "adrBeforeOrderChange": true,
    "neverRaiseQualityBaseline": true,
    "oneOpenChannelAtATime": true,
    "neverDeleteUnmergedBranch": true,
    "mergeOnlyAfterHeadShaChecksSuccess": true
  },
  "blockers": [
    {
      "id": "STATE-STALE-02",
      "detail": "STATE.json must be written from measured GitHub output only",
      "status": "MITIGATING",
      "mitigation": "this revision measured main@0d4bcb7, the 11-branch list, zero open pull requests, the states and checks of pull requests 93 and 94, and the guard blobs on main",
      "measuredAt": "2026-08-20T10:20:00Z"
    },
    {
      "id": "PROT-MAIN-01",
      "detail": "main protected: false, measured 2026-08-20T10:19:00Z",
      "status": "COMPENSATED_PLAN_LIMIT",
      "rootCause": "branch protection and rulesets are unavailable for a private repository on the current plan; the collaborator has admin: true, so it is not a permissions problem",
      "mitigation": "PRO-GUARD-01 merged through pull request 94; see the guard section and its declared limits",
      "resolutionOptions": [
        "upgrade to a paid plan that allows rulesets on private repositories",
        "make the repository public, where protection is free"
      ]
    },
    {
      "id": "CI-MAIN-UNREADABLE-01",
      "detail": "the agent cannot read a workflow run triggered by a push to main; check runs are only readable through a pull request",
      "status": "STRUCTURAL_LIMIT",
      "consequence": "the main-guard result on 0d4bcb7 is [UNMEASURED] and must be reported by the owner"
    },
    {
      "id": "GREEN-CHANNEL-CLOSED-01",
      "detail": "pull requests 89, 91 and 92 were closed unmerged and their branches deleted while their checks were green; the work had to be rebuilt as new commits",
      "status": "MITIGATING",
      "mitigation": "one open channel at a time; merged or refused in writing; never delete an unmerged branch. Pull requests 93 and 94 both landed under this rule."
    },
    {
      "id": "GUARD-UNTESTED-01",
      "detail": "no unit test covers scripts/guard-git.mjs",
      "status": "OPEN"
    },
    {
      "id": "PREPUSH-NARROWER-01",
      "detail": "prepush:stages runs typecheck:ratchet and test only, so a clean push does not prove a clean gate",
      "status": "OPEN"
    },
    {
      "id": "E2E-CHROMIUM-ONLY-01",
      "detail": "CI installs chromium only, so cross-browser end-to-end coverage is lost",
      "status": "OPEN"
    },
    {
      "id": "LOCAL-GATE-ENV-BOOTSTRAP-01",
      "detail": "local gate execution must use an explicitly injected process-scoped JWT_SECRET and stay fail-closed when it is missing",
      "status": "FIXED_ON_MAIN",
      "evidence": "scripts/with-gate-env.mjs, blob 13d3c7e8d47df07822358c2f15827b32e94cb938 on main@0d4bcb7, merged through pull request 93"
    },
    {
      "id": "TREASURY-UNSAFE-RESTORE-01",
      "detail": "backup generation is verified; restore remains unsafe until a dedicated closure pack",
      "status": "FIXED_ON_MAIN",
      "evidence": "PR #110 implemented safe restore with rollback snapshot, PRAGMA integrity_check, and atomic swap"
    },
    {
      "id": "SERVER-CI-DEPTH-01",
      "detail": "the server CI job checks the syntax of index.js and runs a production audit; it runs no tests",
      "status": "OPEN"
    },
    {
      "id": "DB-SINGLETON-01",
      "detail": "the database is still a singleton; DB injection is a future target",
      "status": "OPEN"
    },
    {
      "id": "TREASURY-NO-CENTS-01",
      "detail": "The integer-cents migration is INCOMPLETE. Treasury, loans, assets, expenses and the debit/credit ledger still hold raw decimals.",
      "status": "FIXED_ON_BRANCH",
      "mitigation": "Treasury/index.tsx computes cash/bank balances in integer cents via money.ts; ledger/doc types enforce explicit cents fields"
    },
    {
      "id": "MONEY-FLOAT-EQ-01",
      "detail": "Never compare money with === or !== on floating-point sums.",
      "status": "MITIGATING",
      "mitigation": "Treasury and checkout arithmetic strictly compare integer cents"
    }
  ],
  "unmeasured": [
    "live database user_version",
    "the main-guard workflow result on the merge commit 0d4bcb7 (CI-MAIN-UNREADABLE-01)",
    "gate numbers on main@0d4bcb7; the recorded coverage and test counts are [LOCAL-RAW@3adec22]",
    "the pull request number and merge SHA of this state sync (STATE-SELF-LAG-01)"
  ],
  "schema": {
    "migrationRunner": "server/migrate.js",
    "migrationsDir": "server/migrations/",
    "staticAudit": "scripts/w3a0-schema-audit.mjs",
    "effectiveAudit": "scripts/w3a0-effective-schema-audit.mjs",
    "pr72Measured": {
      "baselineKind": "marker_plus_legacy_bootstrap",
      "tables": 19,
      "explicitIndexes": 12,
      "triggers": 34,
      "moneyMirrorTriggers": 32,
      "centsColumns": 16,
      "realColumns": 17,
      "integrityCheck": "ok",
      "foreignKeyViolations": 0
    },
    "decisions": [
      "ADR-D1 keeps MINOR=100 for storage and computation.",
      "Whole dinars are enforced at user boundaries.",
      "Integer-dinar storage (MINOR=1) was rejected.",
      "Do NOT say that *Cents columns or mirror triggers should be deleted."
    ],
    "migrationFiles": [
      "server/migrations/0001_baseline.sql",
      "server/migrations/0002_full_schema.sql",
      "server/migrations/0003_money_cents_extensions.sql",
      "server/migrations/0004_suppliers_purchases.sql",
      "server/migrations/0005_database_integrity.sql",
      "server/migrations/0006_audit_logs.sql",
      "server/migrations/0007_performance_indexes.sql",
      "server/migrations/0008_user_token_version.sql",
      "server/migrations/0009_update_suppliers_schema.sql",
      "server/migrations/0010_cancel_invoice.sql",
      "server/migrations/0011_ai_token_optimization.sql",
      "server/migrations/0012_idempotency_log.sql",
      "server/migrations/0013_mobile_sync.sql",
      "server/migrations/0014_pending_mobile_counts.sql",
      "server/migrations/0015_shifts.sql",
      "server/migrations/0016_batches.sql",
      "server/migrations/0017_product_daily_sales.sql",
      "server/migrations/0018_idempotency.sql"
    ],
    "fullSchemaMigration": "server/migrations/0002_full_schema.sql",
    "pr74Measured": {
      "baselineKind": "full_schema_migration",
      "tables": 19,
      "explicitIndexes": 12,
      "triggers": 34,
      "moneyMirrorTriggers": 32,
      "centsColumns": 16,
      "realColumns": 17,
      "integrityCheck": "ok",
      "foreignKeyViolations": 0,
      "independentLegacyParity": true
    },
    "latestMigrationFile": "server/migrations/0018_idempotency.sql",
    "freshSchemaExpectedUserVersion": 8,
    "liveDatabaseUserVersion": 18
  },
  "dirtyLocalRepository": {
    "status": "[LOCAL-RAW][PRESERVED]",
    "branch": "feat/advanced-inventory-ai",
    "head": "9e7c6bdf50a0c2b6c8df58f7036890cf57c45857",
    "preserveRoot": "C:\\Users\\amine\\SuperPOS_PRESERVE_20260819_110043"
  },
  "remoteSnapshot": {
    "measuredAt": "2026-08-20T10:20:00Z",
    "measuredFrom": "github",
    "mainSha": "0d4bcb7427bd80e920a17b0ea59134caf3ecacdd",
    "mainProtected": false,
    "openPullRequests": 0,
    "remoteBranchCount": 11,
    "lastMergedPr": 94
  },
  "handoffLog": {
    "sessionDate": "2026-09-09T13:55:00+01:00",
    "location": "shop",
    "targetLocation": "home",
    "activeBranch": "shop/blueprint-and-handoff",
    "baseMainCommit": "1551473",
    "gateStatus": {
      "testFiles": 120,
      "tests": 655,
      "allPassed": true,
      "tscErrors": 0,
      "dbUserVersion": 12,
      "dbIntegrity": "ok",
      "formatCheck": "clean",
      "lintCheck": "clean"
    },
    "completedInShop": [
      "Merged PR #113 (Settings refactoring into tabs/ and Retool_Vectors sync)",
      "Synchronized shop local main with origin/main at commit 1551473 (PRs #114-#117)",
      "Verified all 655 tests pass cleanly across 120 files (0 errors, full ratchet pass)",
      "Drafted and saved Master Audit & Blueprint v1.0 in PROJECT_REFERENCE/BLUEPRINT.md"
    ],
    "nextStepsForHome": [
      "1. git fetch origin && git checkout main && git pull origin main",
      "2. Review PROJECT_REFERENCE/BLUEPRINT.md for the 3-phase master roadmap",
      "3. Start Phase 1 items (Hardware ESC/POS direct receipt verification, Settings UI modern tabs, or Z-report shift closing)"
    ],
    "warningsForHome": [
      "Database schema is at user_version 12. Do NOT create new migrations (0013+) without explicit sync.",
      "All financial code must strictly preserve integer cents invariant."
    ]
  }
}

```

## File: docs/ADR-001_Backend_Cents_Refactoring.md

```markdown
# ADR-001: Backend Cents Refactoring

**Date**: 2026-09-05
**Status**: Accepted (CTO Approved)
**Context**: The database integer-cents migration (Wave 1.1) is complete via `0009_migrate_real_to_cents.sql`. However, the backend still reads/writes to legacy REAL columns (`amount`, `buyPrice`, etc.). The shop is not in production, allowing us to refactor safely without breaking live cashiers.
**Decision**: We will update all Express routes to exclusively use the new `*Cents` columns and abandon the REAL columns.
**Consequences**: The old REAL columns will become dead code and will be dropped in `0010_drop_real_columns.sql`. This ensures 100% financial accuracy (DZD Centimes).

```

## File: docs/CODE_AUDIT.md

```markdown
# YounesPOS Code Audit Report

## 1. Summary

- **Total Analyzed Files:** 146 (TS/TSX/JS/JSX)
- **Dead/Unused Files:** 30 (Identified by Knip. Primarily legacy UI components in `src/components/`, entire `src/modules/MobileApp`, and unused settings tabs).
- **Duplicate Folders/Logic:** `src/components/Settings` vs `src/modules/Settings`. The `src/modules` architecture is the active one; `src/components` contains legacy, unused files.
- **Typing Health:** 219 usages of `any` across the codebase.
- **Logging Health:** 50 usages of `console.*` (mostly for errors and debugging).
- **Giant Files (>400 lines):** 17 files, most notably:
  - `server/index.js` (2466 lines) - MASSIVE backend monolith.
  - `src/modules/Purchases/Suppliers/index.tsx` (1202 lines).
  - `src/data/translations.ts` (757 lines).
  - `src/modules/Sales/POS/index.tsx` (711 lines).
  - `src/modules/Inventory/components/StockOperations.tsx` (657 lines).
- **Unused Dependencies:** 14 (mostly `@capacitor/*` mobile packages, `@zxing/*`, `localtunnel`, `xlsx`, `clsx`, `tailwind-merge`).

_Note: Knip falsely flags server entry points (`server/index.js`, `server/db.js`, `electron-main.cjs`, `preload.js`) as unused because they are not imported by the Vite frontend graph. Do NOT delete these._

---

## 2. Full Inventory Table (Key Directories Summarized)

| Path                              | Purpose                                          | Approx Lines | Dead Code? | Risk if removed                    |
| --------------------------------- | ------------------------------------------------ | ------------ | ---------- | ---------------------------------- |
| `server/index.js`                 | Express server, Websockets, Monolith backend     | 2466         | No*        | **High**                           |
| `server/db.js`                    | SQLite schema and initialization                 | 150          | No*        | **High**                           |
| `server/routes/*`                 | Backend route controllers (Inventory, POS, etc.) | ~600         | No*        | **High**                           |
| `src/modules/Sales/POS`           | Core Point of Sale, Cart, Checkout               | ~2500        | No         | **High**                           |
| `src/modules/Sales/Customers`     | CRM, Debts, Customer Ledger                      | ~1200        | No         | **High**                           |
| `src/modules/Inventory`           | Product management, AI Reorder, Stock Operations | ~3000        | No         | **High**                           |
| `src/modules/Reports`             | Financial analytics, P&L, Sales Register         | ~1500        | No         | **Medium** (Some reports unneeded) |
| `src/modules/Purchases/Suppliers` | Supplier management, POs, OCR Invoices           | ~3500        | No         | **Low** (Out of scope for v1)      |
| `src/modules/MobileApp`           | Companion app views (Scanner, POS)               | ~1500        | **Yes**    | **Low**                            |
| `src/modules/Settings`            | App configuration, Users, Backup                 | ~800         | No         | **High**                           |
| `src/components/Settings`         | Legacy settings architecture                     | ~500         | **Yes**    | **Low**                            |
| `src/modules/Loans` & `Assets`    | Treasury and Asset management                    | ~700         | No         | **Low** (Out of scope for v1)      |
| `src/shared/utils`                | Shared formatters, parsers (`parseProduct.ts`)   | ~2000        | No         | **High**                           |
| `src/core/financial`              | Core math (Cart, Ledger, Taxes)                  | ~500         | No         | **High**                           |
| `src/ai`                          | Gemini AI Agents (Restock, Assistant)            | ~500         | No         | **Low** (Nice to have)             |

---

## 3. Structural Problems

1. **Architecture Schism:** The app shifted from a standard `src/components/*` structure to a domain-driven `src/modules/*` structure. Legacy code (like `src/components/Settings` and `src/components/Invoices.tsx`) was left behind and is now dead.
2. **God File Anti-Pattern:** `server/index.js` handles Express setup, WebSocket connections, raw AI processing, and embedded database queries in 2,400+ lines. It should eventually be split into `server/routes/`.
3. **Mobile App Abandonment:** The entire `src/modules/MobileApp` and all Capacitor dependencies are sitting unused in the browser build.
4. **Over-Engineering in Suppliers:** The `Suppliers` module includes a complex OCR extraction system for invoices, which is massive overkill for a simple v1 supermarket.
5. **Typescript `any` Leaks:** `src/api/client.ts` has 28 uses of `any`, defeating type safety at the network boundary.

---

## 4. Feature Decision Matrix (For Single-Store Supermarket V1)

| Feature/Module             | Files                                                | Status  | Decision           | Reason                                     | Risk   |
| -------------------------- | ---------------------------------------------------- | ------- | ------------------ | ------------------------------------------ | ------ |
| **POS / Sales**            | `src/modules/Sales/POS`                              | works   | **KEEP**           | Essential for checkout operations.         | High   |
| **Products & Stock**       | `src/modules/Inventory`                              | works   | **KEEP**           | Core item management.                      | High   |
| **Customers & Debts**      | `src/modules/Sales/Customers`                        | works   | **KEEP**           | Credit sales are crucial for local stores. | High   |
| **Returns**                | `src/modules/Returns`                                | works   | **KEEP**           | Basic retail requirement.                  | High   |
| **Profit & Sales Reports** | `ProfitAndLossReport.tsx`, `SalesRegisterReport.tsx` | works   | **KEEP**           | Minimum required analytics.                | High   |
| **Settings Core**          | `src/modules/Settings`                               | works   | **KEEP**           | App configuration and backups.             | High   |
| **Gemini AI Restock**      | `src/ai/agents/RestockAgent.ts`                      | works   | **KEEP**           | Simple implementation; requested by user.  | Low    |
| **Mobile App (Scanner)**   | `src/modules/MobileApp`                              | dead    | **DELETE-LATER**   | Unused; out of scope for V1.               | Low    |
| **Suppliers / POs**        | `src/modules/Purchases`                              | bloated | **HIDE**           | Too complex for simple V1.                 | Low    |
| **Supplier Invoice OCR**   | `.../components/OCR`                                 | bloated | **DELETE-LATER**   | Massive overkill for simple store.         | Low    |
| **Extra Reports**          | `TreasuryReport`, `Assets...`                        | works   | **HIDE**           | Clutters UI for simple operations.         | Low    |
| **Loans & Assets**         | `src/modules/Loans`, `Assets`                        | works   | **HIDE**           | Not needed for basic supermarket.          | Low    |
| **Loyalty Points**         | In Customer Profiles                                 | works   | **HIDE**           | Out of scope for V1.                       | Low    |
| **Multi-tier Pricing**     | DB Schema / UI                                       | works   | **NEEDS DECISION** | Deeply tied to the DB Schema.              | Medium |

---

## 5. Recommended Safe Deletion Order (Later Phase, NOT NOW)

When we are ready to trim the fat, we should follow this sequence to avoid breaking the build:

1. Uninstall unused mobile and utility packages (`npm uninstall @capacitor/core @capacitor/camera ... xlsx localtunnel`).
2. Delete `src/components/Settings` and other dead files flagged by Knip.
3. Delete `src/modules/MobileApp` entirely.
4. Remove OCR logic (`src/modules/Purchases/Suppliers/components/OCR`).
5. (Optional) Fully remove `Loans`, `Assets`, and `Purchases` if decided they will never return.

---

## 6. Open Questions / NEEDS DECISION

- **Multi-tier Pricing:** The database and models support `wholesalePrice`, `semiWholesalePrice`, and `creditPrice`. For a simple supermarket, this is visual clutter. Do we _hide_ these fields in the UI, or do we _remove_ them entirely from the DB schema and Typescript interfaces? (Hiding is safer; removing requires DB migrations).
- **Loans / Assets / Treasury:** Currently marked to HIDE. Should we completely strip `src/modules/Loans` and `src/modules/Assets` from the codebase, or just hide their sidebar navigation links?
- **Server Monolith (`server/index.js`):** It's 2,466 lines. Should we invest time later to extract its routes into `server/routes/`, or leave it alone since it works?

```

## File: docs/QUALITY_GATE_MAP.md

```markdown
# SuperPOS Quality Gate Map

This document outlines how the existing quality checks should be used across different stages of development.

## LOCAL GATE

- Run `npm run verify` before pushing meaningful code changes.
- `JWT_SECRET` is required for local verify/tests/pre-commit.
- Use only dummy local secrets.
- Never commit real secrets.

## PR GATE

- PR must be small and focused.
- CI, Verify, and CodeQL/code-quality must pass.
- Fix only issues caused by current patch in the same PR.

## MAIN GATE

- After merge, `main` must remain green.
- If `main` fails, stop new feature work and investigate first.

## DEEP CHECKS

- Do not add heavy checks randomly.
- Use deep checks for:
  - security
  - financial correctness
  - database migrations
  - offline sync
  - backup/restore
  - major refactors

## FAILURE RULES

- Current patch failure: fix in same PR.
- Old unrelated issue: document as follow-up.
- CI/config/secrets issue: separate CI hygiene patch.
- Accidental `package-lock.json` change: restore it.
- Do not mix refactor, tests, CI, and features in one patch.

```

## File: docs/money-cents-migration-audit.md

```markdown
# SuperPOS Money Cents Migration Audit

## Current status

SuperPOS currently stores financial values as `REAL` (floating-point) in SQLite. This can lead to rounding errors. A migration is planned to convert all money values to `INTEGER` cents.

## REAL columns found

From `server/db.js`, the following `REAL` columns exist:

- **products**: `buyPrice`, `sellPrice`, `creditPrice`, `wholesalePrice`, `semiWholesalePrice`
- **customers**: `creditLimit`, `currentDebt`, `creditBalance`, `lifetimeValue`
- **documents**: `amount`
- **ledger**: `debit`, `credit`
- **transactions**: `amount`, `remainingDebt`
- **stock_ledger**: `qty_change`, `valuation_rate`
- **inventory_adjustments**: `valueDiff`

## Classification table

| Table                 | Column             | Current Type | Classification    | Migrate to Cents? | Notes                       |
| --------------------- | ------------------ | ------------ | ----------------- | ----------------- | --------------------------- |
| products              | buyPrice           | REAL         | MONEY_AMOUNT      | Yes               | Core product pricing        |
| products              | sellPrice          | REAL         | MONEY_AMOUNT      | Yes               | Core product pricing        |
| products              | creditPrice        | REAL         | MONEY_AMOUNT      | Yes               | Core product pricing        |
| products              | wholesalePrice     | REAL         | MONEY_AMOUNT      | Yes               | Core product pricing        |
| products              | semiWholesalePrice | REAL         | MONEY_AMOUNT      | Yes               | Core product pricing        |
| customers             | creditLimit        | REAL         | MONEY_AMOUNT      | Yes               | Customer limits             |
| customers             | currentDebt        | REAL         | MONEY_AMOUNT      | Yes               | Customer debt tracking      |
| customers             | creditBalance      | REAL         | MONEY_AMOUNT      | Yes               | Customer balance            |
| customers             | lifetimeValue      | REAL         | MONEY_AMOUNT      | Yes               | Customer analytics          |
| documents             | amount             | REAL         | MONEY_AMOUNT      | Yes               | Document totals             |
| ledger                | debit              | REAL         | MONEY_AMOUNT      | Yes               | Accounting ledgers          |
| ledger                | credit             | REAL         | MONEY_AMOUNT      | Yes               | Accounting ledgers          |
| transactions          | amount             | REAL         | MONEY_AMOUNT      | Yes               | Payment amounts             |
| transactions          | remainingDebt      | REAL         | MONEY_AMOUNT      | Yes               | Debt tracking               |
| stock_ledger          | qty_change         | REAL         | QUANTITY          | No                | Do not migrate (quantity)   |
| stock_ledger          | valuation_rate     | REAL         | RATE_OR_UNIT_COST | Yes               | Unit cost in currency       |
| inventory_adjustments | valueDiff          | REAL         | MONEY_AMOUNT      | Yes               | Adjustment value difference |

## Source usage map

- The product price fields (`buyPrice`, `sellPrice`, etc.) are heavily accessed across POS and Inventory modules (`src/modules/Sales/POS`, `src/modules/Inventory`).
- Customer debt fields are used in `src/modules/Sales/Customers` and checkout logic.
- `amount`, `debit`, and `credit` are prevalent in Treasury, Reports, and Checkout computations (`src/core/financial`, `server/checkoutLogic.js`, `server/routes/posRoutes.js`).
- Computations involving these fields often occur in `src/core/financial` functions.

## Migration risks

- **Rounding Errors**: Converting from floats to integers might expose pre-existing fractional inaccuracies (e.g. `10.005` vs `10.01`).
- **Downtime / Schema Locking**: Modifying large tables might lock SQLite if not done carefully.
- **Data Inconsistencies**: If API and DB are out of sync during deployment, incorrect multipliers (x100) could be applied twice or missed entirely.
- **Client Disconnect**: Offline Dexie tables need to be migrated in sync with server changes.

## Recommended migration phases

### M1 — Expand schema

Add new INTEGER cents columns beside old REAL columns.
Backfill cents columns from REAL using Math.round(value * 100).
Make migration idempotent.
Do not delete old columns yet.

### M2 — Dual-write

Update server writes so both old REAL and new cents columns are written.
Keep API response shape unchanged initially.
Add tests comparing REAL compatibility values to cents.

### M3 — Read-from-cents

Server reads cents columns as source of truth.
API still returns decimal money values unless frontend is migrated.

### M4 — Frontend/domain migration

Move shared types gradually toward cents where appropriate.
UI formats using fromCents/formatMoney.

### M5 — Deprecate old REAL

Stop relying on old REAL columns.
Only after backup + validation.

### M1 implementation status

Added nullable INTEGER cents columns beside existing REAL columns.
Backfill is idempotent and only fills NULL cents values from non-NULL REAL values.
Existing REAL columns remain untouched.
Application reads and API response shapes are unchanged.
qty_change remains quantity and is not migrated to cents.
valuation_rate has valuationRateCents because it is currency per unit.

### M2 implementation status

Added idempotent SQLite triggers for each money REAL column and cents INTEGER column pair.
INSERT writes to old REAL columns now synchronize cents columns automatically.
UPDATE writes to old REAL columns now synchronize cents columns automatically.
Existing API response shapes remain unchanged.
Application reads still use old REAL columns in this phase.
qty_change remains a quantity and has no cents trigger.
valuation_rate is synchronized into valuationRateCents because it is currency per unit.

### M3 implementation status

Safely migrated specific application read paths to prefer cents columns:

- `server/routes/posRoutes.js` (checkout item prices and customer balance limits)
- `server/routes/inventoryRoutes.js` (ledger debit/credit balance reads)
- `server/routes/reportRoutes.js` (product valuation buyPrice)
  API response shapes remain perfectly preserved as decimal floats.
  Legacy REAL columns remain in place, and M2 triggers remain active.
  `qty_change` remains treated as quantity only.

### M4 implementation status

Broader read-path migration to integer cents. All internal financial calculations now use cents where cents columns exist.

#### Migrated read paths in M4

- `posRoutes.js` `/sales/today`: SQL now uses `valuationRateCents` with COALESCE fallback, returns `fromCents()` at boundary
- `inventoryRoutes.js` `/inventory/valuation`: uses `buyPriceCents` via `readMoneyCents`, cents arithmetic for totals
- `inventoryRoutes.js` `/inventory/adjust`: `unitCost` reads `buyPriceCents`, `valueDiff` computed via `mulCents`, decimal conversion only at write/response boundary
- `inventoryRoutes.js` `/inventory/adjustments`: `totalValueDiff` sum uses `valueDiffCents` via `readMoneyCents`
- `inventoryRoutes.js` `/inventory/sessions`: SQL `SUM` uses `valueDiffCents` with COALESCE fallback
- `inventoryRoutes.js` `/inventory/sessions/:id`: `totalValueDiff` sum uses `valueDiffCents` via `readMoneyCents`
- `inventoryRoutes.js` `/customers/:id/payment`: debt validation reads `currentDebtCents` via `readMoneyCents`
- `statsService.js` `getLiveTickerData`: daily revenue uses `amountCents` via SQL COALESCE, profit computed as integer cents

#### Paths intentionally left on legacy REAL columns

- `reportRoutes.js` `/reports/summary`: prices/costs read from JSON payloads inside `documents.details` — cannot use cents columns without JSON format migration
- `reportRoutes.js` `/reports/top-products`: same JSON payload issue
- `posRoutes.js` `/returns`: sale item prices from `JSON.parse(origDoc.details)` — JSON payload; already uses `toCents()` conversion
- `reportRoutes.js` `/reports/low-stock`: display-only, returns raw product rows
- `reportRoutes.js` `/reports/movements`: display-only, returns raw stock_ledger rows
- `inventoryRoutes.js` GET `/products`, `/ledger`, `/customers`, `/documents`, `/transactions`: display-only, raw rows
- `treasuryRoutes.js` write paths: receive values from request body, triggers handle cents sync
- `systemRoutes.js` `/doctor/diagnose`: SQL comparison `buyPrice > sellPrice` — display-only diagnostic, deferred to M5
- `inventoryRoutes.js` `/purchase`: input values from request body, writes to REAL columns, triggers sync
- `inventoryRoutes.js` POST/PUT `/products`: input values from request body, writes to REAL columns, triggers sync

#### Behavioral tests added

Tests proving that when cents and legacy REAL columns disagree, cents are preferred:

- buyPriceCents vs buyPrice disagreement
- debitCents/creditCents vs debit/credit disagreement
- amountCents vs amount disagreement
- valuationRateCents vs valuation_rate disagreement
- Fallback to legacy REAL when cents is NULL
- qty_change confirmed to have no qtyChangeCents column
- M2 triggers confirmed still active (30+ triggers)

#### Confirmations

- API response shapes remain unchanged (decimal floats at boundary)
- Legacy REAL columns remain in place
- M2 triggers remain active
- `qty_change` remains quantity-only, no `qtyChangeCents`

### M5 implementation status

Completed the migration of JSON payloads (e.g. `documents.details`) to use explicit integer cents going forward.

- **JSON payload cents fields added**: `priceCents`, `costCents` appended to `POST /checkout` cart details, and `lineRefundCents`, `lineCogsCents` appended to `POST /returns` return details. Legacy decimal fields were retained.
- **Reports migrated to JSON cents-first reads**: `reportRoutes.js` `/reports/summary` and `/reports/top-products` fully converted to internal integer cents accumulators, favoring `readJsonMoneyCents()`.
- **Historical/experimental JSON fallback behavior**: Added fallback logic that uses `toCents()` on legacy decimal JSON fields if new cents keys are missing or invalid.
- **Tests added**: `server/tests/moneyCentsM5JSON.test.js` proves `readJsonMoneyCents` prefers valid integer cents, falls back correctly, and that reports prefer JSON cents when JSON cents and decimals disagree.
- **Confirmations**:
  - API response shapes remain perfectly unchanged.
  - Legacy DB REAL columns remain untouched (deferred to M6).
  - M2 triggers remain fully active.
  - `qty_change` remains quantity-only.

### M6 final status (Closeout)

The Money Cents migration is now **safely closed** under Option A (Legacy REAL Deprecated).

- **Final Migrated Areas**: All server-side internal financial calculations, including JSON payloads and checkout logic, now prefer and use integer cents as their source of truth where available.
- **Legacy REAL fields**: All legacy REAL columns (e.g. `buyPrice`, `currentDebt`, `amount`) are still present in the schema.
- **Why they remain**: They are kept for backward compatibility (Option A). The frontend and mobile apps still read and write decimal formats to the API, and some display-only reporting routes pass DB rows directly.
- **Deprecated Status**: Legacy REAL columns are now officially **deprecated**. Future feature development should rely exclusively on their `*Cents` counterparts in the backend.
- **M2 Triggers**: Remain fully active. All legacy writes are reliably mirrored to the new cents columns automatically, guaranteeing data integrity during this hybrid phase.
- **Destructive Cleanup**: Not performed in M6. Deleting the legacy columns and dropping the M2 triggers is deferred to a future comprehensive cleanup phase, pending frontend and synchronization migrations.
- **qty_change**: Confirmed once again to remain quantity-only.
- **valuation_rate**: Synchronized strictly to `valuationRateCents` (currency per unit).
- **JSON Cents**: Fully migrated. Legacy fields have fallback protection, and new documents explicitly write explicit `priceCents`/`costCents`/`lineRefundCents`/`lineCogsCents`.
- **Recommended Next Task**: Implementing supermarket sale price rounding rules (5 DA / 10 DA style).

### Supermarket sale price rules

- Purchase prices (`buyPrice`) may be decimal.
- Sale prices are normalized upward to the nearest 5 DA.
- Sale prices must be strictly greater than `buyPrice` after normalization.
- The rule applies to `sellPrice`, `creditPrice`, `wholesalePrice`, and `semiWholesalePrice`.
- The rule does not apply to `buyPrice` or `valuation_rate`.
- Cents storage remains the internal financial source. `sellPriceCents` matches the exact normalized value.
- Future settings may allow nearest 1 / 5 / 10 DA, but the default is 5 DA.

### P0.2-B Checkout Money Invariants

- Backend strictly rejects negative `amountPaidCents` and negative `cartTotalCents` at `POST /checkout`.
- Zero totals (e.g., debt settlement flows) remain supported where existing routes permit them.
- Legacy REAL columns, M2 triggers, Auth, SyncEngine, and delete logic remain untouched.

```

## File: quality-baseline.json

```json
{
  "schemaVersion": 2,
  "tscErrors": 0,
  "testFiles": 146,
  "tests": 721,
  "coverage": {
    "lines": 62.19,
    "statements": 61.36,
    "functions": 54.5,
    "branches": 49.72
  },
  "coverageTolerance": 0.85,
  "note": "tests use numTotalTests; tolerance 0.85 accommodates cross-machine drift up to 0.78 between Windows dev and Ubuntu CI runners; tightened after Treasury Cents Migration"
}

```

