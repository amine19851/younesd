-- Migration 0046: Supplier-scoped OCR item aliases, normalized text columns, and attachment deduplication

-- 1. Rebuild item_aliases with optional supplier scoping (supplier_id = '' for global aliases)
CREATE TABLE IF NOT EXISTS item_aliases_v2 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  supplier_item_name TEXT NOT NULL COLLATE NOCASE,
  supplier_id TEXT NOT NULL DEFAULT '',
  normalized_name TEXT NOT NULL DEFAULT '',
  internal_product_id INTEGER NOT NULL,
  confidence_score INTEGER DEFAULT 100,
  created_at TEXT DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (internal_product_id) REFERENCES products(id),
  UNIQUE(supplier_item_name, supplier_id)
);

INSERT INTO item_aliases_v2 (
  id,
  supplier_item_name,
  supplier_id,
  normalized_name,
  internal_product_id,
  confidence_score,
  created_at
)
SELECT
  id,
  supplier_item_name,
  '',
  LOWER(TRIM(supplier_item_name)),
  internal_product_id,
  COALESCE(confidence_score, 100),
  COALESCE(created_at, datetime('now', 'localtime'))
FROM item_aliases;

DROP TABLE item_aliases;
ALTER TABLE item_aliases_v2 RENAME TO item_aliases;

CREATE INDEX IF NOT EXISTS idx_item_aliases_name ON item_aliases(supplier_item_name);
CREATE INDEX IF NOT EXISTS idx_item_aliases_norm_sup ON item_aliases(normalized_name, supplier_id);

-- 2. Add normalized_name column to supplier_aliases for accent/Arabic-tolerant lookups
ALTER TABLE supplier_aliases ADD COLUMN normalized_name TEXT NOT NULL DEFAULT '';
UPDATE supplier_aliases
SET normalized_name = LOWER(TRIM(raw_supplier_name))
WHERE normalized_name = '';

CREATE INDEX IF NOT EXISTS idx_supplier_aliases_norm ON supplier_aliases(normalized_name);

-- 3. Remove historical exact duplicate attachments before adding unique dedup index
DELETE FROM document_attachments
WHERE rowid NOT IN (
  SELECT MIN(rowid)
  FROM document_attachments
  GROUP BY entity_type, entity_id, file_hash
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_doc_attach_dedup
ON document_attachments(entity_type, entity_id, file_hash);
