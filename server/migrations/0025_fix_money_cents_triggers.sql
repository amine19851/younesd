-- 0025_fix_money_cents_triggers.sql
-- Fix triggers to avoid unconditionally overwriting *Cents columns when exact *Cents is provided.
PRAGMA user_version = 25;

DROP TRIGGER IF EXISTS "trg_money_cents_customers_creditBalance_ai";
CREATE TRIGGER "trg_money_cents_customers_creditBalance_ai"
      AFTER INSERT ON "customers"
      FOR EACH ROW
      WHEN NEW."creditBalanceCents" IS NULL
      BEGIN
        UPDATE "customers"
        SET "creditBalanceCents" =
          CASE
            WHEN NEW."creditBalance" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."creditBalance" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_customers_creditBalance_au";
CREATE TRIGGER "trg_money_cents_customers_creditBalance_au"
      AFTER UPDATE OF "creditBalance" ON "customers"
      FOR EACH ROW
      WHEN NEW."creditBalance" IS NOT OLD."creditBalance" AND NEW."creditBalanceCents" IS OLD."creditBalanceCents"
      BEGIN
        UPDATE "customers"
        SET "creditBalanceCents" =
          CASE
            WHEN NEW."creditBalance" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."creditBalance" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_customers_creditLimit_ai";
CREATE TRIGGER "trg_money_cents_customers_creditLimit_ai"
      AFTER INSERT ON "customers"
      FOR EACH ROW
      WHEN NEW."creditLimitCents" IS NULL
      BEGIN
        UPDATE "customers"
        SET "creditLimitCents" =
          CASE
            WHEN NEW."creditLimit" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."creditLimit" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_customers_creditLimit_au";
CREATE TRIGGER "trg_money_cents_customers_creditLimit_au"
      AFTER UPDATE OF "creditLimit" ON "customers"
      FOR EACH ROW
      WHEN NEW."creditLimit" IS NOT OLD."creditLimit" AND NEW."creditLimitCents" IS OLD."creditLimitCents"
      BEGIN
        UPDATE "customers"
        SET "creditLimitCents" =
          CASE
            WHEN NEW."creditLimit" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."creditLimit" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_customers_currentDebt_ai";
CREATE TRIGGER "trg_money_cents_customers_currentDebt_ai"
      AFTER INSERT ON "customers"
      FOR EACH ROW
      WHEN NEW."currentDebtCents" IS NULL
      BEGIN
        UPDATE "customers"
        SET "currentDebtCents" =
          CASE
            WHEN NEW."currentDebt" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."currentDebt" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_customers_currentDebt_au";
CREATE TRIGGER "trg_money_cents_customers_currentDebt_au"
      AFTER UPDATE OF "currentDebt" ON "customers"
      FOR EACH ROW
      WHEN NEW."currentDebt" IS NOT OLD."currentDebt" AND NEW."currentDebtCents" IS OLD."currentDebtCents"
      BEGIN
        UPDATE "customers"
        SET "currentDebtCents" =
          CASE
            WHEN NEW."currentDebt" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."currentDebt" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_customers_lifetimeValue_ai";
CREATE TRIGGER "trg_money_cents_customers_lifetimeValue_ai"
      AFTER INSERT ON "customers"
      FOR EACH ROW
      WHEN NEW."lifetimeValueCents" IS NULL
      BEGIN
        UPDATE "customers"
        SET "lifetimeValueCents" =
          CASE
            WHEN NEW."lifetimeValue" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."lifetimeValue" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_customers_lifetimeValue_au";
CREATE TRIGGER "trg_money_cents_customers_lifetimeValue_au"
      AFTER UPDATE OF "lifetimeValue" ON "customers"
      FOR EACH ROW
      WHEN NEW."lifetimeValue" IS NOT OLD."lifetimeValue" AND NEW."lifetimeValueCents" IS OLD."lifetimeValueCents"
      BEGIN
        UPDATE "customers"
        SET "lifetimeValueCents" =
          CASE
            WHEN NEW."lifetimeValue" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."lifetimeValue" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_documents_amount_ai";
CREATE TRIGGER "trg_money_cents_documents_amount_ai"
      AFTER INSERT ON "documents"
      FOR EACH ROW
      WHEN NEW."amountCents" IS NULL
      BEGIN
        UPDATE "documents"
        SET "amountCents" =
          CASE
            WHEN NEW."amount" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."amount" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_documents_amount_au";
CREATE TRIGGER "trg_money_cents_documents_amount_au"
      AFTER UPDATE OF "amount" ON "documents"
      FOR EACH ROW
      WHEN NEW."amount" IS NOT OLD."amount" AND NEW."amountCents" IS OLD."amountCents"
      BEGIN
        UPDATE "documents"
        SET "amountCents" =
          CASE
            WHEN NEW."amount" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."amount" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_inventory_adjustments_valueDiff_ai";
CREATE TRIGGER "trg_money_cents_inventory_adjustments_valueDiff_ai"
      AFTER INSERT ON "inventory_adjustments"
      FOR EACH ROW
      WHEN NEW."valueDiffCents" IS NULL
      BEGIN
        UPDATE "inventory_adjustments"
        SET "valueDiffCents" =
          CASE
            WHEN NEW."valueDiff" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."valueDiff" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_inventory_adjustments_valueDiff_au";
CREATE TRIGGER "trg_money_cents_inventory_adjustments_valueDiff_au"
      AFTER UPDATE OF "valueDiff" ON "inventory_adjustments"
      FOR EACH ROW
      WHEN NEW."valueDiff" IS NOT OLD."valueDiff" AND NEW."valueDiffCents" IS OLD."valueDiffCents"
      BEGIN
        UPDATE "inventory_adjustments"
        SET "valueDiffCents" =
          CASE
            WHEN NEW."valueDiff" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."valueDiff" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_ledger_credit_ai";
CREATE TRIGGER "trg_money_cents_ledger_credit_ai"
      AFTER INSERT ON "ledger"
      FOR EACH ROW
      WHEN NEW."creditCents" IS NULL
      BEGIN
        UPDATE "ledger"
        SET "creditCents" =
          CASE
            WHEN NEW."credit" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."credit" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_ledger_credit_au";
CREATE TRIGGER "trg_money_cents_ledger_credit_au"
      AFTER UPDATE OF "credit" ON "ledger"
      FOR EACH ROW
      WHEN NEW."credit" IS NOT OLD."credit" AND NEW."creditCents" IS OLD."creditCents"
      BEGIN
        UPDATE "ledger"
        SET "creditCents" =
          CASE
            WHEN NEW."credit" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."credit" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_ledger_debit_ai";
CREATE TRIGGER "trg_money_cents_ledger_debit_ai"
      AFTER INSERT ON "ledger"
      FOR EACH ROW
      WHEN NEW."debitCents" IS NULL
      BEGIN
        UPDATE "ledger"
        SET "debitCents" =
          CASE
            WHEN NEW."debit" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."debit" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_ledger_debit_au";
CREATE TRIGGER "trg_money_cents_ledger_debit_au"
      AFTER UPDATE OF "debit" ON "ledger"
      FOR EACH ROW
      WHEN NEW."debit" IS NOT OLD."debit" AND NEW."debitCents" IS OLD."debitCents"
      BEGIN
        UPDATE "ledger"
        SET "debitCents" =
          CASE
            WHEN NEW."debit" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."debit" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_products_buyPrice_ai";
CREATE TRIGGER "trg_money_cents_products_buyPrice_ai"
      AFTER INSERT ON "products"
      FOR EACH ROW
      WHEN NEW."buyPriceCents" IS NULL
      BEGIN
        UPDATE "products"
        SET "buyPriceCents" =
          CASE
            WHEN NEW."buyPrice" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."buyPrice" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_products_buyPrice_au";
CREATE TRIGGER "trg_money_cents_products_buyPrice_au"
      AFTER UPDATE OF "buyPrice" ON "products"
      FOR EACH ROW
      WHEN NEW."buyPrice" IS NOT OLD."buyPrice" AND NEW."buyPriceCents" IS OLD."buyPriceCents"
      BEGIN
        UPDATE "products"
        SET "buyPriceCents" =
          CASE
            WHEN NEW."buyPrice" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."buyPrice" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_products_creditPrice_ai";
CREATE TRIGGER "trg_money_cents_products_creditPrice_ai"
      AFTER INSERT ON "products"
      FOR EACH ROW
      WHEN NEW."creditPriceCents" IS NULL
      BEGIN
        UPDATE "products"
        SET "creditPriceCents" =
          CASE
            WHEN NEW."creditPrice" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."creditPrice" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_products_creditPrice_au";
CREATE TRIGGER "trg_money_cents_products_creditPrice_au"
      AFTER UPDATE OF "creditPrice" ON "products"
      FOR EACH ROW
      WHEN NEW."creditPrice" IS NOT OLD."creditPrice" AND NEW."creditPriceCents" IS OLD."creditPriceCents"
      BEGIN
        UPDATE "products"
        SET "creditPriceCents" =
          CASE
            WHEN NEW."creditPrice" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."creditPrice" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_products_sellPrice_ai";
CREATE TRIGGER "trg_money_cents_products_sellPrice_ai"
      AFTER INSERT ON "products"
      FOR EACH ROW
      WHEN NEW."sellPriceCents" IS NULL
      BEGIN
        UPDATE "products"
        SET "sellPriceCents" =
          CASE
            WHEN NEW."sellPrice" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."sellPrice" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_products_sellPrice_au";
CREATE TRIGGER "trg_money_cents_products_sellPrice_au"
      AFTER UPDATE OF "sellPrice" ON "products"
      FOR EACH ROW
      WHEN NEW."sellPrice" IS NOT OLD."sellPrice" AND NEW."sellPriceCents" IS OLD."sellPriceCents"
      BEGIN
        UPDATE "products"
        SET "sellPriceCents" =
          CASE
            WHEN NEW."sellPrice" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."sellPrice" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_products_semiWholesalePrice_ai";
CREATE TRIGGER "trg_money_cents_products_semiWholesalePrice_ai"
      AFTER INSERT ON "products"
      FOR EACH ROW
      WHEN NEW."semiWholesalePriceCents" IS NULL
      BEGIN
        UPDATE "products"
        SET "semiWholesalePriceCents" =
          CASE
            WHEN NEW."semiWholesalePrice" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."semiWholesalePrice" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_products_semiWholesalePrice_au";
CREATE TRIGGER "trg_money_cents_products_semiWholesalePrice_au"
      AFTER UPDATE OF "semiWholesalePrice" ON "products"
      FOR EACH ROW
      WHEN NEW."semiWholesalePrice" IS NOT OLD."semiWholesalePrice" AND NEW."semiWholesalePriceCents" IS OLD."semiWholesalePriceCents"
      BEGIN
        UPDATE "products"
        SET "semiWholesalePriceCents" =
          CASE
            WHEN NEW."semiWholesalePrice" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."semiWholesalePrice" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_products_wholesalePrice_ai";
CREATE TRIGGER "trg_money_cents_products_wholesalePrice_ai"
      AFTER INSERT ON "products"
      FOR EACH ROW
      WHEN NEW."wholesalePriceCents" IS NULL
      BEGIN
        UPDATE "products"
        SET "wholesalePriceCents" =
          CASE
            WHEN NEW."wholesalePrice" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."wholesalePrice" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_products_wholesalePrice_au";
CREATE TRIGGER "trg_money_cents_products_wholesalePrice_au"
      AFTER UPDATE OF "wholesalePrice" ON "products"
      FOR EACH ROW
      WHEN NEW."wholesalePrice" IS NOT OLD."wholesalePrice" AND NEW."wholesalePriceCents" IS OLD."wholesalePriceCents"
      BEGIN
        UPDATE "products"
        SET "wholesalePriceCents" =
          CASE
            WHEN NEW."wholesalePrice" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."wholesalePrice" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_stock_ledger_valuation_rate_ai";
CREATE TRIGGER "trg_money_cents_stock_ledger_valuation_rate_ai"
      AFTER INSERT ON "stock_ledger"
      FOR EACH ROW
      WHEN NEW."valuationRateCents" IS NULL
      BEGIN
        UPDATE "stock_ledger"
        SET "valuationRateCents" =
          CASE
            WHEN NEW."valuation_rate" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."valuation_rate" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_stock_ledger_valuation_rate_au";
CREATE TRIGGER "trg_money_cents_stock_ledger_valuation_rate_au"
      AFTER UPDATE OF "valuation_rate" ON "stock_ledger"
      FOR EACH ROW
      WHEN NEW."valuation_rate" IS NOT OLD."valuation_rate" AND NEW."valuationRateCents" IS OLD."valuationRateCents"
      BEGIN
        UPDATE "stock_ledger"
        SET "valuationRateCents" =
          CASE
            WHEN NEW."valuation_rate" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."valuation_rate" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_transactions_amount_ai";
CREATE TRIGGER "trg_money_cents_transactions_amount_ai"
      AFTER INSERT ON "transactions"
      FOR EACH ROW
      WHEN NEW."amountCents" IS NULL
      BEGIN
        UPDATE "transactions"
        SET "amountCents" =
          CASE
            WHEN NEW."amount" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."amount" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_transactions_amount_au";
CREATE TRIGGER "trg_money_cents_transactions_amount_au"
      AFTER UPDATE OF "amount" ON "transactions"
      FOR EACH ROW
      WHEN NEW."amount" IS NOT OLD."amount" AND NEW."amountCents" IS OLD."amountCents"
      BEGIN
        UPDATE "transactions"
        SET "amountCents" =
          CASE
            WHEN NEW."amount" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."amount" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_transactions_remainingDebt_ai";
CREATE TRIGGER "trg_money_cents_transactions_remainingDebt_ai"
      AFTER INSERT ON "transactions"
      FOR EACH ROW
      WHEN NEW."remainingDebtCents" IS NULL
      BEGIN
        UPDATE "transactions"
        SET "remainingDebtCents" =
          CASE
            WHEN NEW."remainingDebt" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."remainingDebt" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

DROP TRIGGER IF EXISTS "trg_money_cents_transactions_remainingDebt_au";
CREATE TRIGGER "trg_money_cents_transactions_remainingDebt_au"
      AFTER UPDATE OF "remainingDebt" ON "transactions"
      FOR EACH ROW
      WHEN NEW."remainingDebt" IS NOT OLD."remainingDebt" AND NEW."remainingDebtCents" IS OLD."remainingDebtCents"
      BEGIN
        UPDATE "transactions"
        SET "remainingDebtCents" =
          CASE
            WHEN NEW."remainingDebt" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."remainingDebt" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

