-- 0009_update_suppliers_schema.sql
-- Adds missing columns to the suppliers table for the new Suppliers Page feature

ALTER TABLE suppliers ADD COLUMN category TEXT DEFAULT 'مواد غذائية عامة';
ALTER TABLE suppliers ADD COLUMN creditLimitCents INTEGER DEFAULT 50000000;
ALTER TABLE suppliers ADD COLUMN communicationMethod TEXT DEFAULT 'هاتف';
ALTER TABLE suppliers ADD COLUMN driverName TEXT;
ALTER TABLE suppliers ADD COLUMN paymentTerms TEXT;
ALTER TABLE suppliers ADD COLUMN internalNotes TEXT;
ALTER TABLE suppliers ADD COLUMN isArchived INTEGER DEFAULT 0;
