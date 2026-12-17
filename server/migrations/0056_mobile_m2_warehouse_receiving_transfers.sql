-- Migration: 0056_mobile_m2_warehouse_receiving_transfers
-- Purpose: Add pending mobile staging tables for Wave M2 PO receiving,
--          warehouse-shop transfers, and admin-approved product price/barcode edits.

CREATE TABLE IF NOT EXISTS pending_mobile_receipts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id TEXT NOT NULL UNIQUE,
    device_id TEXT NOT NULL,
    po_id TEXT,
    supplier_id TEXT,
    location TEXT NOT NULL DEFAULT 'shop' CHECK (location IN ('shop', 'warehouse')),
    items_json TEXT NOT NULL,
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    created_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s', 'now') AS INTEGER)),
    processed_at INTEGER,
    processed_by TEXT,
    resulting_document_id TEXT
);

CREATE INDEX IF NOT EXISTS idx_pending_mobile_receipts_status_created
    ON pending_mobile_receipts(status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pending_mobile_receipts_po
    ON pending_mobile_receipts(po_id, status);

CREATE TABLE IF NOT EXISTS pending_mobile_transfers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id TEXT NOT NULL UNIQUE,
    device_id TEXT NOT NULL,
    product_id INTEGER,
    barcode TEXT NOT NULL,
    from_location TEXT NOT NULL CHECK (from_location IN ('shop', 'warehouse')),
    to_location TEXT NOT NULL CHECK (to_location IN ('shop', 'warehouse')),
    requested_quantity REAL NOT NULL CHECK (requested_quantity > 0),
    batch_number TEXT,
    baseline_source_stock REAL,
    baseline_ledger_id INTEGER,
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    created_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s', 'now') AS INTEGER)),
    processed_at INTEGER,
    processed_by TEXT,
    resulting_ledger_ref TEXT,
    CHECK (from_location != to_location)
);

CREATE INDEX IF NOT EXISTS idx_pending_mobile_transfers_status_created
    ON pending_mobile_transfers(status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pending_mobile_transfers_product
    ON pending_mobile_transfers(product_id, status);

CREATE TABLE IF NOT EXISTS pending_mobile_product_edits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id TEXT NOT NULL UNIQUE,
    device_id TEXT NOT NULL,
    product_id INTEGER,
    barcode TEXT NOT NULL,
    proposed_sell_price_cents INTEGER,
    proposed_wholesale_price_cents INTEGER,
    proposed_additional_barcode TEXT,
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    created_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s', 'now') AS INTEGER)),
    processed_at INTEGER,
    processed_by TEXT
);

CREATE INDEX IF NOT EXISTS idx_pending_mobile_product_edits_status_created
    ON pending_mobile_product_edits(status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pending_mobile_product_edits_product
    ON pending_mobile_product_edits(product_id, status);
