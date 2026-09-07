# AI_CONTEXT.md (Auto-maintained)

## Last Updated: 2026-09-05 (Tag: v0.2.0)

## 📌 Active Decisions & Status:

- **Phase 2 Complete (v0.2.0)**: Returns Management implemented with 24-hour limit, forced credit deduction for debtor sales, and auto-restock.
- **Single-Store Mandate**: Target is strictly a single store. No multi-tenant, no branch_id columns, no remote syncing complexity. Local SQLite speed & offline reliability are prioritized.
- **Pre-Production Freedom**: System is not yet in live production. Full permission for aggressive refactorings (e.g. integer cents migration, removing legacy REAL columns).
- **Hard Financial Rule**: NEVER write floating-point money values (REAL, DOUBLE) to the database. Use integer cents (DZD) or Basis Points (BPS) for tax/discount percentages.
- **Testing & Gate**: 110 test files, 591+ tests enforced via Vitest CI Ratchet.

## 🚀 Active Roadmap:

1. **Closing the Loop (RFC)**: Implement automated post-implementation review (Review_Implementation) and memory synchronization.
2. **Phase 3 Feature Target**: Customer Ledger (Kridi - دفتر الديون) or Tax Engine (G50 / TVA with BPS).

## 🗄️ Archived Milestones:

- 2026-09-04: Multi-agent Retool workflow stabilized (Architect V1 + Auditor + Self-Healing).
- 2026-09-05: Returns Management backend & frontend completed; tag `v0.2.0` created; PR template and CODEOWNERS added.
