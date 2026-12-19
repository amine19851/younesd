-- Migration: 0057_ghost_items_event_id_and_audit_trigger
-- Purpose:
--   1. Add event_id + partial UNIQUE index on ghost_items for idempotent mobile sync & /api/ghost-items.
--   2. Add idempotency_key + partial UNIQUE index on pending_ocr_drafts for /api/phone/ocr replay safety.
--   3. Optimize trg_audit_log_chain_continuity from O(N) COUNT(*) scan to O(1) EXISTS check.

ALTER TABLE ghost_items ADD COLUMN event_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_ghost_items_event_id
    ON ghost_items(event_id)
    WHERE event_id IS NOT NULL;

ALTER TABLE pending_ocr_drafts ADD COLUMN idempotency_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_pending_ocr_drafts_idempotency_key
    ON pending_ocr_drafts(idempotency_key)
    WHERE idempotency_key IS NOT NULL;

DROP TRIGGER IF EXISTS trg_audit_log_chain_continuity;
CREATE TRIGGER trg_audit_log_chain_continuity
BEFORE INSERT ON audit_log
BEGIN
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM audit_log)
         AND NEW.prev_hash IS NOT (SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1)
    THEN RAISE(ABORT, 'audit_log is append-only chained: prev_hash must match the last row hash')
  END;
END;
