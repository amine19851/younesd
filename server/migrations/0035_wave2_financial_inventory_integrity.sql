-- Wave 2: Financial Invariant Triggers, Batch Location & Document Indexes

-- 1. Drop and recreate the 8 legacy trigger pairs from 0029 with WHEN guards so explicit integer cents values are preserved
DROP TRIGGER IF EXISTS trg_money_cents_expense_templates_amount_ai;
DROP TRIGGER IF EXISTS trg_money_cents_expense_templates_amount_au;
DROP TRIGGER IF EXISTS trg_money_cents_expenses_amount_ai;
DROP TRIGGER IF EXISTS trg_money_cents_expenses_amount_au;
DROP TRIGGER IF EXISTS trg_money_cents_fixed_assets_purchaseValue_ai;
DROP TRIGGER IF EXISTS trg_money_cents_fixed_assets_purchaseValue_au;
DROP TRIGGER IF EXISTS trg_money_cents_fixed_assets_salvageValue_ai;
DROP TRIGGER IF EXISTS trg_money_cents_fixed_assets_salvageValue_au;
DROP TRIGGER IF EXISTS trg_money_cents_fixed_assets_accumulatedDepreciation_ai;
DROP TRIGGER IF EXISTS trg_money_cents_fixed_assets_accumulatedDepreciation_au;
DROP TRIGGER IF EXISTS trg_money_cents_loan_payments_amount_ai;
DROP TRIGGER IF EXISTS trg_money_cents_loan_payments_amount_au;
DROP TRIGGER IF EXISTS trg_money_cents_loans_totalAmount_ai;
DROP TRIGGER IF EXISTS trg_money_cents_loans_totalAmount_au;
DROP TRIGGER IF EXISTS trg_money_cents_loans_paidAmount_ai;
DROP TRIGGER IF EXISTS trg_money_cents_loans_paidAmount_au;

CREATE TRIGGER trg_money_cents_expense_templates_amount_ai
AFTER INSERT ON expense_templates
FOR EACH ROW
WHEN (NEW."amountCents" IS NULL OR NEW."amountCents" = 0) AND NEW."amount" IS NOT NULL AND NEW."amount" != 0
BEGIN
  UPDATE expense_templates
  SET amountCents = CAST(ROUND(NEW.amount * 100) AS INTEGER)
  WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER trg_money_cents_expense_templates_amount_au
AFTER UPDATE OF amount ON expense_templates
FOR EACH ROW
WHEN NEW."amount" IS NOT OLD."amount" AND NEW."amountCents" IS OLD."amountCents"
BEGIN
  UPDATE expense_templates
  SET amountCents = CASE WHEN NEW.amount IS NULL THEN 0 ELSE CAST(ROUND(NEW.amount * 100) AS INTEGER) END
  WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER trg_money_cents_expenses_amount_ai
AFTER INSERT ON expenses
FOR EACH ROW
WHEN (NEW."amountCents" IS NULL OR NEW."amountCents" = 0) AND NEW."amount" IS NOT NULL AND NEW."amount" != 0
BEGIN
  UPDATE expenses
  SET amountCents = CAST(ROUND(NEW.amount * 100) AS INTEGER)
  WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER trg_money_cents_expenses_amount_au
AFTER UPDATE OF amount ON expenses
FOR EACH ROW
WHEN NEW."amount" IS NOT OLD."amount" AND NEW."amountCents" IS OLD."amountCents"
BEGIN
  UPDATE expenses
  SET amountCents = CASE WHEN NEW.amount IS NULL THEN 0 ELSE CAST(ROUND(NEW.amount * 100) AS INTEGER) END
  WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER trg_money_cents_fixed_assets_purchaseValue_ai
AFTER INSERT ON fixed_assets
FOR EACH ROW
WHEN (NEW."purchaseValueCents" IS NULL OR NEW."purchaseValueCents" = 0) AND NEW."purchaseValue" IS NOT NULL AND NEW."purchaseValue" != 0
BEGIN
  UPDATE fixed_assets
  SET purchaseValueCents = CAST(ROUND(NEW.purchaseValue * 100) AS INTEGER)
  WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER trg_money_cents_fixed_assets_purchaseValue_au
AFTER UPDATE OF purchaseValue ON fixed_assets
FOR EACH ROW
WHEN NEW."purchaseValue" IS NOT OLD."purchaseValue" AND NEW."purchaseValueCents" IS OLD."purchaseValueCents"
BEGIN
  UPDATE fixed_assets
  SET purchaseValueCents = CASE WHEN NEW.purchaseValue IS NULL THEN 0 ELSE CAST(ROUND(NEW.purchaseValue * 100) AS INTEGER) END
  WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER trg_money_cents_fixed_assets_salvageValue_ai
AFTER INSERT ON fixed_assets
FOR EACH ROW
WHEN (NEW."salvageValueCents" IS NULL OR NEW."salvageValueCents" = 0) AND NEW."salvageValue" IS NOT NULL AND NEW."salvageValue" != 0
BEGIN
  UPDATE fixed_assets
  SET salvageValueCents = CAST(ROUND(NEW.salvageValue * 100) AS INTEGER)
  WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER trg_money_cents_fixed_assets_salvageValue_au
AFTER UPDATE OF salvageValue ON fixed_assets
FOR EACH ROW
WHEN NEW."salvageValue" IS NOT OLD."salvageValue" AND NEW."salvageValueCents" IS OLD."salvageValueCents"
BEGIN
  UPDATE fixed_assets
  SET salvageValueCents = CASE WHEN NEW.salvageValue IS NULL THEN 0 ELSE CAST(ROUND(NEW.salvageValue * 100) AS INTEGER) END
  WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER trg_money_cents_fixed_assets_accumulatedDepreciation_ai
AFTER INSERT ON fixed_assets
FOR EACH ROW
WHEN (NEW."accumulatedDepreciationCents" IS NULL OR NEW."accumulatedDepreciationCents" = 0) AND NEW."accumulatedDepreciation" IS NOT NULL AND NEW."accumulatedDepreciation" != 0
BEGIN
  UPDATE fixed_assets
  SET accumulatedDepreciationCents = CAST(ROUND(NEW.accumulatedDepreciation * 100) AS INTEGER)
  WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER trg_money_cents_fixed_assets_accumulatedDepreciation_au
AFTER UPDATE OF accumulatedDepreciation ON fixed_assets
FOR EACH ROW
WHEN NEW."accumulatedDepreciation" IS NOT OLD."accumulatedDepreciation" AND NEW."accumulatedDepreciationCents" IS OLD."accumulatedDepreciationCents"
BEGIN
  UPDATE fixed_assets
  SET accumulatedDepreciationCents = CASE WHEN NEW.accumulatedDepreciation IS NULL THEN 0 ELSE CAST(ROUND(NEW.accumulatedDepreciation * 100) AS INTEGER) END
  WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER trg_money_cents_loan_payments_amount_ai
AFTER INSERT ON loan_payments
FOR EACH ROW
WHEN (NEW."amountCents" IS NULL OR NEW."amountCents" = 0) AND NEW."amount" IS NOT NULL AND NEW."amount" != 0
BEGIN
  UPDATE loan_payments
  SET amountCents = CAST(ROUND(NEW.amount * 100) AS INTEGER)
  WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER trg_money_cents_loan_payments_amount_au
AFTER UPDATE OF amount ON loan_payments
FOR EACH ROW
WHEN NEW."amount" IS NOT OLD."amount" AND NEW."amountCents" IS OLD."amountCents"
BEGIN
  UPDATE loan_payments
  SET amountCents = CASE WHEN NEW.amount IS NULL THEN 0 ELSE CAST(ROUND(NEW.amount * 100) AS INTEGER) END
  WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER trg_money_cents_loans_totalAmount_ai
AFTER INSERT ON loans
FOR EACH ROW
WHEN (NEW."totalAmountCents" IS NULL OR NEW."totalAmountCents" = 0) AND NEW."totalAmount" IS NOT NULL AND NEW."totalAmount" != 0
BEGIN
  UPDATE loans
  SET totalAmountCents = CAST(ROUND(NEW.totalAmount * 100) AS INTEGER)
  WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER trg_money_cents_loans_totalAmount_au
AFTER UPDATE OF totalAmount ON loans
FOR EACH ROW
WHEN NEW."totalAmount" IS NOT OLD."totalAmount" AND NEW."totalAmountCents" IS OLD."totalAmountCents"
BEGIN
  UPDATE loans
  SET totalAmountCents = CASE WHEN NEW.totalAmount IS NULL THEN 0 ELSE CAST(ROUND(NEW.totalAmount * 100) AS INTEGER) END
  WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER trg_money_cents_loans_paidAmount_ai
AFTER INSERT ON loans
FOR EACH ROW
WHEN (NEW."paidAmountCents" IS NULL OR NEW."paidAmountCents" = 0) AND NEW."paidAmount" IS NOT NULL AND NEW."paidAmount" != 0
BEGIN
  UPDATE loans
  SET paidAmountCents = CAST(ROUND(NEW.paidAmount * 100) AS INTEGER)
  WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER trg_money_cents_loans_paidAmount_au
AFTER UPDATE OF paidAmount ON loans
FOR EACH ROW
WHEN NEW."paidAmount" IS NOT OLD."paidAmount" AND NEW."paidAmountCents" IS OLD."paidAmountCents"
BEGIN
  UPDATE loans
  SET paidAmountCents = CASE WHEN NEW.paidAmount IS NULL THEN 0 ELSE CAST(ROUND(NEW.paidAmount * 100) AS INTEGER) END
  WHERE rowid = NEW.rowid;
END;

-- 2. Add location to product_batches, consolidate any pre-existing duplicates safely, and add unique index
ALTER TABLE product_batches ADD COLUMN location TEXT NOT NULL DEFAULT 'shop';

UPDATE product_batches
SET quantityCents = (
  SELECT COALESCE(SUM(pb2.quantityCents), 0)
  FROM product_batches pb2
  WHERE pb2.productId = product_batches.productId
    AND pb2.batchNumber = product_batches.batchNumber
    AND pb2.location = product_batches.location
)
WHERE id IN (
  SELECT MIN(id)
  FROM product_batches
  GROUP BY productId, batchNumber, location
);

DELETE FROM product_batches
WHERE id NOT IN (
  SELECT MIN(id)
  FROM product_batches
  GROUP BY productId, batchNumber, location
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_product_batches_prod_batch_loc
  ON product_batches(productId, batchNumber, location);

CREATE INDEX IF NOT EXISTS idx_product_batches_loc_expiry
  ON product_batches(productId, location, expiryDate);

-- 3. Add performance index for daily sales / return / shift lookups
CREATE INDEX IF NOT EXISTS idx_documents_type_status_date
  ON documents(type, status, date);
