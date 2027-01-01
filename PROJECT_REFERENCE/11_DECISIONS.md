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

## ADR-STOCK-LEDGER-01 — Atomic stock ledger entries, fail-closed error propagation, and strict validation (STOCK-LEDGER-1)

**Date:** 2026-10-23 _(Amended 2026-12-17 via ADR-MOBILE-M2-01)_
**Status:** Accepted
**Accepted by:** Owner (written approval 2026-10-25)
**Amendment Note (2026-12-17):** `VALID_VOUCHER_TYPES` in [server/db.js](file:///d:/SuperPOS_home/server/db.js) was intentionally extended with `'Stock Transfer'` (dual balanced `-qty`/`+qty` internal location transfers with zero financial GL mutation) and `'Damaged Stock'`, plus `'Purchase Return'` and `'Sales Return - Composite Component'`.
**Decisions Confirmed by Owner (2026-10-25):**

1. Fractional qty accepted (finite non-zero, 1e-6 invariant tolerance).
2. A ledger write failure BLOCKS the whole operation (transaction rollback, HTTP 500 LEDGER_WRITE_FAILED + Arabic message per route).
3. voucherType is a closed enum of the 8 live strings.
4. Product merge (productMergeService) is OUT of scope -> STOCK-MERGE-01.

**Context:**

1. **Background and Architectural Role of `stock_ledger`:**
   - In SuperPOS, `stock_ledger` serves as the immutable audit trail for all inventory movements across `'shop'` and `'warehouse'` locations.
   - Physical and logical inventory balances are cached on the `products` table in `shopStock` and `warehouseStock`.
   - Architectural Invariant: For every change to `products.shopStock` or `products.warehouseStock`, there must be an exact corresponding record in `stock_ledger` such that `SUM(qty_change) == currentStock` (within floating tolerance `1e-6` for weighed items).
   - `server/db.js` exports a central helper `recordStockLedgerEntry(productId, location, qtyChange, valuationRate, voucherType, voucherRef, createdBy)`.

2. **Empirical Measurement Findings (Static & Dynamic Audit on Base `d6b9c4a`):**
   - **(a) Schema Facts (`server/migrations/0029_cents_not_null.sql`):**
     - Table DDL:
       ```sql
       CREATE TABLE new_stock_ledger (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         product_id INTEGER NOT NULL,
         location TEXT NOT NULL, -- 'shop' or 'warehouse'
         qty_change REAL NOT NULL,
         valuation_rate REAL NOT NULL,
         posting_date TEXT DEFAULT (datetime('now', 'localtime')),
         voucher_type TEXT NOT NULL, -- (Sales Invoice, Purchase Receipt, Stock Reconciliation, Manual Adjustment)
         voucher_ref TEXT,
         created_by TEXT,
         "valuationRateCents" INTEGER NOT NULL DEFAULT 0,
         FOREIGN KEY (product_id) REFERENCES products(id)
       );
       ```
     - Constraints: `FOREIGN KEY (product_id) REFERENCES products(id)` enforces referential integrity with default `RESTRICT` behavior (no cascade).
     - Triggers: `trg_money_cents_stock_ledger_valuation_rate_ai` and `_au` calculate `valuationRateCents = CAST(ROUND(NEW.valuation_rate * 100) AS INTEGER)` only `WHEN (NEW.valuationRateCents IS NULL OR NEW.valuationRateCents = 0) AND NEW.valuation_rate IS NOT NULL AND NEW.valuation_rate != 0`.
     - Stock Columns on `products`: `shopStock INTEGER DEFAULT 0`, `warehouseStock INTEGER DEFAULT 0`, `minStock INTEGER DEFAULT 10`.
     - Measured SQLite Dynamic Affinity: Despite `INTEGER` in DDL, inserting or updating with a fractional float (e.g. `shopStock - 1.5`) dynamically stores storage type `real` (`typeof(shopStock) === 'real'`). Thus stock columns can and do become fractional in practice.
   - **(b) Comprehensive Call-Site & Raw Write Inventory (Exact Count: 18 Write Call Sites across Codebase):**
     There are **16 distinct calls** to `recordStockLedgerEntry` and **2 raw SQL insert executions** in `systemRoutes.js`:

     | #   | File & Line                                         | Module / Route                                           | Operation                             | Location               | `qtyChange`                | `valuationRate` (Unit)                              | Inside Tx?         | DB Handle           | `voucherType`                           | `voucherRef`                 | `createdBy` Passed?         | `createdBy` Type    |
     | --- | --------------------------------------------------- | -------------------------------------------------------- | ------------------------------------- | ---------------------- | -------------------------- | --------------------------------------------------- | ------------------ | ------------------- | --------------------------------------- | ---------------------------- | --------------------------- | ------------------- |
     | 1   | `server/routes/importRoutes.js:84`                  | Import Route (`POST /api/import/products`)               | Initial Stock CSV                     | `'shop'`               | `shopStock`                | `buyPrice` (Dinar REAL)                             | `db.transaction()` | Global `db`         | `type: 'INITIAL'` (in obj)              | `'CSV_IMPORT'`               | No                          | `undefined`         |
     | 2   | `server/routes/inventoryOpsRoutes.js:33`            | Inventory Ops (`POST /api/inventory/pack-unpack`)        | Pack Breakdown (`shop`)               | `'shop'`               | `shopDiff`                 | `oldProduct.buyPrice \|\| 0` (Dinar REAL)           | `db.transaction()` | Global `db`         | `'Manual Adjustment'`                   | `'Pack/Unpack'`              | No                          | `null` (omitted)    |
     | 3   | `server/routes/inventoryOpsRoutes.js:43`            | Inventory Ops (`POST /api/inventory/pack-unpack`)        | Pack Breakdown (`warehouse`)          | `'warehouse'`          | `warehouseDiff`            | `oldProduct.buyPrice \|\| 0` (Dinar REAL)           | `db.transaction()` | Global `db`         | `'Manual Adjustment'`                   | `'Pack/Unpack'`              | No                          | `null` (omitted)    |
     | 4   | `server/routes/inventoryOpsRoutes.js:168`           | Inventory Ops (`POST /api/inventory/adjust`)             | Manual Adjust (`shop`)                | `'shop'`               | `diffShop`                 | `fromCents(unitCost)` (Dinar REAL)                  | `db.transaction()` | Global `db`         | `'Manual Adjustment'`                   | `docRef`                     | Yes (`req.user?.username`)  | `string`            |
     | 5   | `server/routes/inventoryOpsRoutes.js:179`           | Inventory Ops (`POST /api/inventory/adjust`)             | Manual Adjust (`warehouse`)           | `'warehouse'`          | `diffWarehouse`            | `fromCents(unitCost)` (Dinar REAL)                  | `db.transaction()` | Global `db`         | `'Manual Adjustment'`                   | `docRef`                     | Yes (`req.user?.username`)  | `string`            |
     | 6   | `server/routes/inventoryOpsRoutes.js:346`           | Inventory Ops (`POST /api/inventory/reconcile-bulk`)     | Bulk Reconcile (`shop`)               | `'shop'`               | `shopDiff`                 | `item.buyPrice \|\| p.buyPrice \|\| 0` (Dinar REAL) | `db.transaction()` | Global `db`         | `'Stock Reconciliation'`                | `'Bulk Reconcile'`           | No                          | `null` (omitted)    |
     | 7   | `server/routes/inventoryOpsRoutes.js:356`           | Inventory Ops (`POST /api/inventory/reconcile-bulk`)     | Bulk Reconcile (`warehouse`)          | `'warehouse'`          | `warehouseDiff`            | `item.buyPrice \|\| p.buyPrice \|\| 0` (Dinar REAL) | `db.transaction()` | Global `db`         | `'Stock Reconciliation'`                | `'Bulk Reconcile'`           | No                          | `null` (omitted)    |
     | 8   | `server/routes/posRoutes.js:483`                    | POS Routes (`POST /api/returns`)                         | Sales Return                          | `'shop'`               | `update.returnQty`         | `update.cost` (Dinar REAL)                          | `db.transaction()` | Global `db`         | `'Sales Return'`                        | `docId`                      | No                          | `null` (omitted)    |
     | 9   | `server/routes/productRoutes.js:173`                | Product Routes (`POST /api/products`)                    | Create Product Initial Stock (`shop`) | `'shop'`               | `p.shopStock`              | `p.buyPrice \|\| 0` (Dinar REAL)                    | `db.transaction()` | Global `db`         | `'Manual Adjustment'`                   | `'Initial Stock'`            | No                          | `null` (omitted)    |
     | 10  | `server/routes/productRoutes.js:183`                | Product Routes (`POST /api/products`)                    | Create Product Initial Stock (`wh`)   | `'warehouse'`          | `p.warehouseStock`         | `p.buyPrice \|\| 0` (Dinar REAL)                    | `db.transaction()` | Global `db`         | `'Manual Adjustment'`                   | `'Initial Stock'`            | No                          | `null` (omitted)    |
     | 11  | `server/routes/productRoutes.js:297`                | Product Routes (`PUT /api/products/:id`)                 | Edit Product Stock Diff (`shop`)      | `'shop'`               | `shopDiff`                 | `p.buyPrice \|\| 0` (Dinar REAL)                    | `db.transaction()` | Global `db`         | `'Manual Adjustment'`                   | (none)                       | No                          | `null` (omitted)    |
     | 12  | `server/routes/productRoutes.js:300`                | Product Routes (`PUT /api/products/:id`)                 | Edit Product Stock Diff (`wh`)        | `'warehouse'`          | `warehouseDiff`            | `p.buyPrice \|\| 0` (Dinar REAL)                    | `db.transaction()` | Global `db`         | `'Manual Adjustment'`                   | (none)                       | No                          | `null` (omitted)    |
     | 13  | `server/routes/purchaseRoutes.js:79`                | Purchase Routes (`POST /api/purchase`)                   | Purchase Receipt Receive              | `location \|\| 'shop'` | `qtyAdded`                 | `p.buyPrice \|\| 0` (Dinar REAL)                    | `db.transaction()` | Global `db`         | `'Purchase Receipt'`                    | `docId`                      | No                          | `null` (omitted)    |
     | 14  | `server/services/invoiceCancellationService.js:257` | Invoice Cancel Service (`POST /api/invoices/:id/cancel`) | Sales Invoice Cancellation            | `'shop'`               | `absQty`                   | `sRow.valuation_rate` (Dinar REAL)                  | `db.transaction()` | `dbModule` (Global) | `'Sales Invoice Cancel'`                | `invoiceId`                  | Yes (`actor`)               | `string`            |
     | 15  | `server/services/posService.js:322`                 | POS Service (`POST /api/checkout`)                       | Composite Sale Component              | `'shop'`               | `-reqQty`                  | `fromCents(subBuyCents)` (Dinar REAL)               | `db.transaction()` | Global `db`         | `'Sales Invoice - Composite Component'` | `docId`                      | No                          | `null` (omitted)    |
     | 16  | `server/services/posService.js:360`                 | POS Service (`POST /api/checkout`)                       | Standard Item Sale                    | `'shop'`               | `-qty`                     | `fromCents(lineBuyCents)` (Dinar REAL)              | `db.transaction()` | Global `db`         | `'Sales Invoice'`                       | `docId`                      | No                          | `null` (omitted)    |
     | 17  | `server/routes/systemRoutes.js:413`                 | System Doctor Fix (`POST /api/system/doctor/fix`)        | Negative Stock Auto-fix (`wh`)        | `'warehouse'`          | `Math.abs(prod.whStock)`   | `0` (Dinar REAL)                                    | `db.transaction()` | Global `db`         | `'تصحيح'`                               | `'Auto-fix: negative stock'` | Yes (`req.user?.id \|\| 1`) | `number` (integer!) |
     | 18  | `server/routes/systemRoutes.js:422`                 | System Doctor Fix (`POST /api/system/doctor/fix`)        | Negative Stock Auto-fix (`shop`)      | `'shop'`               | `Math.abs(prod.shopStock)` | `0` (Dinar REAL)                                    | `db.transaction()` | Global `db`         | `'تصحيح'`                               | `'Auto-fix: negative stock'` | Yes (`req.user?.id \|\| 1`) | `number` (integer!) |

   - **(c) Readers of `stock_ledger.voucher_type` across the Codebase:**
     A full static grep across `server/` and `src/` revealed the exact reading patterns:
     1. `server/routes/posRoutes.js:122`: Explicit query filter `AND voucher_type = 'Sales Invoice'` (used for daily sales total cents).
     2. `server/services/invoiceCancellationService.js:242`: Query filter `WHERE voucher_ref = ? AND voucher_type LIKE 'Sales Invoice%' AND qty_change < 0` (intentionally matches both `'Sales Invoice'` and `'Sales Invoice - Composite Component'`).
     3. `server/tests/invoiceCancelReversal.test.js:212, 969`: Query filter `WHERE voucher_ref = ? AND voucher_type = 'Sales Invoice Cancel'`.
     4. `server/routes/reportRoutes.js:167`: `SELECT sl.voucher_type ... FROM stock_ledger sl` (delivered directly to UI reports).
     5. `server/routes/inventoryOpsRoutes.js:309`: `SELECT sl.* ... FROM stock_ledger sl` (delivered to `/api/inventory/ledger`).
     6. `src/modules/Inventory/components/StockOperations.tsx:821, 859`: Displays `row.voucher_type` in the ledger UI and filters by substring `row.voucher_type?.includes(ledgerFilter)`.
     - **Architectural Conclusion:** The closed enum MUST be derived character-exact from the 8 live strings in production code:
       `['Sales Invoice', 'Sales Invoice - Composite Component', 'Purchase Receipt', 'Sales Return', 'Manual Adjustment', 'Stock Reconciliation', 'Sales Invoice Cancel', 'تصحيح']`.
       Enforcing this exact whitelist will not break or alter any existing reader, and will not reject any valid production flow.
       Legacy strings are kept as-is (no renaming in this wave).

   - **(d) Unledgered Stock Mutation Gaps (Stock modified without calling `recordStockLedgerEntry`):**
     1. `server/services/productMergeService.js:80`: Aggregates `shopStock` and `warehouseStock` of source products onto the target product via direct `UPDATE products`, then executes `DELETE FROM products WHERE id IN (...)` without recording entries in `stock_ledger`.
        - **Evaluation of Options:**
          - _Option A (Re-point ledger rows):_ `UPDATE stock_ledger SET product_id = target WHERE product_id IN (sources)`. Corrupts historical audit trails (re-links old sales receipts to a different product).
          - _Option B (Offsetting entries + archive):_ Insert negative ledger entries to zero out sources, positive entry to target, and archive sources (`status = 'merged'`) rather than deleting.
          - _Option C (Block merge on history):_ Forbid merging products that have existing ledger entries.
        - **Measured FK-RESTRICT Behavior:** Because `stock_ledger.product_id` is an active foreign key referencing `products(id)` with default `RESTRICT`, merging any product with historical ledger entries throws `SQLITE_CONSTRAINT_FOREIGNKEY` and crashes the transaction today!
        - **Recommendation:** Product merge is an administrative maintenance tool (`POST /api/system/doctor/merge`), completely separate from operational stock movements. Resolving its foreign key lifecycle and audit trail requires a dedicated T2 task (`STOCK-MERGE-01`). **Product merge is moved out of this PR.**
     2. `server/services/checkout.service.js:27`: Experimental/prototype sales checkout service decrements stock without calling `recordStockLedgerEntry`.
        - **Reachability Measurement:** Static grep across `server/` and `src/` confirms `checkout.service.js` is **NOT imported by any mounted route** in `server/index.js` or `server/routes/`. Live checkout traffic is handled exclusively by `posRoutes.js` via `posService.createSale`.
        - **Decision:** `checkout.service.js` is an unmounted prototype, completely unreachable from production HTTP requests, and is **strictly out of scope** for this PR.
     3. `server/routes/systemRoutes.js:406-424`: Negative stock auto-fix performs raw SQL `INSERT INTO stock_ledger`.
        - **Measured Behavior:** It currently passes integer `req.user?.id || 1` into the `created_by TEXT` column, `valuation_rate = 0`, and runs inside `db.transaction()` (line 395).
        - **Decision:** Migrate this raw INSERT to `recordStockLedgerEntry(db, { ... })` with `createdBy: String(req.user?.id || req.user?.username || 'system')`, `valuationRateCents: 0`, and `voucherType: 'تصحيح'`.

   - **(e) Signature Mismatch Defect in `importRoutes.js:84` (Empirically Proven):**
     - `importRoutes.js` invoked `recordStockLedgerEntry` passing a single dictionary:
       `recordStockLedgerEntry({ productId: newId, type: 'INITIAL', qtyChanged: shopStock, ... })`
     - The function expects positional arguments. `productId` received the options object; other parameters were `undefined`.
     - `stmt.run(...)` failed with `RangeError: Too few parameter values were provided`.
     - Error was swallowed by `server/db.js` `try/catch` and logged to `console.error`.
     - Empirical Measurement: In a test database, CSV import of a product with 25 units increased `products.shopStock` to 25, while 0 rows were written to `stock_ledger`. **Initial stock imported via CSV is 100% missing from the stock ledger.**
     - **Fix:** In `importRoutes.js`, initial stock will be recorded using `voucherType: 'Manual Adjustment'` with `voucherRef: 'CSV_IMPORT'`, matching the established convention of `productRoutes.js:178`.

   - **(f) Silent Error Swallowing & Atomicity Hazard (Empirically Proven):**
     - Current implementation in `server/db.js`:
       ```javascript
       function recordStockLedgerEntry(...) {
         try {
           const stmt = db.prepare(`INSERT INTO stock_ledger ... VALUES (?, ?, ?, ?, ?, ?, ?)`);
           stmt.run(...);
         } catch (err) {
           console.error('Error logging stock ledger entry:', err);
         }
       }
       ```
     - Empirical Test: Deliberately passing an invalid parameter (e.g. `location = null`) inside a `db.transaction()` wrapper demonstrated that the exception was swallowed, the transaction committed successfully (`completed: true`), and `products.shopStock` changed while `stock_ledger` received 0 rows.
     - **Hazard:** Any ledger error causes silent data divergence between cached stock and audit logs.

   - **(g) Impact on Existing Tests:**
     - `server/tests/invoiceCancelReversal.test.js:762`: Monkeypatches `dbModule.recordStockLedgerEntry` to throw `SIMULATED_CRASH_MID_REVERSAL` and asserts transaction rollback. `invoiceCancellationService` must keep calling via `dbModule.recordStockLedgerEntry(db, options)` to preserve this monkeypatch contract unmodified.
     - `server/tests/moneyCentsM4Behavioral.test.js:137`: Calls `recordStockLedgerEntry` directly outside an explicit transaction block. Wrapping it in `db.transaction()` ensures it passes under the new transaction guard.

**Decision:**

1. **Fail-Closed Error Propagation (Unconditionally Remove Swallowed Catch):**
   - Remove the `try / catch { console.error }` wrapper from `recordStockLedgerEntry`.
   - Any database constraint failure, syntax error, or validation error MUST throw immediately out of the function.
   - When called inside a `db.transaction()`, any ledger failure will automatically abort and roll back the entire transaction.

2. **Mandatory Transaction Guard (Atomicity Enforcement):**
   - `recordStockLedgerEntry` must strictly require that the database connection is currently inside an active transaction:
     ```javascript
     if (!dbHandle || typeof dbHandle.prepare !== 'function') {
       throw new InvalidStockLedgerInputError(
         'DB_HANDLE_REQUIRED',
         'A valid database handle must be provided.'
       );
     }
     if (!dbHandle.inTransaction) {
       throw new InvalidStockLedgerInputError(
         'TRANSACTION_REQUIRED',
         'Stock ledger entries must be recorded within an active database transaction.'
       );
     }
     ```
   - Eliminates un-transactioned, non-atomic stock adjustments across the codebase.

3. **Explicit Database Handle Passing & Named Options Interface (No Compatibility Shim):**
   - Signature: `recordStockLedgerEntry(dbHandle, options)`
   - No backward-compatibility shim for the old 7 positional parameters or arbitrary single-object calls. Passing an invalid signature throws immediately.
   - `options` Interface:
     ```typescript
     interface StockLedgerEntryOptions {
       productId: number;
       location: 'shop' | 'warehouse';
       qtyChange: number;
       valuationRateCents?: number;
       valuationRate?: number; // legacy dinar float, converted if valuationRateCents omitted
       voucherType:
         | 'Sales Invoice'
         | 'Sales Invoice - Composite Component'
         | 'Purchase Receipt'
         | 'Sales Return'
         | 'Manual Adjustment'
         | 'Stock Reconciliation'
         | 'Sales Invoice Cancel'
         | 'تصحيح';
       voucherRef?: string | null;
       createdBy?: string | null;
     }
     ```

4. **Valuation Rate Precedence, Conflict Rule, and Consistent Storage:**
   - **Precedence & Conflict:** If caller passes BOTH `valuationRateCents` and `valuationRate`, `recordStockLedgerEntry` throws `InvalidStockLedgerInputError('VALUATION_RATE_CONFLICT', 'Cannot specify both valuationRateCents and valuationRate; specify valuationRateCents (preferred) or valuationRate.')`.
   - **Resolution:**
     - If `valuationRateCents` is passed: validate `Number.isSafeInteger(cents) && cents >= 0`. Compute `valuation_rate = cents / 100`.
     - If legacy `valuationRate` is passed: validate `Number.isFinite(rate) && rate >= 0`. Compute `valuationRateCents = Math.round(rate * 100)` and `valuation_rate = rate`.
     - If neither is passed: default both to `0`.
   - **Consistency with Triggers:** The `INSERT` statement writes BOTH columns explicitly (`valuation_rate` and `valuationRateCents`). Since `valuationRateCents` is populated with the authoritative integer cents, `trg_money_cents_stock_ledger_valuation_rate_ai` does NOT recompute or overwrite it, eliminating trigger churn and float divergence.

5. **Quantity Invariant and Weighed Goods:**
   - `qtyChange`: Must be a finite non-zero number: `typeof q === 'number' && Number.isFinite(q) && q !== 0`.
   - Weighed/fractional items are verified in callers via `assertValidQuantityValue` (allowing fractional quantities when `isScale === true` or barcode `'999999999'`).
   - Invariant Comparison: For auditing `products stock == SUM(qty_change)`, comparison must use a tolerance of `1e-6` (`Math.abs(stock - ledger) <= 0.000001`), in exact accordance with `server/services/integrityCheck.js:326`.

6. **Typed Error Class (`server/errors/stockLedgerErrors.js`):**
   - `class InvalidStockLedgerInputError extends Error` with properties `code = 'INVALID_STOCK_LEDGER_INPUT'`, `field`, and descriptive message.

7. **Strict Input Validation Matrix:**

   | Field                | Validation Rule                                                                                                                                                                                                   | Invalid Value Behavior                                          |
   | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
   | `productId`          | `typeof id === 'number' && Number.isSafeInteger(id) && id > 0`                                                                                                                                                    | Throws `InvalidStockLedgerInputError('INVALID_PRODUCT_ID')`     |
   | `location`           | Closed enum: `'shop' \| 'warehouse'`                                                                                                                                                                              | Throws `InvalidStockLedgerInputError('INVALID_LOCATION')`       |
   | `qtyChange`          | `typeof q === 'number' && Number.isFinite(q) && q !== 0`                                                                                                                                                          | Throws `InvalidStockLedgerInputError('INVALID_QTY_CHANGE')`     |
   | `valuationRateCents` | Safe integer `>= 0`                                                                                                                                                                                               | Throws `InvalidStockLedgerInputError('INVALID_VALUATION_RATE')` |
   | `valuationRate`      | Finite float `>= 0`                                                                                                                                                                                               | Throws `InvalidStockLedgerInputError('INVALID_VALUATION_RATE')` |
   | `voucherType`        | Closed enum (8 strings): `'Sales Invoice'`, `'Sales Invoice - Composite Component'`, `'Purchase Receipt'`, `'Sales Return'`, `'Manual Adjustment'`, `'Stock Reconciliation'`, `'Sales Invoice Cancel'`, `'تصحيح'` | Throws `InvalidStockLedgerInputError('INVALID_VOUCHER_TYPE')`   |
   | `voucherRef`         | `string` or `null`                                                                                                                                                                                                | Sanitized to trimmed string or `null`                           |
   | `createdBy`          | `string` or `null`                                                                                                                                                                                                | Sanitized to trimmed string, defaults to `'system'`             |

8. **Route-Level HTTP Status & Arabic User Error Mapping:**
   When `recordStockLedgerEntry` or database constraints fail during a request, route handlers catch the error and map it deterministically:

   | Route / Flow    | Endpoint                             | HTTP Status | Error Code            | Arabic User Message                                                                     |
   | --------------- | ------------------------------------ | ----------- | --------------------- | --------------------------------------------------------------------------------------- |
   | Checkout (Sale) | `POST /api/checkout`                 | 500         | `LEDGER_WRITE_FAILED` | `"فشل تسجيل حركة المخزون في الدفتر؛ تم إلغاء عملية البيع بالكامل لضمان سلامة المخزون."` |
   | Purchase        | `POST /api/purchase`                 | 500         | `LEDGER_WRITE_FAILED` | `"فشل تسجيل حركة المخزون لفاتورة الشراء؛ تم إلغاء العملية."`                            |
   | Sales Return    | `POST /api/returns`                  | 500         | `LEDGER_WRITE_FAILED` | `"فشل تسجيل إرجاع المخزون في الدفتر؛ تم إلغاء عملية المرتجع."`                          |
   | Manual Adjust   | `POST /api/inventory/adjust`         | 500         | `LEDGER_WRITE_FAILED` | `"فشل تسجيل تسوية المخزون في دفتر المخزون."`                                            |
   | Bulk Reconcile  | `POST /api/inventory/reconcile-bulk` | 500         | `LEDGER_WRITE_FAILED` | `"فشل تسجيل مطابقة المخزون في الدفتر."`                                                 |
   | Pack / Unpack   | `POST /api/inventory/pack-unpack`    | 500         | `LEDGER_WRITE_FAILED` | `"فشل تسجيل حركة تفكيك أو تجميع البضاعة في الدفتر."`                                    |
   | Product Create  | `POST /api/products`                 | 500         | `LEDGER_WRITE_FAILED` | `"فشل تسجيل الرصيد الافتتاحي للمنتج في دفتر المخزون."`                                  |
   | Product Edit    | `PUT /api/products/:id`              | 500         | `LEDGER_WRITE_FAILED` | `"فشل تعديل رصيد المخزون في دفتر المخزون."`                                             |
   | CSV Import      | `POST /api/import/products`          | 500         | `LEDGER_WRITE_FAILED` | `"فشل تسجيل الأرصدة الافتتاحية للمنتجات المستوردة في دفتر المخزون."`                    |
   | Invoice Cancel  | `POST /api/invoices/:id/cancel`      | 500         | `LEDGER_WRITE_FAILED` | `"فشل عكس حركة المخزون لإلغاء الفاتورة؛ تم إلغاء العملية بالكامل."`                     |
   | Doctor Auto-Fix | `POST /api/system/doctor/fix`        | 500         | `LEDGER_WRITE_FAILED` | `"فشل تسجيل حركة تصحيح المخزون السالب في الدفتر."`                                      |

9. **Fix All Call Sites in Scope:**
   - **`importRoutes.js:84`:** Pass `db` and named options `{ productId: newId, location: 'shop', qtyChange: shopStock, valuationRateCents: toCents(buyPrice), voucherType: 'Manual Adjustment', voucherRef: 'CSV_IMPORT', createdBy: req.user?.username || 'system' }`.
   - **All 15 other active call sites in operational routes:** Update signature to pass `(db, options)` using the exact valid `voucherType`.
   - **`systemRoutes.js:413, 422`:** Replace raw SQL INSERTs with `recordStockLedgerEntry(db, { productId: prod.id, location, qtyChange: Math.abs(prod.warehouseStock), valuationRateCents: 0, voucherType: 'تصحيح', voucherRef: 'Auto-fix: negative stock', createdBy: String(req.user?.id || req.user?.username || 'system') })`.
   - **`invoiceCancellationService.js:257`:** Keep calling through `dbModule.recordStockLedgerEntry(db, options)` to preserve `invoiceCancelReversal.test.js` monkeypatching intact.

10. **Read-Only Historical Stock Divergence Audit Query:**
    - The following read-only query is defined for detecting existing historical stock discrepancies between `products` and `stock_ledger` on shop databases.
    - **Rule:** This query is strictly read-only and **MUST NEVER** be executed on production databases without explicit written owner consent:
      ```sql
      SELECT
        p.id,
        p.name,
        p.shopStock AS product_shop_stock,
        COALESCE(sl_shop.total_qty, 0) AS ledger_shop_stock,
        (p.shopStock - COALESCE(sl_shop.total_qty, 0)) AS shop_diff,
        p.warehouseStock AS product_warehouse_stock,
        COALESCE(sl_wh.total_qty, 0) AS ledger_warehouse_stock,
        (p.warehouseStock - COALESCE(sl_wh.total_qty, 0)) AS warehouse_diff
      FROM products p
      LEFT JOIN (
        SELECT product_id, SUM(qty_change) AS total_qty
        FROM stock_ledger
        WHERE location = 'shop'
        GROUP BY product_id
      ) sl_shop ON sl_shop.product_id = p.id
      LEFT JOIN (
        SELECT product_id, SUM(qty_change) AS total_qty
        FROM stock_ledger
        WHERE location = 'warehouse'
        GROUP BY product_id
      ) sl_wh ON sl_wh.product_id = p.id
      WHERE ABS(p.shopStock - COALESCE(sl_shop.total_qty, 0)) > 0.000001
         OR ABS(p.warehouseStock - COALESCE(sl_wh.total_qty, 0)) > 0.000001;
      ```

11. **Explicit Non-Goals (Scope Boundaries):**
    - NO database schema modifications or migration files (existing `stock_ledger` schema is complete).
    - NO automatic data reconciliation or retrospective data repair of historical shop databases in this wave.
    - Product merge (`productMergeService.js`) is deferred to dedicated task `STOCK-MERGE-01`.
    - Prototype `checkout.service.js` is unmounted and out of scope.

**Test Plan (Fail-Before / Pass-After Matrix):**

| Test Case                                    | Scenario / Input                                                                                                                                                | Expected Outcome                                                                                                    |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Fail-Closed Error Propagation                | Database constraint failure (e.g. invalid FK `productId = 999999`) inside `db.transaction()`                                                                    | Throws SQLite foreign key exception; outer transaction rolls back; stock UPDATE reverted                            |
| Mandatory Transaction Guard                  | Call `recordStockLedgerEntry(db, validOptions)` while `db.inTransaction === false`                                                                              | Throws `InvalidStockLedgerInputError('TRANSACTION_REQUIRED')`; zero rows written                                    |
| Invalid Location Rejection                   | `location: 'kitchen'` or `location: null`                                                                                                                       | Throws `InvalidStockLedgerInputError('INVALID_LOCATION')`; transaction aborted                                      |
| Zero / Invalid `qtyChange`                   | `qtyChange: 0`, `NaN`, `Infinity`, `'5'`                                                                                                                        | Throws `InvalidStockLedgerInputError('INVALID_QTY_CHANGE')`; zero rows written                                      |
| Negative / Conflict Valuation Rate           | `valuationRateCents: -500`, or passing both `valuationRateCents` and `valuationRate`                                                                            | Throws `InvalidStockLedgerInputError` (`'INVALID_VALUATION_RATE'` or `'VALUATION_RATE_CONFLICT'`)                   |
| Null / 0 Cost Sale                           | Sale of item with `buyPrice = 0` or `costCents = 0`                                                                                                             | Accepted cleanly with `valuationRateCents: 0`; ledger row written successfully                                      |
| Per-Flow Invariant & Voucher Verification    | Every real flow (sale, composite sale, return, purchase, adjust, reconcile, pack/unpack, product create, product edit, import, invoice cancel, doctor auto-fix) | All 12 flows pass through with their exact `voucherType` and preserve `products.stock == SUM(qty_change)`           |
| Route Atomicity on Forced Failure (Sale)     | Inject ledger failure during `POST /api/checkout`                                                                                                               | HTTP 500 with Arabic message; `shopStock` unchanged, 0 documents created, 0 ledger rows, customer balance unchanged |
| Route Atomicity on Forced Failure (Purchase) | Inject ledger failure during `POST /api/purchase`                                                                                                               | HTTP 500 with Arabic message; `shopStock` unchanged, 0 purchase rows, 0 ledger rows                                 |
| Route Atomicity on Forced Failure (Return)   | Inject ledger failure during `POST /api/returns`                                                                                                                | HTTP 500 with Arabic message; `shopStock` unchanged, 0 return documents, 0 cash reversals                           |
| Route Atomicity on Forced Failure (Adjust)   | Inject ledger failure during `POST /api/inventory/adjust`                                                                                                       | HTTP 500 with Arabic message; stock unchanged, 0 adjustment rows, 0 ledger rows                                     |
| Route Atomicity on Forced Failure (Cancel)   | Inject ledger failure during `POST /api/invoices/:id/cancel`                                                                                                    | HTTP 500 with Arabic message; stock unchanged, document status remains `posted`, 0 cancellations                    |
| CSV Import Flow Alignment                    | CSV import of product with `shopStock: 15` via `POST /api/import/products`                                                                                      | HTTP 200; `products.shopStock === 15`; exactly 1 row added to `stock_ledger` with `qty_change === 15`               |
| Static Grep Guard Test                       | Scan `server/` codebase for obsolete 7-positional calls or direct raw INSERTs into `stock_ledger` outside migrations                                            | Zero occurrences found                                                                                              |
| Test Suite Continuity                        | `server/tests/invoiceCancelReversal.test.js`                                                                                                                    | Passes cleanly (simulated failure triggers full rollback as designed)                                               |
| Behavioral Test Adaptation                   | `server/tests/moneyCentsM4Behavioral.test.js`                                                                                                                   | Wrapped in `db.transaction()`; passes with 100% green assertions                                                    |

**Defect Mapping (Fail-Before vs Pass-After):**

| Defect ID | Defect Description                                         | Behavior on `main` (Fail-Before)                                                       | Behavior after Implementation (Pass-After)                                              |
| --------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| D-01      | Broken CSV Import Signature (`importRoutes.js:84`)         | Throws `RangeError`, swallowed in catch, 0 ledger rows written, stock diverges         | Passes named options object, ledger row written, stock perfectly matches ledger         |
| D-02      | Silent Error Swallowing (`server/db.js:95-111`)            | Caught and logged to `console.error`, transaction commits, cached stock desynchronizes | Throws immediately, enclosing `db.transaction()` rolls back completely                  |
| D-03      | Missing Transaction Enforcement                            | Allowed writes outside transactions, risking non-atomic stock mutations                | Throws `TRANSACTION_REQUIRED` if `!db.inTransaction`, preventing non-atomic writes      |
| D-04      | Raw Integer User ID in Text Column (`systemRoutes.js:417`) | Writes integer `req.user?.id` into `created_by TEXT` column directly                   | Passes sanitized string `String(req.user?.id \|\| 'system')` through central helper     |
| D-05      | Cashier Error Experience on Failure                        | Unhandled exceptions or swallowed failures with no user notification                   | Returns HTTP 500 with clear Arabic explanation: `"فشل تسجيل حركة المخزون في الدفتر..."` |

**Risks and Rollback:**

- **Risk:** Existing routes or background tasks that previously executed un-transactioned stock ledger writes or relied on swallowed errors will fail fast with explicit exceptions rather than silently corrupting data.
  - _Mitigation:_ Comprehensive grep audit of all 18 call/write sites was conducted; all active call sites are already inside transactions and will be updated together with the new contract.
- **Rollback:** Fully backward-compatible code change (no migrations, no database schema changes). Rollback is a direct Git revert of the implementation commit.

**Owner Decisions for Confirmation:**

1. **Operation Blocking on Ledger Failure:**
   - _Issue:_ A ledger failure now strictly blocks the whole operation (sale, purchase, return, etc.) via transaction rollback instead of silently ignoring the failure and proceeding.
   - _Operational Risk:_ If a transient disk or DB error occurs during peak counter hours, a sale will be halted with an error message instead of completing.
   - _Recommendation:_ **Approve blocking behavior unconditionally.** In accounting and POS systems, silent inventory and financial drift is far more costly and damaging to business integrity than an explicit transaction abort.
2. **`voucherType` Closed Whitelist:**
   - _Decision:_ Confirm the closed enum of 8 exact strings: `['Sales Invoice', 'Sales Invoice - Composite Component', 'Purchase Receipt', 'Sales Return', 'Manual Adjustment', 'Stock Reconciliation', 'Sales Invoice Cancel', 'تصحيح']`.
   - _Recommendation:_ **Approve as-is.** These match character-for-character every active writer and reader in the system today.
3. **Product Merge Service Scope:**
   - _Decision:_ Confirm moving `productMergeService.js` out of this PR into a dedicated T2 task (`STOCK-MERGE-01`).
   - _Recommendation:_ **Approve moving out.** Merging products touches complex foreign key constraints (`SQLITE_CONSTRAINT_FOREIGNKEY`) and historical audit trail re-pointing, requiring its own dedicated ADR.

---

## ADR-CREDIT-MARKUP-01 — Authoritative Credit Markup on Unpaid Principal and Prepaid Balance Consumption

- Status: ADR accepted by owner before PR #261; hardening PR #262 approved in writing 2026-11-01
- Implements: CREDIT-MARKUP-1 / CREDIT-MARKUP-1b (T2 Financial)

### Context and Core Rules

1. **Markup Base (Unpaid Principal Only):**
   `unpaid = max(0, settledTotalCents - effectivePaidCents)`.
   `markup = round(unpaid * creditMarkupPct / 100)` in integer cents using `mulCents` (no floating-point money).

2. **Universal Debt Trigger:**
   Applies whenever a customer is selected and the sale leaves new debt > 0, regardless of the payment method label (`cash`, `credit`, or `split`).

3. **Prepaid Balance Consumption (Cash and Credit):**
   When a customer is selected and their advance payment is less than the cart total (underpayment), the customer's prepaid credit balance (`creditBalance`) is consumed FIRST to reduce the unpaid principal before any credit markup is calculated. If the cash paid plus the prepaid balance covers the total, no debt remains, no markup is added, and the remaining prepaid balance is preserved.

4. **Rounding Invariant:**
   Maintain exact cents on markup and debt; do not round debt to whole dinars.

5. **Exclusions (No Compounding):**
   No markup on returns/refunds, debt collections/settlements (`isDebtSettlement`), or previously accumulated customer debt.

6. **Server Authoritative:**
   The SQLite `settings` table `creditMarkupPct` is authoritative at checkout time in `posService.js`. Client payload `creditMarkupPct` is ignored. Missing, NULL, NaN, or non-positive values default fail-closed to 0%.

7. **Ledger Alignment:**
   A dedicated `CreditMarkup` credit entry is generated alongside `SalesRevenue` (base sales revenue) balancing the `AccountsReceivable` debit entry. Sales cancellations and returns explicitly reverse this line.

8. **Client-Server Calculation Parity:**
   Client-side `src/core/financial/checkoutMath.ts` and server-side `server/checkoutLogic.js` implement the identical mathematical specification, verified continuously by automated parity tests (`checkoutParity.test.ts`).

---

## ADR-OUTBOX-409-01 — Preservation and Deadletter Quarantine of Checkout Business Rejections (409)

- Status: Accepted (Owner approved: "موافق على OUTBOX-409-1")
- Implements: OUTBOX-409-1 (T2 Outbox Sync Resilience)

### Context and Core Rules

1. **Target Scope and Rejection Codes:**
   Applies strictly to `POST /api/checkout` (normalized via `normalizeEndpoint`) when the server returns an HTTP 409 Conflict carrying a business error code of either `INSUFFICIENT_STOCK` or `UNDERPAID_ANONYMOUS`. All other 409 conflicts (including idempotent replay deduplication) and non-checkout endpoints remain unchanged.

2. **Quarantine Mechanism and Status:**
   Instead of deleting the outbox item as an accepted duplicate (`await db.outbox.delete(item.id!)`), the rejected item is retained in Dexie and transitioned to the existing `'deadletter'` status (`OutboxStatus`). No new database schema changes, tables, or migrations are required.

3. **Flush Eligibility and Queue Non-Blocking:**
   `flushOutbox()` selects items with `status in ('pending', 'failed')`. Setting `status: 'deadletter'` renders the item ineligible for future automated flush passes, preventing repeated network attempts with rejected payloads. Concurrently, other unrelated valid operations in the queue continue processing without being stalled.

4. **Preserved Fields and Diagnostics:**
   The outbox row retains its original `payload`, `idempotencyKey`, `endpoint`, and `method` byte-for-byte. The update increments `retries`, updates `updatedAt`, and records a human-readable `lastError` capturing the specific 409 business rejection code and server message. The item remains discoverable through existing queue diagnostics (`getQuarantinedItems()`).

5. **Retry and Resume Boundaries:**
   Standard transient network retries and auth-unblocking routines (`resumeBlockedItems()`) do not reactivate `'deadletter'` rows. Only explicit administrative replay (`replayItem(id)`) can re-queue the item.

6. **Out of Scope (Financial & Invariant Boundaries):**
   This decision makes zero mutations to invoices, customer debt, ledger, or stock. No automatic document rollback or reverse ledger entries are created. End-to-end financial reconciliation and dedicated cashier resolution UI are explicitly out of scope. Full reconciliation was not tested.

---

## ADR-F10-TEMP-01 — Temporary Safety Mitigation Disabling Unfiltered F10 Cashier Close Report

- Status: Accepted (Owner instructed: "تصرف كخبير وقم بتصليح الاخطاء")
- Implements: OUTBOX-409-1 / F10 Temporary Safety Mitigation (POS Hardening)

### Context and Core Rules

1. **Context and Owner Instruction:**
   Following the implementation of ADR-OUTBOX-409-01 (preserving business-rejected 409 sales in Dexie `outbox` as `'deadletter'`), audit revealed that the F10 keyboard shortcut (`usePOSKeyboardShortcuts.ts`) queried `db.outbox` for checkout items without status filtering. This risked adding quarantined/deadlettered rejected sales to the printed cashier sales total. Upon review, the owner instructed: "تصرف كخبير وقم بتصليح الاخطاء".

2. **Temporary Safety Mitigation:**
   The F10 cashier close report shortcut is disabled unconditionally. When F10 is pressed, the handler calls `e.preventDefault()`, displays an intelligible Arabic warning notification (`notify.warning`) explaining that the report is temporarily unavailable for safety reasons, and returns immediately.

3. **Invariants Preserved on Keypress:**
   Pressing F10 strictly returns before any cart hold (`handleHoldSale`), cart mutation, user prompt/confirmation dialog, API fetch (`/sales/today`), outbox table query, popup window (`window.open`), or printing invocation. It does not alter the cart state or claim that a shift was closed.

4. **Deliberate Trade-off:**
   The temporary loss of F10 report availability is accepted as a conscious safety trade-off to ensure cashier sales reports do not present corrupted or overstated totals.

5. **Follow-up and Permanent Resolution (Q-45):**
   Permanent filtering policy, outbox status reconciliation in reporting, and cashier shift closure reporting are deferred to task Q-45. This decision does not implement the permanent report policy and does not claim Q-45 is complete.

6. **Out of Scope & Invariant Boundaries:**
   Zero changes to other keyboard shortcuts, normal sales flows, the formal shift-close modal workflow, outbox records, sync retries, accounting ledgers, invoices, customer debt, or database schema. No operations are reclassified as accepted or rejected, and full financial reconciliation is not claimed.

---

## ADR-REPORT-DATE-01 — Unified Algeria Business Date Selection in Summary and Top-Products Reports

- Status: Accepted (Approved by owner for the T2 date fix in summary and top-products only)
- Implements: REPORT-DATE-1 (T2 Reporting Precision)

### Context and Core Rules

1. **Defect Root Cause:**
   In `server/services/profitService.js`, the SQLite pre-filtering upper bound was previously constructed as `candidateTo = `${toDate} 23:59:59``. Because space (ASCII 32) sorts lexicographically before `'T'` (ASCII 84), sales, returns, expenses, and supplier invoices carrying standard ISO 8601 timestamps (e.g., `'2026-10-25T14:30:00.123Z'` generated by `checkout.service.js`) were prematurely excluded by `date <= candidateTo` when occurring on the final day of the queried date range. Concurrently, `server/routes/reportRoutes.js` (`/api/reports/top-products`) used `date(date) BETWEEN ? AND ?`, which bypassed indexed range checks on `date` and failed to align with the shop's local timezone (`Africa/Algiers`, UTC+1) around midnight boundaries.

2. **Unified Candidate Window Pre-Filter & Query Plan Evidence:**
   Both `calculateProfit` (`profitService.js`) and `/api/reports/top-products` (`reportRoutes.js`) compute a safe pre-filter candidate window:
   - `candidateFrom = prevDate.toISOString().split('T')[0]` (1 day prior to `fromDate`).
   - `candidateTo = nextDate.toISOString().split('T')[0]` (2 days after `toDate`).
   - SQLite queries use `date >= ? AND date < ?` instead of per-row expression `date(date)`.
   - Measured query plan: on `documents`, SQLite's cost-based optimizer executes `SEARCH documents USING INDEX idx_documents_type (type=?)` and evaluates the candidate window bounds without per-row date parsing; `expenses` and `supplier_invoices` lack date indexes and execute table scans. Because `nextDate` (+2 days) strictly exceeds any ISO or space-separated timestamp belonging to `toDate`, no valid records are dropped at the SQL pre-filter stage.

3. **Authoritative In-Memory Africa/Algiers Filtering & Supported Formats:**
   All candidate rows are strictly evaluated in JavaScript using `getAlgiersDate(row.date)`. A record is included if and only if `algiersDate >= fromDate && algiersDate <= toDate`.
   - Production date-writing paths: The application in production writes standard ISO 8601 UTC with `Z` (`new Date().toISOString()`), space-separated timestamps (`YYYY-MM-DD HH:mm:ss`, treated as UTC), or date-only strings (`YYYY-MM-DD`).
   - Extended and hypothetical formats: ISO 8601 timestamps with explicit positive/negative offsets (both colon format `+02:00` / `-05:00` and non-colon format `+0200` / `-0500`) are also correctly parsed and attributed to local Algiers business dates.
   - Fallback: Arbitrary unparseable strings fall back safely to substring or invalid date without throwing unhandled exceptions.

4. **Preservation of Route & Service Contracts:**
   - In `/api/reports/top-products`: sorting (`profit`, `revenue`, `qty`), pagination/limit (`slice(0, limit)`), shape stripping of intermediate cents fields (`delete i.revenueCents`, `delete i.profitCents`), corrupted JSON resilience, and cancellation exclusions (`status IS NULL OR status != 'cancelled'`) remain strictly identical.
   - Reversed ranges in `top-products`: when `fromDate > toDate`, the handler returns `{ from, to, items: [], corruptedDataCount: 0 }`, echoing the requested inputs and preserving the baseline contract without silent swapping.
   - Invalid dates in `top-products`: invalid date inputs return HTTP 200 with `{ from, to, items: [], corruptedDataCount: 0 }`, avoiding HTTP 500 crashes and returning empty items.
   - In `calculateProfit`: revenue, COGS, returns, expenses, supplier invoices, credit sales tracking, and missing cost indicators retain their exact integer-cents arithmetic formulas.

5. **Test Evidence & Diagnostic Red/Green Sequence:**
   - Unpatched baseline reached 4 RED test failures (final-day ISO sales in summary, multi-day ISO sales in summary, Algiers midnight boundary attribution in top-products, and final-day ISO returns/expenses/purchases in summary), while 2 baseline controls passed in RED (space-separated/date-only formats, and basic top-products sort/shape).
   - All regression tests in `server/tests/reportDateRegression.test.js` pass (GREEN) on the patched code.

6. **Out of Scope & Invariant Boundaries:**
   Zero changes to cancellation or voiding policies (`'ملغاة'`, `isVoided`), returns policies, inventory/stock ledger queries, financial arithmetic formulas (`server/money.js`), schema migrations, or production data. No real or production databases were altered.

---

## ADR-MOBILE-BUILD-01 — Adopt Expo React Native (`mobile/`) with EAS APK Builds & Delta Catalog Sync

- **Date:** 2026-12-07
- **Status:** Accepted
- **Supersedes / Clarifies:** Resolves item F of `ADR-BUILD-02` (Capacitor vs. Expo selection) and supersedes legacy Capacitor placeholder notes in `PROJECT_REFERENCE/06_FRONTEND_MOBILE.md`.
- **Scope:** Companion mobile scanner/OCR/inventory client under `mobile/` (`P2-MOB-01`).

### Context

1. Item F of `ADR-BUILD-02` requires recording an explicit ADR choosing the native Android wrapper and build pipeline before shipping APK/native build configuration.
2. The production companion mobile app inside the repository (`mobile/`) is already implemented in **Expo SDK 57 + React Native 0.86 + Expo Router + TypeScript**, using `expo-camera` (in `src/app/index.tsx`, `src/app/ocr.tsx`, `src/app/settings.tsx`) and `expo-secure-store`.
3. Audit (`P2-MOB-01`) revealed three gaps blocking native APK readiness and mobile sync efficiency:
   - `"expo-camera"` was missing from `expo.plugins` in `mobile/app.json`, leaving native Android/iOS camera permissions unconfigured during `expo prebuild` / EAS builds.
   - `mobile/eas.json` was missing, preventing standardized internal APK and store AAB builds.
   - `useCatalogStore.pullCatalog()` always started from `nextSince = ''`, re-downloading the full catalog on every tap instead of resuming via SQLite `updated_at` cursors (`since`).

### Decision

1. **Standardized Runtime (`Expo` over legacy Capacitor):** Officially adopt **Expo React Native (`mobile/`)** with **EAS Build** (`mobile/eas.json`) as the sole supported companion Android app stack in this repository.
2. **Camera Plugin Configuration (`mobile/app.json`):** Register `expo-camera` in `expo.plugins` with an Arabic permission rationale and `recordAudioAndroid: false` (scanner/OCR/QR workflows do not record audio, minimizing requested Android permissions).
3. **EAS Build Profiles (`mobile/eas.json`):** Provide `development`, `preview` (`android.buildType: "apk"` for direct sideloading on store devices), and `production` (`android.buildType: "app-bundle"`). No root `package.json` dependency changes or unapproved auto-updater packages are introduced.
4. **Server-Timestamp Delta Catalog Sync (`catalogStore.ts` + `review.tsx`):**
   - Store the server's SQLite `updated_at` cursor (`syncCursorSince`, format `YYYY-MM-DD HH:mm:ss` from `nextCursor.since` / `serverTime`) separately from the display timestamp (`lastUpdated` ISO string) so string comparisons on the server (`COALESCE(updated_at, '') > ?`) never mix `' '` vs `'T'` ISO separators.
   - Subsequent `pullCatalog()` calls automatically perform incremental (`delta`) sync merged into the local barcode index and pruned by `deletedIds`/`deletedBarcodes`, while keeping an explicit **Full Sync** action (`{ fullSync: true }`) available in `review.tsx`.

---

## ADR-IMPORT-ORDER-01 — Prioritize Bulk Import Reliability (Waves A–C) Before Route Refactoring, with `500/1000` Row Batching and Deferred Rollback

- **Date:** 2026-12-08
- **Status:** Accepted (Owner approved: `"بدء"`)
- **Supersedes / Clarifies:** Sequences Import Center Waves A -> B -> C ahead of `Wave 6C (P3-ROUTES-REFACTOR)` under `AGENTS.md` Hard Rule 9, and defers Wave D (`feat/import-batch-rollback`) behind `importBatchId` forensic traceability and Wave B's pre-import backup option.
- **Scope:** `server/migrations/0047_import_batch_tracking.sql`, `server/services/importService.js`, `server/services/customerOpeningBalanceService.js`, `server/routes/importRoutes.js`, `src/modules/Settings/pages/ImportCenterSettings.tsx`.

### Context

1. Following the merge of `PR #378` (`Wave 6B: P3-QUALITY-TESTS`), all `P0`, `P1`, `P2`, and coverage-gate items from the post-`PR #371` roadmap landed on `main`. Remaining roadmap work consists of pure structural splitting (`Wave 6C: P3-ROUTES-REFACTOR`) and active functional/financial risks in the Bulk Import Center (`IMP-01`..`IMP-12`):
   - **Duplicate Phoneless Customers & Double Opening Debt (`IMP-01`):** `POST /api/import/customers` only checks duplicate `phone`, has no transactional idempotency key, and creates new customer + `opening_balance` document/GL entries on every retry or double-submit.
   - **No Batch Provenance (`IMP-02`):** Products and customers imported via bulk CSV/Excel carry no `import_batch_id`, and `importRoutes.js` contains inline business/ledger transaction logic (`AGENTS.md:127`).
   - **Unbounded Synchronous Requests & Event Storms (`IMP-03`):** Neither `/api/import/products` nor `/api/import/customers` caps rows per request; a single large upload (up to 10MB client limit) risks exceeding Express `5mb` JSON limit (`413`), stalls Node/SQLite event loop on synchronous transactions, repeats schema `PRAGMA` probes inside row loops, and emits one `Socket.IO` `ledger_delta` message per customer opening balance document.
2. Meanwhile, `posReturnsRoutes.js`, `treasuryRoutes.js`, `inventoryOpsRoutes.js`, and `purchaseRoutes.js` are already financially hardened (`Wave 4`) and heavily test-covered.

### Decision

1. **Execution Order (`Import Center A -> B -> C`, then surgical `Wave 6C`):** Execute Import Center Waves `A` (`fix/import-idempotency-and-batch-id`), `B` (`feat/import-preview-fidelity`), and `C` (`feat/import-large-files-and-error-report`) before splitting large stable route modules into `Wave 6C-1..4` one file per PR.
2. **Client `500` / Server `1000` Row Batch Limits:**
   - The server enforces `MAX_IMPORT_ROWS_PER_REQUEST = 1000` on `/api/import/products` and `/api/import/customers` (HTTP `400`, `code: 'IMPORT_ROW_LIMIT_EXCEEDED'`).
   - `ImportCenterSettings.tsx` slices validated rows into `500`-row chunks (`IMPORT_CHUNK_SIZE = 500`), displays live batch progress, and submits each chunk sequentially with a shared `importBatchId` and per-chunk idempotency key (`${importBatchId}:chunk:${index}`). Keeping chunk sizes at `500` bounds single SQLite transactions well below UI/cashier contention latency and stays far below Express's `5mb` payload cap.
3. **Atomic Transaction Idempotency & Batch Provenance (`0047_import_batch_tracking.sql`):**
   - Extract bulk import logic from `server/routes/importRoutes.js` into `server/services/importService.js`.
   - Record every keyed chunk atomically inside the same `db.transaction` in `import_batches` (`idempotency_key UNIQUE`), returning `{ success: true, duplicate: true, imported: 0, previousImported, ... }` on replay with zero new rows, documents, or ledger entries.
   - Store `import_batch_id` on imported `products` and `customers` rows, `documents.metadata`, and `audit_logs`, while preserving `stock_ledger.voucher_ref = 'CSV_IMPORT'` for backwards compatibility with existing stock-ledger invariants.
4. **Loop Performance & Socket.IO Backpressure:**
   - Pre-check `documents` / `ledger` schema columns once per batch outside row loops via optional `schemaInfo` in `customerOpeningBalanceService.js`.
   - When a customer import chunk creates `> 200` opening balance documents, emit bulk `documents_updated` / `ledger_updated` invalidations instead of N+1 `emitLedgerDelta` SQL queries and socket storms.
5. **Defer Wave D (`Batch Rollback`) Beyond Wave B's Pre-Import Backup:** In compliance with `F5` (immutable ledger entries) and after eliminating duplicates in Wave A and preview surprises in Wave B, Wave D (`feat/import-batch-rollback`) stays deferred until after Wave B delivers a pre-import atomic backup safeguard and only if field usage demands conditional reversal via a dedicated ADR.

---

## ADR-IMPORT-C-AND-6C-ORDER-01 — Split Wave C into C1–C3, Drop Redundant Backup Retention ADR, and Reorder Wave 6C Safest-First

- **Date:** 2026-12-08
- **Status:** Accepted (Owner approved `professional_improvement_plan_review.md`)
- **Amends:** Refines `ADR-IMPORT-ORDER-01` execution granularity before starting `Wave C`, and sequences `Wave 6C (P3-ROUTES-REFACTOR)` by ascending financial/operational risk.

### Context

1. Following the merge of `Wave B` (`PR #380`, `main @ 11483b47`), bundling all remaining `IMP-08`..`IMP-12` items into one PR mixes unrelated changes (API error/audit contracts, Web Worker/pagination UI performance, and `.xlsx` column-mapping workflows). Conversely, splitting into four single-item PRs wastes full `verify:ci:full` gate cycles on small audit fields (`IMP-12`).
2. Code inspection of `server/services/backupService.js` (`rotateBackups` + `selectBackupsToKeep`) verified that tiered backup retention (`minNewest = 8`, `daily = 7`, `weekly = 4`, `monthly = 6`) already runs automatically after every `createBackup()`, eliminating the need for a separate pre-import retention ADR.
3. Code inspection of the four oversized backend route files (`purchaseRoutes.js` 1036L, `inventoryOpsRoutes.js` 1135L, `treasuryRoutes.js` 1155L, `posReturnsRoutes.js` 1871L) favors extracting lower-risk procurement/inventory routes before high-risk financial treasury and return/COGS/idempotency routes.

### Decision

1. **Wave C Sub-Waves (3 balanced PRs):**
   - **Wave C1 (`feat/import-errors-audit-offline`):** `IMP-09` (`errorDetails` structured response + unified formula-safe CSV error export), `IMP-11` (explicit offline notice using shared `isTransientNetworkError`), `IMP-12` (optional `importMeta`: sanitized `fileName`, conditional `fileSha256`, `totalRows` recorded in `logAudit`).
   - **Wave C2 (`perf/import-worker-and-pagination`):** `IMP-08` (benchmark 1k/5k/20k rows first, pure parser + optional Web Worker with synchronous test fallback, multi-sheet selector, preview pagination/error filter, `VitePWA` build check).
   - **Wave C3 (`feat/import-xlsx-template-and-mapping`):** `IMP-10` (`.xlsx` template download + interactive column-mapping UI).
2. **Safest-First Ordering for `Wave 6C` (`P3-ROUTES-REFACTOR`):**
   - Execute purely as zero-behavior-change refactors with pre-existing + characterization tests passing first, strictly in order:
     1. `purchaseRoutes.js` (Wave 6C-1)
     2. `inventoryOpsRoutes.js` (Wave 6C-2)
     3. `treasuryRoutes.js` (Wave 6C-3 — Financial Review required)
     4. `posReturnsRoutes.js` (Wave 6C-4 — Financial Review & idempotency verification required)

---

## ADR-POST-C3-STABILITY-C4-ORDER-01 — Insert Startup/Backup Reliability Fix, Wave C4 Multi-Barcode Catalog Ingestion, and Scale P0 Hardening Before Wave 6C

- **Date:** 2026-12-09
- **Status:** Accepted (Owner approved: `"نعم"`)
- **Amends:** Inserts urgent stability, multi-barcode ingestion, and scale performance waves ahead of `Wave 6C (P3-ROUTES-REFACTOR)` sequenced in `ADR-IMPORT-C-AND-6C-ORDER-01` (`AGENTS.md` Hard Rule 9).
- **Scope:** `server/index.js`, `server/services/backupService.js`, `electron-main.cjs`, `src/modules/Settings/pages/HardwareSettings.tsx`, `server/services/importService.js`, `server/services/mobileCountService.js`, `src/modules/Settings/pages/ImportCenterSettings.tsx`, `src/db/reconcile.ts`, `src/modules/Reports/components/LowStockRadar.tsx`, `src/components/Dashboard.tsx`, `src/modules/Inventory/components/tools/DataDoctorTab.tsx`, `src/modules/Inventory/components/ProductList.tsx`, `mobile/src/store/catalogStore.ts`, `server/routes/mobileSyncRoutes.js`, `.github/workflows/desktop-build.yml`.

### Context (measured from runtime logs, shop catalog, and CI outputs)

1. **Completed Import Center Waves A–C3:** Following `PR #383` (`Wave C3`, merged to `main` at `82a3a51eef326ff1ec8a095b35f1a13a77baebf7` after green CI run `48372408463`), Bulk Import reliability (`IMP-01`..`IMP-12`), Web Worker parsing, `.xlsx` templates, and interactive column mapping are live on `main`.
2. **Shop Startup Timeout Defect (Desktop Packaging & Backup Scheduling):** Live shop `backend.log` showed startup taking ~15 seconds on a nearly empty database because `server/index.js` invokes `startBackupSchedule()` synchronously before `server.listen(PORT, HOST)` and `executeBackupOnce()` in `server/services/backupService.js` executes `VACUUM INTO`, verification, and `copyDirRecursiveSync` (leaving `copyDirRecursiveAsync` unused). Meanwhile `electron-main.cjs` `waitForServer(port, maxRetries = 40)` enforces a 10-second polling cap, `req.destroy()` triggers duplicate error retries, and the HTML fallback error screen uses `location.reload()` against `data:text/html`.
3. **Real Shop Catalog Structure (`Table REQ_EtatStock.xlsx`):** Analysis of the shop's `5,079` rows showed `2,753` unique product names: `859` multi-barcode products sharing identical `(name, buyPrice, sellPrice, shopStock)`, `15` name-matching price-distinct items, `2,589` negative-stock rows, `104` fractional-stock rows, `91` zero-price rows, `13` QR/non-numeric strings (some with ASCII control characters), `3` exact duplicates, `1` missing barcode row, and `1` `cost > price` anomaly. Currently `server/services/importService.js` does not persist `products.metadata`, and `server/services/mobileCountService.js` (`findProductByBarcode`) omits deleted-status filtering, caps fallback search at `LIMIT 20`, and does not inspect `metadata.packTiers`.
4. **Post-Import Scale Bottlenecks (`2,770+` Products):** Loading full catalogs exposes non-virtualized full renders (`LowStockRadar.tsx` screen + print tables, `Dashboard.tsx`, `DataDoctorTab.tsx`, `ProductList.tsx`), `table.clear()` full rebuilds in `src/db/reconcile.ts`, single-key `AsyncStorage` JSON persistence in `mobile/src/store/catalogStore.ts`, and `COALESCE(updated_at, '') > ?` cursor scans in `server/routes/mobileSyncRoutes.js`.
5. **Coverage Ratchet Headroom:** PR `#383` measured `COV_BRANCH = 65.41%` against `quality-baseline.json` `branches = 64.86%` (`tolerance = 0.85`), leaving `0.30%` branch headroom before `RATCHET_TIGHTEN_REQUIRED`.

### Decision (Binding Execution Order After Wave C3 / PR #383)

1. **Governance Sync PR (Prerequisite):** Record this ADR, sync `PROJECT_REFERENCE/STATE.json`, and update `PROJECT_REFERENCE/09_KNOWN_ISSUES.md` before landing code changes.
2. **PR A — `fix/electron-startup-timeout` (Critical Desktop Boot & Async Backup):**
   - Defer `startBackupSchedule()` until after `server.listen(PORT, HOST)` succeeds, and cancel any defer timer inside `stopBackupSchedule()` so packaged shutdown finishes cleanly within the `8000ms` smoke-check budget.
   - Extend and adopt `copyDirRecursiveAsync` in `executeBackupOnce` instead of synchronous attachment/uploads tree copying while preserving all async offsite backup invariants.
   - Fix `waitForServer` timer/destroy double-retry, add `res.resume()`, abort early on backend child exit, increase wait budget (`120` retries / `30s`), replace error-page `location.reload()` with server URL navigation, add a loading indicator UI, and verify `netRes?.ready` in `HardwareSettings.tsx`.
3. **PR B — `feat/import-multi-barcode-and-cleanup` (`Wave C4` — Hybrid Multi-Barcode & Shop Cleanup):**
   - Combine multi-row grouping (`normalizedName + buyPrice + sellPrice + shopStock + warehouseStock`) with delimited `additionalBarcodes` column parsing and exact duplicate removal, persisting sanitized `metadata.additionalBarcodes` in `importService.js` while keeping price-distinct items separate.
   - Harden `mobileCountService.js` (`findProductByBarcode` excluding deleted products, checking `packTiers`, removing `LIMIT 20` on fallback).
   - Add inline preview cell editing, internal barcode generation, QR control-character scrubbing, explicit opt-in negative-stock zeroing, explicit opt-in fractional-stock `unitType: 'kilo'` mapping (without assuming a nonexistent `products.isScale` SQLite column), and `< 5 DA` `roundTo5` warning.
4. **PR C — `perf/scale-ui-and-mobile-sync` (`Scale P0` Before Shop Release):**
   - Optimize `src/db/reconcile.ts` diffing (`bulkPut` / selective delete), cap/virtualize oversized lists (`LowStockRadar.tsx`, `Dashboard.tsx`, `DataDoctorTab.tsx`, `ProductList.tsx`), and migrate mobile catalog persistence/cursor sync (`mobile/src/store/catalogStore.ts` + `server/routes/mobileSyncRoutes.js`).
5. **Versioned Shop Release (`v1.1.x` Tag):** Cut an immutable release via `.github/workflows/desktop-build.yml` for the shop environment once PRs A–C pass full CI on `main`.
6. **Resume `Wave 6C-1..4` (`P3-ROUTES-REFACTOR`):** Execute the safest-first route extractions (`purchaseRoutes.js` -> `inventoryOpsRoutes.js` -> `treasuryRoutes.js` -> `posReturnsRoutes.js`) after PRs A–C and release stabilization.

### Consequences

- Preserves `AGENTS.md` `one wave = one branch = one concern` and `one open channel at a time` while unblocking the shop PC startup failure before importing `2,750+` real products.
- Any PR that pushes branch coverage above `65.71%` (`64.86 + 0.85`) will explicitly tighten `quality-baseline.json` in a dedicated step/PR carrying the `'owner-approved'` label per `.github/workflows/pr-guard.yml`.

---

## ADR-NEGATIVE-STOCK-01 — Optional Server-Authoritative Negative Stock Policy, Accounting/FEFO Reconciliation, and 4-Wave Execution Plan (N0–N3)

- **Date:** `2026-12-14`
- **Status:** `Accepted (Owner approved negative_stock_master_plan.md)`
- **Amends:** Schedules optional negative-stock capability waves `N0 -> N1 -> N2 -> N3` prior to completing `Wave 6C (P3-ROUTES-REFACTOR)`, while strictly preserving `ADR-OUTBOX-409-01`, `ADR-STOCK-LEDGER-01`, `ADR-D1-DINAR-DECIMALS-01`, and `ADR-ARCH-01`.
- **Scope:** `PROJECT_REFERENCE/11_DECISIONS.md`, `server/checkoutGuards.js`, `server/services/posService.js`, `src/modules/Settings/parseSettings.ts`, and subsequent Waves `N1–N3` (`purchaseRoutes.js`, `costingService.js`, `fefoService.js`, `productRoutes.js`, `inventoryOpsRoutes.js`, `systemRoutes.js`, `integrityCheck.js`, `mobileSyncRoutes.js`, `shifts.repository.js`, `shift.service.js`, `outbox.ts`, POS/Inventory/Settings UI).

### Context

1. Live shop catalog ingestion (`Table REQ_EtatStock.xlsx`) revealed `2,589` negative-stock rows caused by real retail operations where physical supplier deliveries are sold at the counter before supplier invoices are entered into the ERP.
2. Unifying frontend strict denial in `PR #389` (`fix/pos-negative-stock-consistency`, merged to `main @ 42ee4da8`) eliminated UI/server divergence at zero financial risk. However, full codebase and accounting audits identified critical defects that must be solved before allowing any optional overselling:
   - **Stale Cache Bypass (`server/services/posService.js`):** `preloadCartProducts` captures a single product snapshot before iterating `cart`; duplicate SKUs (`id` / `barcode` / pack lines) or shared composite components evaluate `evaluateLineStock` against stale `shopStock` instead of cumulative cart usage.
   - **Floating-Point Boundary Drift (`server/checkoutGuards.js`):** `evaluateLineStock` checks `after < 0` without scale-precision epsilon (`1e-6`), risking false rejections on fractional weights (`0.3 + 0.3 + 0.4` against `1.0`).
   - **Client Policy Type Coercion (`src/modules/Settings/parseSettings.ts`):** `returnWindowHours` and `quickReturnMaxCashDzd` were erroneously duplicated in both `BOOLEAN_KEYS` and `NUMBER_KEYS`, causing post-number boolean coercion on settings parse/sanitize round trips.
   - **Accounting / FEFO / Admin Blockers for Future Optional Overselling:** GL vs Valuation drift without `COGS Variance` posting upon purchase coverage, FEFO batch inflation in `purchaseRoutes.js` / `restoreBatchFEFO`, `HTTP 400` lockouts on non-stock edits (`PUT /api/products/:id`) when stock `< 0`, inverse revaluation signs, deletion of negative-stock SKUs without `force=true`, blocked positive delta transfers toward zero (`pack-unpack`), spurious `Inventory Gain` auto-fixes in Data Doctor, and Outbox `HTTP 401` force-logout risk if supervisor PIN verification fails during sync.

### Decision

1. **Optional Server-Authoritative 3-Mode Policy (`off` by Default):**
   - `negativeStockMode`: `'off'` (default safe mode preserving `ADR-OUTBOX-409-01` & `e2e/outbox-409.spec.ts`) | `'per_product'` (gated by `products.allowNegativeStock` added in future migration `0049`) | `'global'` (store-wide).
   - Guardrails configurable by `admin` only (audited in `audit_logs`): `negativeStockMaxCap` (optional oversell cap per SKU, `'0'` = uncapped), `negativeStockBlockFefo` (default `'true'` to protect active FEFO batch-tracked SKUs), and `requirePinForNegativeStock` (default `'false'`, inline supervisor PIN verification online-only).
   - `allowNegativeStock` stays locked to `false` during Wave `N0` and derives from `negativeStockMode !== 'off'` once `N2` lands.
2. **Zero-Cost SKU Policy (`buyPrice = 0`) During Optional Overselling:**
   - Permit overselling with cashier/Z-Report visibility warning and `hasMissingCost` tracking; reconcile actual cost automatically via `COGS Variance` when the supplier purchase invoice is later posted.
3. **Mandatory Accounting & Inventory Foundation (`N1`) Before Policy Activation (`N2`):**
   - Resolve GL/Valuation drift via `COGS Variance` (`coveredNegativeQty × (unitBuyCents - oldBuyCents)`) on purchase receipts and prevent cross-location WAC wipeouts.
   - Call `reconcileBatchesAfterStockChange` in `purchaseRoutes.js`, barcode merge (`POST /api/products`), and bounded fallback restoration in `restoreBatchFEFO`.
   - Allow non-stock metadata/price edits in `PUT /api/products/:id` when negative stock is unchanged, clamp revaluation quantities at `Math.max(0, qty)`, block `DELETE` without `force=true` when `stock !== 0`, allow deficit-reducing positive delta transfers in `inventoryOpsRoutes.js`, separate intentional negative balances from Data Doctor `Inventory Gain`, and update `integrityCheck.js` & `mobileSyncRoutes.js`.
4. **Offline Outbox & Supervisor PIN Safety (`ADR-OUTBOX-409-01` Preserved):**
   - Supervisor PIN failures and policy rejections (`NEGATIVE_STOCK_CAP_EXCEEDED`, `NEGATIVE_STOCK_PIN_REQUIRED`, `INVALID_SUPERVISOR_PIN`) MUST return **`HTTP 403` or `409` (NEVER `401`)** so `src/db/outbox.ts` never triggers `force-logout` or stalls queued sales, and `supervisorPin` MUST NOT be persisted in `db.outbox`.
5. **Binding Execution Sequence:**
   - Execute cleanly one wave per PR: **`N0`** (this ADR + `posService` cumulative stock tracking + `STOCK_EPSILON` + concurrency tests + `parseSettings` numeric fix) -> **`N1`** (Accounting, FEFO, Product/Transfer & Data Doctor foundation) -> **`N2`** (Migration `0049`, server policy enforcement, `Z-Report` oversold summary) -> **`N3`** (Admin Settings, POS/Product UI, Negative-Stock Coverage Center & E2E) -> resume **`Wave 6C-1..4`**.

### Consequences

- Fixes an immediate production checkout bug (`Stale Cache Bypass` + float epsilon) and settings coercion defect without altering negative-stock rejection behavior (`allowNegativeStock` remains `false`).
- Guarantees financial ledger, COGS, FEFO batch counts, and offline sync integrity remain sound before optional overselling becomes toggleable in Wave `N2`/`N3`.

---

## ADR-MOBILE-M0-01 — Integrated Mobile App Roadmap (M0–M4), Standard Android Phones, and GitHub Actions APK Builds

- **Date:** `2026-12-15`
- **Status:** `Accepted (Owner approved mobile_app_audit_and_master_plan.md)`
- **Extends:** `ADR-MOBILE-BUILD-01`
- **Scope:** `mobile/`, `server/migrations/0054_mobile_ocr_drafts_and_ghost_items.sql`, `server/services/mobileDeviceService.js`, `server/routes/mobileSyncRoutes.js`, `server/routes/phoneRoutes.js`, `server/index.js`, `server/middleware/auth.js`, `src/components/Layout.tsx`, `src/modules/Inventory/components/MobileAuditReview.tsx`, `src/modules/Purchases/Suppliers/PurchaseOrdersTab.tsx`, `.github/workflows/mobile-build.yml`, `.github/workflows/ci.yml`.

### Decision

1. **APK Build Strategy:** Use **GitHub Actions (`.github/workflows/mobile-build.yml`)** running `expo prebuild --platform android` and Gradle (`assembleRelease`) to produce downloadable `YounesPOS.apk` artifacts without requiring paid EAS builds or local Android Studio installs.
2. **Target Hardware:** Prioritize **standard Android smartphones (built-in camera)** across Waves M0–M4 (flash torch, haptics, image compression, gallery picker, Arabic RTL). Bluetooth HID / PDA laser scanners and Bluetooth thermal printers remain deferred until requested.
3. **Execution Order:** `M0` (critical fixes, Android 9+ cleartext LAN via `expo-build-properties`, AsyncStorage `2.2.0` alignment, persistent OCR drafts + `ghost_items`, device management/revocation, real `/api/mobile/verify`, race-free count sync, camera lifecycle & RTL fixes, APK CI workflow) -> `M1` (`expo-sqlite` + User PIN/JWT + audit sessions) -> `M2` (Warehouse, PO receiving, FEFO radar) -> `M3` (Mobile POS & Queue Buster) -> `M4` (Owner command center & remote lock/AI).
4. **Approved M0 Mobile Dependencies (`bundledNativeModules.json` SDK 57 aligned):**
   - `@react-native-async-storage/async-storage@2.2.0` (downgrade from incompatible `3.1.1`)
   - `expo-build-properties` (native `android.usesCleartextTraffic: true`)
   - `expo-image-manipulator` (client-side OCR invoice compression before upload)
   - `expo-image-picker` (gallery invoice selection)
   - `expo-haptics` (tactile scan feedback)
   - Local config plugin `mobile/plugins/withAndroidHardening.js` (`android:allowBackup="false"`, `android:supportsRtl="true"`).
5. **Migration Numbering:** Use `0054_mobile_ocr_drafts_and_ghost_items.sql` (following `0050`–`0053` merged via `#399` and `#396`).

---

## ADR-MOBILE-M2-01 — Mobile Warehouse Operations, Offline PO Receiving, FEFO Batch Transfers & Maker-Checker Product Edits (Wave M2)

- **Date:** `2026-12-17`
- **Status:** `Accepted (Owner approved wave_m2_master_blueprint.md v2.0)`
- **Amends:** `ADR-STOCK-LEDGER-01`, `ADR-MOBILE-M0-01`
- **Scope:** `server/migrations/0056_mobile_m2_warehouse_receiving_transfers.sql`, `server/services/barcodeUniquenessService.js`, `server/services/mobileWarehouseApprovalService.js`, `server/services/costingService.js`, `server/services/purchaseService.js`, `server/services/mobileDeviceService.js`, `server/services/mobileSyncProcessorService.js`, `server/services/settingsAllowlist.js`, `server/routes/productRoutes.js`, `server/routes/purchaseRoutes.js`, `server/routes/inventoryOpsRoutes.js`, `server/routes/systemRoutes.js`, `server/routes/mobileSyncRoutes.js`, `server/routes/phoneRoutes.js`, `server/middleware/auth.js`.

### Decision

1. **Migration `0056` Staging Tables (Maker-Checker Offline Architecture):**
   - Add `pending_mobile_receipts`, `pending_mobile_transfers`, and `pending_mobile_product_edits` in `0056_mobile_m2_warehouse_receiving_transfers.sql` (using integer cents `*_cents` for all money fields and guard-compliant `REAL` only for `requested_quantity` and `baseline_source_stock`).
2. **Zero Double-Multiplication Unit Contract:**
   - Mobile clients resolve wholesale cartons and weight barcodes to base units (`baseUnitsQty` + `unitResolved: true`) prior to pushing `'receiving'` and `'transfer'` events; `mobileSyncProcessorService.js` ingests `baseUnitsQty` verbatim without re-multiplying by `unitsPerPack` or scale weight.
3. **FEFO Batch Transfer & Purchase Costing Integrity:**
   - `transferBatchesBetweenLocations` in `costingService.js` transfers unexpired batches first (`allowExpired: false` by default), only touching expired batches if `allowExpired: true` is explicitly passed, and enforces explicit `batchNumber` stock with `409 INSUFFICIENT_BATCH_STOCK`.
   - Internal mobile transfers record dual balanced `stock_ledger` rows (`voucherType: 'Stock Transfer'`) and emit ZERO financial `documents` or `ledger` rows; insufficient source stock is NEVER bypassed even with `force: true` (`409 INSUFFICIENT_SOURCE_STOCK`).
   - PO receiving derives cost strictly via `(1) manager override -> (2) PO line cost -> (3) products.buyPriceCents -> 400 COST_REQUIRED unless allowZeroCost: true`, protects multi-batch expiry dates (`409 BATCH_EXPIRY_CONFLICT`), supports partial-to-full PO transitions (`'استلام جزئي'` -> `'مستلم'`), and blocks over-receipts unless overridden (`409 PO_OVER_RECEIPT`).
4. **Operational Policies & Security:**
   - Keep `warehouseEnabled` gated behind explicit setting `enableWarehouse` (default `false`) and stock lookup gated behind `mobileAllowStockLookup` (separate from blind-count `mobileAllowExpectedStock`).
   - Enforce cross-product barcode uniqueness across `barcode`, `wholesaleBarcode`, `additionalBarcodes`, and `packTiers` (`409 BARCODE_CONFLICT`), omit `buyPrice`/`buyPriceCents` from `phone_scan_barcode` Socket.IO broadcasts while keeping `shopStock` & `sellPriceCents` for POS operation, and redact supplier cost fields on `GET /api/mobile/purchase-orders` for device-only auth.

---

## ADR-POST-M2-THROUGH-CS4-01 — Governance Consolidation of Waves R1–R5, UI-0–UI-4, CW-1–CW-4, MS-1–MS-4, BD-1–BD-4, CS-1–CS-4, Archived PR #438, and Baseline Gate Repair (PR #443)

- **Date:** `2026-12-22`
- **Status:** `Accepted (Owner-approved waves merged to main @ 7f0e346)`
- **Scope:** `PROJECT_REFERENCE/STATE.json`, `PROJECT_REFERENCE/11_DECISIONS.md`, `PROJECT_REFERENCE/BLUEPRINT.md`, `server/routes/mobileSyncRoutes.js` (`PR #443`).

### Context (measured `[REMOTE@7f0e346]` & `[LOCAL-RAW@521154d]`)

1. Between `2026-12-17` and `2026-12-21`, `main` advanced through `PR #416..#442` (`bb2f7fa`) delivering:
   - Deep audit remediation & monolith decomposition (`R1`–`R5`, `PR #416..#420`, migration `0057_ghost_items_event_id_and_audit_trigger.sql`).
   - Mobile UI/UX redesign (`UI-0`–`UI-4`, `PR #421..#425`, `v1.2.0 / vc4`), closed-loop LAN pairing & offline OCR (`CW-1`–`CW-4`, `PR #426..#429`, `v1.3.0 / vc5`), Camera2/Fabric/SQLite stability (`MS-1`–`MS-4`, `PR #430..#433`, `v1.3.1 / vc6`), unified YounesPOS brand assets (`BD-1`–`BD-4`, `PR #434..#437`, `v1.3.2 / vc7`), and catalog-sync crash hardening (`CS-1`–`CS-4`, `PR #439..#442`, migration `0058_mobile_catalog_sync_hardening.sql`, release `v1.3.3-catalog-sync-hardened` / `vc8`).
2. `PR #438` (`fix/wave-mstab1-fabric-worklets-and-native-purge @ 767d649b`) was closed unmerged on `2026-12-22T08:26:45Z` while preserving its remote branch per `AGENTS.md` Hard Rule 11 as an optional deferred reference for a future `v1.3.4 / vc9` wave after shop field evaluation of `v1.3.3 (vc8)`.
3. Running the full local gate `npm run verify:ci` on `main @ bb2f7fa` caught a pre-existing ESLint `no-control-regex` violation in `server/routes/mobileSyncRoutes.js:1023`. It was repaired in isolated `PR #443` (`fix/baseline-ci-gate-green`, merged `7f0e346`), restoring a clean `verify:ci` exit `0` baseline (`436` test files / `2,861` tests, `16` mobile files / `100` tests, `200` isolated server files / `1,360` tests, `TSC_ERRORS=0`, `9/9` Playwright E2E).

### Decision

1. **Synchronize Machine & Blueprint Truth:** Update `PROJECT_REFERENCE/STATE.json` and `PROJECT_REFERENCE/BLUEPRINT.md` strictly from measured raw outputs at `main @ 7f0e346` (`PR #443`, `59` migration files through `0058`).
2. **Mandatory Local Full Gate While GitHub Actions Is Paused (`CI-BILLING-PAUSED-01`):** While GitHub Actions runners are unavailable due to account billing, every PR MUST pass local `npm run verify:ci` (exit `0`, raw output attached) before owner merge sign-off, and every release MUST pass `npm run verify:ci:full`.
3. **Freeze `mobile/` During Shop Field Testing:** No edits under `mobile/` until field test results and Diagnostic Blackbox logs for `YounesPOS v1.3.3 (vc8)` are received from the shop.

---

## ADR-POS-CART-FOCUS-01 — Cart-First Focus Architecture, Dual-Layer Barcode CR+LF & AZERTY Guards, Configurable Enter Checkout Modes, and Electron F5 Conflict Removal

- **Date:** `2026-12-22`
- **Status:** `Accepted (Owner approved pos_cart_first_focus_and_governance_plan.md)`
- **Required by:** `AGENTS.md` Hard Rule 9 (recorded prior to implementing Waves 2–3 and updating existing focus/checkout test expectations).
- **Scope:** `src/hooks/useBarcodeScanner.ts`, `src/modules/Sales/POS/index.tsx`, `src/modules/Sales/POS/components/CartPanel.tsx`, `src/modules/Sales/POS/components/ProductGrid.tsx`, `src/modules/Sales/POS/components/CheckoutModal.tsx`, `src/modules/Sales/POS/hooks/usePOSKeyboardShortcuts.ts`, `src/modules/Settings/parseSettings.ts`, `server/services/settingsAllowlist.js`, `src/modules/Settings/pages/DisplaySettings.tsx`, `electron-main.cjs`, and associated unit/E2E tests.

### Context (measured on `main @ 7f0e346`)

1. **Focus Trap Breaking Keyboard-Only Cashier Flow:** `ProductGrid.tsx` aggressively claims focus onto `#pos-product-search` via `autoFocus` (`L1125`), modal-close effect (`L448-L459`), post-sale `resetSignal` (`L634-L645`), `onMouseDown preventDefault` (`L151, L1146, L1195, L1232`), and `Esc` refocus (`L738`). Because `usePOSKeyboardShortcuts.ts` (`BUG-POS-KEYBOARD`, `L80-L84, L209-L261`) blocks `Enter`, `ArrowUp`/`ArrowDown`, `Delete`/`Backspace`, and `Escape` whenever `targetInput === true`, cashiers cannot navigate the cart or confirm sales via keyboard without clicking the cart panel with a mouse.
2. **Scanner `CR+LF` Double-Enter & Algerian `AZERTY` `613...` Risks Under Cart-First Focus:**
   - `useBarcodeScanner.ts` (`L29-L43`) swallows only the first `Enter` when `buffer.length >= 3`; a scanner emitting `CR+LF` sends a second `Enter` with an empty buffer that bubbles to `usePOSKeyboardShortcuts` and would trigger accidental checkout when focus is in the cart.
   - On Algerian `AZERTY` keyboards, top-row digit `6` emits `e.key === '-'` with `e.code === 'Digit6'`; `usePOSKeyboardShortcuts.ts:284` interprets bare `'-'` as quantity decrement when outside an input, threatening to decrement/delete the previous cart line during any `613...` barcode scan.
3. **CheckoutModal Disabled on Open & Electron `F5` Hijack:**
   - `CheckoutModal.tsx:226` initializes `cashReceived = 0` on open, triggering `isCashShort = true` (`L356`) which disables confirmation and blocks `Enter` (`L485-L496`) and ignores `F4`.
   - `electron-main.cjs:530-542` intercepts `F5` for `reloadIgnoringCache()`, colliding with POS customer selection (`F5`).

### Decision (Binding 3-Wave Sequence)

1. **Wave 1 (`docs/gov-sync-and-adr-pos-focus`):** Record this ADR and sync `STATE.json` and `BLUEPRINT.md` from measured `main @ 7f0e346`.
2. **Wave 2 (`feat/pos-cart-first-focus-and-scanner-guard`):**
   - Adopt **`Cart-First Focus`**: attach `cartPanelRef` with `tabIndex={-1}` and a subtle visual active-focus indicator on `#cart-panel`; focus `#cart-panel` on POS mount, after `resetSignal`, on modal close, and after adding/cancelling from search. Remove `autoFocus` and modal-close focus theft from `ProductGrid.tsx`.
   - Preserve global capture-phase scanning in `useBarcodeScanner.ts` and add a **dual-layer `CR+LF` guard**: (`a`) swallow trailing empty-buffer `Enter` within `150ms` of a completed scan in capture phase, and (`b`) enforce a `450ms` post-scan checkout cooldown (`lastBarcodeScanAtRef`) in `usePOSKeyboardShortcuts.ts` across USB, camera, and mobile scans.
   - Protect Algerian `AZERTY` `613...` scans by ignoring `e.code === 'Digit6'` in the `-` quantity shortcut handler.
   - Provide explicit quick-search shortcuts (`/` / `NumpadDivide` / `Ctrl+F`) to focus `#pos-product-search`, returning focus to `#cart-panel` on `Esc` or single-item selection. Reject blind auto-type-to-search to prevent scanner/AZERTY collisions.
   - Update `wave3PosPerfOffline.test.tsx` (focus restoration target moves from `#pos-product-search` to `#cart-panel`) while keeping `BUG-POS-KEYBOARD` intact when focus is explicitly inside an input.
3. **Wave 3 (`feat/pos-enter-checkout-mode-and-modal-ux`):**
   - Introduce zero-migration setting `posEnterCheckoutMode: 'two_step' | 'instant'` (default `'two_step'`, exposed in `parseSettings.ts`, `settingsAllowlist.js` `PUBLIC_SETTING_KEYS`, and `DisplaySettings.tsx`).
   - Pre-fill `CheckoutModal` cash input with exact `effectiveTotal` and auto-select its text on open in cash mode, enabling immediate `Enter` or `F4` confirmation (`two_step`: `Enter` -> `Enter`, or `Enter` -> type banknote -> `Enter`) and immediate `F1` cash prefill/select.
   - Guard function keys with `!e.altKey && !e.ctrlKey && !e.metaKey` (preventing `Alt+F4` interception), clarify online vs offline post-sale toast messaging, remove `F5` reload interception from `electron-main.cjs` (retaining `Ctrl+R`), and update/add unit + E2E keyboard checkout tests covering both `'two_step'` and `'instant'` modes.

### Consequences

- Zero changes to financial ledger math, integer-cents invariants, idempotency keys, stock guards, or SQLite schema migrations.
- Existing `wave3PosPerfOffline.test.tsx` and `posCheckoutUnificationWave13b.test.tsx` assertions are explicitly updated to reflect `Cart-First Focus` and dual `posEnterCheckoutMode` contracts without deleting or skipping any test.

---

## ADR-IMPORT-CUST-SUP-01 — Legacy Algerian Spreadsheet Ingestion, Expanded Customer/Supplier Column Mapping, and Atomic Supplier Bulk Import (IMP-W1 & IMP-W2)

- **Date:** `2026-12-22`
- **Status:** `Accepted (Owner approved import_center_customers_suppliers_master_plan.md)`
- **Amends:** Sequences Import Center waves `IMP-W1 -> IMP-W2` immediately after `PR #446` (`ADR-POS-CART-FOCUS-01` Wave 3) and ahead of POS Studio Layout Wave 4 and AI Engine waves (`AGENTS.md` Hard Rule 9).
- **Scope:** `src/modules/Settings/utils/importPreviewHelpers.ts`, `src/modules/Settings/utils/importFileParser.ts`, `src/modules/Settings/components/ImportColumnMapper.tsx`, `src/modules/Settings/components/ImportPreviewSection.tsx`, `src/modules/Settings/pages/ImportCenterSettings.tsx`, `src/modules/Settings/utils/importXlsxTemplate.ts`, `src/modules/Settings/utils/importErrorReport.ts`, `server/services/importService.js`, `server/routes/importRoutes.js`, `server/migrations/0059_suppliers_import_batch_support.sql`, `server/services/supplierOpeningBalanceService.js`, `src/modules/Purchases/Suppliers/index.tsx`.

### Context (measured against real shop exports: `323` customer rows & `98` supplier rows)

1. **Customer Import Blockers (`IMP-W1`):**
   - Real shop customer spreadsheet headers (`المبيعات | تاريخ الإنشاء | الرمز | اللقب | رقم الهاتف | كريدي | تاريخ الدفع | زبون/مورد`) fail auto-mapping because `CUSTOMER_IMPORT_FIELDS` lacks Algerian retail headers (`اللقب` for name, `كريدي` for opening debt).
   - `ImportColumnMapper.tsx` auto-collapses (`isExpanded = false`) whenever the single required field (`name`) is matched, hiding optional dropdowns (`phone`, `debt`, `address`, `creditLimit`) and blocking column inspection; `ImportPreviewSection.tsx` also lacks inline row editing for customers.
   - Excel custom number format `#,##0.00 "دج";"دج "-#,##0.00` produces IEEE-754 negative-zero residue (`دج -0.00`, `-0.005 < val < 0`) on `40+` zero-balance rows (failing `debt < 0`), currency-suffixed text cells (`"6,920.00 دج"`) fail `parseLocalizedNumber`, sub-dinar rounding dust (`0.01 دج`) inflates to `1.00 دج` via `ceilToDinarCents`, placeholder phones (`"0"`) trigger false duplicate collisions, and counter placeholder row `VENTE COMPTOIR` pollutes imported customer directories.
2. **Missing Bulk Supplier Import & Accounting Tri-Source Alignment (`IMP-W2`):**
   - Import Center supports only `products | customers`; `import_batches` (`0047_import_batch_tracking.sql`) enforces `CHECK (entity_type IN ('products', 'customers'))`; and `Suppliers/index.tsx:423` checks `['payment', 'return', 'opening']` while omitting `'opening_balance'`.
   - Real shop supplier spreadsheet (`98` rows) carries both `الدين الاولي` and `الدين الحالي` (where `الدين الحالي` is authoritative, e.g. `ZAKI: 1,772,482.40 دج` vs `886,001.20 دج`), `32` negative-balance rows, `57` zero/dust rows, `8` positive-debt rows, and placeholder phone `"0"` on `inconnu`.

### Decision (Binding 2-Wave Execution Prior to POS Wave 4)

1. **Wave `IMP-W1` (`feat/import-customers-ux-and-legacy-formats`):**
   - Expand `CUSTOMER_IMPORT_FIELDS` aliases (`اللقب`, `كريدي`, `الدين الحالي`, etc.), strip Arabic/Latin currency tokens (`دج`, `د.ج`, `دينار`, `DZD`, `DA`) and bidi markers in `parseLocalizedNumber`, normalize sub-half-centime float residue (`-0.005 < debt < 0` -> `0`) on client and server, and sanitize placeholder phone tokens (`"0"`, `"00"`, `"-"`, `"بدون"`) to `""`.
   - Default `ImportColumnMapper` to expanded (`isExpanded = true`) on non-product tabs (`customers` / `suppliers`) while preserving collapsed-when-complete behavior on `products`, and enable inline preview row editing (`name`, `phone`, `address`, `debt`, `creditLimit`) plus total opening-debt summary for customers.
   - Provide two default-on (`true`), 1-click toggleable preview cleanups per owner sign-off: (`a`) zeroing positive sub-dinar rounding dust (`0 < debt < 1` DZD -> `0`), and (`b`) excluding counter placeholder accounts (`VENTE COMPTOIR` / `زبون عابر`).
2. **Wave `IMP-W2` (`feat/import-suppliers-and-opening-ledger`):**
   - Add forward-only migration `0059_suppliers_import_batch_support.sql` expanding `import_batches.entity_type` to `('products', 'customers', 'suppliers')` and adding `suppliers.import_batch_id`.
   - Implement `supplierOpeningBalanceService.js`, `executeSuppliersImport`, and `POST /api/import/suppliers` (`admin`/`manager`, `lockDateGuard`, idempotent chunks) writing `suppliers.balanceCents`, `documents` (`type = 'opening_balance'`), and balanced integer-cents `ledger` entries (`OpeningBalanceEquity` DR / `AccountsPayable` CR) atomically in one SQLite transaction, while rejecting negative supplier balances (`< 0` after `-0.00` float-dust normalization) per owner policy (`"عادي لا نقبلها هنا"`).
   - Fix `Suppliers/index.tsx:423` to include `'opening_balance'` alongside `'opening'`, and add the `استيراد الموردين` tab, `.xlsx`/CSV templates, duplicate checks, and inline preview editing in Import Center.

### Consequences

- Unblocks immediate ingestion of the shop's `323`-customer and `98`-supplier spreadsheets with 100% Sealed Ledger, `balanceCents`, and Supplier Statement parity.
- Zero changes to `server/money.js` or `server/services/ledger.service.js`.

---

## ADR-POS-STUDIO-LAYOUT-01 — SuperPOS Studio Layout, Left-Pane Giant Total Display (`68px`), `420px` Cart, Balanced Row Typography, and 3-Column Product Grid (Wave 4)

- **Date:** `2026-12-23`
- **Status:** `Accepted (Owner approved pos_studio_layout_upgrade_plan.md with line-total balancing)`
- **Required by:** `AGENTS.md` Hard Rule 9 (recorded prior to modifying POS layout defaults and updating Wave 11 / `CartPanel` layout assertions).
- **Scope:** `src/modules/Sales/POS/components/PosGiantTotalBanner.tsx`, `src/modules/Sales/POS/components/CartPanel.tsx`, `src/modules/Sales/POS/components/ProductGrid.tsx`, `src/modules/Sales/POS/index.tsx`, and POS unit tests (`PosGiantTotalBanner.test.tsx`, `posModernizationWave11.test.tsx`, `CartPanel.test.tsx`).

### Context

Following interactive layout design review (`pos_total_display_design_studio.html`), the owner approved a supermarket-grade desktop POS workspace separating the high-visibility customer/cashier total display into the upper-left pane above the product search and catalog while making the right cart pane cleaner and higher-capacity.

### Decision

1. **Left-Pane Giant Total Display (`PosGiantTotalBanner.tsx`):**
   - Mounted directly below `pos-top-bar` and above `ProductGrid` (`pos-grid-pane`).
   - Styling: `obsidian-emerald` dark digital banner (`rose` accent in return mode), `split` layout, subtle decimals (`54%` scale, reduced opacity), `tabular-nums`, `dir="ltr"`, **Auto-Fit** scaling (`68px` up to 6 integer digits e.g. `12 000.00`..`999 999.00`, stepping smoothly to `58px`/`50px` for millions so numbers never wrap), no checkout button inside the banner.
   - Displays live `computeCartPayableSummary` net total, discount/promotion/`+TVA` badges, item/piece counts, and the `lastTouchedItem` (name + qty × unit price) or calm barcode-ready prompt when cart is empty.
2. **Right Cart Pane (`CartPanel.tsx` & `POS/index.tsx`):**
   - Default `cartWidth` = `420px` (`380px` on viewports `<= 1150px`; saved user resizer override preserved in `localStorage`).
   - `CartPanel` accepts `hideTotalStrip?: boolean` (default `false` so standalone `CartPanel` renders/tests such as `cartPanelPriceUnits.test.tsx` remain intact; `POS/index.tsx` passes `hideTotalStrip={true}`).
   - `CartItemRow` uses `15px` item name, `12px` unit price, **`14px` line total** (owner-approved visual balance), zebra striping, and `h-[38px] text-[13px]` primary checkout button.
   - Bottom keyboard shortcuts strip (`pos-shortcuts-bar`) defaults to **hidden** (`false`), retaining the top-bar `<Keyboard />` toggle button.
3. **Synchronized 3-Column Product Grid (`ProductGrid.tsx`):**
   - Synchronize `3` columns (`>= 640px`, `2` columns `< 640px`) across CSS (`grid-cols-2 sm:grid-cols-3`), `@tanstack/react-virtual` `gridColumnCount`, and keyboard `getColumnsCount()`.
4. **Explicit Test Updates:**
   - Update `posModernizationWave11.test.tsx` and `CartPanel.test.tsx` assertions to enforce the new approved layout contract (`420px`, hidden-by-default shortcuts bar, `h-[38px]` checkout button, `grid-cols-2 sm:grid-cols-3`) and add `PosGiantTotalBanner.test.tsx`.

### Consequences

- Zero changes to financial ledger math, server routes, SQLite migrations, or `mobile/`.
- `Cart-First Focus`, barcode `CR+LF` cooldown, `AZERTY` protection, and `Enter` checkout modes (`PR #445`–`PR #446`) remain fully intact.

---

## ADR-AI-ENGINE-UPGRADE-01 — Gemini 4 Engine Hardening, Interactions Config Wiring, `ai_prompt_cache` Activation, Analytics/Restock Accuracy, and Delta-Sync Safe Catalog AI (`AI-W1`..`AI-W3`)

- **Date:** `2026-12-23`
- **Status:** `Accepted (Owner approved ai_engine_forensics_and_upgrade_plan.md sequentially after POS waves)`
- **Required by:** `AGENTS.md` Hard Rule 9 (recorded prior to implementing `AI-W1`..`AI-W3`).
- **Scope:** `server/services/aiService.js`, `server/services/ocrService.js`, `server/services/aiAnalyticsService.js`, `server/services/aiCatalogService.js`, `server/routes/aiRoutes.js`, `server/routes/aiImageRoutes.js`, `server/routes/phoneRoutes.js`, `server/routes/systemRoutes.js`, `server/index.js`, `src/api/client.ts`, `src/modules/Settings/pages/AiSettings.tsx`, `src/modules/Purchases/Suppliers/components/InvoiceOCRModal.tsx`, `src/modules/Reports/components/AIInsightsTab.tsx`.

### Context

Forensic review of the AI/OCR stack revealed:

1. `geminiTemperature` and `geminiPrompt` settings were never wired to `ai.interactions.create` (`system_instruction` / `generation_config`), and `gemini-4-neon` + `gemini-4-carbon` were missing from the active model roster and Settings UI (live Google Gemini API documentation confirms all four Gen 4 models — `gemini-4-hydrogen`, `gemini-4-neon`, `gemini-4-argon`, `gemini-4-carbon` — are actively supported).
2. Fixed `18s/40s` timeouts dropped multi-page Algerian invoices (`3-5` pages at high resolution), `InvoiceOCRModal` duplicated page 1 base64 in multi-page payloads, and migrated table `ai_prompt_cache` (`0011`) had zero callers.
3. `GET /api/predictive-restock` queried `warehouseStock` only (ignoring `shopStock`/`minStock`) and serialized the entire catalog; `GET /api/ai/financial-insights` omitted real `profitService` revenue/COGS/expense/net-profit cents and returned `message` without `error`; `/api/ai/generate`, `/api/voice-command`, and `/api/phone/analytics` lacked strict input caps and `system_instruction` separation.
4. `bulk-auto-categorize` and `aiImageRoutes.js` updated `products` without `updated_at = CURRENT_TIMESTAMP` (breaking mobile Delta Sync from migration `0058`), lacked audit logs/batching, and performed socketless-timeout `https.get` calls risking stuck `isBulkFetching`.

### Decision (3 Isolated Waves, Zero SQL Migrations, `mobile/` Frozen)

1. **`AI-W1` (`fix/ai-models-config-timeouts-and-cache`):** Expand official Gen 4 lineup (`gemini-4-neon`, `gemini-4-carbon` alongside `gemini-4-hydrogen` & `gemini-4-argon`), wire `system_instruction` and explicit `temperature`, add task timeout profiles (`interactive`, `ocr_single`, `ocr_multipage` `45s/80s`, `analytics`, `catalog`), activate `ai_prompt_cache` (`0011`) with SHA-256 keys & TTL, track `usage.total_tokens`, raise client `scanInvoice` timeout to `85s`, and remove page-1 duplicate base64 upload.
2. **`AI-W2` (`fix/ai-analytics-restock-and-prompt-safety`):** Extract `server/services/aiAnalyticsService.js`, ground financial insights in integer-cents `profitService.calculateProfit` with a real local statistical fallback and Arabic `error` fields, fix `predictive-restock` to compute `shopStock + warehouseStock` vs `minStock` and `stock_ledger` velocity over top critical SKUs with `productId`, and enforce strict input limits, `system_instruction` isolation, and role-safe `buyPrice` redaction.
3. **`AI-W3` (`fix/ai-bulk-categorize-sync-and-image-timeouts`):** Extract `server/services/aiCatalogService.js`, batch `bulk-auto-categorize` (`25` items/call via JSON Schema), update `updated_at = CURRENT_TIMESTAMP` + `logAudit` on both auto-categorize and image updates, and enforce `8000ms` socket timeouts + guaranteed `finally` lock release in `aiImageRoutes.js`.

### Consequences

- Zero SQLite migrations, zero changes to `server/money.js` / `ledger.service.js`, and zero edits under `mobile/`.

---

## ADR-PRE-RELEASE-POLISH-01 — 6-Wave Pre-Release Hardening, Electron Packaging Fix, Mobile CI Audit Gate, POS/AI/Import Polish & Performance Optimization (`M-P1`..`M-P6`)

- **Date:** `2026-12-23`
- **Status:** `Accepted (Owner approved pre_release_master_polish_and_hardening_plan.md Option A for autonomous sequential execution through final Windows .exe build)`
- **Required by:** `AGENTS.md` Hard Rule 9 (recorded before modifying CI workflows, packaging config, SQLite indexes `0060`, and money-precision read paths).
- **Scope:**
  - `M-P1`: `electron-main.cjs`, `electron-builder.yml`, `.github/workflows/*.yml`, `scripts/mobile-audit-gate.mjs`, `src/modules/Settings/pages/HardwareSettings.tsx`, `.gitignore`, and packaging/Electron tests.
  - `M-P2`: POS keyboard/focus hardening (`F11` conflict, button/drawer guards, `CheckoutModal` focus trap, `CommandPalette` cash drawer wiring, `CartPanel` parity, `ProductGrid` virtualizer + responsive columns, dark contrast).
  - `M-P3`: AI settings (`geminiPrompt` poisoned default fix, `geminiTemperature`/`geminiPrompt` controls, `AIInsightsTab` unhidden, `aiLimiter` expansion, OCR hardening, `AI-W4` Smart Restock UI in `LowStockRadar`).
  - `M-P4`: Frontend lazy-loading (`html5-qrcode`, `importEvaluator`, `SettingsLayout`, `HeaderClock`, Tailwind v4 `source("../src")`, `charts` chunk) + SQLite `N+1` elimination, `syncRoutes` index usage, `cache_size`/`temp_store` tuning, and additive index migration `0060_performance_indexes.sql`.
  - `M-P5`: Bulk product images upload tab (chunked barcode-first matching) + Import Center UX fixes + Desktop Diagnostic Blackbox (`errorLogger.js`, redacted `/api/system/logs/export`, `system:open-logs-folder` IPC, `diagnostics.ts` boot wiring).
  - `M-P6`: Money-cents precision read fixes (`parseSupplier`, `invoiceCancellationService`, `profitService` `!== 0`), root `es-toolkit` Dependabot `#155` override, governance sync (`STATE.json`, `BLUEPRINT.md`, `AGENTS.md`), and stale merged remote branch cleanup.

### Context

1. Pre-release forensic inspection uncovered a P0 packaged Electron startup bug (`mainWindow.once('ready-to-show')` registered after `await waitForServer()`, leaving the main window hidden forever on Windows), missing packaged window icon (`public/icons` absent from `app.asar`), `149 MB` root `node_modules` bloat inside `app.asar`, and `mobile` CI failures caused exclusively by `GHSA-rwwr-mcmf-whxp` (`plist < 5.0.1` via Expo's iOS/Xcode plugin graph).
2. `mobile/` remains strictly frozen pending shop field-test logs from `YounesPOS v1.3.3 (vc8)`.

### Decision

1. Execute waves `M-P1` through `M-P6` sequentially (`One wave = One branch = One PR`), merging each PR only after green GitHub Actions Cloud CI (`desktop`, `server`, `mobile`).
2. Keep `mobile/` completely untouched; resolve the `mobile` CI audit red check via a dedicated, fail-closed `scripts/mobile-audit-gate.mjs` script that explicitly allowlists only `GHSA-rwwr-mcmf-whxp` (`plist < 5.0.1`, iOS-only build dependency unused in Android APK builds) while still blocking on any other high/critical advisory.
3. Preserve `%APPDATA%\SuperPOS` userData compatibility, keep `server/money.js` and `server/services/ledger.service.js` untouched, and build & smoke-test the Windows `.exe` installer once all 6 waves are merged to `main`.

### Consequences

- Unblocks a clean, fast, fully visible, and smoke-verified Windows `.exe` installer for shop deployment with zero regression to financial invariants or mobile field testing.

---

## ADR-GOLIVE-RESET-01 — Atomic Fresh-DB Go-Live & Factory Reset with `db_epoch` Guard and Production Lock (`GL-W1`..`GL-W2`)

- **Date:** `2026-12-25`
- **Status:** `Accepted (Owner approved golive_factory_reset_master_study.md with recommended Option A across all 3 decisions)`
- **Required by:** `AGENTS.md` Hard Rule 9 (recorded prior to adding atomic database replacement IPC, Go-Live Reset engine, and `db_epoch` multi-terminal outbox protection).
- **Scope:**
  - `GL-W1`: `server/services/goLiveResetService.js`, `server/scripts/run-golive-reset.js`, `server/routes/systemRoutes.js`, `server/index.js`, `server/services/auditLog.service.js`, `electron-main.cjs`, `preload.js`, `electron-builder.yml`, `src/db/wipeClientState.ts`, `src/App.tsx`, `src/hooks/useRealtimeSync.ts`, `src/api/client.ts`.
  - `GL-W2`: `src/modules/Settings/components/GoLiveResetSection.tsx`, `src/modules/Settings/pages/BackupSettings.tsx`, unit/UI tests, and rebuilt Windows `.exe`.

### Context

1. While fresh installs of `SuperPOS-Setup-1.1.1.exe` start with a clean SQLite database, shop deployments routinely undergo days of training/testing (test sales, shifts, returns, OCR uploads, mobile pairing) prior to actual Go-Live.
2. Direct `DELETE FROM ...` statements against the live SQLite database are incompatible with the append-only `audit_log` triggers (`0050_audit_log.sql`) and ledger immutability rules, and leave orphaned `uploads/`, fragmented pages, and stale client `Dexie` / `Outbox` queues that can replay test sales into the clean production database.
3. `mobile/` remains frozen; clearing `mobile_devices` automatically revokes test-phase mobile tokens via existing `v1.3.3` auth guards.

### Decision

1. **Build-Fresh-DB & Atomic Swap Architecture:** Build a brand-new SQLite database in staging via `runMigrations()`, carry over only explicitly selected setup/catalog tables per chosen mode (`operational_reset`, `clean_slate_keep_setup`, `factory_wipe`), sign Genesis row `#1` (`SYSTEM_GOLIVE_RESET`) in `audit_log` with `AUDIT_CHAIN_KEY`, verify `integrity_check` + `foreign_key_check` + `verifyChain()`, always create a verified pre-reset safety backup (`pre-golive-reset-*.db` + companions) first, and atomically swap with rollback on failure.
2. **Three Owner-Approved Modes & Backup Safety:** Support all 3 modes (defaulting to `operational_reset`); always preserve the fresh pre-reset safety backup, with an opt-in unchecked option in `factory_wipe` to prune older test backups.
3. **Five-Gate Security & Production Lock:** Restrict to active `admin` owner session + Admin PIN re-verification + zero open shifts + literal Arabic confirmation phrase (`تأكيد الانطلاق`) + 5-second cooldown; provide both manual permanent lock (`golive_reset_locked`) and automatic lock once active sales exist across `> 7` distinct calendar days.
4. **Multi-Terminal `db_epoch` Guard:** Persist a fresh UUID `system_db_epoch` in `settings`, expose it on authorized/loopback `/api/health` responses, and wipe all 16 Dexie tables (including `outbox` & `heldCarts`) + operational `localStorage` keys immediately on any client detecting an epoch mismatch before `flushOutbox()` can fire.
5. **Packaging Hygiene:** Exclude `!server/seed.js` from `electron-builder.yml`.

### Consequences

- Enables one-click, auditable, reversible Go-Live transitions in the shop with zero risk of corrupting the sealed audit chain, replaying stale test sales from offline queues, or accidentally wiping a live production shop after launch.

---

## ADR-MOBILE-V140-UPGRADE-01 — 4-Wave YounesPOS Mobile v1.4.0 (`vc9`) Upgrade: `dbEpoch` Sync Shield, SQLite >5K Lookup & Media Offload, Audio/HID Pro Scanner, Warehouse Pro UX & Signed APK Pipeline (`MOB-W1`..`MOB-W4`)

- **Date:** `2026-12-25`
- **Status:** `Accepted (Owner approved mobile_v140_world_class_audit_and_plan.md with recommended Option A across all 3 decisions)`
- **Required by:** `AGENTS.md` Hard Rule 9 (lifts the temporary `mobile/` freeze and sequences 4 isolated waves `MOB-W1`..`MOB-W4` after `GL-W2`).
- **Scope:**
  - `MOB-W1`: `server/routes/mobileSyncRoutes.js`, `server/services/mobileDeviceService.js`, `server/services/mobileSyncProcessorService.js`, `mobile/src/utils/fetchWithTimeout.ts`, `mobile/src/services/mobileAuthGuard.ts`, `mobile/src/db/wipeMobileDatabase.ts`, `mobile/src/services/mobileEpochGuard.ts`, `mobile/src/store/settingsStore.ts`, `mobile/src/db/outboxRepository.ts`, `mobile/src/services/syncService.ts`, `mobile/src/services/lanDiscovery.ts`, `mobile/src/store/catalogStore.ts`, `mobile/src/store/ocrQueueStore.ts`, `mobile/src/app/_layout.tsx`, `mobile/src/app/settings.tsx`, `mobile/src/app/warehouse.tsx`.
  - `MOB-W2`: SQLite async lookup across `warehouse.tsx`, `index.tsx`, `review.tsx` for `> 5,000` SKU catalogs; disk-file media offloading (`mediaFileStore.ts`) for OCR/ghost images; batched incremental `inventory_counts` SQLite updates; barcode suffix search alongside FTS5; hot-cache trimming; and removing unused native Expo UI packages.
  - `MOB-W3`: Zero-dependency audio scan feedback (beep/error buzz + mute toggle), Bluetooth/USB OTG `HardwareScannerWedge`, 60s camera thermal standby + `keepAwake` race fix, `location`-aware `findLatestUnsyncedId`, `ScannerHudCard` `-1` & direct numeric edit, quieter continuous scan toasts, and Live POS terminal selection.
  - `MOB-W4`: Warehouse camera HUD/zoom/batch lock, PO variance alerts, multi-item transfer cart, dead-letter recovery UI, `event_id` decision matching & review search, consistent RTL + `>= 44dp` touch targets, `mobile-build.yml` signed APK enforcement + `npm run test:mobile` gate, and release bump to `v1.4.0 (vc9)`.

### Decision

1. **Cross-Stack `dbEpoch` Quarantine & Safe Wipe:** Expose `dbEpoch` on `/api/mobile/*`, classify `DEVICE_NOT_REGISTERED` as `revoked`, verify `barcode` parity when resolving `productId` in `mobileSyncProcessorService`, and pause push + show an explicit Arabic confirmation banner on the phone whenever `dbEpoch` changes with pending local test items (auto-purging immediately when 0 items are pending).
2. **Signed APK Release Integrity:** Remove the `app-release-unsigned.apk` fallback from `.github/workflows/mobile-build.yml`, verify APK signature with `apksigner` / `jarsigner` (using `GitHub Secrets` Release Keystore when configured or a deterministic signing config), and run mobile unit tests + `mobile-audit-gate` before publishing.

### Consequences

- Unifies Desktop Go-Live Reset (`GL-W1/W2`) with Mobile (`v1.4.0`) so test-phase scans can never contaminate live shop databases, eliminates low-RAM Android OOM/timeout bottlenecks, and delivers Zebra/Odoo-class scanning and warehouse ergonomics.

---

## ADR-APK-PERSIST-01 — Persistent User-Data `YounesPOS.apk` Attachment, 6-Tier `/download-app` Resolution & Admin Desktop File Picker (`APK-PERSIST-1`, Issue `#466`)

- **Date:** `2026-12-26`
- **Status:** `Accepted & Merged (PR #468 @ 78ed53c, 4/4 CI Green)`
- **Scope:** `electron-main.cjs`, `preload.js`, `server/utils/apkDownload.js`, `server/index.js`, `server/routes/systemRoutes.js`, `src/components/MobileQuickPairModal.tsx`, `server/__tests__/waveApkPersist1DownloadAndPicker.test.js`.

### Decision

1. **6-Tier Authoritative APK Resolution:** Resolve `/download-app` (`GET` & `HEAD` with exact `Content-Length` + `Content-Type`) across 6 ordered tiers, prioritizing persistent `%APPDATA%\SuperPOS\mobile\YounesPOS.apk` (`SUPERPOS_USER_DATA_DIR`) above packaged `resources/` and dev build directories so attached APKs survive future Windows desktop upgrades.
2. **Same-Volume Atomic Admin Attachment:** Expose trusted + admin-gated IPC `dialog:attach-mobile-apk` (`window.electron.attachMobileApk()`) validated for ZIP magic bytes (`PK\x03\x04`) and `<= 250 MB`, writing via same-directory `.tmp` + `renameSync` to avoid Windows cross-volume `EXDEV` failures.
3. **Live Desktop UI Status:** Expose `apkAvailable` and `apkMeta` (`sizeBytes`, `updatedAt`) on `/api/system/network` and `/api/ip` and surface one-click attach/update buttons in `MobileQuickPairModal.tsx`.

---

## ADR-POS-TX-UNIFICATION-01 — World-Class POS Returns, Unified Atomic `ExchangeClearing` Exchange, Damaged `scrap_expense` Accounting, Open-Shift Float Guard & 80mm Thermal Vouchers (`POS-TX-1`..`POS-TX-4`, Issue `#467`)

- **Date:** `2026-12-27`
- **Status:** `Accepted (PR #469 @ 0bf256c, PR #470 @ cc158c3, PR #471 @ 090b429 merged 4/4 CI Green; POS-TX-4 final wave)`
- **Scope:**
  - `POS-TX-1` (`PR #469`): Synchronous online `PosAPI.quickReturn` (eliminating silent Outbox deadletters on `403` PIN/single-cap/daily-cap/`SELF_APPROVAL_FORBIDDEN`), cash/credit refund selectors in POS return mode, `documentType` (`sale` / `return` / `exchange`) ESC/POS receipts, and automatic cash drawer kick strictly on cash refunds.
  - `POS-TX-2` (`PR #470`): Atomic `POST /api/pos/exchange` (`server/services/posExchangeService.js`) issuing paired `DOC-RET` + `DOC-SAL` documents linked by `exchangeGroupId` and settled through a zero-sum `ExchangeClearing` account via `postLedgerEntry` (whole-dinar `CHECK`-safe), keeping `Z-Report` equal to true net cash movement and keeping `amountPaidCents` inclusive of `clearingCents` so replacement invoices remain formally returnable without `REFUND_EXCEEDS_PAID`; per-line `⇄` (`Shift+F3`) toggle, `cart-exchange-banner`, equal-exchange (`0 دج`) checkout, and «استبدال في نقطة البيع» handoff from `ReturnsScreen`.
  - `POS-TX-3` (`PR #471`): Cashier formal returns (`POST /api/returns`) and invoice voids (`POST /api/invoices/:id/cancel`) gated by mandatory `verifySupervisorPin` + `P1-6` distinct approver (`approver_id` stamped to verified supervisor); `restockDisposition: 'restock' | 'damaged'` skipping sellable `shopStock` / `FEFO` / positive `stock_ledger` on `'damaged'` and posting **`Debit scrap_expense` / `Credit COGS`** via `postLedgerEntry` for exact `profitService.calculateProfit` parity with zero double-counting; dynamic `returnWindowHours`, bounded `limit: 300` history queries, `bank` refund method, `80mm` thermal print, and same-shift `Void`.
  - `POS-TX-4`: Open-shift `INSUFFICIENT_CASH_FLOAT` (`409` with `{ availableCashCents, requestedCents }`) guard on `Cash` outflows in `posService.js` cashflow and `supplierRoutes.js` cash drawer payouts (never blocking `Safe`/`Bank` or non-shift backoffice payments), synchronous online POS cashflow/supplier drawer error surfacing, `80mm` thermal vouchers (`voucher_out`, `voucher_in`, `debt_payment`), and safe removal of unused `src/core/invoices/cancelInvoice.ts` (preserving `/api/parked-sales` for backward compatibility).

### Consequences

- Eliminates silent Outbox deadletters on POS returns and cash outflows, brings single-transaction supermarket exchange parity with exact GL & `Z-Report` invariants, prevents damaged goods from silently re-entering sellable inventory or distorting net profit, and guarantees physical drawer cash solvency during active cashier shifts.

---

## ADR-POS-STUDIO-F3-CASHIER-01 — Shop Studio POS Layout, `F3` Next-Scan Exchange & Pro Cashier Workflows (Waves 1–3, PRs `#474`–`#476`)

- **Date:** `2026-12-27`
- **Status:** `Accepted & Merged (PR #474 @ d45bf2f, PR #475 @ cf032fc, PR #476 @ a5016e6 — 4/4 CI Green)`
- **Scope:**
  - `Wave 1 (POS-UI-1, PR #474, Closes #473)`: Approved Shop Studio POS redesign (`460px` right cart, pure light surface, `#4f46e5` indigo accent, `high_contrast_light` giant total banner, `h-[126px]` 3-column product cards).
  - `Wave 2 (POS-F3-EXCHANGE, PR #475)`: `F3` toggles return mode for upcoming scans without mutating existing positive cart lines («المنتجات ناقص المرجوع»), unified exchange/return accounting and `80mm` receipt clarity, and upgraded `CustomerDisplay.tsx`.
  - `Wave 3 (POS-CASHIER-PRO, PR #476)`: Quantity multiplier (`6*`, `4*barcode`, numpad `*`), persistent «آخر فاتورة والصرف المتبقي (`Rendu`)» banner + `CustomerDisplay` broadcast, scale-by-amount («بـ 200 دج») + `999999999` auto-price prompt, `PriceCheckModal` (`Alt+P`), zero-mouse `CheckoutModal`/`HeldCartsPanel` + `Shift+F8` quick swap, and mixed-cart hold sign preservation.

### Decision

1. Preserve existing cart line signs when toggling `F3` so cashiers scan returned items followed by replacement purchases in a single cart and automatically settle the net difference.
2. Preserve default search placeholder text and Cart-First Focus invariants so keyboard, scanner, and existing test contracts remain 100% intact.

---

## ADR-SMART-IMAGES-OCR-AUDIO-01 — Deduped WebP Disk Images, Barcode-First Smart Lookup, OCR Capacity/Carton Guards, Audio Hardening, Native Android `0ms` Beep & Mobile Product Photo (`v1.4.1`, Waves 4–5, PRs `#477`–`#478`)

- **Date:** `2026-12-28`
- **Status:** `Accepted (PR #477 @ 49f5492 merged 4/4 CI Green; Wave 5 PR #478 in execution)`
- **Scope:**
  - `Wave 4 (SMART-IMAGES-AND-OCR, PR #477)`: `400x400 WebP` SHA-256 deduplicated disk storage (`server/services/imageService.js`, `persistDataUrlAsWebp`) replacing SQLite `Base64` bloat, barcode-first smart image/metadata lookup (`OpenFoodFacts` -> `OpenBeautyFacts` -> `OpenProductsFacts`) with bulk auto-fetch and broken-image fallback avatars, OCR capacity/weight mismatch guard (`1L != 2L`), carton `packUnits` extraction and 1-click unpack in `InvoiceOCRModal.tsx`, and `QuickAddProductModal` auto barcode lookup + label OCR.
  - `Wave 5 (AUDIO-AND-MOBILE-PRO, PR #478)`: Electron `autoplay-policy` (`no-user-gesture-required`), higher-clarity `audioUtils.ts` with `barcodeSound` wiring and `onended` node cleanup, zero duplicate/contradictory POS beeps, zero-dependency Android Kotlin `ToneGenerator` native module (`PosBeepModule.kt` / `PosBeepPackage.kt` extending RN `0.86.3` `BaseReactPackage`) injected via `mobile/plugins/withAndroidHardening.js` without adding npm packages or `RECORD_AUDIO`, mobile walk-aisle photo upload (`POST /api/mobile/products/:id/photo` + `WarehouseLookupTab.tsx`), and mobile release bump to `v1.4.1 (vc10)`.

### Consequences

- Eliminates SQLite database bloat from product imagery, accelerates catalog image completion from barcode registries and mobile walk-aisle photography, prevents OCR volume/unit mis-matching on Algerian supermarket invoices, and delivers instant audible feedback on both Windows Electron cash registers and Android warehouse handsets.

---

## ADR-CODEBASE-CLEANUP-AND-MODULARIZATION-01 — Full-Stack Dead-Code Removal, Dependency Hygiene & Monolith Modularization (`CLN-W1`..`CLN-W3`, PRs `#479`–`#481`)

- **Date:** `2026-12-28`
- **Status:** `Accepted (CLN-W1 PR #479 @ b03fe18 & CLN-W2 PR #480 @ 996d3e6 merged 4/4 CI Green; CLN-W3 PR #481 in execution)`
- **Scope:**
  - `CLN-W1 (PR #479 @ b03fe18)`: Removed `3.58 MB` of tracked obsolete exports and dead artifacts (`Retool_Vectors/`, `docs/CODEBASE_EXPORT/`, `capacitor.config.ts`, `schema_dump.sql`, `audit-stats.json`) plus 12 production-dead modules and orphaned tests, and cleaned `.prettierignore`.
  - `CLN-W2 (PR #480 @ 996d3e6)`: Removed dead `src/core/auth/password.ts`, `password.test.ts`, and `tailwind.config.js`; uninstalled unused root dependencies (`@google/genai`, `dotenv`, `bcryptjs`) and mobile native dependencies (`expo-device`, `expo-image`, `expo-web-browser`); set `expo.updates.enabled: false` in `mobile/app.json`; enabled the `mobile` workspace and `"duplicates": "error"` in `knip.json`; removed duplicate default exports across 10 UI components and dead mobile DB/theme exports; and added `src/api/__tests__/apiDomainWrappers.test.ts` to maintain the coverage ratchet.
  - `CLN-W3 (PR #481)`: Zero-behavior-change modularization of the 5 largest full-stack monoliths while preserving all route counts (`29` files in `server/routes/`), static test contracts (`syncService.ts` push lock, `posReturnsRoutes.js` cents helpers), and legacy compatibility routes (`server/routes/mobileRoutes.js`, `server/routes/authRoutes.js`):
    - Mobile: split `mobile/src/services/syncService.ts` (`1,717` -> `664` lines) into `syncPairingService.ts` and `syncOperationsService.ts` with backward-compatible re-exports.
    - Desktop POS: split `src/modules/Sales/POS/index.tsx` (`2,240` -> `1,352` lines) into `usePosDrawerAndPayments.ts`, `usePosHeldAndCustomerActions.ts`, and `PosShortcutsBar.tsx`.
    - Desktop Mobile Audit: split `src/modules/Inventory/components/MobileAuditReview.tsx` (`2,053` -> `1,172` lines) into `MobilePairingPanel.tsx`, `MobilePendingCountsTab.tsx`, and `useMobilePairingManager.ts`.
    - Server Mobile Sync: split `server/routes/mobileSyncRoutes.js` (`1,985` -> `1,149` lines) by extracting count review, submissions, live scan, and mobile photo handlers into `server/services/mobileSyncRouteService.js`.
    - Server POS Returns: split `server/routes/posReturnsRoutes.js` (`3,178` -> `1,682` lines) by extracting return policy math into `server/services/posReturnsPolicyService.js` and quick return execution into `server/services/posQuickReturnService.js`.

### Decision

1. Keep legacy mounted compatibility routes (`server/routes/mobileRoutes.js` and `server/routes/authRoutes.js`) untouched per owner Option A.
2. Enforce dead-file, unused-dependency, and duplicate-export hygiene across desktop, server, and mobile workspaces continuously via `knip.json` in CI.

### Consequences

- Smaller repository footprint, fewer native Android/root dependencies, faster comprehension and safer future edits across POS, Inventory Audit, Mobile Sync, and Returns without breaking any financial, inventory, or test contract.

---

## ADR-POS-360-UNIFIED-CONTRACTS-01 — Full 360° Zero-Defect POS Sales Remediation (`POS-360-W1`..`POS-360-W4`, PRs `#482`–`#485`)

- **Date:** `2026-12-28`
- **Status:** `Accepted & Merged (PR #482 @ 7937d44, PR #483 @ d7df3d4, PR #484 @ e3f1cc1 — 4/4 CI Green; Wave 4 PR #485 in verification)`
- **Scope:**
  - `POS-360-W1 (PR #482 @ 7937d44)`: Unified HTTP `403 INVALID_SUPERVISOR_PIN` (never `401`) across quick returns, formal returns, checkout, and exchange (`POS-C1`); exempted open-price `999999999` misc item from `INSUFFICIENT_STOCK` and negative deduction (`POS-C3`); fixed `wholesaleBarcode` resolution when `packTiers: []` (`POS-C4`); allowed `cashier` role on `POST /api/customers` strictly with zero opening balance (`403 OPENING_BALANCE_FORBIDDEN_FOR_CASHIER` otherwise) and enforced `404 CUSTOMER_NOT_FOUND` on non-existent explicit `customerId` (`POS-C6`); unified `posExchangeService.js` onto `checkoutLogic.calculateCheckout` for `customerCreditBalance`, `creditMarkupPct`, and loyalty points (`POS-H2`); enforced `409 INSUFFICIENT_CASH_FLOAT` against open shift `expectedCashCents` on cash quick returns, formal returns, and net-negative cash exchanges (`POS-H3`); and persisted `linkedOriginalDocId` on suspended carts (`POS-M3` backend).
  - `POS-360-W2 (PR #483 @ d7df3d4)`: Switched online POS checkout to synchronous `PosAPI.checkout` adopting server `DOC-SAL-...` before receipt print/drawer kick with transparent `Outbox` fallback only on transient network errors (`POS-C2`); fixed `CheckoutModal` supervisor PIN retry & oversold/PIN guards across all exchange polarities (`POS-H1`); aligned `useCartLogic` `exchangeSummary` Exclusive TVA calculation with backend (`POS-H2` frontend); fixed offline `forcedCreditOverride` debt absorption and receipt remaining-debt display (`POS-H4`); achieved thermal print parity across `printBrowser` and `renderReceiptRaster` plus drawer kick when `autoPrintInvoice === false` (`POS-H5`); expanded deterministic Outbox rejection codes and ref-backed `enforceOpenShift` guard (`POS-M2`); and upgraded `e2e/outbox-409.spec.ts` to verify both direct online `409` and offline Outbox deadletter `409`.
  - `POS-360-W3 (PR #484 @ e3f1cc1)`: Isolated hardware barcode scanner bursts in capture phase (`useBarcodeScanner.ts` + `superpos:barcode-scanner-burst` event) from global multiplier/shortcut listeners (`POS-C5`); added `Tab`-suffixed hardware scanner support (`POS-L1`); unified `pendingMultiplier` consumption on `ProductGrid` keyboard-focused `Enter` and `PriceCheckModal` (`POS-M1`); unified `clearSearchInputAndDebounce` and added `liveCartSnapshotRef` rapid `<50ms` back-to-back scan stock guard (`POS-M4`); and wired `linkedOriginalDocId` persistence, mount hydration, and realtime `suspended-carts-updated` sync with no-op Dexie skip (`POS-M3` frontend).
  - `POS-360-W4 (PR #485)`: Added permanent backend & frontend 360° contract matrices (`server/__tests__/pos360ContractMatrix.test.js`, `src/modules/Sales/POS/__tests__/pos360ContractMatrix.test.tsx`) locking all invariants across checkout, quick/formal returns, unified exchange, customer creation, suspended carts, hardware scanner isolation, and thermal printing, plus synchronized `PROJECT_REFERENCE/STATE.json`.

### Decision (Owner-Approved Policies)

1. **`POS-C6` (Cashier Customer Creation):** Cashiers may create new walk-in/regular customers at the POS **only with `0` opening debt and `0` opening credit balance**; non-zero opening balances remain strictly restricted to `admin`/`manager` (`403 OPENING_BALANCE_FORBIDDEN_FOR_CASHIER`).
2. **`POS-H3` (Cash Drawer Float Protection):** Cash refunds across `/api/returns/quick`, `/api/returns`, and net-negative `/api/pos/exchange` must never drive the active shift cash drawer below `0` (`409 INSUFFICIENT_CASH_FLOAT`), while bank/credit settlements remain allowed.

### Consequences

- Closes all 16 structural POS defects (`POS-C1`..`POS-C6`, `POS-H1`..`POS-H5`, `POS-M1`..`POS-M4`, `POS-L1`) end-to-end across SQLite GL accounting, stock ledgers, Electron thermal printing, offline Outbox, and hardware barcode scanners, permanently regression-locked in CI.

---

## ADR-INVENTORY-360-ZERO-DEFECT-01 — Full 360° Zero-Defect Inventory, Costing, Batches, Mobile Sync & Damage Write-Off (`INV-360-W1`..`INV-360-W5`, PRs `#486`, `#488`–`#491`)

- **Date:** `2026-12-29`
- **Status:** `Accepted & Merged (PR #486 @ 007943d, PR #488 @ 126dfc2, PR #489 @ 677f74f, PR #490 @ bf6c0e6 — 4/4 CI Green; Wave 5 PR #491 in verification)`
- **Zero-Migration Invariant:** Delivered across 5 isolated waves with **zero SQL migration files** and zero edits to `server/money.js`, `server/services/ledger.service.js`, or auth/session logic.
- **Scope:**
  - `INV-360-W1 (PR #486 @ 007943d)`: Hardened backend inventory costing (`WAC`), FEFO batches, cross-product barcode uniqueness, balanced GL variance entries (`SUM(debitCents) === SUM(creditCents)`), composite SKU isolation, and owner-approved `node-forge@^1.6.0` override in `mobile/package.json`.
  - `INV-360-W2 (PR #488 @ 126dfc2)`: Hardened desktop product forms, quick-edit/quick-add, barcode/shelf labels (`299` valid EAN-13 checksum generation), CSV export, Data Doctor, Outbox `409` quarantine (separating business barcode conflicts from idempotent replays), and `minStock === 0` low-stock policy.
  - `INV-360-W3 (PR #489 @ 677f74f)`: Eliminated double-scan in `ProductPicker`, added session `locationScope`, hardware scanner burst guards in `CountTable` & `StockOperations`, `409 CONCURRENT_STOCK_CHANGE` `variance` vs `overwrite` conflict resolution in `useNewSessionStore`/`SubmitProgress`, `409 EXPIRED_BATCH_TRANSFER_BLOCKED` confirmation retry in `BatchManager`/`StockOperations`, negative-stock liability separation in `inventoryMath`/`StockValuationTab`, and Arabic-normalized `StockLedgerTab` search/filtering.
  - `INV-360-W4 (PR #490 @ bf6c0e6)`: Eliminated mobile merge tombstone deletion (`INV-C5`) on both server `/api/mobile/pull` and mobile `deleteCatalogProductsSqlite`/`catalogStore`, exported `resolveMergedProductId` across mobile sync & `/inventory/reconcile`, implemented historical baseline & `variance` vs `overwrite` mobile count approval (`INV-C6`), fixed `ADHOC-*` mobile receiving, enforced `SUPPLIER_REQUIRED_FOR_RECEIPT` with linked `supplier_invoices` creation (`INV-C7`), hardened `/ghost-items/:id/resolve` & self-duplicate `product_edit` checks (`INV-H1`), delivered end-to-end mobile `damage_writeoff` via existing `sync_events` (`pending_approval` -> `approved`/`rejected`) with FEFO expired batch deduction & balanced `Inventory Shrinkage`/`Inventory` GL (`INV-H4`), fixed mobile scale `<= 1 kg` & `HardwareScannerWedge`, and bumped companion app to `v1.4.2 (vc11)`.
  - `INV-360-W5 (PR #491)`: Added permanent backend & frontend 360° inventory contract matrices (`server/__tests__/inventory360ContractMatrix.test.js`, `src/modules/Inventory/__tests__/inventory360ContractMatrix.test.tsx`), recorded this ADR, and synchronized `PROJECT_REFERENCE/STATE.json`.

### Decisions (Owner-Approved Policies)

1. **`INV-C6` (Concurrent POS Sales During Physical Stocktake):** Default conflict resolution mode in both Desktop Inventory Sessions (`useNewSessionStore`) and Mobile Audit Review (`MobileAuditReview` / `applyApprovedMobileCount`) is **`variance`** (applies net counted variance onto current stock so concurrent POS sales are preserved), with a secondary **`overwrite`** option to force the literal counted quantity.
2. **`INV-H4` (Mobile Damage / Expiry Write-Off):** Mobile expiry radar offers **«طلب شطب تالف / منتهي»** (`entity_type = 'damage_writeoff'`) persisted via existing `sync_events` (`sync_status = 'pending_approval' | 'approved' | 'rejected'`) — zero new SQL migrations — reviewed and approved in Desktop `MobileAuditReview` with balanced GL (`Inventory Shrinkage` debit / `Inventory` credit) and FEFO batch deduction (`allowExpired: true`).
3. **`INV-M1` (Low-Stock Threshold `minStock = 0`):** Explicitly setting `minStock = 0` disables low-stock alerts for seasonal/discontinued products; `10` remains the fallback default only when `minStock` is `NULL`, `undefined`, or negative.

### Consequences

- Closes every structural defect across backend costing, FEFO batches, desktop forms/sessions/valuation/ledger, mobile catalog sync/merging, supplier receiving, and damage write-offs, permanently regression-locked in CI for both Windows desktop (`SuperPOS-Setup-1.1.1.exe`) and Android companion (`YounesPOS.apk v1.4.2 vc11`).

---

## ADR-AGENTS-CONSTITUTION-V2-01 — Modernization of `AGENTS.md` & Automatic `superpos-test-*` Temp Directory Cleanup

- **Date:** `2026-12-30`
- **Status:** `Accepted by Owner (PR with owner-approved label)`
- **Scope:** `AGENTS.md`, `scripts/prepush-fast.mjs`, `scripts/with-gate-env.mjs`, `PROJECT_REFERENCE/STATE.json`.

### Decision

1. Align `AGENTS.md` with measured repository reality: 6-stage local gate (`npm run verify:ci` including `npm run test:mobile`), 4 mandatory GitHub Actions PR checks (`Audit PR changes`, `desktop`, `mobile`, `server`), public `User` repository (`amine19851/younesd`), `mobile/` workspace in the repository map (removing deleted legacy artifact references from `CLN-W1`), and the dual shop release pipeline (home Windows `npm run dist:win` + `smoke-packaged-desktop.mjs` `9/9`, cloud signed `YounesPOS.apk` via `mobile-build.yml` + `apksigner verify`).
2. Codify 5 durable operational rules: Mobile Companion Constitution, 360° Inventory & Batch Invariants, `%TEMP%` Hygiene & Windows PowerShell 5.1 discipline, Coverage Ratchet Awareness, and 360° Audit First.
3. Sweep stale `superpos-test-*` Vitest SQLite directories automatically in parent runners (`scripts/prepush-fast.mjs` and `scripts/with-gate-env.mjs`) after child worker processes exit so Windows `better-sqlite3` file handles are closed cleanly and drive `C:` never fills up again.

---

## ADR-GOLIVE-AUDIO-UI-V150-01 — Go-Live Hardening (`#493`/`#487`), Hybrid 16-bit PCM Audio Engine (`Zebra 2400Hz`), Mobile `Obsidian Emerald Pro` (`v1.5.0 / vc12`) & Offline Desktop Arabic Typography

- **Date:** `2026-12-31`
- **Status:** `Accepted by Owner (Waves 1 & 2 Merged: PR #494 @ caa357e, PR #496 @ db12f72 — 4/4 CI Green; Wave 3 UI-PRO-1 in verification)`
- **Scope:**
  - `Wave 1 (GL-FIX-1, PR #494 @ caa357e)`: Closed shop Issues `#493` & `#487` — fixed Go-Live Reset (`db_epoch` rotation, post-reset `verifyChain` continuity, `activeUser` DB verification via `isActiveOwnerById` export in `server/services/auth.service.js` with explicit Owner approval under `AGENTS.md` Rule 1, unified `LOGS_DIR` blackbox log directory) and added timed 15-minute `goLiveAutoLockOverrideUntil` unlock flow with PIN re-verification & countdown timer.
  - `Wave 2 (AUD-360-1, PR #496 @ db12f72)`: Replaced unreliable WebAudio/ToneGenerator audio across both Desktop and Mobile with a deterministic hybrid audio engine defaulting to **`zebra-laser` (`2400Hz`) at `85%`** volume — Desktop sustained-plateau WebAudio + in-memory 16-bit `44.1kHz` PCM WAV `<audio>` fallback + Hardware Settings audio studio; Mobile Android Kotlin `AudioTrack` (`USAGE_MEDIA`, 16-bit `44.1kHz` PCM, `20ms` DAC wake-up pre-roll, `@Keep` ProGuard protection) + Settings Audio Card + 5-screen coverage.
  - `Wave 3 (UI-PRO-1, v1.5.0 / vc12)`: Applied Owner-approved interactive studio design across Mobile & Desktop:
    - Mobile default theme **`Obsidian Emerald Pro`** (`obsidian-emerald`: `#090D16` / `#111827` / `#10B981`) with 3 additional selectable studio presets (`nordic-daylight`, `royal-indigo`, `tactile-gloves`) persisted across pairing resets.
    - Floating centered Scanner FAB (`warehouse` | `review` | **`index` [FAB]** | `ocr` | `settings`), compact 1-row `ScannerTopHeader` (`~72%` camera viewport) with collapsible tools drawer, and upgraded `ScannerHudCard` displaying safe product thumbnails (`imageUrl` streamed from `/api/mobile/pull` and `/api/mobile/live-scan` with `data:` URIs stripped) plus `+12 📦` quick carton button (`[-1, 1, 6, 12]`).
    - Card `accentColor` stripes across Review KPI Sync Progress Hero Card, Settings Connection Radar & Theme Studio, and OCR queue/result banners.
    - Bundled `IBMPlexSansArabic-{Regular,Medium,SemiBold,Bold}.ttf` offline inside `public/fonts/` with `@font-face` declarations in `src/index.css` so the Windows Desktop app matches the Mobile companion typography completely offline.
    - Bumped mobile companion app version to **`1.5.0` (`android.versionCode: 12`)**.

### Consequences

- Unifies typography, sound signatures (`Zebra 2400Hz`), and high-contrast ergonomics across both the Windows POS Desktop (`SuperPOS-Setup-1.1.1.exe`) and Android Companion (`YounesPOS.apk v1.5.0 / vc12`) with zero external CDN dependencies and zero new SQL migrations.

---

## ADR-AI-OCR-SCANNER-360-01 — World-Class 360° Upgrade of AI Engine, Invoice OCR & Barcode/Camera Scanners (`AI-CORE-360`..`MOBILE-SCAN-OCR-360`)

- **Date:** `2027-01-01`
- **Status:** `Accepted by Owner (5 Sequential Waves)`
- **Zero-Migration Invariant:** Delivered across 5 isolated waves with **zero new SQL migration files** in `server/migrations/` and zero edits to `server/money.js` or `server/services/ledger.service.js`.
- **Waves:**
  1. `Wave 1 (AI-CORE-360)`: Eliminate HTTP `401` force-logout on missing/invalid `geminiApiKey` (`503 AI_KEY_MISSING` / `502 AI_AUTH_ERROR` + client/mobile `AI_*` guards), scope `aiLimiter` away from lightweight `/status`, `/cancel`, attachment, and alias routes, stop `ai_prompt_cache` poisoning by checking `interaction.status` and validating JSON schemas inside the fallback loop prior to cache write, adopt **`gemini-helium`** as `DEFAULT_GEMINI_MODEL` (retiring `gemini-4-argon`), stop copying plaintext `process.env.GEMINI_API_KEY` into SQLite `settings`, align frontend `apiFetch` timeouts (`55s–65s, retries: 0`), harden smart image fetching (redirects, OpenFoodFacts text search, Arabic query preservation, buffer-based `sharp` preventing Windows `EBUSY`, server-side remote URL import), and include `'عام'`/`'غير مصنف'` in Auto-Categorizer & Data Doctor.
  2. `Wave 2 (SCAN-DESKTOP-360)`: Physical `e.code` HID barcode decoder in `useBarcodeScanner.ts` (immune to French AZERTY, Belgian/Mac AZERTY `§`/`!`, Arabic `ar-DZ`, preserving `CODE-128` `-`), Input Snapshot & Rollback for `ProductForm`/`CountTable`, Desktop `scalePriceDivisor` + `PLU` zero-stripping + `UPC-A <-> EAN-13` + `GS1-128`, webcam unmount stream leak fix + hardware `BarcodeDetector`, and full scanner parity across Purchases, Transfers, Returns, PriceCheck, and Labels.
  3. `Wave 3 (OCR-BACKEND-360)`: Algerian bilingual `ultra_high` OCR schema (`Remise %`, `Gratuit/UG`, `Colis/PCB`, `TVA 0/9/19%`, ignoring multi-page `Report/Sous-total`, PDF page cap, manual-review fallback instead of `422`), atomic persistence of updated `sellPrice` & missing `barcode` during purchase intake, removal of synthetic `0.9 * sellPrice` `wholesalePrice`, Owner-approved `manager` product-creation/sellPrice authorization during purchase/OCR intake, non-poisoning `item_aliases` (`rawExtractedName` + confirmed/new items only), and Arabic↔French phonetic transliteration matching.
  4. `Wave 4 (OCR-WORKSPACE-360)`: Split-Screen Review Workspace (`max-w-7xl` side-by-side Zoom/Pan/Rotate/Page `1..N` viewer), virtualized searchable product combobox, interactive Barcode column, `المحل / المستودع` target location selector, cent-accurate carton unpack & `5 DZD` rounding, live `Socket.IO` active-review protection, and `OCR Aliases Manager`.
  5. `Wave 5 (MOBILE-SCAN-OCR-360)`: Mobile camera Frame-Release Cooldown + `autofocus="on"` + `ROI bounds` + optimistic `Live POS` haptic/tick + `packTiers` `* units` price fix + `warehouse.tsx`/`HardwareScannerWedge` parity, per-page disk offloading eliminating Android `2MB CursorWindow` crash on multi-page offline OCR + `105s/75s` timeouts + multi-select gallery, and building final `SuperPOS-Setup-1.1.1.exe` + signed `YounesPOS.apk` (`v1.5.1 / vc13`).

### Owner-Approved Policies

1. **Manager Purchase/OCR Intake Authority:** `manager` role is authorized to create new products and update `sellPrice` during supplier purchase/OCR intake; destructive product deletion (`DELETE /api/products`), below-cost overrides (`forcePrice`), and Go-Live reset remain strictly `admin`-only.
2. **Default Gemini Model:** `gemini-helium` is the default fast/token-efficient model (`DEFAULT_GEMINI_MODEL`), with automatic fallback to `gemini-4-hydrogen` -> `gemini-3.5-flash-lite` -> `gemini-4-neon` -> `gemini-4-carbon` -> `gemini-3.1-flash-lite`; `gemini-4-argon` is retired and mapped to `gemini-4-carbon`.
