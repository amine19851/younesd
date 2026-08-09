-- 0003_money_cents_extensions.sql
-- Adds Cents columns and mirror triggers for the remaining financial tables (treasury, loans, assets, expenses)

ALTER TABLE loans ADD COLUMN totalAmountCents INTEGER;
ALTER TABLE loans ADD COLUMN paidAmountCents INTEGER;
ALTER TABLE loan_payments ADD COLUMN amountCents INTEGER;
ALTER TABLE expenses ADD COLUMN amountCents INTEGER;
ALTER TABLE expense_templates ADD COLUMN amountCents INTEGER;
ALTER TABLE fixed_assets ADD COLUMN purchaseValueCents INTEGER;
ALTER TABLE fixed_assets ADD COLUMN salvageValueCents INTEGER;
ALTER TABLE fixed_assets ADD COLUMN accumulatedDepreciationCents INTEGER;

-- Mirror Triggers for loans.totalAmount
CREATE TRIGGER IF NOT EXISTS trg_money_cents_loans_totalAmount_ai
AFTER INSERT ON loans FOR EACH ROW
BEGIN
  UPDATE loans SET totalAmountCents = CASE WHEN NEW.totalAmount IS NULL THEN NULL ELSE CAST(ROUND(NEW.totalAmount * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER IF NOT EXISTS trg_money_cents_loans_totalAmount_au
AFTER UPDATE OF totalAmount ON loans FOR EACH ROW
BEGIN
  UPDATE loans SET totalAmountCents = CASE WHEN NEW.totalAmount IS NULL THEN NULL ELSE CAST(ROUND(NEW.totalAmount * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;
UPDATE loans SET totalAmountCents = CAST(ROUND(totalAmount * 100) AS INTEGER) WHERE totalAmount IS NOT NULL;

-- Mirror Triggers for loans.paidAmount
CREATE TRIGGER IF NOT EXISTS trg_money_cents_loans_paidAmount_ai
AFTER INSERT ON loans FOR EACH ROW
BEGIN
  UPDATE loans SET paidAmountCents = CASE WHEN NEW.paidAmount IS NULL THEN NULL ELSE CAST(ROUND(NEW.paidAmount * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER IF NOT EXISTS trg_money_cents_loans_paidAmount_au
AFTER UPDATE OF paidAmount ON loans FOR EACH ROW
BEGIN
  UPDATE loans SET paidAmountCents = CASE WHEN NEW.paidAmount IS NULL THEN NULL ELSE CAST(ROUND(NEW.paidAmount * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;
UPDATE loans SET paidAmountCents = CAST(ROUND(paidAmount * 100) AS INTEGER) WHERE paidAmount IS NOT NULL;

-- Mirror Triggers for loan_payments.amount
CREATE TRIGGER IF NOT EXISTS trg_money_cents_loan_payments_amount_ai
AFTER INSERT ON loan_payments FOR EACH ROW
BEGIN
  UPDATE loan_payments SET amountCents = CASE WHEN NEW.amount IS NULL THEN NULL ELSE CAST(ROUND(NEW.amount * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER IF NOT EXISTS trg_money_cents_loan_payments_amount_au
AFTER UPDATE OF amount ON loan_payments FOR EACH ROW
BEGIN
  UPDATE loan_payments SET amountCents = CASE WHEN NEW.amount IS NULL THEN NULL ELSE CAST(ROUND(NEW.amount * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;
UPDATE loan_payments SET amountCents = CAST(ROUND(amount * 100) AS INTEGER) WHERE amount IS NOT NULL;

-- Mirror Triggers for expenses.amount
CREATE TRIGGER IF NOT EXISTS trg_money_cents_expenses_amount_ai
AFTER INSERT ON expenses FOR EACH ROW
BEGIN
  UPDATE expenses SET amountCents = CASE WHEN NEW.amount IS NULL THEN NULL ELSE CAST(ROUND(NEW.amount * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER IF NOT EXISTS trg_money_cents_expenses_amount_au
AFTER UPDATE OF amount ON expenses FOR EACH ROW
BEGIN
  UPDATE expenses SET amountCents = CASE WHEN NEW.amount IS NULL THEN NULL ELSE CAST(ROUND(NEW.amount * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;
UPDATE expenses SET amountCents = CAST(ROUND(amount * 100) AS INTEGER) WHERE amount IS NOT NULL;

-- Mirror Triggers for expense_templates.amount
CREATE TRIGGER IF NOT EXISTS trg_money_cents_expense_templates_amount_ai
AFTER INSERT ON expense_templates FOR EACH ROW
BEGIN
  UPDATE expense_templates SET amountCents = CASE WHEN NEW.amount IS NULL THEN NULL ELSE CAST(ROUND(NEW.amount * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER IF NOT EXISTS trg_money_cents_expense_templates_amount_au
AFTER UPDATE OF amount ON expense_templates FOR EACH ROW
BEGIN
  UPDATE expense_templates SET amountCents = CASE WHEN NEW.amount IS NULL THEN NULL ELSE CAST(ROUND(NEW.amount * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;
UPDATE expense_templates SET amountCents = CAST(ROUND(amount * 100) AS INTEGER) WHERE amount IS NOT NULL;

-- Mirror Triggers for fixed_assets.purchaseValue
CREATE TRIGGER IF NOT EXISTS trg_money_cents_fixed_assets_purchaseValue_ai
AFTER INSERT ON fixed_assets FOR EACH ROW
BEGIN
  UPDATE fixed_assets SET purchaseValueCents = CASE WHEN NEW.purchaseValue IS NULL THEN NULL ELSE CAST(ROUND(NEW.purchaseValue * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER IF NOT EXISTS trg_money_cents_fixed_assets_purchaseValue_au
AFTER UPDATE OF purchaseValue ON fixed_assets FOR EACH ROW
BEGIN
  UPDATE fixed_assets SET purchaseValueCents = CASE WHEN NEW.purchaseValue IS NULL THEN NULL ELSE CAST(ROUND(NEW.purchaseValue * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;
UPDATE fixed_assets SET purchaseValueCents = CAST(ROUND(purchaseValue * 100) AS INTEGER) WHERE purchaseValue IS NOT NULL;

-- Mirror Triggers for fixed_assets.salvageValue
CREATE TRIGGER IF NOT EXISTS trg_money_cents_fixed_assets_salvageValue_ai
AFTER INSERT ON fixed_assets FOR EACH ROW
BEGIN
  UPDATE fixed_assets SET salvageValueCents = CASE WHEN NEW.salvageValue IS NULL THEN NULL ELSE CAST(ROUND(NEW.salvageValue * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER IF NOT EXISTS trg_money_cents_fixed_assets_salvageValue_au
AFTER UPDATE OF salvageValue ON fixed_assets FOR EACH ROW
BEGIN
  UPDATE fixed_assets SET salvageValueCents = CASE WHEN NEW.salvageValue IS NULL THEN NULL ELSE CAST(ROUND(NEW.salvageValue * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;
UPDATE fixed_assets SET salvageValueCents = CAST(ROUND(salvageValue * 100) AS INTEGER) WHERE salvageValue IS NOT NULL;

-- Mirror Triggers for fixed_assets.accumulatedDepreciation
CREATE TRIGGER IF NOT EXISTS trg_money_cents_fixed_assets_accumulatedDepreciation_ai
AFTER INSERT ON fixed_assets FOR EACH ROW
BEGIN
  UPDATE fixed_assets SET accumulatedDepreciationCents = CASE WHEN NEW.accumulatedDepreciation IS NULL THEN NULL ELSE CAST(ROUND(NEW.accumulatedDepreciation * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER IF NOT EXISTS trg_money_cents_fixed_assets_accumulatedDepreciation_au
AFTER UPDATE OF accumulatedDepreciation ON fixed_assets FOR EACH ROW
BEGIN
  UPDATE fixed_assets SET accumulatedDepreciationCents = CASE WHEN NEW.accumulatedDepreciation IS NULL THEN NULL ELSE CAST(ROUND(NEW.accumulatedDepreciation * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;
UPDATE fixed_assets SET accumulatedDepreciationCents = CAST(ROUND(accumulatedDepreciation * 100) AS INTEGER) WHERE accumulatedDepreciation IS NOT NULL;
