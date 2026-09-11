-- 0016_batches.sql: Product batch & expiry tracking (FEFO)
PRAGMA user_version = 16;

CREATE TABLE IF NOT EXISTS product_batches (
  id            TEXT    PRIMARY KEY,
  productId     INTEGER NOT NULL REFERENCES products(id),
  batchNumber   TEXT    NOT NULL,
  expiryDate    TEXT    NOT NULL,
  quantityCents INTEGER NOT NULL DEFAULT 0,
  costCents     INTEGER NOT NULL DEFAULT 0,
  createdAt     TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_batches_product ON product_batches(productId);
CREATE INDEX IF NOT EXISTS idx_batches_expiry  ON product_batches(productId, expiryDate);
