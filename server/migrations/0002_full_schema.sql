CREATE TABLE IF NOT EXISTS app_users (
                                                                                                                                                                                                        
                                                                                                                                                                                                        
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'cashier',
    display_name TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT DEFAULT (datetime('now'))
  , must_change_password INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT,
    category TEXT DEFAULT 'عادي',
    creditLimit REAL DEFAULT 10000,
    currentDebt REAL DEFAULT 0,
    creditBalance REAL DEFAULT 0,
    loyaltyPoints INTEGER DEFAULT 0,
    lifetimeValue REAL DEFAULT 0,
    blacklist INTEGER DEFAULT 0,
    address TEXT,
    note TEXT
  , "creditLimitCents" INTEGER, "currentDebtCents" INTEGER, "creditBalanceCents" INTEGER, "lifetimeValueCents" INTEGER);
CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY,
    type TEXT,
    date TEXT,
    amount REAL CHECK (amount IS NULL OR amount = CAST(amount AS INTEGER)),
    status TEXT,
    details TEXT,
    metadata TEXT DEFAULT '{}'
  , "amountCents" INTEGER);
CREATE TABLE IF NOT EXISTS expense_templates (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    amount INTEGER NOT NULL,
    category TEXT,
    frequency TEXT,
    isFixed INTEGER DEFAULT 0
  );
CREATE TABLE IF NOT EXISTS expenses (
    id TEXT PRIMARY KEY,
    amount INTEGER NOT NULL,
    date TEXT,
    notes TEXT,
    category TEXT,
    reference TEXT
  );
CREATE TABLE IF NOT EXISTS fixed_assets (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT,
    purchaseDate TEXT,
    purchaseValue INTEGER NOT NULL,
    salvageValue INTEGER DEFAULT 0,
    usefulLifeMonths INTEGER DEFAULT 60,
    accumulatedDepreciation INTEGER DEFAULT 0,
    lastDepreciationDate TEXT,
    status TEXT
  );
CREATE TABLE IF NOT EXISTS idempotency_keys (
    key TEXT PRIMARY KEY,
    document_id TEXT
  );
CREATE TABLE IF NOT EXISTS inventory_adjustments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    productId INTEGER NOT NULL,
    oldShop INTEGER, oldWarehouse INTEGER,
    countedShop INTEGER, countedWarehouse INTEGER,
    diffShop INTEGER, diffWarehouse INTEGER,
    valueDiff REAL,
    reason TEXT,
    created_by TEXT,
    idempotencyKey TEXT UNIQUE,
    created_at TEXT DEFAULT (datetime('now'))
  , sessionId TEXT, "valueDiffCents" INTEGER);
CREATE TABLE IF NOT EXISTS item_aliases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    supplier_item_name TEXT NOT NULL UNIQUE,
    internal_product_id INTEGER NOT NULL,
    confidence_score INTEGER DEFAULT 100,
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (internal_product_id) REFERENCES products(id)
  );
CREATE TABLE IF NOT EXISTS ledger (
    id TEXT PRIMARY KEY,
    date TEXT,
    account TEXT,
    debit REAL DEFAULT 0 CHECK (debit IS NULL OR debit = CAST(debit AS INTEGER)),
    credit REAL DEFAULT 0 CHECK (credit IS NULL OR credit = CAST(credit AS INTEGER)),
    description TEXT,
    documentRef TEXT
  , "debitCents" INTEGER, "creditCents" INTEGER);
CREATE TABLE IF NOT EXISTS loan_payments (
    id TEXT PRIMARY KEY,
    loan_id TEXT NOT NULL,
    date TEXT,
    amount INTEGER NOT NULL,
    notes TEXT
  );
CREATE TABLE IF NOT EXISTS loans (
    id TEXT PRIMARY KEY,
    employeeName TEXT NOT NULL,
    issueDate TEXT,
    totalAmount INTEGER NOT NULL,
    paidAmount INTEGER DEFAULT 0,
    status TEXT,
    notes TEXT
  );
CREATE TABLE IF NOT EXISTS processed_ops (
    op_id TEXT PRIMARY KEY,
    result_payload TEXT
  );
CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    barcode TEXT,
    wholesaleBarcode TEXT,
    name TEXT NOT NULL,
    category TEXT,
    unitType TEXT,
    unitsPerPack INTEGER,
    buyPrice REAL, sellPrice REAL, creditPrice REAL, wholesalePrice REAL, semiWholesalePrice REAL,
    shopStock INTEGER DEFAULT 0, warehouseStock INTEGER DEFAULT 0, minStock INTEGER DEFAULT 10,
    expiryBatches TEXT DEFAULT '[]', salesHistory TEXT DEFAULT '[]', metadata TEXT DEFAULT '{}',
    status TEXT, imageUrl TEXT
  , updated_at TEXT, idempotencyKey TEXT, "buyPriceCents" INTEGER, "sellPriceCents" INTEGER, "creditPriceCents" INTEGER, "wholesalePriceCents" INTEGER, "semiWholesalePriceCents" INTEGER);
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
CREATE TABLE IF NOT EXISTS stock_ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL,
    location TEXT NOT NULL, -- 'shop' or 'warehouse'
    qty_change REAL NOT NULL,
    valuation_rate REAL NOT NULL,
    posting_date TEXT DEFAULT (datetime('now', 'localtime')),
    voucher_type TEXT NOT NULL, -- (Sales Invoice, Purchase Receipt, Stock Reconciliation, Manual Adjustment)
    voucher_ref TEXT,
    created_by TEXT, "valuationRateCents" INTEGER,
    FOREIGN KEY (product_id) REFERENCES products(id)
  );
CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT,
    customerName TEXT,
    type TEXT,
    amount REAL,
    remainingDebt REAL,
    method TEXT,
    cashier TEXT,
    items TEXT,
    isVoided INTEGER DEFAULT 0
  , "amountCents" INTEGER, "remainingDebtCents" INTEGER);
CREATE INDEX IF NOT EXISTS idx_adj_created_at ON inventory_adjustments(created_at);
CREATE INDEX IF NOT EXISTS idx_adj_session ON inventory_adjustments(sessionId);
CREATE INDEX IF NOT EXISTS idx_docs_date ON documents(date);
CREATE INDEX IF NOT EXISTS idx_item_aliases_name ON item_aliases(supplier_item_name);
CREATE INDEX IF NOT EXISTS idx_ledger_ref ON ledger(documentRef);
CREATE INDEX IF NOT EXISTS idx_products_category ON products(category);
CREATE UNIQUE INDEX IF NOT EXISTS idx_products_idem ON products(idempotencyKey) WHERE idempotencyKey IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_products_search ON products(barcode, name);
CREATE INDEX IF NOT EXISTS idx_products_status ON products(status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_products_unique_barcode ON products(barcode) WHERE barcode IS NOT NULL AND barcode != '';
CREATE INDEX IF NOT EXISTS idx_stock_ledger_date ON stock_ledger(posting_date);
CREATE INDEX IF NOT EXISTS idx_stock_ledger_prod ON stock_ledger(product_id);
CREATE TRIGGER IF NOT EXISTS products_set_updated_at
  AFTER UPDATE ON products FOR EACH ROW
  WHEN NEW.updated_at = OLD.updated_at
  BEGIN
    UPDATE products SET updated_at = datetime('now') WHERE id = NEW.id;
  END;
CREATE TRIGGER IF NOT EXISTS products_set_updated_at_insert
  AFTER INSERT ON products FOR EACH ROW
  WHEN NEW.updated_at IS NULL
  BEGIN
    UPDATE products SET updated_at = datetime('now') WHERE id = NEW.id;
  END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_customers_creditBalance_ai"
      AFTER INSERT ON "customers"
      FOR EACH ROW
      BEGIN
        UPDATE "customers"
        SET "creditBalanceCents" =
          CASE
            WHEN NEW."creditBalance" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."creditBalance" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_customers_creditBalance_au"
      AFTER UPDATE OF "creditBalance" ON "customers"
      FOR EACH ROW
      BEGIN
        UPDATE "customers"
        SET "creditBalanceCents" =
          CASE
            WHEN NEW."creditBalance" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."creditBalance" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_customers_creditLimit_ai"
      AFTER INSERT ON "customers"
      FOR EACH ROW
      BEGIN
        UPDATE "customers"
        SET "creditLimitCents" =
          CASE
            WHEN NEW."creditLimit" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."creditLimit" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_customers_creditLimit_au"
      AFTER UPDATE OF "creditLimit" ON "customers"
      FOR EACH ROW
      BEGIN
        UPDATE "customers"
        SET "creditLimitCents" =
          CASE
            WHEN NEW."creditLimit" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."creditLimit" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_customers_currentDebt_ai"
      AFTER INSERT ON "customers"
      FOR EACH ROW
      BEGIN
        UPDATE "customers"
        SET "currentDebtCents" =
          CASE
            WHEN NEW."currentDebt" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."currentDebt" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_customers_currentDebt_au"
      AFTER UPDATE OF "currentDebt" ON "customers"
      FOR EACH ROW
      BEGIN
        UPDATE "customers"
        SET "currentDebtCents" =
          CASE
            WHEN NEW."currentDebt" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."currentDebt" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_customers_lifetimeValue_ai"
      AFTER INSERT ON "customers"
      FOR EACH ROW
      BEGIN
        UPDATE "customers"
        SET "lifetimeValueCents" =
          CASE
            WHEN NEW."lifetimeValue" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."lifetimeValue" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_customers_lifetimeValue_au"
      AFTER UPDATE OF "lifetimeValue" ON "customers"
      FOR EACH ROW
      BEGIN
        UPDATE "customers"
        SET "lifetimeValueCents" =
          CASE
            WHEN NEW."lifetimeValue" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."lifetimeValue" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_documents_amount_ai"
      AFTER INSERT ON "documents"
      FOR EACH ROW
      BEGIN
        UPDATE "documents"
        SET "amountCents" =
          CASE
            WHEN NEW."amount" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."amount" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_documents_amount_au"
      AFTER UPDATE OF "amount" ON "documents"
      FOR EACH ROW
      BEGIN
        UPDATE "documents"
        SET "amountCents" =
          CASE
            WHEN NEW."amount" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."amount" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_inventory_adjustments_valueDiff_ai"
      AFTER INSERT ON "inventory_adjustments"
      FOR EACH ROW
      BEGIN
        UPDATE "inventory_adjustments"
        SET "valueDiffCents" =
          CASE
            WHEN NEW."valueDiff" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."valueDiff" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_inventory_adjustments_valueDiff_au"
      AFTER UPDATE OF "valueDiff" ON "inventory_adjustments"
      FOR EACH ROW
      BEGIN
        UPDATE "inventory_adjustments"
        SET "valueDiffCents" =
          CASE
            WHEN NEW."valueDiff" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."valueDiff" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_ledger_credit_ai"
      AFTER INSERT ON "ledger"
      FOR EACH ROW
      BEGIN
        UPDATE "ledger"
        SET "creditCents" =
          CASE
            WHEN NEW."credit" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."credit" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_ledger_credit_au"
      AFTER UPDATE OF "credit" ON "ledger"
      FOR EACH ROW
      BEGIN
        UPDATE "ledger"
        SET "creditCents" =
          CASE
            WHEN NEW."credit" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."credit" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_ledger_debit_ai"
      AFTER INSERT ON "ledger"
      FOR EACH ROW
      BEGIN
        UPDATE "ledger"
        SET "debitCents" =
          CASE
            WHEN NEW."debit" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."debit" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_ledger_debit_au"
      AFTER UPDATE OF "debit" ON "ledger"
      FOR EACH ROW
      BEGIN
        UPDATE "ledger"
        SET "debitCents" =
          CASE
            WHEN NEW."debit" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."debit" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_products_buyPrice_ai"
      AFTER INSERT ON "products"
      FOR EACH ROW
      BEGIN
        UPDATE "products"
        SET "buyPriceCents" =
          CASE
            WHEN NEW."buyPrice" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."buyPrice" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_products_buyPrice_au"
      AFTER UPDATE OF "buyPrice" ON "products"
      FOR EACH ROW
      BEGIN
        UPDATE "products"
        SET "buyPriceCents" =
          CASE
            WHEN NEW."buyPrice" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."buyPrice" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_products_creditPrice_ai"
      AFTER INSERT ON "products"
      FOR EACH ROW
      BEGIN
        UPDATE "products"
        SET "creditPriceCents" =
          CASE
            WHEN NEW."creditPrice" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."creditPrice" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_products_creditPrice_au"
      AFTER UPDATE OF "creditPrice" ON "products"
      FOR EACH ROW
      BEGIN
        UPDATE "products"
        SET "creditPriceCents" =
          CASE
            WHEN NEW."creditPrice" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."creditPrice" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_products_sellPrice_ai"
      AFTER INSERT ON "products"
      FOR EACH ROW
      BEGIN
        UPDATE "products"
        SET "sellPriceCents" =
          CASE
            WHEN NEW."sellPrice" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."sellPrice" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_products_sellPrice_au"
      AFTER UPDATE OF "sellPrice" ON "products"
      FOR EACH ROW
      BEGIN
        UPDATE "products"
        SET "sellPriceCents" =
          CASE
            WHEN NEW."sellPrice" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."sellPrice" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_products_semiWholesalePrice_ai"
      AFTER INSERT ON "products"
      FOR EACH ROW
      BEGIN
        UPDATE "products"
        SET "semiWholesalePriceCents" =
          CASE
            WHEN NEW."semiWholesalePrice" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."semiWholesalePrice" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_products_semiWholesalePrice_au"
      AFTER UPDATE OF "semiWholesalePrice" ON "products"
      FOR EACH ROW
      BEGIN
        UPDATE "products"
        SET "semiWholesalePriceCents" =
          CASE
            WHEN NEW."semiWholesalePrice" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."semiWholesalePrice" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_products_wholesalePrice_ai"
      AFTER INSERT ON "products"
      FOR EACH ROW
      BEGIN
        UPDATE "products"
        SET "wholesalePriceCents" =
          CASE
            WHEN NEW."wholesalePrice" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."wholesalePrice" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_products_wholesalePrice_au"
      AFTER UPDATE OF "wholesalePrice" ON "products"
      FOR EACH ROW
      BEGIN
        UPDATE "products"
        SET "wholesalePriceCents" =
          CASE
            WHEN NEW."wholesalePrice" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."wholesalePrice" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_stock_ledger_valuation_rate_ai"
      AFTER INSERT ON "stock_ledger"
      FOR EACH ROW
      BEGIN
        UPDATE "stock_ledger"
        SET "valuationRateCents" =
          CASE
            WHEN NEW."valuation_rate" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."valuation_rate" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_stock_ledger_valuation_rate_au"
      AFTER UPDATE OF "valuation_rate" ON "stock_ledger"
      FOR EACH ROW
      BEGIN
        UPDATE "stock_ledger"
        SET "valuationRateCents" =
          CASE
            WHEN NEW."valuation_rate" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."valuation_rate" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_transactions_amount_ai"
      AFTER INSERT ON "transactions"
      FOR EACH ROW
      BEGIN
        UPDATE "transactions"
        SET "amountCents" =
          CASE
            WHEN NEW."amount" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."amount" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_transactions_amount_au"
      AFTER UPDATE OF "amount" ON "transactions"
      FOR EACH ROW
      BEGIN
        UPDATE "transactions"
        SET "amountCents" =
          CASE
            WHEN NEW."amount" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."amount" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_transactions_remainingDebt_ai"
      AFTER INSERT ON "transactions"
      FOR EACH ROW
      BEGIN
        UPDATE "transactions"
        SET "remainingDebtCents" =
          CASE
            WHEN NEW."remainingDebt" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."remainingDebt" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
CREATE TRIGGER IF NOT EXISTS "trg_money_cents_transactions_remainingDebt_au"
      AFTER UPDATE OF "remainingDebt" ON "transactions"
      FOR EACH ROW
      BEGIN
        UPDATE "transactions"
        SET "remainingDebtCents" =
          CASE
            WHEN NEW."remainingDebt" IS NULL THEN NULL
            ELSE CAST(ROUND(NEW."remainingDebt" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
