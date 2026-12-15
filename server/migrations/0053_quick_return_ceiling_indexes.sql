-- 0053_quick_return_ceiling_indexes.sql
-- Index-only migration covering per-cashier daily quick cash return ceiling queries.

CREATE INDEX IF NOT EXISTS idx_documents_return_cashier_status_date
ON documents(type, cashier_user_id, status, date)
WHERE type = 'return';
