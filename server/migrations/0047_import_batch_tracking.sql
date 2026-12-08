-- Migration 0047: Import batch tracking and atomic idempotency log for bulk imports

CREATE TABLE IF NOT EXISTS import_batches (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('products', 'customers')),
  batch_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  imported_count INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0,
  zero_cost_count INTEGER NOT NULL DEFAULT 0,
  adjustment_doc_id TEXT,
  response_snapshot TEXT NOT NULL,
  actor_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_import_batches_batch ON import_batches(batch_id);

ALTER TABLE products ADD COLUMN import_batch_id TEXT;
ALTER TABLE customers ADD COLUMN import_batch_id TEXT;

CREATE INDEX IF NOT EXISTS idx_products_import_batch
  ON products(import_batch_id) WHERE import_batch_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_customers_import_batch
  ON customers(import_batch_id) WHERE import_batch_id IS NOT NULL;
