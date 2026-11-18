-- Wave 3: Cursor Sync Timestamps (documents, customers) & Performance Composite Indexes

ALTER TABLE documents ADD COLUMN updated_at TEXT;
UPDATE documents
SET updated_at = CASE
  WHEN cancelledAt IS NOT NULL AND TRIM(cancelledAt) != '' THEN REPLACE(SUBSTR(TRIM(cancelledAt), 1, 19), 'T', ' ')
  WHEN date IS NOT NULL AND LENGTH(TRIM(date)) = 10 THEN TRIM(date) || ' 00:00:00'
  WHEN date IS NOT NULL AND LENGTH(TRIM(date)) >= 19 THEN REPLACE(SUBSTR(TRIM(date), 1, 19), 'T', ' ')
  ELSE datetime('now')
END
WHERE updated_at IS NULL OR updated_at = '';

CREATE TRIGGER IF NOT EXISTS trg_documents_updated_at_ai
AFTER INSERT ON documents
FOR EACH ROW
WHEN NEW.updated_at IS NULL OR NEW.updated_at = ''
BEGIN
  UPDATE documents
  SET updated_at = CASE
    WHEN NEW.cancelledAt IS NOT NULL AND TRIM(NEW.cancelledAt) != '' THEN REPLACE(SUBSTR(TRIM(NEW.cancelledAt), 1, 19), 'T', ' ')
    WHEN NEW.date IS NOT NULL AND LENGTH(TRIM(NEW.date)) = 10 THEN TRIM(NEW.date) || ' 00:00:00'
    WHEN NEW.date IS NOT NULL AND LENGTH(TRIM(NEW.date)) >= 19 THEN REPLACE(SUBSTR(TRIM(NEW.date), 1, 19), 'T', ' ')
    ELSE datetime('now')
  END
  WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER IF NOT EXISTS trg_documents_updated_at_au
AFTER UPDATE ON documents
FOR EACH ROW
WHEN NEW.updated_at IS OLD.updated_at
BEGIN
  UPDATE documents
  SET updated_at = datetime('now')
  WHERE rowid = NEW.rowid;
END;

ALTER TABLE customers ADD COLUMN updated_at TEXT;
UPDATE customers
SET updated_at = datetime('now')
WHERE updated_at IS NULL OR updated_at = '';

CREATE TRIGGER IF NOT EXISTS trg_customers_updated_at_ai
AFTER INSERT ON customers
FOR EACH ROW
WHEN NEW.updated_at IS NULL OR NEW.updated_at = ''
BEGIN
  UPDATE customers
  SET updated_at = datetime('now')
  WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER IF NOT EXISTS trg_customers_updated_at_au
AFTER UPDATE ON customers
FOR EACH ROW
WHEN NEW.updated_at IS OLD.updated_at
BEGIN
  UPDATE customers
  SET updated_at = datetime('now')
  WHERE rowid = NEW.rowid;
END;

-- Composite cursor & query indexes for 5k-50k+ scale
CREATE INDEX IF NOT EXISTS idx_products_updated_id ON products(updated_at, id);
CREATE INDEX IF NOT EXISTS idx_suppliers_updated_id ON suppliers(updated_at, id);
CREATE INDEX IF NOT EXISTS idx_suppliers_archived_updated ON suppliers(isArchived, updated_at);
CREATE INDEX IF NOT EXISTS idx_documents_updated_id ON documents(updated_at, id);
CREATE INDEX IF NOT EXISTS idx_documents_date_id ON documents(date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_customers_updated_id ON customers(updated_at, id);
CREATE INDEX IF NOT EXISTS idx_customers_status_updated_id ON customers(status, updated_at, id);
CREATE INDEX IF NOT EXISTS idx_ledger_date_id ON ledger(date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_updated_id ON purchase_orders(updated_at, id);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_status_date ON purchase_orders(status, date DESC);
CREATE INDEX IF NOT EXISTS idx_supplier_invoices_updated_id ON supplier_invoices(updated_at, id);
CREATE INDEX IF NOT EXISTS idx_supplier_invoices_date_id ON supplier_invoices(date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_sync_events_status_created ON sync_events(sync_status, created_at);
