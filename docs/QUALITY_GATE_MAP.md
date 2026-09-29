# SuperPOS Quality Gate Map

This document outlines how the existing quality checks should be used across different stages of development.

## LOCAL GATE

- Run `npm run verify:ci` before pushing meaningful code changes.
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
