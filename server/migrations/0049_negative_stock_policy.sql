-- 0049_negative_stock_policy.sql
-- ADR-NEGATIVE-STOCK-01 (Wave N2): Per-product optional negative stock opt-in flag.
-- Default 0 keeps negative selling disabled per product unless explicitly enabled by admin.

ALTER TABLE products ADD COLUMN allowNegativeStock INTEGER NOT NULL DEFAULT 0;
