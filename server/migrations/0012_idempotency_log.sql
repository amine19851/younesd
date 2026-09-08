-- Migration 0012_idempotency_log.sql
CREATE TABLE IF NOT EXISTS idempotency_log (
  idempotency_key   TEXT        PRIMARY KEY,
  endpoint          TEXT        NOT NULL,
  user_id           INTEGER     NOT NULL REFERENCES app_users(id),
  response_snapshot JSON        NOT NULL,
  created_at        DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_idempotency_created
  ON idempotency_log (created_at);
