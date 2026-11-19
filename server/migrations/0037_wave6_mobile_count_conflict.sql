-- Wave 6: Mobile count stale-conflict baseline tracking
ALTER TABLE pending_mobile_counts ADD COLUMN baseline_stock REAL;
ALTER TABLE pending_mobile_counts ADD COLUMN baseline_ledger_id INTEGER;

CREATE TRIGGER IF NOT EXISTS trg_pending_mobile_counts_baseline_ai
AFTER INSERT ON pending_mobile_counts
FOR EACH ROW
WHEN NEW.baseline_ledger_id IS NULL
BEGIN
  UPDATE pending_mobile_counts
  SET
    baseline_ledger_id = COALESCE((SELECT MAX(id) FROM stock_ledger), 0),
    baseline_stock = COALESCE(
      NEW.baseline_stock,
      (
        SELECT shopStock
        FROM products
        WHERE barcode = NEW.barcode OR wholesaleBarcode = NEW.barcode
        LIMIT 1
      )
    )
  WHERE id = NEW.id;
END;
