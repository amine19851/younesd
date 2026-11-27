-- Wave C: Server-authoritative Loyalty Ledger & Promotions Engine
CREATE TABLE IF NOT EXISTS loyalty_ledger (
  id TEXT PRIMARY KEY,
  customer_id INTEGER NOT NULL,
  document_id TEXT,
  points_delta INTEGER NOT NULL,
  reason TEXT NOT NULL,
  idempotency_key TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_loyalty_ledger_idemp
  ON loyalty_ledger(idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_loyalty_ledger_customer
  ON loyalty_ledger(customer_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_loyalty_ledger_doc
  ON loyalty_ledger(document_id);

CREATE TABLE IF NOT EXISTS promotions (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('percent', 'fixed', 'bundle_qty')),
  value_cents INTEGER NOT NULL DEFAULT 0,
  percent_bps INTEGER NOT NULL DEFAULT 0,
  min_qty INTEGER NOT NULL DEFAULT 1,
  bundle_qty INTEGER NOT NULL DEFAULT 0,
  free_qty INTEGER NOT NULL DEFAULT 0,
  scope TEXT NOT NULL CHECK (scope IN ('all', 'category', 'product')),
  target_value TEXT,
  start_date TEXT,
  end_date TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  stackable INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_promotions_active_dates
  ON promotions(is_active, start_date, end_date);
