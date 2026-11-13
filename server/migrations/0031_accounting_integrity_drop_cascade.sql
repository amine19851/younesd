-- 0031_accounting_integrity_drop_cascade.sql
-- 1. Drop dangerous cascade delete trigger on ledger to enforce accounting immutability
PRAGMA user_version = 31;

DROP TRIGGER IF EXISTS trg_cascade_delete_documents_ledger;

-- 2. Add essential delta sync index on products(updated_at)
CREATE INDEX IF NOT EXISTS idx_products_updated_at ON products(updated_at);

-- 3. Drop duplicate index on documents(idempotencyKey)
DROP INDEX IF EXISTS idx_documents_idempotency_key;
