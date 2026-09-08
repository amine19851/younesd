-- 0009_migrate_real_to_cents.sql
-- 1. Sync all floating point columns to CENTS safely (DZD 1 = 100 Centimes)

-- CUSTOMERS
UPDATE customers SET creditLimitCents = ROUND(creditLimit * 100) WHERE creditLimitCents IS NULL AND creditLimit IS NOT NULL;
UPDATE customers SET currentDebtCents = ROUND(currentDebt * 100) WHERE currentDebtCents IS NULL AND currentDebt IS NOT NULL;
UPDATE customers SET creditBalanceCents = ROUND(creditBalance * 100) WHERE creditBalanceCents IS NULL AND creditBalance IS NOT NULL;
UPDATE customers SET lifetimeValueCents = ROUND(lifetimeValue * 100) WHERE lifetimeValueCents IS NULL AND lifetimeValue IS NOT NULL;

-- DOCUMENTS
UPDATE documents SET amountCents = ROUND(amount * 100) WHERE amountCents IS NULL AND amount IS NOT NULL;

-- LEDGER
UPDATE ledger SET debitCents = ROUND(debit * 100) WHERE debitCents IS NULL AND debit IS NOT NULL;
UPDATE ledger SET creditCents = ROUND(credit * 100) WHERE creditCents IS NULL AND credit IS NOT NULL;

-- PRODUCTS
UPDATE products SET buyPriceCents = ROUND(buyPrice * 100) WHERE buyPriceCents IS NULL AND buyPrice IS NOT NULL;
UPDATE products SET sellPriceCents = ROUND(sellPrice * 100) WHERE sellPriceCents IS NULL AND sellPrice IS NOT NULL;
UPDATE products SET creditPriceCents = ROUND(creditPrice * 100) WHERE creditPriceCents IS NULL AND creditPrice IS NOT NULL;
UPDATE products SET wholesalePriceCents = ROUND(wholesalePrice * 100) WHERE wholesalePriceCents IS NULL AND wholesalePrice IS NOT NULL;
UPDATE products SET semiWholesalePriceCents = ROUND(semiWholesalePrice * 100) WHERE semiWholesalePriceCents IS NULL AND semiWholesalePrice IS NOT NULL;

-- STOCK_LEDGER
UPDATE stock_ledger SET valuationRateCents = ROUND(valuation_rate * 100) WHERE valuationRateCents IS NULL AND valuation_rate IS NOT NULL;

-- TRANSACTIONS
UPDATE transactions SET amountCents = ROUND(amount * 100) WHERE amountCents IS NULL AND amount IS NOT NULL;
UPDATE transactions SET remainingDebtCents = ROUND(remainingDebt * 100) WHERE remainingDebtCents IS NULL AND remainingDebt IS NOT NULL;

-- We DO NOT DROP the REAL columns yet. 
-- We will drop them in 0010_drop_real_columns.sql AFTER the Node.js backend has been fully refactored to read exclusively from *Cents.
