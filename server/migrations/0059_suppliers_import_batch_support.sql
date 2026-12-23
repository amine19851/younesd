-- Migration 0059: Extend import_batches for suppliers bulk imports and add suppliers.import_batch_id

CREATE TABLE IF NOT EXISTS import_batches_new (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('products', 'customers', 'suppliers')),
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

INSERT INTO import_batches_new (
  id, entity_type, batch_id, idempotency_key,
  imported_count, skipped_count, zero_cost_count,
  adjustment_doc_id, response_snapshot, actor_id, created_at
)
SELECT
  id, entity_type, batch_id, idempotency_key,
  imported_count, skipped_count, zero_cost_count,
  adjustment_doc_id, response_snapshot, actor_id, created_at
FROM import_batches;

DROP TABLE import_batches;
ALTER TABLE import_batches_new RENAME TO import_batches;

CREATE INDEX IF NOT EXISTS idx_import_batches_batch ON import_batches(batch_id);

ALTER TABLE suppliers ADD COLUMN import_batch_id TEXT;

CREATE INDEX IF NOT EXISTS idx_suppliers_import_batch
  ON suppliers(import_batch_id) WHERE import_batch_id IS NOT NULL;
