ALTER TABLE users ADD COLUMN must_change_credentials INTEGER NOT NULL DEFAULT 0;

-- Force the default Admin user to change their PIN
UPDATE users SET must_change_credentials = 1 WHERE id = 1;
