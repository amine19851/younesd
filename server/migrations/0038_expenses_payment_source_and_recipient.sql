-- 0038_expenses_payment_source_and_recipient.sql
-- Add paymentSource and recipient columns to expenses table for complete financial auditability

ALTER TABLE expenses ADD COLUMN paymentSource TEXT DEFAULT 'cash';
ALTER TABLE expenses ADD COLUMN recipient TEXT DEFAULT NULL;
