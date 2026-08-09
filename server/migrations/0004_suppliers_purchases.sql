-- 0004_suppliers_purchases.sql
-- Table definitions for Suppliers, Purchase Orders, and Supplier Invoices
-- This migration brings backend persistence for Phase 3 (ERP features)

CREATE TABLE IF NOT EXISTS suppliers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    company TEXT,
    phone TEXT,
    email TEXT,
    address TEXT,
    tax_id TEXT,
    status TEXT DEFAULT 'active',
    balanceCents INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS purchase_orders (
    id TEXT PRIMARY KEY,
    supplierId TEXT NOT NULL,
    date TEXT NOT NULL,
    status TEXT DEFAULT 'pending',
    totalAmountCents INTEGER DEFAULT 0,
    expectedDelivery TEXT,
    notes TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY(supplierId) REFERENCES suppliers(id)
);

CREATE TABLE IF NOT EXISTS supplier_invoices (
    id TEXT PRIMARY KEY,
    supplierId TEXT NOT NULL,
    purchaseOrderId TEXT,
    date TEXT NOT NULL,
    status TEXT DEFAULT 'unpaid',
    totalAmountCents INTEGER NOT NULL,
    paidAmountCents INTEGER DEFAULT 0,
    dueAmountCents INTEGER NOT NULL,
    ocr_raw_text TEXT,
    notes TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY(supplierId) REFERENCES suppliers(id),
    FOREIGN KEY(purchaseOrderId) REFERENCES purchase_orders(id)
);

-- Triggers for auto-updating updated_at
CREATE TRIGGER IF NOT EXISTS trigger_update_suppliers_time 
AFTER UPDATE ON suppliers 
BEGIN 
  UPDATE suppliers SET updated_at = datetime('now') WHERE id = NEW.id; 
END;

CREATE TRIGGER IF NOT EXISTS trigger_update_purchase_orders_time 
AFTER UPDATE ON purchase_orders 
BEGIN 
  UPDATE purchase_orders SET updated_at = datetime('now') WHERE id = NEW.id; 
END;

CREATE TRIGGER IF NOT EXISTS trigger_update_supplier_invoices_time 
AFTER UPDATE ON supplier_invoices 
BEGIN 
  UPDATE supplier_invoices SET updated_at = datetime('now') WHERE id = NEW.id; 
END;
