-- 0007_user_token_version.sql
-- Adds token_version to support JWT Revocation (S2 fix)

-- Add the token_version column (if not exists)
ALTER TABLE app_users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1;
