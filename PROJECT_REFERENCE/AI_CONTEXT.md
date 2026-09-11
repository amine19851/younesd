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
