-- Migration 0007: Performance Indexes

CREATE INDEX IF NOT EXISTS idx_purchase_orders_supplierId ON purchase_orders(supplierId);
CREATE INDEX IF NOT EXISTS idx_supplier_invoices_supplierId ON supplier_invoices(supplierId);
CREATE INDEX IF NOT EXISTS idx_supplier_invoices_purchaseOrderId ON supplier_invoices(purchaseOrderId);
CREATE INDEX IF NOT EXISTS idx_loan_payments_loan_id ON loan_payments(loan_id);
CREATE INDEX IF NOT EXISTS idx_inventory_adjustments_productId ON inventory_adjustments(productId);
CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone);
CREATE INDEX IF NOT EXISTS idx_customers_name ON customers(name);
