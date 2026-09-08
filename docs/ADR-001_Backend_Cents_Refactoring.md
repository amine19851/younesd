# ADR-001: Backend Cents Refactoring

**Date**: 2026-09-05
**Status**: Accepted (CTO Approved)
**Context**: The database integer-cents migration (Wave 1.1) is complete via `0009_migrate_real_to_cents.sql`. However, the backend still reads/writes to legacy REAL columns (`amount`, `buyPrice`, etc.). The shop is not in production, allowing us to refactor safely without breaking live cashiers.
**Decision**: We will update all Express routes to exclusively use the new `*Cents` columns and abandon the REAL columns.
**Consequences**: The old REAL columns will become dead code and will be dropped in `0010_drop_real_columns.sql`. This ensures 100% financial accuracy (DZD Centimes).
