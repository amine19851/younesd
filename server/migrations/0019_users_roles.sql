CREATE TABLE roles (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,           -- 'cashier' | 'manager' | 'admin'
  permissions TEXT NOT NULL            -- JSON array: ["sale:create","sale:void","shift:close",...]
);

CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  full_name TEXT NOT NULL,
  pin_hash TEXT NOT NULL,              -- quick counter login (argon2)
  password_hash TEXT,                  -- required for manager/admin roles only
  role_id INTEGER NOT NULL REFERENCES roles(id),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

-- Backfill: existing free-text cashierId columns become actual foreign keys.
ALTER TABLE documents ADD COLUMN cashier_user_id INTEGER REFERENCES users(id);
ALTER TABLE shifts ADD COLUMN cashier_user_id INTEGER REFERENCES users(id);

CREATE INDEX idx_documents_cashier_user_id ON documents(cashier_user_id);
CREATE INDEX idx_shifts_cashier_user_id ON shifts(cashier_user_id);

-- Insert default roles
INSERT INTO roles (id, name, permissions) VALUES (1, 'cashier', '["sale:create", "shift:open", "shift:close"]');
INSERT INTO roles (id, name, permissions) VALUES (2, 'manager', '["sale:create", "sale:void", "shift:open", "shift:close", "product:edit"]');
INSERT INTO roles (id, name, permissions) VALUES (3, 'admin', '["*"]');

-- Insert default admin user (PIN: 1234)
INSERT INTO users (id, full_name, pin_hash, password_hash, role_id, is_active, created_at)
VALUES (1, 'Admin', '$argon2id$v=19$m=65536,p=4,t=3$VbmPrHyYA/Oih18P/G7uiA$Vn7Foqa5CbuTj0iaBzVjQuB1ea4HeALSUjGl1OjZFc8', NULL, 3, 1, datetime('now'));
