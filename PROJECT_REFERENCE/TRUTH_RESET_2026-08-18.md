# TRUTH-RESET-2026-08-18 — Measured baseline

Status: **MEASURED / PRE-STATE-SYNC**

This document records the read-only GitHub measurement that must be applied to
`PROJECT_REFERENCE/STATE.json`. It is not a replacement source of truth and must
not be treated as an execution order. The existing `STATE.json` remains stale
until a reviewed state-sync commit updates it.

## Measurement scope

- Repository: `phonebip17-hash/younesd`
- Default branch: `main`
- Measured at: `2026-08-18T11:54:00+01:00`
- Measurement source: GitHub remote API
- Measurement branch base: `7223e99f6c84bf54519a64f8ac009c958a4f6a15`

## Current remote facts

- `mainSha`: `7223e99f6c84bf54519a64f8ac009c958a4f6a15`
- Latest merge: PR #88, `Feat/advanced inventory ai`
- PR #88 merged at: `2026-08-16T17:46:59Z`
- PR #88 head: `9e7c6bdf50a0c2b6c8df58f7036890cf57c45857`
- PR #88 base: `f1b214f9341e96fd0d46687c6e84105cf6512a53`
- PR #88 size: 5 commits, 9 files, +39/-100
- Open pull requests: 0
- Open issues: 0
- Releases: 0
- Remote branches before this reset branch: 10
- `main` protected: false
- CI conclusions for PR #88: **UNMEASURED** — the connection returned HTTP 403
  when reading check runs; do not infer success from merge state.

## Branch inventory before reset branch

1. `main` — `7223e99f6c84bf54519a64f8ac009c958a4f6a15`
2. `chore/handoff` — `12b4b5dca951676aa3e8ca3ad31fddda5f5f95d6`
3. `chore/state-sync-pr74` — `dbb43830d8a8f8ad5fe6d0dc480aa89daed65e98`
4. `fix/pricing-safety-override` — `998b79072baaeeb50560c94427a4fc3d0b01c413`
5. `rescue/ad42bb80-audited-baseline` — `ad42bb80d63d8345f1279a4216d73531c16e06db`
6. `rescue/c66287b-a1-plus-test-isolation` — `c66287b6357e2e2407de87f584dc992e992aaaff`
7. `rescue/db-whole-dinar-check-s2` — `ebc840ce06ce6fbc118ffcddf3d2e7b0e454b222`
8. `rescue/shop-good-inventory-2026-07-09` — `91aebfe73ddc2d27ddf48a8734e56f859b72a689`
9. `rescue/467de9d-app-factory` — `467de9dfdaff6b64e27b996131b1551ac9bbc2b6`
10. `rescue/8732f51-a1-candidate` — `8732f51d8de7475aa6ee6db9261bda79cf32b4e4`

The new reset branch is intentionally not included in that pre-write count.

## Current quality baseline file

Measured from `quality-baseline.json` on `main@7223e99`:

- Schema version: 2
- TSC errors: 0
- Test files: 104
- Tests: 527
- Coverage lines: 59.27
- Coverage statements: 58.28
- Coverage functions: 53.98
- Coverage branches: 47.82
- Coverage tolerance: 0.15

These values are baseline-file contents, not a fresh local or CI gate run.
`VERIFY_CI_EXIT`, current duration, and pass/skip split remain **UNMEASURED**.

## Proven stale fields in STATE.json

The current `STATE.json` still records at least the following stale facts:

- `updatedAt = 2026-08-08T12:49:05Z`
- `remote.mainSha = 1942537127e05c8df1372c171efdf682e29e75ff`
- latest merge = PR #74
- `remoteBranchCount = 8`
- active work = `STATE-SYNC-PR74-01`
- gate test files = 101
- gate tests = 514
- coverage = 58.42 / 57.32 / 51.63 / 46.55

The Notion command center and resume pages were also frozen on 2026-08-18 so
that the obsolete PR #74/R2 order cannot be executed.

## Required next commit on this branch

Update `PROJECT_REFERENCE/STATE.json` only after preserving every historical
blocker and decision reference. At minimum:

1. Replace stale remote head, latest merge, PR count, issue count, branch count,
   and branch inventory with the measurements above.
2. Replace stale baseline-file figures with the current schema-2 baseline,
   while keeping runtime gate results explicitly UNMEASURED.
3. Retire the PR #74/R2 active order and set current work to the truth-reset
   review itself.
4. Preserve `MINOR=100`, whole-dinar boundary policy, migration history,
   blockers, and all accepted ADR references.
5. Record that `main` remains unprotected.
6. Do not claim CI success for PR #88 without a readable check-run result.

## Stop conditions

- No product code changes in this branch.
- No edits to `quality-baseline.json`, migrations, workflows, Husky, or money
  logic.
- No branch deletion in this PR.
- No merge until the `STATE.json` diff is reviewed and available checks pass.
