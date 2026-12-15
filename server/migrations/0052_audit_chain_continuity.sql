-- P1-5 hardening: chain-continuity guard on INSERT.
-- appendAudit() computes prev_hash from the last stored row; this trigger makes
-- SQLite itself refuse any direct INSERT whose prev_hash does not match the
-- current last row's hash, so a hand-written row cannot silently fork the
-- chain. The very first row on an empty table passes (nothing to link against).
-- Additive only: the 0050 no-update / no-delete triggers stay untouched.
-- Continuity check only: recomputing the keyed h1 hashes needs the server
-- HMAC key, which lives in server/services/auditLog.service.js, never in SQL.

CREATE TRIGGER IF NOT EXISTS trg_audit_log_chain_continuity
BEFORE INSERT ON audit_log
BEGIN
  SELECT CASE
    WHEN (SELECT COUNT(*) FROM audit_log) > 0
         AND NEW.prev_hash IS NOT (SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1)
    THEN RAISE(ABORT, 'audit_log is append-only chained: prev_hash must match the last row hash')
  END;
END;
