-- 0010_cancel_invoice.sql
-- Additive, audit-preserving invoice cancellation support.
-- No PRAGMA user_version: migrations are tracked by _migrations in server/migrate.js.

ALTER TABLE documents ADD COLUMN cancelledAt TEXT;
ALTER TABLE documents ADD COLUMN cancelledBy TEXT;
ALTER TABLE documents ADD COLUMN cancelReason TEXT;
ALTER TABLE documents ADD COLUMN cancelIdempotencyKey TEXT;

CREATE TABLE IF NOT EXISTS invoice_cancellations (
  id TEXT PRIMARY KEY,
  invoiceId TEXT NOT NULL,
  idempotencyKey TEXT NOT NULL UNIQUE,
  reason TEXT,
  cancelledBy TEXT NOT NULL,
  cancelledAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  previousStatus TEXT,
  metadata TEXT NOT NULL DEFAULT '{}',
  FOREIGN KEY (invoiceId) REFERENCES documents(id)
);

CREATE INDEX IF NOT EXISTS idx_invoice_cancellations_invoiceId
  ON invoice_cancellations(invoiceId);

CREATE INDEX IF NOT EXISTS idx_documents_cancelledAt
  ON documents(cancelledAt);

CREATE UNIQUE INDEX IF NOT EXISTS idx_documents_cancel_idem
  ON documents(cancelIdempotencyKey)
  WHERE cancelIdempotencyKey IS NOT NULL;
