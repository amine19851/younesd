-- 0032_customer_status.sql
-- Add status column to customers table for archiving / soft-delete
ALTER TABLE customers ADD COLUMN status TEXT DEFAULT 'active';
CREATE INDEX IF NOT EXISTS idx_customers_status ON customers(status);
