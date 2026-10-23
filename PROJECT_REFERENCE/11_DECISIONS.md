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

## ADR-SPRINT-2-HARDENING-01 - Checkout, Ledger, and Shift Security Hardening

**Date:** 2026-09-19
**Decision:** Close the loop on Sprint 2 with strict database-level invariants, security, and unified Z-Report architecture.
**Context:**
During the completion of the POS V2 Z-Report and Shift closing features, several major security and architectural gaps were identified. Relying solely on application-level code for concurrency and inventory was insufficient, and the backdoor for E2E testing posed a critical security risk.

**Decision:**

1. **Idempotency Guarantee:** Network retries must never double-bill. idempotencyKey is strictly enforced.
2. **Database Triggers for Inventory:** Inventory adjustments (stock deduction/addition) are now strictly enforced via SQLite triggers (after_sale_insert_update_stock, etc.) instead of application logic, guaranteeing atomicity at the engine level.
3. **Rate Limiting:** Auth endpoints and critical checkout paths are protected by strict rate limiters (e.g., max 5 attempts for PIN login) to prevent brute-force attacks.
4. **Environment Security Guard (Backdoor Closure):** The E2E_TEST backdoor that bypassed auth logic (e.g., mustChangeCredentials) was structurally disabled for production by reading it via a strict isTestEnvironment.js check rather than inline process.env.
5. **Double-Close Shift Guard:** Closing a shift requires the strict matching of shiftId in the UPDATE statement. A blind status='open' update is forbidden, preventing cross-cashier accidental closures.
6. **Unified Z-Report Contract:** The Z-Report response is standardized to compute expectedCashCents, closingCashCents, and cashDiffCents deterministically from the ledger/documents, avoiding ad-hoc calculations in the frontend.

## ADR-RETIRE-LEGACY-MONEY-01

**Date:** 2026-09-20
**Decision:** Do NOT blindly strip legacy float columns and M4Audit guards; update the test expectations explicitly instead.
**Context:**

1. A cleanup branch (chore/retire-legacy-money-columns) attempted to remove COALESCE(cents, ROUND(legacy * 100)) fallbacks from parseProduct.ts, inventoryRoutes.js, and statsService.js.
2. The CI gate failed because:
   - M4Audit tests explicitly assert that the application _uses_ the
     eadMoneyCents fallback.
   - parseProduct unit tests explicitly assert reading debt (legacy) when debtCents is missing.
3. A live production database query proved that customers_missing_cents is exactly `0` (currentDebtCents IS NULL AND currentDebt IS NOT NULL).
4. A full codebase scan (grep -rn "readMoneyCents") revealed that the legacy fallback is still deeply embedded in critical checkout paths (posService.js, posRoutes.js).

**Decision:**

1. The cleanup branch is rejected. Legacy column retirement is NOT a cosmetic cleanup but a structural migration.
2. The legacy guard tests in moneyCentsM4Audit.test.js and expectations in parseProduct.test.ts must be explicitly removed or updated in the same commit that retires the fallback code.
3. Retiring `readMoneyCents` from critical financial paths (posService, posRoutes) is a high-risk operation. It requires a dedicated branch, explicit architectural sign-off, and strict isolation per AGENTS.md ("Financial Review Required"). It must never be bundled into a general cleanup.

## ADR-BUILD-01 — Suspend Retool delegation

**Date:** 2026-09-29
**Status:** Accepted
**Accepted by:** Owner (direct instruction, 2026-09-29)

**Context:**

1. The owner ordered the Retool Pro Workflow delegation path to be suspended.
2. Work now runs between the owner, Antigravity (local executor) and GitHub only.

**Decision:**

1. Retool delegation is SUSPENDED. Antigravity executes directly under the Hard Rules and must not invoke Retool workflows.
2. The "Fallback path" bullet in `AGENTS.md` declares the suspension explicitly; the rest of the protocol is unchanged.

**Consequences:**

- Every task arrives as a ready-to-run instruction from the architecture review session; Antigravity does not regenerate designs.
- Re-enabling Retool requires a new ADR that supersedes this one.

## ADR-BUILD-02 — Git is the only carrier of work; packaging and build waves

**Date:** 2026-09-29
**Status:** Accepted
**Accepted by:** Owner (2026-09-29)

**Context:**

1. Work is done on two machines (shop and home). Project folders were being copied by hand, and a shop-machine audit found a copy at the wrong path, an empty second copy, and a database file that lives outside the repository.
2. Packaging audit findings: `package.json` has no `electron`, `electron-builder` or installer script; `electron-builder.yml` does not include `preload.js` in `files`; its `publish` target points at a repository the owner does not control; `electron-main.cjs` starts the server with `fork`, which runs on Electron's bundled Node and cannot load `better-sqlite3` compiled for the Node version in `.nvmrc`.
3. `npm run verify:ci` (the gate) does not run `build`; CI runs `verify:ci:full`.

**Decision:**

1. GitHub is the ONLY carrier of work between machines (see the Multi-machine section of `AGENTS.md`). Copying the folder is retired.
2. Waves run one at a time, one branch and one PR each, in this order:
   - A: governance only (this ADR, the Multi-machine section, doc and message corrections).
   - C: Electron packaging (`electron` and `electron-builder` in `devDependencies` at exact pinned versions, a `dist:win` script with `--publish never`, `preload.js` in `files`, the `publish` block removed).
   - E: a GitHub Actions workflow on `windows-latest` that builds the installer from a pushed commit.
   - F: the Android decision (Capacitor or Expo) is recorded in its own ADR BEFORE any implementation.
3. Cancelled or deferred: the repository-hygiene wave (`.gitignore`, `.gitattributes`) is cancelled because both files were verified sound; making the server address runtime configuration is deferred and is not scheduled.
4. Owner approval (AI Constraint 8) is granted for adding `electron` and `electron-builder` only, at exact pinned versions. `electron-updater` is NOT approved and no auto-update or `publish` configuration is added.
5. The packaged server is started with a bundled `node.exe` whose version equals `.nvmrc` (24.16.0), not with `fork` on Electron's Node, so that `better-sqlite3` is loaded by the same Node it was built for.
6. Installers are never published from a local machine; release installers come from CI (wave E).

**Consequences:**

- Each wave is reviewed and merged by the owner before the next opens (Hard Rule 10).
- Wave C must be verified by running the built installer on the shop machine before merge.
- The installer is built without `VITE_API_URL` set, and without machine-local `.env` values.
- Changing this order requires a new ADR written first (Hard Rule 9).

## ADR-BUILD-03 — `main` is the integration branch again; the long-lived feature branch is retired

**Date:** 2026-09-29
**Status:** Accepted
**Accepted by:** Owner (merged PR #173 into `main`)

**Context:**

1. PR #173 squash-merged `feat/pos-desktop-supermarket-v1` into `main` (`86397ff`) and the branch was deleted. After a squash, the branch's commits are no longer ancestors of `main`.
2. PR #174 (governance) was then retargeted to `main` by GitHub and merged into a re-created copy of the old branch.
3. CI runs on pull requests that target `main`.

**Decision:**

1. Every wave branches from an up-to-date `main` and its pull request targets `main`.
2. `feat/pos-desktop-supermarket-v1` is retired: do not push to it or re-create it. Its only content missing from `main` is PR #174, which is synced by this change.
3. Merging stays an owner decision on the GitHub website (normal merge, never auto-merge). An agent merges only on an explicit written instruction in the same session.

**Consequences:**

- The `main-guard` workflow and pull-request CI apply to every wave.
- Release installers are built from a pushed commit on `main` (wave E).
- Changing this needs a new ADR written first (Hard Rule 9).

## ADR-SEC-02 — Targeted Vite security remediation (GHSA-587h-7wmj-h5pm, GHSA-698v-4r3x-3vcv, GHSA-r825-w8mm-5pxw)

**Date:** 2026-10-21
**Status:** Accepted
**Accepted by:** Owner (2026-10-21)

**Context:**

1. Vulnerability disclosures reported against Vite (GHSA-587h-7wmj-h5pm, GHSA-698v-4r3x-3vcv, GHSA-r825-w8mm-5pxw) affecting root Vite (`^8.0.12`) and server transitive Vite via Vitest 5.x.
2. PR #229 (Q-89) was temporarily closed unmerged with its branch preserved (`fix/q89-unpack-desktop-dist` at `3a532959c63c72042b314b4449369fa9cb4826a1`) to allow a standalone, narrowly scoped security remediation directly branched from `origin/main` (`04eb5abdb466278971a360a669354534e9d9eba5`).
3. Execution is authorized exclusively on the HOME machine (`DESKTOP-4VQ68HM`) without affecting shop runtimes or data.

**Decision:**

1. Root `package.json`: Pin direct development dependency `devDependencies.vite` to exact `"8.1.6"`. Add `overrides.vite = "$vite"` alongside existing overrides to align transitive resolutions with the direct specification without triggering npm's `EOVERRIDE` error.
2. Server `server/package.json`: Add `overrides.vite = "8.3.3"` alongside existing overrides to remediate the transitive Vite dependency of Vitest 5.x. Keep Vite development-only, avoid adding `launch-editor` (bundled within Vite), and leave Vitest and other dependency specifications unchanged.
3. Lockfiles: Regenerate targeted lockfile entries using `npm update vite --package-lock-only --ignore-scripts` separately in `server/` and root. Never manually edit lockfiles or run `npm audit fix`.
4. Verification: Validate installed and locked versions via `npm ci`, verify root with `npm audit --audit-level=high`, verify server with `npm run check`, and verify full local gates via `npm run verify:ci` and `npm run verify:ci:full`.
5. Sequencing: Land this remediation via dedicated branch `fix/security-vite-advisories` and pull request. Q-89 reopening and Q-90 remain subsequent separate steps.

**Consequences:**

- Vite security advisories are resolved in both root and server without general dependency churn.
- PR #229 remains closed and unmerged on its preserved commit until this security update lands on `main`.

## ADR-SEC-03 — Resolution of source-map-js and braces advisories (depcheck removal)

**Date:** 2026-10-21
**Status:** Accepted
**Accepted by:** Owner (2026-10-21)

**Context:**

1. During verification of Vite remediation (ADR-SEC-02), root `npm audit --audit-level=high` surfaced two high-severity advisories: `source-map-js` (GHSA-68fv-2mgg-jv7q) and `braces` (GHSA-vfj7-8cjw-p6xm via `depcheck -> findup-sync -> micromatch`).
2. An attempt to downgrade `depcheck` to `1.4.3` (Branch B) was rejected: it failed at runtime (`TypeError: (0 , _minimatch.default) is not a function` due to modern `minimatch` overrides) and introduced a vulnerable nested dependency chain (`scss-parser -> lodash <=4.17.23` with GHSA-r5fr-rjxr-66jc).
3. `depcheck` was identified as used only in optional scripts (`deps:check`, `check:all`), with dead-code analysis already primarily served by `knip`.

**Decision:**

1. `source-map-js`: Upgraded to `1.2.2` via root `package.json` `overrides` (already `1.2.2` in server).
2. `depcheck`: Completely removed from root `devDependencies`.
3. Scripts: Removed the standalone `deps:check` script and removed only `&& npm run deps:check` from composite script `check:all`. All remaining checks (`typecheck`, `lint`, `format:check`, `test:cov`, `build:check`, `deadcode` via knip, `audit:deps`) were strictly preserved.
4. Lockfile: Regenerated root `package-lock.json` cleanly removing `depcheck`, `findup-sync`, `micromatch`, and `braces`.
5. Verification:
   - Root `npm audit --audit-level=high`: exit code 0 (clean, 0 high vulnerabilities).
   - Server `npm audit --audit-level=high`: exit code 0 (`found 0 vulnerabilities`).
   - Server `node ../scripts/with-gate-env.mjs npm run check`: exit code 0 (91 test files, 561 tests passed).
   - Root `npm run verify:ci:full`: exit code 0 (204 test files, 1123 tests passed, ratchet passed, 3 e2e passed, build passed).

**Consequences:**

- All high-severity security advisories (`vite`, `source-map-js`, `braces`) are fully resolved with zero high-severity vulnerabilities remaining.
- All core gate stages and CI verification remain fully intact and green.

## ADR-DESKTOP-CORS-01 — Allow packaged Electron loopback origin http://127.0.0.1:3000

**Date:** 2026-10-22
**Status:** Accepted
**Accepted by:** Owner (2026-10-22)

**Context:**

1. In packaged Windows desktop mode, Electron loads the application from local origin `http://127.0.0.1:${BACKEND_PORT}` (default port 3000) per `electron-main.cjs`.
2. The Chromium renderer sends `Origin: http://127.0.0.1:3000` on API requests (such as `POST /api/auth/login-pin`).
3. `server/config/cors.js` had `http://localhost:5173` and `http://127.0.0.1:5173` in `STATIC_ALLOWED`, but lacked `http://127.0.0.1:3000`, causing CORS middleware to reject packaged desktop API calls with `Error: Not allowed by CORS: http://127.0.0.1:3000`.

**Decision:**

1. Add exact required origin `'http://127.0.0.1:3000'` to `STATIC_ALLOWED` in `server/config/cors.js`.
2. Do not add `localhost:3000`, wildcards, or broaden LAN regex.
3. Add regression tests in `server/__tests__/cors.test.js` covering:
   - Acceptance of `http://127.0.0.1:3000` and all existing allowed static/LAN origins.
   - Rejection of lookalike domains (e.g. `127.0.0.1.attacker.com`), untrusted external hosts, and unapproved ports on loopback.
   - HTTP integration via supertest proving correct `Access-Control-Allow-Origin` header handling.

**Consequences:**

- Packaged desktop application can log in and communicate with local backend seamlessly.
- Zero change to auth/session logic, database invariants, or network security boundaries.

## ADR-AUTH-OWNER-01 — YOUNES POS owner-only sign-in upgrade, verifier-backed recovery, and authentication hardening

**Date:** 2026-10-22
**Status:** Accepted
**Accepted by:** Owner (2026-10-22)

**Context:**

1. SuperPOS desktop is packaged and deployed primarily as a dedicated single-terminal supermarket and retail POS station under the brand `YOUNES POS`.
2. The legacy login interface required selecting an account card from a user directory before entering a 4-digit PIN, creating unnecessary counter friction and exposing user lists in single-operator owner installations.
3. Owner resolution previously lacked a dedicated server-side contract, risking client-side shortcuts (such as hardcoding user ID 1 or blind `users[0]` selection).
4. Packaged desktop installations lack an external email/SMS recovery mechanism. If the owner forgets their PIN, offline recovery previously depended strictly on terminal CLI access (`reset-admin-pin.js`). A GUI-accessible, high-entropy single-use recovery workflow was needed without exposing plaintext secrets or storing reversible credentials.
5. Storage justification for Zero Migrations: The database already contains a general key-value `settings` table (`key TEXT PRIMARY KEY, value TEXT NOT NULL`), and `server/services/settingsSecrets.js` already designates `'admin_recovery_key'` as an unreadable secret key hidden from all API responses. Storing an Argon2 verifier hash in `settings` with key `'admin_recovery_key'` provides cryptographic verifier-only storage without any schema alterations.
6. Session security gaps: Session middleware (`auth.js` and `attachSession.js`) did not reject sessions when an account was disabled (`is_active = 0`), and PIN modifications did not invalidate concurrent sessions or rotate session tokens.
7. PR #233 (loopback CORS origin) was merged into `main` by the owner at `17:22:36Z` (`988cda4`). Work proceeds on fresh feature branch `feat/younes-pos-owner-signin` branched directly from `origin/main`.

**Decision:**

1. **Server-Side Safe Owner Resolution:**
   - Expose `GET /api/auth/owner` to resolve the active administrator (`role = 'admin'` AND `is_active = 1`). Returns `{ ok: true, owner: { id, fullName } }` if exactly one active admin exists.
   - Expose `POST /api/auth/login-owner`: verifies the PIN against the server-resolved active owner, subject to IP and user rate-limiting via `loginThrottle`. Never relies on client-provided IDs or blind array indexing.
2. **Modern Arabic RTL YOUNES POS Owner Sign-In:**
   - Redesign `PinLogin.tsx` into a modern, accessible Arabic RTL interface prominently displaying `YOUNES POS`.
   - On load, query `/api/auth/owner`. In single-owner mode, immediately focus the PIN pad for rapid counter entry.
   - If other active cashiers exist, provide an accessible switch button to reveal the multi-user selection grid.
   - Surface cooldown lockout countdowns in Arabic for HTTP 429 rate-limiting and handle network retries cleanly.
3. **Verifier-Only Single-Use Owner Recovery System:**
   - **Enrollment (`POST /api/auth/recovery/enroll`):** Authenticated owner generates a high-entropy recovery code (e.g. `REC-` + random 16 or 32-byte hex). Requires fresh, rate-limited `currentPin` verification (a valid session alone is insufficient). The server computes an Argon2 hash, encapsulates it with `ownerId` and metadata into a verifier payload, and stores it in `settings` under key `'admin_recovery_key'`. The plaintext code is displayed once to the owner for offline safekeeping.
   - **Recovery (`POST /api/auth/recovery/recover`):** Unauthenticated recovery flow accepting `{ recoveryCode, newPin }`. Subject to rate limiting via `loginThrottle` with fail-closed behavior.
   - **Concurrency-Safe Atomic Consumption & Audit:** Within an atomic SQLite transaction, the server validates the new PIN against `pinPolicy`, checks owner eligibility (`role = 'admin' AND is_active = 1`), verifies the recovery code against the stored verifier, updates the owner's `pin_hash`, revokes all active sessions, writes an audit event to `audit_logs`, and conditionally deletes the verifier:
     `DELETE FROM settings WHERE key = 'admin_recovery_key' AND value = ?`
     If `changes !== 1`, the transaction immediately rolls back and throws `RECOVERY_CONFLICT`, preventing concurrent double-spending or re-enrollment race conditions.
4. **Unified PIN Policy & Explicit Confirmation:**
   - Centralize format and strength rules in `server/services/pinPolicy.js`: New PIN policy strictly requires **6 to 12 digits** (`MIN_PIN_LENGTH = 6`, `MAX_PIN_LENGTH = 12`). Any new PIN submission (user creation, PIN change, owner recovery, CLI reset) with fewer than 6 digits is rejected with `PIN_TOO_SHORT`. Weak patterns (repeated digits like `111111` or sequential runs like `123456`) are rejected with `PIN_TOO_WEAK`.
   - Legacy PIN compatibility: `loginWithPin` allows existing legacy 4-digit PINs to authenticate (`LEGACY_MIN_PIN_LENGTH = 4`), but unconditionally flags `must_change_credentials: 1` if the PIN is under 6 digits or weak, redirecting the user to `ChangePinScreen` to set a compliant 6–12 digit PIN.
   - Remove four-digit auto-submit assumptions across all screens (`PinLogin`, `ChangePinScreen`, recovery modal); require explicit confirmation (clicking "دخول" / "التالي" or pressing Enter).
   - Enforce unified validation across `changePin`, `reset-admin-pin.js`, and the recovery endpoint.

5. **Stale-PIN Write Guard & Atomic Replacement Sessions:**
   - Prior to async Argon2 hashing in `changePin` and `recoverOwnerPin`, the server captures an exact credential snapshot (`expectedPinHash`) and verifies owner eligibility.
   - Inside the SQLite transaction, the credential snapshot and active status are strictly re-verified against live state. If another concurrent request altered the credentials during in-flight hashing, the transaction throws `STALE_CREDENTIALS` and rolls back completely.
   - Replacement session issuance is 100% atomic: `revokeUserSessions()` and `INSERT INTO sessions` execute within the same SQLite transaction as the PIN update, eliminating any window where credentials mutate but session issuance fails.

6. **Session Invalidation, Fail-Closed Throttling & Inactive Account Enforcement:**
   - Throttle service (`loginThrottle.js`) is strictly fail-closed: database or unexpected errors block requests rather than failing open.
   - Session middleware (`auth.js` and `attachSession.js`) verify `user.isActive`. Inactive accounts are immediately rejected and their session cookies cleared.
   - `changePin` and `recoverOwnerPin` execute atomically within transactions, revoking all existing sessions and writing audit logs without swallowing errors. Test fixtures must provide full schemas rather than relying on swallowed errors.

7. **Isolated SQLite Backup & Restore Verification & Revival Semantics:**
   - Validate that backup (`VACUUM INTO`) and the actual application restore path (`restoreBackup` from `backupService.js`) preserve recovery verifier integrity and session tables without database corruption, proven via `backupRestoreRecoveryConsistency.test.js`.
   - Documented restore semantics: Restoring an older backup snapshot revives the exact credential hash and recovery verifier captured at backup time, while post-backup credential rotations and consumed recovery codes are superseded and discarded.
   - Automated GUI validation provided via isolated, mandatory Playwright suite `e2e/owner-auth.spec.ts` (with explicit navigation, logout, and full recovery round-trip).

8. **Validation Provenance:**
   - Git tree hashes (`git write-tree`) recorded before and after commit to prove that pre-commit hooks preserve exactly the tested repository content.

**Consequences:**

- Production-grade, zero-migration owner authentication for YOUNES POS.
- High-entropy, single-use recovery mechanism without plaintext secret exposure.
- Fully synchronized session invalidation and account deactivation across all application pathways.

## ADR-MONEY-INPUT-01 — Strict validation of shift money inputs (opening float, actual cash, cash-event amounts) and permission middleware restoration

**Date:** 2026-10-23
**Status:** Accepted
**Accepted by:** Owner

**Context:**

1. **Vulnerability in Shift Monetary Inputs:** Static analysis and empirical verification on `main` (@ `595819b`) revealed that `server/routes/shift.routes.js` extracts `openingFloatCents`, `actualCashCents`, `amountCents`, and cash-event `type` directly from `req.body` without type, boundary, or sanity checks.
2. **Empirical Measurement Findings on Migrated SQLite Database:** Calling shift service functions with edge-case and invalid inputs demonstrated silent data corruption:
   - **(a) False-Success on Non-Numbers:** `closeShift` accepts `NaN`, `null`, `undefined`, and `"abc"`, storing `null` in `actual_cash_cents` and posting two zero-cent ledger rows (`debitCents: 0, creditCents: 0`) under `cash_over_short` and `cash` accounts, generating false-success closed shifts with corrupted accounting records.
   - **(b) Fractional Cents Reaching Ledger:** Fractional cent amounts (e.g. `actualCashCents = 1.5`) reach the ledger as `debitCents = 998.5` (SQLite type: `real`), violating the integer-cents financial invariant.
   - **(c) Negative and Arbitrary Inputs:** Negative numbers (e.g. `-1`) are accepted into `opening_float_cents` and cash-event amounts; arbitrary types (e.g. `type = 'unknown'` or `123`) are accepted into `shift_cash_events.type`, corrupting history.
   - **(d) Check Constraint Failures:** Out-of-bounds numbers (e.g. `1e21`) cause SQLite CHECK constraint failures at write time rather than clean HTTP 400 rejection.
3. **Trigger Invariant Confirmation:** Full-text analysis of `server/migrations/0029_cents_not_null.sql` confirmed that `postLedgerEntry` writes `debitCents` and `creditCents` authoritatively. The triggers (`trg_money_cents_ledger_debit_ai/_au`, `credit_ai/_au`) guard against NULL or zero cents when legacy REAL columns are populated; they never overwrite authoritative non-zero integer cents posted by `postLedgerEntry`.
4. **Defense-in-Depth Gap:** `server/routes/shift.routes.js` currently defines a temporary shim `const requirePermission = () => requireAuth;`, completely bypassing route-level RBAC checks and deferring authorization entirely to internal service checks.
5. **Scope:** Task `MONEY-INPUT-1` (Q-44 part A + F-05), tier T2. This phase is documentation and ADR only — no production code changes until written owner approval.

**Decision:**

1. **Decide, Do Not Delegate — Strict Integer Cents Parser (`server/lib/parseCents.js`):**
   - Centralized utility `parseCents(value, { min, max, fieldName })`.
   - **Strict Type Invariant:** Accepts **ONLY** `typeof value === 'number' && Number.isSafeInteger(value)`.
   - Numeric strings (e.g. `"5000"` or `"abc"`), floats, `NaN`, `Infinity`, booleans, `null`, `undefined`, objects, and arrays are **unconditionally rejected**.
   - Enforces `value >= min` and `value <= max`.
   - Returns `{ ok: true, value }` on success, or `{ ok: false, code: 'INVALID_AMOUNT', field: fieldName }` on failure.

2. **Service Layer Typed Error Throwing:**
   - In `server/services/shift.service.js`, invalid monetary inputs or missing required fields strictly throw typed errors:
     - Amounts: `class InvalidAmountError extends Error` (code `'INVALID_AMOUNT'`, `field`).
     - Cash-event types: `class InvalidInputError extends Error` (code `'INVALID_TYPE'`, `allowed: ['cash_in', 'cash_out']`).
   - Non-route callers (CLI scripts, background jobs, worker threads) cannot bypass validation or receive false successes.
   - Route handlers in `shift.routes.js` catch `InvalidAmountError` and `InvalidInputError` and map them deterministically to HTTP 400 with their respective structured error payload (`{ code: 'INVALID_AMOUNT', field: err.field }` or `{ code: 'INVALID_TYPE', allowed: err.allowed }`).

3. **Ceiling and Operational Boundaries (Proposed, Pending Owner Confirmation):**
   - Ceiling: `max = 1_000_000_000` cents (10,000,000 DZD / 1 billion centimes) for `openingFloatCents`, `actualCashCents`, and `amountCents`. _(Owner may adjust this ceiling value)._
   - `openingFloatCents`: `min: 0`, `max: 1_000_000_000` cents.
   - `actualCashCents`: `min: 0`, `max: 1_000_000_000` cents.
   - `amountCents` (cash events): `min: 1` (strictly positive, `amount > 0`), `max: 1_000_000_000` cents.

4. **Frontend Hardening Scope (`ShiftCloseModal.tsx`):**
   - `ShiftCloseModal` input handling is updated as a minimal frontend safety change:
     (a) Blocks confirm when the entered value is `NaN`, negative (`< 0`), or above `10_000_000` DZD (`> 1_000_000_000` cents).
     (b) Displays the server error message clearly (handling `INVALID_AMOUNT`) instead of failing silently.
   - Stops sending `openingFloatCents` in the close request payload from `ShiftsAPI.closeShift`.
   - Add a frontend unit test in `src/modules/Sales/POS/components/__tests__/ShiftCloseModal.test.tsx` verifying rejection and error display on HTTP 400.

5. **Close Route Ignores `openingFloatCents`:**
   - In `POST /api/shifts/:id/close`, `req.body.openingFloatCents` is **completely ignored** (not validated, not used).
   - `shift.service.js` continues reading the authoritative `opening_float_cents` directly from the database shift record.

6. **Restoration of `requirePermission` & Behavior Contract:**
   - Replace the shim in `shift.routes.js` with `const { requirePermission } = require('../middleware/requirePermission');`.
   - **Behavior of `server/middleware/requirePermission.js`:**
     (a) **No session:** `!req.user` -> returns HTTP 401 `{ code: 'UNAUTHENTICATED' }`.
     (b) **Session without permission:** `!hasPermission(req.user, permission)` -> returns HTTP 403 `{ code: 'FORBIDDEN', requiredPermission: permission }`.
     (c) **Admin with `'*'`:** `req.user.role.permissions.includes('*')` -> evaluates to true in `hasPermission()`, calls `next()`.
     (d) **Legacy JWT users with string role:** When `req.user.role` is a string (e.g. `'cashier'` where `user.role.permissions` is `undefined`), `hasPermission` checks `if (!user || !user.role || !Array.isArray(user.role.permissions)) return false;` and evaluates strictly to `false` without checking `role === 'admin'`, so `requirePermission` rejects unconditionally with HTTP 403 `{ code: 'FORBIDDEN', requiredPermission: permission }`.
   - **Test Suite Continuity:** Existing `shiftRoutes.test.js` tests must pass unchanged (in test mode, `x-test-role: cashier` injects `permissions: ['*']` via `auth.js`).
   - **Real Session Test:** Add a dedicated integration test proving that a real authenticated cashier session lacking `shift:open` / `shift:close` / `shift:cash_event` receives HTTP 403 from the route layer without mock headers.
   - Route and Permission Matrix:
     | Endpoint                     | HTTP Method | Route Guard Middleware                  | Required Permission   | Service Check                              |
     | ---------------------------- | ----------- | --------------------------------------- | --------------------- | ------------------------------------------ |
     | `/api/shifts/current`        | `GET`       | `requireAuth`                           | Authenticated session | `findOpenShiftForCashier`                  |
     | `/api/shifts/open`           | `POST`      | `requirePermission('shift:open')`       | `shift:open`          | `hasPermission(actor, 'shift:open')`       |
     | `/api/shifts/:id/cash-event` | `POST`      | `requirePermission('shift:cash_event')` | `shift:cash_event`    | `hasPermission(actor, 'shift:cash_event')` |
     | `/api/shifts/:id/close`      | `POST`      | `requirePermission('shift:close')`      | `shift:close`         | `hasPermission(actor, 'shift:close')`      |

7. **Closed Enum for Cash-Event Type:**
   - Restrict cash-event `type` strictly to the closed set: `['cash_in', 'cash_out']`.
   - Any unknown, empty, or differently cased type throws `InvalidInputError('INVALID_TYPE', ['cash_in', 'cash_out'])` and returns HTTP 400 `{ code: 'INVALID_TYPE', allowed: ['cash_in', 'cash_out'] }`.

8. **Read-Only Data-Check Audit Queries (For Future DB Inspection):**
   - The following read-only queries are defined for auditing existing shop databases. They are to be executed **strictly on a separate copy of the shop database, only after explicit owner permission**, and **NEVER** run on live production databases during this PR:
     ```sql
     -- 1. Check for non-integer opening float or actual cash in shifts
     SELECT COUNT(*) FROM shifts WHERE typeof(opening_float_cents)!='integer' OR typeof(actual_cash_cents) NOT IN ('integer','null');

     -- 2. Check for non-integer amounts, non-positive amounts, or invalid types in cash events
     SELECT COUNT(*) FROM shift_cash_events WHERE typeof(amount_cents)!='integer' OR amount_cents<=0 OR type NOT IN ('cash_in','cash_out');

     -- 3. Check for non-integer debit or credit cents in ledger entries
     SELECT COUNT(*) FROM ledger WHERE typeof(debitCents)!='integer' OR typeof(creditCents)!='integer';
     ```
   - **Explicit Invariant:** This PR performs **NO data repair or migration**. Any remediation of historical data will be handled in a distinct, owner-approved wave.

9. **Explicit Non-Goals:**
   - NO database schema modifications or migrations.
   - NO changes to ledger double-entry debit/credit balance arithmetic.
   - NO changes to legacy `debit`/`credit` REAL columns or existing read fallbacks.
   - NO changes to session token format, cookie flags, or authentication workflows.

**Test Plan:**

| Test Case                                      | Inputs / Scenario                                                                    | Expected Outcome                                                          |
| ---------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| Invalid Input Matrix (Open Shift)              | `NaN`, `"abc"`, `"100"`, `1.5`, `-1`, `1e21`, `null`, `undefined`, `MAX_SAFE+1`      | HTTP 400 `INVALID_AMOUNT`, zero rows added to `shifts`                    |
| Invalid Input Matrix (Cash Event Amount)       | `NaN`, `"abc"`, `"100"`, `1.5`, `-1`, `0`, `1e21`, `null`, `undefined`, `MAX_SAFE+1` | HTTP 400 `INVALID_AMOUNT`, zero rows added to `shift_cash_events`         |
| Invalid Cash Event Type                        | `'unknown'`, `''`, `'CASH_IN'`, `123`, `null`                                        | HTTP 400 `INVALID_TYPE`, zero rows added to `shift_cash_events`           |
| Invalid Input Matrix (Close Shift Cash)        | `NaN`, `"abc"`, `"100"`, `1.5`, `-1`, `1e21`, `null`, `undefined`, `MAX_SAFE+1`      | HTTP 400 `INVALID_AMOUNT`, shift remains open, zero ledger rows written   |
| Upper Boundary Verification                    | Exact max `1_000_000_000` (10,000,000 DZD)                                           | Accepted (HTTP 200/201), valid integer stored                             |
| Upper Boundary Exceeded                        | Max + 1 (`1_000_000_001`)                                                            | HTTP 400 `INVALID_AMOUNT`, rejected                                       |
| Route-Level RBAC Enforcement (Real Session)    | Real cashier session without `shift:open` calling `POST /api/shifts/open`            | HTTP 403 `FORBIDDEN` at route layer without hitting service               |
| Route-Level RBAC (Real Session - Cash & Close) | Real session without `shift:cash_event` or `shift:close`                             | HTTP 403 `FORBIDDEN` at route layer                                       |
| Double-Close Idempotency                       | Closing an already-closed shift                                                      | HTTP 200, returns original Z-report, zero duplicate ledger rows           |
| Balanced Ledger Invariant                      | Difference = 0, positive (+5000), negative (-5000)                                   | Ledger entries strictly balanced (`sum(debitCents) === sum(creditCents)`) |
| Frontend Modal 400 Handling                    | Server responds with 400 `INVALID_AMOUNT`                                            | Modal displays error message, does not close or clear state               |

**Risks and Rollback:**

- **Risk:** Clients sending numeric strings (e.g. `"1000"`) will be rejected with HTTP 400. Client analysis confirms `ShiftCloseModal` sends JavaScript numbers via `Math.round(val * 100)`.
- **Rollback:** Fully backward-compatible code change. Rollback is a direct Git revert of the feature commit; no database schema or migration revert required.
