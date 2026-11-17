-- 0033_customer_tax_fields.sql
-- Add Algerian B2B tax and commercial registration fields (NIF, NIS, RC, ART) to customers table
ALTER TABLE customers ADD COLUMN nif TEXT DEFAULT NULL;
ALTER TABLE customers ADD COLUMN nis TEXT DEFAULT NULL;
ALTER TABLE customers ADD COLUMN rc TEXT DEFAULT NULL;
ALTER TABLE customers ADD COLUMN art TEXT DEFAULT NULL;
