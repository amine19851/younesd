-- Migration: 0014_pending_mobile_counts
-- Purpose: Store blind counts from mobile devices pending admin approval

CREATE TABLE IF NOT EXISTS pending_mobile_counts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id TEXT UNIQUE NOT NULL,       -- Link back to sync_events.event_id
    device_id TEXT NOT NULL,
    barcode TEXT NOT NULL,               -- Product barcode
    counted_quantity INTEGER NOT NULL,   -- The blind count from the phone
    status TEXT DEFAULT 'pending',       -- 'pending', 'approved', 'rejected'
    created_at INTEGER NOT NULL,         -- Unix timestamp
    processed_at INTEGER,
    
    FOREIGN KEY(event_id) REFERENCES sync_events(event_id)
);

CREATE INDEX IF NOT EXISTS idx_pending_mobile_counts_status ON pending_mobile_counts(status);

