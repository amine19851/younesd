-- 0039_shift_indexes_and_integrity.sql
-- Add idempotencyKey to shift_cash_events, and high-performance indexes for shift lookups and reconciliation

ALTER TABLE shift_cash_events ADD COLUMN idempotency_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_shift_cash_events_idem ON shift_cash_events(idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_shifts_cashier_status ON shifts(cashier_user_id, status);
CREATE INDEX IF NOT EXISTS idx_documents_shift_id ON documents(json_extract(metadata, '$.shiftId')) WHERE json_extract(metadata, '$.shiftId') IS NOT NULL;
