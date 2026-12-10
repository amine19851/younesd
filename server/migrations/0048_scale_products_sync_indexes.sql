-- Scale P0: Composite index on products(status, updated_at) for fast deleted/archived delta scans
-- Pairs with 0036 idx_products_updated_id(updated_at, id) once COALESCE() wrappers are removed.
CREATE INDEX IF NOT EXISTS idx_products_status_updated ON products(status, updated_at);
