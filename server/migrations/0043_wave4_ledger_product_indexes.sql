-- Wave 4: Performance indexes for ledger account lookups, active product filtering, and sparse null updated_at sync
CREATE INDEX IF NOT EXISTS idx_ledger_account_lower ON ledger(LOWER(account), date DESC);
CREATE INDEX IF NOT EXISTS idx_products_status_category ON products(status, category);
CREATE INDEX IF NOT EXISTS idx_documents_null_updated ON documents(id) WHERE updated_at IS NULL;
