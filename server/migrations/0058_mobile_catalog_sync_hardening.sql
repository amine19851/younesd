-- Migration: 0058_mobile_catalog_sync_hardening
-- Purpose:
--   1. Create product_sync_tombstones + AFTER DELETE trigger so hard-deleted/merged products
--      propagate cleanly in mobile delta syncs instead of staying stale on phones forever.
--   2. Add expression index on products(COALESCE(updated_at, ''), id) so GET /api/mobile/pull
--      uses direct index seeks with zero TEMP B-TREE sorting on large catalogs.
--   3. Add partial index on product_batches(expiryDate) WHERE quantityCents > 0 for fast FEFO radar.

CREATE TABLE IF NOT EXISTS product_sync_tombstones (
  product_id INTEGER PRIMARY KEY,
  barcode TEXT,
  deleted_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_product_sync_tombstones_deleted_at
  ON product_sync_tombstones(deleted_at);

CREATE TRIGGER IF NOT EXISTS trg_products_hard_delete_tombstone
AFTER DELETE ON products
BEGIN
  INSERT INTO product_sync_tombstones (product_id, barcode, deleted_at)
  VALUES (OLD.id, OLD.barcode, datetime('now'))
  ON CONFLICT(product_id) DO UPDATE SET
    barcode = excluded.barcode,
    deleted_at = excluded.deleted_at;
END;

CREATE INDEX IF NOT EXISTS idx_products_coalesce_updated_id
  ON products(COALESCE(updated_at, ''), id);

CREATE INDEX IF NOT EXISTS idx_product_batches_expiry_qty
  ON product_batches(expiryDate)
  WHERE quantityCents > 0;
