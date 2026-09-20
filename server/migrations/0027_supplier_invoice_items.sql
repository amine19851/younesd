CREATE TABLE IF NOT EXISTS supplier_invoice_items (
  id TEXT PRIMARY KEY,
  invoiceId TEXT NOT NULL,
  productId INTEGER,           -- INTEGER based on PRAGMA table_info(products)
  productName TEXT NOT NULL, 
  quantity REAL NOT NULL,
  unitPriceCents INTEGER NOT NULL,
  discountCents INTEGER DEFAULT 0,
  lineTotalCents INTEGER NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY(invoiceId) REFERENCES supplier_invoices(id)
);
CREATE INDEX IF NOT EXISTS idx_supplier_invoice_items_invoice ON supplier_invoice_items(invoiceId);
CREATE INDEX IF NOT EXISTS idx_supplier_invoice_items_product ON supplier_invoice_items(productId);
