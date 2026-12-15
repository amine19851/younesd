-- Migration: 0051_mobile_ocr_drafts_and_ghost_items
-- Purpose: Persist mobile OCR invoice drafts so they are never lost when Purchases tab is closed,
--          and create the missing ghost_items table referenced by /api/ghost-items.

CREATE TABLE IF NOT EXISTS pending_ocr_drafts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id TEXT,
    created_by_user_id INTEGER,
    supplier_name TEXT,
    used_model TEXT,
    product_count INTEGER NOT NULL DEFAULT 0,
    payload_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'imported', 'dismissed')),
    created_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s', 'now') AS INTEGER)),
    processed_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_pending_ocr_drafts_status_created
    ON pending_ocr_drafts(status, created_at DESC);

CREATE TABLE IF NOT EXISTS ghost_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    barcode TEXT NOT NULL DEFAULT '',
    imageBase64 TEXT,
    device_id TEXT,
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'resolved', 'dismissed')),
    createdAt TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_ghost_items_status_created
    ON ghost_items(status, createdAt DESC);
