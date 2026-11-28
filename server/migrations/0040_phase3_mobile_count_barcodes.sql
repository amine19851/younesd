-- Phase 3: Expand mobile count stale-conflict baseline trigger to resolve metadata.additionalBarcodes
DROP TRIGGER IF EXISTS trg_pending_mobile_counts_baseline_ai;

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
        WHERE (status IS NULL OR status != 'deleted')
          AND (
            barcode = NEW.barcode
            OR wholesaleBarcode = NEW.barcode
            OR (metadata IS NOT NULL AND metadata LIKE '%"' || NEW.barcode || '"%')
          )
        LIMIT 1
      )
    )
  WHERE id = NEW.id;
END;
