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
