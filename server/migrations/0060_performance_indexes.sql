-- Wave M-P4: Performance composite indexes + non-null updated_at backfill for index-backed sync cursors

UPDATE suppliers
SET updated_at = COALESCE(NULLIF(TRIM(created_at), ''), datetime('now'))
WHERE updated_at IS NULL OR TRIM(updated_at) = '';

UPDATE purchase_orders
SET updated_at = COALESCE(NULLIF(TRIM(created_at), ''), datetime('now'))
WHERE updated_at IS NULL OR TRIM(updated_at) = '';

UPDATE supplier_invoices
SET updated_at = COALESCE(NULLIF(TRIM(created_at), ''), datetime('now'))
WHERE updated_at IS NULL OR TRIM(updated_at) = '';

CREATE TRIGGER IF NOT EXISTS trg_suppliers_updated_at_ai
AFTER INSERT ON suppliers
FOR EACH ROW
WHEN NEW.updated_at IS NULL OR TRIM(NEW.updated_at) = ''
BEGIN
  UPDATE suppliers SET updated_at = datetime('now') WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER IF NOT EXISTS trg_suppliers_updated_at_au
AFTER UPDATE ON suppliers
FOR EACH ROW
WHEN NEW.updated_at IS OLD.updated_at
BEGIN
  UPDATE suppliers SET updated_at = datetime('now') WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER IF NOT EXISTS trg_purchase_orders_updated_at_ai
AFTER INSERT ON purchase_orders
FOR EACH ROW
WHEN NEW.updated_at IS NULL OR TRIM(NEW.updated_at) = ''
BEGIN
  UPDATE purchase_orders SET updated_at = datetime('now') WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER IF NOT EXISTS trg_purchase_orders_updated_at_au
AFTER UPDATE ON purchase_orders
FOR EACH ROW
WHEN NEW.updated_at IS OLD.updated_at
BEGIN
  UPDATE purchase_orders SET updated_at = datetime('now') WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER IF NOT EXISTS trg_supplier_invoices_updated_at_ai
AFTER INSERT ON supplier_invoices
FOR EACH ROW
WHEN NEW.updated_at IS NULL OR TRIM(NEW.updated_at) = ''
BEGIN
  UPDATE supplier_invoices SET updated_at = datetime('now') WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER IF NOT EXISTS trg_supplier_invoices_updated_at_au
AFTER UPDATE ON supplier_invoices
FOR EACH ROW
WHEN NEW.updated_at IS OLD.updated_at
BEGIN
  UPDATE supplier_invoices SET updated_at = datetime('now') WHERE rowid = NEW.rowid;
END;

CREATE INDEX IF NOT EXISTS idx_expenses_date_id ON expenses(date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_loans_issue_date_id ON loans(issueDate DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_products_wholesale_barcode
  ON products(wholesaleBarcode)
  WHERE wholesaleBarcode IS NOT NULL AND wholesaleBarcode != '';
CREATE INDEX IF NOT EXISTS idx_stock_ledger_prod_loc_id
  ON stock_ledger(product_id, location, id DESC);
CREATE INDEX IF NOT EXISTS idx_stock_ledger_date_type_prod
  ON stock_ledger(posting_date, voucher_type, product_id);
