-- Migration 0041: OCR Attachments Archive and Supplier Aliases Mapping
-- SuperPOS Intelligent OCR Multi-Touchpoint Integration

-- 1. Table for digital document attachments (scanned invoices, receipts, payment slips)
CREATE TABLE IF NOT EXISTS document_attachments (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL, -- 'purchase_order', 'expense', 'payment', 'product'
  entity_id TEXT NOT NULL,
  file_path TEXT NOT NULL,
  file_hash TEXT NOT NULL, -- SHA-256 integrity hash
  mime_type TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_doc_attach_entity ON document_attachments(entity_type, entity_id);

-- 2. Table for supplier commercial names and aliases (auto-learning for suppliers)
CREATE TABLE IF NOT EXISTS supplier_aliases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  raw_supplier_name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  internal_supplier_id TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_supplier_aliases_name ON supplier_aliases(raw_supplier_name);
