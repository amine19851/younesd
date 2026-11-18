-- Migration 0034: Wave 1 identity unification, RBAC permissions seed, orphan cleanup, and stock_ledger lookup index

-- 1. Remove stray orphan runtime table if present
DROP TABLE IF EXISTS test;

-- 2. Grant shift:cash_event permission to cashier and manager roles idempotently
UPDATE roles
SET permissions = json_insert(permissions, '$[#]', 'shift:cash_event')
WHERE name IN ('cashier', 'manager')
  AND NOT EXISTS (
    SELECT 1 FROM json_each(permissions) WHERE value = 'shift:cash_event'
  );

-- 3. Speed up stock_ledger voucher lookups in integrityCheck / cancellation paths
CREATE INDEX IF NOT EXISTS idx_stock_ledger_voucher_ref ON stock_ledger(voucher_ref);

-- 4. Unify app_users into users + roles (single source of truth)
ALTER TABLE users ADD COLUMN username TEXT;
ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN updated_at TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username) WHERE username IS NOT NULL;

CREATE TABLE IF NOT EXISTS _app_user_id_map (
  old_id INTEGER PRIMARY KEY,
  new_id INTEGER NOT NULL
);

-- 4a. Match existing admin / id=1 record cleanly to users.id = 1
INSERT OR IGNORE INTO _app_user_id_map (old_id, new_id)
SELECT au.id, 1
FROM app_users au
WHERE EXISTS (SELECT 1 FROM users WHERE id = 1)
  AND (LOWER(au.username) = 'admin' OR au.id = 1)
ORDER BY CASE WHEN LOWER(au.username) = 'admin' THEN 0 ELSE 1 END
LIMIT 1;

UPDATE users
SET
  username = COALESCE(
    username,
    (SELECT au.username FROM app_users au JOIN _app_user_id_map m ON m.old_id = au.id WHERE m.new_id = 1 LIMIT 1)
  ),
  password_hash = COALESCE(
    password_hash,
    (SELECT au.password_hash FROM app_users au JOIN _app_user_id_map m ON m.old_id = au.id WHERE m.new_id = 1 LIMIT 1)
  ),
  token_version = COALESCE(
    (SELECT au.token_version FROM app_users au JOIN _app_user_id_map m ON m.old_id = au.id WHERE m.new_id = 1 LIMIT 1),
    token_version
  )
WHERE id = 1
  AND EXISTS (SELECT 1 FROM _app_user_id_map m WHERE m.new_id = 1);

-- 4b. Insert remaining app_users rows preserving non-colliding IDs first
INSERT INTO users (
  id,
  full_name,
  username,
  pin_hash,
  password_hash,
  role_id,
  is_active,
  created_at,
  must_change_credentials,
  token_version
)
SELECT
  au.id,
  COALESCE(NULLIF(TRIM(au.display_name), ''), au.username),
  au.username,
  '!bcrypt-only!',
  au.password_hash,
  COALESCE((SELECT r.id FROM roles r WHERE r.name = au.role), 1),
  CASE WHEN au.status = 'active' THEN 1 ELSE 0 END,
  COALESCE(au.created_at, datetime('now')),
  COALESCE(au.must_change_password, 0),
  COALESCE(au.token_version, 1)
FROM app_users au
WHERE au.id NOT IN (SELECT old_id FROM _app_user_id_map)
  AND au.id NOT IN (SELECT id FROM users)
  AND NOT EXISTS (SELECT 1 FROM users u WHERE LOWER(u.username) = LOWER(au.username));

INSERT OR IGNORE INTO _app_user_id_map (old_id, new_id)
SELECT au.id, u.id
FROM app_users au
JOIN users u ON LOWER(u.username) = LOWER(au.username)
WHERE au.id NOT IN (SELECT old_id FROM _app_user_id_map);

-- 4c. Insert any remaining rows whose old ID collided with an existing users row
INSERT INTO users (
  full_name,
  username,
  pin_hash,
  password_hash,
  role_id,
  is_active,
  created_at,
  must_change_credentials,
  token_version
)
SELECT
  COALESCE(NULLIF(TRIM(au.display_name), ''), au.username),
  au.username,
  '!bcrypt-only!',
  au.password_hash,
  COALESCE((SELECT r.id FROM roles r WHERE r.name = au.role), 1),
  CASE WHEN au.status = 'active' THEN 1 ELSE 0 END,
  COALESCE(au.created_at, datetime('now')),
  COALESCE(au.must_change_password, 0),
  COALESCE(au.token_version, 1)
FROM app_users au
WHERE au.id NOT IN (SELECT old_id FROM _app_user_id_map)
  AND NOT EXISTS (SELECT 1 FROM users u WHERE LOWER(u.username) = LOWER(au.username));

INSERT OR IGNORE INTO _app_user_id_map (old_id, new_id)
SELECT au.id, u.id
FROM app_users au
JOIN users u ON LOWER(u.username) = LOWER(au.username)
WHERE au.id NOT IN (SELECT old_id FROM _app_user_id_map);

-- 5. Rebuild idempotency_log to reference unified users(id) instead of app_users(id)
CREATE TABLE new_idempotency_log (
  idempotency_key   TEXT        PRIMARY KEY,
  endpoint          TEXT        NOT NULL,
  user_id           INTEGER     NOT NULL REFERENCES users(id),
  response_snapshot JSON        NOT NULL,
  created_at        DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO new_idempotency_log (idempotency_key, endpoint, user_id, response_snapshot, created_at)
SELECT
  il.idempotency_key,
  il.endpoint,
  COALESCE((SELECT m.new_id FROM _app_user_id_map m WHERE m.old_id = il.user_id), il.user_id),
  il.response_snapshot,
  il.created_at
FROM idempotency_log il
WHERE COALESCE((SELECT m.new_id FROM _app_user_id_map m WHERE m.old_id = il.user_id), il.user_id)
  IN (SELECT id FROM users);

DROP TABLE idempotency_log;
ALTER TABLE new_idempotency_log RENAME TO idempotency_log;
CREATE INDEX IF NOT EXISTS idx_idempotency_created ON idempotency_log (created_at);

DROP TABLE IF EXISTS _app_user_id_map;
DROP TABLE IF EXISTS app_users;
