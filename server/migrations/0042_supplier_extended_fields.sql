-- 0042_supplier_extended_fields.sql
-- Persist full supplier fiscal & logistics metadata sent by SupplierFormModal

ALTER TABLE suppliers ADD COLUMN phoneSecondary TEXT;
ALTER TABLE suppliers ADD COLUMN driverPlate TEXT;
ALTER TABLE suppliers ADD COLUMN nif TEXT;
ALTER TABLE suppliers ADD COLUMN rc TEXT;
ALTER TABLE suppliers ADD COLUMN nis TEXT;
ALTER TABLE suppliers ADD COLUMN articleNo TEXT;
ALTER TABLE suppliers ADD COLUMN ccp TEXT;
ALTER TABLE suppliers ADD COLUMN rib TEXT;
ALTER TABLE suppliers ADD COLUMN marketRegion TEXT;
