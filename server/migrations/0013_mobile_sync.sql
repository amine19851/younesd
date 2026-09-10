-- Migration: 0013_mobile_sync
-- Purpose: Schema for Mobile App integration (Offline-First Event Sourcing)

-- Table to register and authenticate mobile devices
CREATE TABLE IF NOT EXISTS mobile_devices (
    device_id TEXT PRIMARY KEY,
    device_name TEXT NOT NULL,
    auth_token_hash TEXT,
    is_active INTEGER DEFAULT 1,
    last_sync_at INTEGER,
    created_at INTEGER DEFAULT (CAST(strftime('%s', 'now') AS INTEGER))
);

-- Table for the Hub-and-Spoke Outbox Pattern
CREATE TABLE IF NOT EXISTS sync_events (
    event_id TEXT PRIMARY KEY,
    device_id TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    action TEXT NOT NULL,
    payload JSON NOT NULL,
    created_at INTEGER NOT NULL,
    sync_status TEXT DEFAULT 'pending',
    processed_at INTEGER,
    error_message TEXT,
    FOREIGN KEY(device_id) REFERENCES mobile_devices(device_id)
);

CREATE INDEX IF NOT EXISTS idx_sync_events_status ON sync_events(sync_status);
CREATE INDEX IF NOT EXISTS idx_sync_events_device ON sync_events(device_id);
CREATE INDEX IF NOT EXISTS idx_sync_events_created_at ON sync_events(created_at);

