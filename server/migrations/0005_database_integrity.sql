-- 0005_database_integrity.sql
-- Description: Adds missing indices for performance and simulates ON DELETE CASCADE for referential integrity.

-- 1. Performance Indexes for high-volume tables
CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(date);
CREATE INDEX IF NOT EXISTS idx_transactions_customer ON transactions(customerName);
CREATE INDEX IF NOT EXISTS idx_ledger_date ON ledger(date);
CREATE INDEX IF NOT EXISTS idx_documents_type ON documents(type);
CREATE INDEX IF NOT EXISTS idx_documents_status ON documents(status);

-- 2. Referential Integrity: Clean up orphaned ledger entries if a document is deleted
CREATE TRIGGER IF NOT EXISTS trg_cascade_delete_documents_ledger
AFTER DELETE ON documents
FOR EACH ROW
BEGIN
  DELETE FROM ledger WHERE documentRef = OLD.id;
END;

-- 3. Cleanup existing orphaned records just in case
DELETE FROM ledger WHERE documentRef IS NOT NULL AND documentRef NOT IN (SELECT id FROM documents);
