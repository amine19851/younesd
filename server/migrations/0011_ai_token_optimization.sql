-- Migration: 0011_ai_token_optimization.sql
-- Description: AI prompt cache table for token optimization and cost reduction
-- Compatible: SQLite / Turso (libsql)

CREATE TABLE IF NOT EXISTS ai_prompt_cache (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    cache_key      TEXT    NOT NULL UNIQUE,
    prompt_hash    TEXT    NOT NULL,
    response_json  TEXT    NOT NULL,
    model_used     TEXT    NOT NULL,
    tokens_used    INTEGER NOT NULL DEFAULT 0,
    status         TEXT    NOT NULL DEFAULT 'نشط',   -- 'نشط' | 'ملغى'
    cached_at_unix INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    created_at     TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_ai_prompt_cache_key
    ON ai_prompt_cache (cache_key);

CREATE INDEX IF NOT EXISTS idx_ai_prompt_cache_status
    ON ai_prompt_cache (status);
