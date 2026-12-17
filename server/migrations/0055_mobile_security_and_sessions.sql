-- Migration: 0055_mobile_security_and_sessions
-- Purpose: Extend mobile_devices for revocation/rotation/IP telemetry, add 5-minute single-use
--          pairing codes, add mobile_audit_sessions, and add session/location columns to
--          pending_mobile_counts and ghost_items (Wave M1-B).

ALTER TABLE mobile_devices ADD COLUMN revoked_at INTEGER;
ALTER TABLE mobile_devices ADD COLUMN token_rotated_at INTEGER;
ALTER TABLE mobile_devices ADD COLUMN last_ip TEXT;

CREATE TABLE IF NOT EXISTS mobile_pairing_codes (
    code_hash TEXT PRIMARY KEY,
    device_id TEXT NOT NULL,
    device_name TEXT NOT NULL,
    created_by TEXT,
    expires_at INTEGER NOT NULL,
    used_at INTEGER,
    created_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s', 'now') AS INTEGER))
);

CREATE INDEX IF NOT EXISTS idx_mobile_pairing_codes_expires ON mobile_pairing_codes(expires_at);
CREATE INDEX IF NOT EXISTS idx_mobile_pairing_codes_device ON mobile_pairing_codes(device_id);

CREATE TABLE IF NOT EXISTS mobile_audit_sessions (
    id TEXT PRIMARY KEY,
    device_id TEXT NOT NULL,
    name TEXT NOT NULL,
    zone TEXT,
    location TEXT NOT NULL DEFAULT 'shop' CHECK (location IN ('shop', 'warehouse')),
    count_mode TEXT NOT NULL DEFAULT 'blind' CHECK (count_mode IN ('blind', 'assisted')),
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'submitted', 'closed', 'cancelled')),
    started_at INTEGER NOT NULL,
    submitted_at INTEGER,
    closed_at INTEGER,
    closed_by TEXT,
    notes TEXT
);

CREATE INDEX IF NOT EXISTS idx_mobile_audit_sessions_device_status
    ON mobile_audit_sessions(device_id, status);

ALTER TABLE pending_mobile_counts ADD COLUMN session_id TEXT;
ALTER TABLE pending_mobile_counts ADD COLUMN location TEXT NOT NULL DEFAULT 'shop';
ALTER TABLE pending_mobile_counts ADD COLUMN scan_mode TEXT NOT NULL DEFAULT 'audit';
ALTER TABLE pending_mobile_counts ADD COLUMN raw_barcode TEXT;
ALTER TABLE pending_mobile_counts ADD COLUMN note TEXT;
ALTER TABLE pending_mobile_counts ADD COLUMN updated_at INTEGER;

CREATE INDEX IF NOT EXISTS idx_pending_mobile_counts_session
    ON pending_mobile_counts(session_id, status);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pending_mobile_counts_pending_session_barcode
    ON pending_mobile_counts(session_id, barcode)
    WHERE status = 'pending' AND session_id IS NOT NULL;

ALTER TABLE ghost_items ADD COLUMN session_id TEXT;
ALTER TABLE ghost_items ADD COLUMN suggested_name TEXT;
ALTER TABLE ghost_items ADD COLUMN suggested_price_cents INTEGER;
ALTER TABLE ghost_items ADD COLUMN counted_quantity REAL;
ALTER TABLE ghost_items ADD COLUMN resolved_product_id INTEGER;
ALTER TABLE ghost_items ADD COLUMN resolved_at INTEGER;
ALTER TABLE ghost_items ADD COLUMN resolved_by TEXT;

CREATE INDEX IF NOT EXISTS idx_ghost_items_session
    ON ghost_items(session_id, status);
