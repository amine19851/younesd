CREATE TABLE branches (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL
);
INSERT INTO branches (id, name) VALUES (1, 'المحل الرئيسي');

ALTER TABLE products ADD COLUMN branch_id INTEGER REFERENCES branches(id) DEFAULT 1;
ALTER TABLE documents ADD COLUMN branch_id INTEGER REFERENCES branches(id) DEFAULT 1;
ALTER TABLE shifts ADD COLUMN branch_id INTEGER REFERENCES branches(id) DEFAULT 1;
