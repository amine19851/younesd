# AI_CONTEXT.md (Auto-maintained)

## Last Updated: 2026-09-04

## Recent Architectural Changes:

- Perfected the Multi-Agent Retool Workflow (Architect V1 + Auditor + Architect V2).
- Fixed JSON parsing (400 / SyntaxError) inside Retool.
- Established a Dual-PC Branching Strategy (dev/home and dev/shop) to avoid merge conflicts on main.
- CI Ratchet is perfectly balanced and strictly enforcing 110 test files and 591 tests.

## Active Feature Branch:

dev/home`n

## Next Immediate Goals:

- Keep Retool Vectors in sync with the new codebase updates.
- Start implementing new features (e.g., Returns Management, Taxes) using the stabilized Retool AI.

## Known Bottlenecks / Reminders:

- NEVER write floating-point money values (REAL, DOUBLE) to the database. Use integer cents (DZD) or Basis Points (BPS) for percentages.
