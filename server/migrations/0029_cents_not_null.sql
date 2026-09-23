CREATE TABLE new_customers (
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
  , "creditLimitCents" INTEGER NOT NULL DEFAULT 0, "currentDebtCents" INTEGER NOT NULL DEFAULT 0, "creditBalanceCents" INTEGER NOT NULL DEFAULT 0, "lifetimeValueCents" INTEGER NOT NULL DEFAULT 0);

INSERT INTO new_customers ("id", "name", "phone", "category", "creditLimit", "currentDebt", "creditBalance", "loyaltyPoints", "lifetimeValue", "blacklist", "address", "note", "creditLimitCents", "currentDebtCents", "creditBalanceCents", "lifetimeValueCents") SELECT "id", "name", "phone", "category", "creditLimit", "currentDebt", "creditBalance", "loyaltyPoints", "lifetimeValue", "blacklist", "address", "note", COALESCE("creditLimitCents", 0), COALESCE("currentDebtCents", 0), COALESCE("creditBalanceCents", 0), COALESCE("lifetimeValueCents", 0) FROM customers;
DROP TABLE customers;
ALTER TABLE new_customers RENAME TO customers;

CREATE TABLE new_documents (
    id TEXT PRIMARY KEY,
    type TEXT,
    date TEXT,
    amount REAL CHECK (amount IS NULL OR amount = CAST(amount AS INTEGER)),
    status TEXT,
    details TEXT,
    metadata TEXT DEFAULT '{}'
  , "amountCents" INTEGER NOT NULL DEFAULT 0, cancelledAt TEXT, cancelledBy TEXT, cancelReason TEXT, cancelIdempotencyKey TEXT, idempotencyKey TEXT, cashier_user_id INTEGER REFERENCES users(id), branch_id INTEGER DEFAULT 1);

INSERT INTO new_documents ("id", "type", "date", "amount", "status", "details", "metadata", "amountCents", "cancelledAt", "cancelledBy", "cancelReason", "cancelIdempotencyKey", "idempotencyKey", "cashier_user_id", "branch_id") SELECT "id", "type", "date", "amount", "status", "details", "metadata", COALESCE("amountCents", 0), "cancelledAt", "cancelledBy", "cancelReason", "cancelIdempotencyKey", "idempotencyKey", "cashier_user_id", "branch_id" FROM documents;
DROP TABLE documents;
ALTER TABLE new_documents RENAME TO documents;

CREATE TABLE new_expense_templates (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    amount INTEGER NOT NULL,
    category TEXT,
    frequency TEXT,
    isFixed INTEGER DEFAULT 0
  , "amountCents" INTEGER NOT NULL DEFAULT 0);

INSERT INTO new_expense_templates ("id", "name", "amount", "category", "frequency", "isFixed", "amountCents") SELECT "id", "name", "amount", "category", "frequency", "isFixed", COALESCE("amountCents", 0) FROM expense_templates;
DROP TABLE expense_templates;
ALTER TABLE new_expense_templates RENAME TO expense_templates;

CREATE TABLE new_expenses (
    id TEXT PRIMARY KEY,
    amount INTEGER NOT NULL,
    date TEXT,
    notes TEXT,
    category TEXT,
    reference TEXT
  , "amountCents" INTEGER NOT NULL DEFAULT 0);

INSERT INTO new_expenses ("id", "amount", "date", "notes", "category", "reference", "amountCents") SELECT "id", "amount", "date", "notes", "category", "reference", COALESCE("amountCents", 0) FROM expenses;
DROP TABLE expenses;
ALTER TABLE new_expenses RENAME TO expenses;

CREATE TABLE new_fixed_assets (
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
  , "purchaseValueCents" INTEGER NOT NULL DEFAULT 0, "salvageValueCents" INTEGER NOT NULL DEFAULT 0, "accumulatedDepreciationCents" INTEGER NOT NULL DEFAULT 0);

INSERT INTO new_fixed_assets ("id", "name", "category", "purchaseDate", "purchaseValue", "salvageValue", "usefulLifeMonths", "accumulatedDepreciation", "lastDepreciationDate", "status", "purchaseValueCents", "salvageValueCents", "accumulatedDepreciationCents") SELECT "id", "name", "category", "purchaseDate", "purchaseValue", "salvageValue", "usefulLifeMonths", "accumulatedDepreciation", "lastDepreciationDate", "status", COALESCE("purchaseValueCents", 0), COALESCE("salvageValueCents", 0), COALESCE("accumulatedDepreciationCents", 0) FROM fixed_assets;
DROP TABLE fixed_assets;
ALTER TABLE new_fixed_assets RENAME TO fixed_assets;

CREATE TABLE new_inventory_adjustments (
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
  , sessionId TEXT, "valueDiffCents" INTEGER NOT NULL DEFAULT 0);

INSERT INTO new_inventory_adjustments ("id", "productId", "oldShop", "oldWarehouse", "countedShop", "countedWarehouse", "diffShop", "diffWarehouse", "valueDiff", "reason", "created_by", "idempotencyKey", "created_at", "sessionId", "valueDiffCents") SELECT "id", "productId", "oldShop", "oldWarehouse", "countedShop", "countedWarehouse", "diffShop", "diffWarehouse", "valueDiff", "reason", "created_by", "idempotencyKey", "created_at", "sessionId", COALESCE("valueDiffCents", 0) FROM inventory_adjustments;
DROP TABLE inventory_adjustments;
ALTER TABLE new_inventory_adjustments RENAME TO inventory_adjustments;

CREATE TABLE new_ledger (
    id TEXT PRIMARY KEY,
    date TEXT,
    account TEXT,
    debit REAL DEFAULT 0 CHECK (debit IS NULL OR debit = CAST(debit AS INTEGER)),
    credit REAL DEFAULT 0 CHECK (credit IS NULL OR credit = CAST(credit AS INTEGER)),
    description TEXT,
    documentRef TEXT
  , "debitCents" INTEGER NOT NULL DEFAULT 0, "creditCents" INTEGER NOT NULL DEFAULT 0);

INSERT INTO new_ledger ("id", "date", "account", "debit", "credit", "description", "documentRef", "debitCents", "creditCents") SELECT "id", "date", "account", "debit", "credit", "description", "documentRef", COALESCE("debitCents", 0), COALESCE("creditCents", 0) FROM ledger;
DROP TABLE ledger;
ALTER TABLE new_ledger RENAME TO ledger;

CREATE TABLE new_loan_payments (
    id TEXT PRIMARY KEY,
    loan_id TEXT NOT NULL,
    date TEXT,
    amount INTEGER NOT NULL,
    notes TEXT
  , "amountCents" INTEGER NOT NULL DEFAULT 0);

INSERT INTO new_loan_payments ("id", "loan_id", "date", "amount", "notes", "amountCents") SELECT "id", "loan_id", "date", "amount", "notes", COALESCE("amountCents", 0) FROM loan_payments;
DROP TABLE loan_payments;
ALTER TABLE new_loan_payments RENAME TO loan_payments;

CREATE TABLE new_loans (
    id TEXT PRIMARY KEY,
    employeeName TEXT NOT NULL,
    issueDate TEXT,
    totalAmount INTEGER NOT NULL,
    paidAmount INTEGER DEFAULT 0,
    status TEXT,
    notes TEXT
  , "totalAmountCents" INTEGER NOT NULL DEFAULT 0, "paidAmountCents" INTEGER NOT NULL DEFAULT 0);

INSERT INTO new_loans ("id", "employeeName", "issueDate", "totalAmount", "paidAmount", "status", "notes", "totalAmountCents", "paidAmountCents") SELECT "id", "employeeName", "issueDate", "totalAmount", "paidAmount", "status", "notes", COALESCE("totalAmountCents", 0), COALESCE("paidAmountCents", 0) FROM loans;
DROP TABLE loans;
ALTER TABLE new_loans RENAME TO loans;

CREATE TABLE new_products (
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
  , updated_at TEXT, idempotencyKey TEXT, "buyPriceCents" INTEGER NOT NULL DEFAULT 0, "sellPriceCents" INTEGER NOT NULL DEFAULT 0, "creditPriceCents" INTEGER NOT NULL DEFAULT 0, "wholesalePriceCents" INTEGER NOT NULL DEFAULT 0, "semiWholesalePriceCents" INTEGER NOT NULL DEFAULT 0, branch_id INTEGER DEFAULT 1);

INSERT INTO new_products ("id", "barcode", "wholesaleBarcode", "name", "category", "unitType", "unitsPerPack", "buyPrice", "sellPrice", "creditPrice", "wholesalePrice", "semiWholesalePrice", "shopStock", "warehouseStock", "minStock", "expiryBatches", "salesHistory", "metadata", "status", "imageUrl", "updated_at", "idempotencyKey", "buyPriceCents", "sellPriceCents", "creditPriceCents", "wholesalePriceCents", "semiWholesalePriceCents", "branch_id") SELECT "id", "barcode", "wholesaleBarcode", "name", "category", "unitType", "unitsPerPack", "buyPrice", "sellPrice", "creditPrice", "wholesalePrice", "semiWholesalePrice", "shopStock", "warehouseStock", "minStock", "expiryBatches", "salesHistory", "metadata", "status", "imageUrl", "updated_at", "idempotencyKey", COALESCE("buyPriceCents", 0), COALESCE("sellPriceCents", 0), COALESCE("creditPriceCents", 0), COALESCE("wholesalePriceCents", 0), COALESCE("semiWholesalePriceCents", 0), "branch_id" FROM products;
DROP TABLE products;
ALTER TABLE new_products RENAME TO products;

CREATE TABLE new_stock_ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL,
    location TEXT NOT NULL, -- 'shop' or 'warehouse'
    qty_change REAL NOT NULL,
    valuation_rate REAL NOT NULL,
    posting_date TEXT DEFAULT (datetime('now', 'localtime')),
    voucher_type TEXT NOT NULL, -- (Sales Invoice, Purchase Receipt, Stock Reconciliation, Manual Adjustment)
    voucher_ref TEXT,
    created_by TEXT, "valuationRateCents" INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (product_id) REFERENCES products(id)
  );

INSERT INTO new_stock_ledger ("id", "product_id", "location", "qty_change", "valuation_rate", "posting_date", "voucher_type", "voucher_ref", "created_by", "valuationRateCents") SELECT "id", "product_id", "location", "qty_change", "valuation_rate", "posting_date", "voucher_type", "voucher_ref", "created_by", COALESCE("valuationRateCents", 0) FROM stock_ledger;
DROP TABLE stock_ledger;
ALTER TABLE new_stock_ledger RENAME TO stock_ledger;

CREATE TABLE new_transactions (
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
  , "amountCents" INTEGER NOT NULL DEFAULT 0, "remainingDebtCents" INTEGER NOT NULL DEFAULT 0);

INSERT INTO new_transactions ("id", "date", "customerName", "type", "amount", "remainingDebt", "method", "cashier", "items", "isVoided", "amountCents", "remainingDebtCents") SELECT "id", "date", "customerName", "type", "amount", "remainingDebt", "method", "cashier", "items", "isVoided", COALESCE("amountCents", 0), COALESCE("remainingDebtCents", 0) FROM transactions;
DROP TABLE transactions;
ALTER TABLE new_transactions RENAME TO transactions;

CREATE TABLE new_suppliers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    company TEXT,
    phone TEXT,
    email TEXT,
    address TEXT,
    tax_id TEXT,
    status TEXT DEFAULT 'active',
    "balanceCents" INTEGER NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
, category TEXT DEFAULT 'مواد غذائية عامة', "creditLimitCents" INTEGER NOT NULL DEFAULT 50000000, communicationMethod TEXT DEFAULT 'هاتف', driverName TEXT, paymentTerms TEXT, internalNotes TEXT, isArchived INTEGER DEFAULT 0);

INSERT INTO new_suppliers ("id", "name", "company", "phone", "email", "address", "tax_id", "status", "balanceCents", "created_at", "updated_at", "category", "creditLimitCents", "communicationMethod", "driverName", "paymentTerms", "internalNotes", "isArchived") SELECT "id", "name", "company", "phone", "email", "address", "tax_id", "status", COALESCE("balanceCents", 0), "created_at", "updated_at", "category", COALESCE("creditLimitCents", 50000000), "communicationMethod", "driverName", "paymentTerms", "internalNotes", "isArchived" FROM suppliers;
DROP TABLE suppliers;
ALTER TABLE new_suppliers RENAME TO suppliers;

CREATE TABLE new_purchase_orders (
    id TEXT PRIMARY KEY,
    supplierId TEXT NOT NULL,
    date TEXT NOT NULL,
    status TEXT DEFAULT 'pending',
    "totalAmountCents" INTEGER NOT NULL DEFAULT 0,
    expectedDelivery TEXT,
    notes TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY(supplierId) REFERENCES suppliers(id)
);

INSERT INTO new_purchase_orders ("id", "supplierId", "date", "status", "totalAmountCents", "expectedDelivery", "notes", "created_at", "updated_at") SELECT "id", "supplierId", "date", "status", COALESCE("totalAmountCents", 0), "expectedDelivery", "notes", "created_at", "updated_at" FROM purchase_orders;
DROP TABLE purchase_orders;
ALTER TABLE new_purchase_orders RENAME TO purchase_orders;

CREATE TABLE new_supplier_invoices (
    id TEXT PRIMARY KEY,
    supplierId TEXT NOT NULL,
    purchaseOrderId TEXT,
    date TEXT NOT NULL,
    status TEXT DEFAULT 'unpaid',
    totalAmountCents INTEGER NOT NULL,
    "paidAmountCents" INTEGER NOT NULL DEFAULT 0,
    dueAmountCents INTEGER NOT NULL,
    ocr_raw_text TEXT,
    notes TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY(supplierId) REFERENCES suppliers(id),
    FOREIGN KEY(purchaseOrderId) REFERENCES purchase_orders(id)
);

INSERT INTO new_supplier_invoices ("id", "supplierId", "purchaseOrderId", "date", "status", "totalAmountCents", "paidAmountCents", "dueAmountCents", "ocr_raw_text", "notes", "created_at", "updated_at") SELECT "id", "supplierId", "purchaseOrderId", "date", "status", COALESCE("totalAmountCents", 0), COALESCE("paidAmountCents", 0), COALESCE("dueAmountCents", 0), "ocr_raw_text", "notes", "created_at", "updated_at" FROM supplier_invoices;
DROP TABLE supplier_invoices;
ALTER TABLE new_supplier_invoices RENAME TO supplier_invoices;

CREATE TABLE new_supplier_invoice_items (
  id TEXT PRIMARY KEY,
  invoiceId TEXT NOT NULL,
  productId INTEGER,           -- INTEGER based on PRAGMA table_info(products)
  productName TEXT NOT NULL, 
  quantity REAL NOT NULL,
  unitPriceCents INTEGER NOT NULL,
  "discountCents" INTEGER NOT NULL DEFAULT 0,
  lineTotalCents INTEGER NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY(invoiceId) REFERENCES supplier_invoices(id)
);

INSERT INTO new_supplier_invoice_items ("id", "invoiceId", "productId", "productName", "quantity", "unitPriceCents", "discountCents", "lineTotalCents", "created_at") SELECT "id", "invoiceId", "productId", "productName", "quantity", COALESCE("unitPriceCents", 0), COALESCE("discountCents", 0), COALESCE("lineTotalCents", 0), "created_at" FROM supplier_invoice_items;
DROP TABLE supplier_invoice_items;
ALTER TABLE new_supplier_invoice_items RENAME TO supplier_invoice_items;


-- Recreating Triggers and Indexes --
CREATE INDEX idx_customers_phone ON customers(phone);

CREATE INDEX idx_customers_name ON customers(name);

CREATE TRIGGER "trg_money_cents_customers_creditBalance_ai"
      AFTER INSERT ON "customers"
      FOR EACH ROW
      WHEN (NEW."creditBalanceCents" IS NULL OR NEW."creditBalanceCents" = 0) AND NEW."creditBalance" IS NOT NULL AND NEW."creditBalance" != 0
      BEGIN
        UPDATE "customers"
        SET "creditBalanceCents" =
          CASE
            WHEN NEW."creditBalance" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."creditBalance" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER "trg_money_cents_customers_creditBalance_au"
      AFTER UPDATE OF "creditBalance" ON "customers"
      FOR EACH ROW
      WHEN NEW."creditBalance" IS NOT OLD."creditBalance" AND NEW."creditBalanceCents" IS OLD."creditBalanceCents"
      BEGIN
        UPDATE "customers"
        SET "creditBalanceCents" =
          CASE
            WHEN NEW."creditBalance" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."creditBalance" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER "trg_money_cents_customers_creditLimit_ai"
      AFTER INSERT ON "customers"
      FOR EACH ROW
      WHEN (NEW."creditLimitCents" IS NULL OR NEW."creditLimitCents" = 0) AND NEW."creditLimit" IS NOT NULL AND NEW."creditLimit" != 0
      BEGIN
        UPDATE "customers"
        SET "creditLimitCents" =
          CASE
            WHEN NEW."creditLimit" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."creditLimit" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER "trg_money_cents_customers_creditLimit_au"
      AFTER UPDATE OF "creditLimit" ON "customers"
      FOR EACH ROW
      WHEN NEW."creditLimit" IS NOT OLD."creditLimit" AND NEW."creditLimitCents" IS OLD."creditLimitCents"
      BEGIN
        UPDATE "customers"
        SET "creditLimitCents" =
          CASE
            WHEN NEW."creditLimit" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."creditLimit" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER "trg_money_cents_customers_currentDebt_ai"
      AFTER INSERT ON "customers"
      FOR EACH ROW
      WHEN (NEW."currentDebtCents" IS NULL OR NEW."currentDebtCents" = 0) AND NEW."currentDebt" IS NOT NULL AND NEW."currentDebt" != 0
      BEGIN
        UPDATE "customers"
        SET "currentDebtCents" =
          CASE
            WHEN NEW."currentDebt" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."currentDebt" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER "trg_money_cents_customers_currentDebt_au"
      AFTER UPDATE OF "currentDebt" ON "customers"
      FOR EACH ROW
      WHEN NEW."currentDebt" IS NOT OLD."currentDebt" AND NEW."currentDebtCents" IS OLD."currentDebtCents"
      BEGIN
        UPDATE "customers"
        SET "currentDebtCents" =
          CASE
            WHEN NEW."currentDebt" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."currentDebt" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER "trg_money_cents_customers_lifetimeValue_ai"
      AFTER INSERT ON "customers"
      FOR EACH ROW
      WHEN (NEW."lifetimeValueCents" IS NULL OR NEW."lifetimeValueCents" = 0) AND NEW."lifetimeValue" IS NOT NULL AND NEW."lifetimeValue" != 0
      BEGIN
        UPDATE "customers"
        SET "lifetimeValueCents" =
          CASE
            WHEN NEW."lifetimeValue" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."lifetimeValue" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER "trg_money_cents_customers_lifetimeValue_au"
      AFTER UPDATE OF "lifetimeValue" ON "customers"
      FOR EACH ROW
      WHEN NEW."lifetimeValue" IS NOT OLD."lifetimeValue" AND NEW."lifetimeValueCents" IS OLD."lifetimeValueCents"
      BEGIN
        UPDATE "customers"
        SET "lifetimeValueCents" =
          CASE
            WHEN NEW."lifetimeValue" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."lifetimeValue" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE INDEX idx_docs_date ON documents(date);

CREATE INDEX idx_documents_type ON documents(type);

CREATE INDEX idx_documents_status ON documents(status);

CREATE TRIGGER trg_cascade_delete_documents_ledger
AFTER DELETE ON documents
FOR EACH ROW
BEGIN
  DELETE FROM ledger WHERE documentRef = OLD.id;
END;

CREATE INDEX idx_documents_cancelledAt
  ON documents(cancelledAt);

CREATE UNIQUE INDEX idx_documents_cancel_idem
  ON documents(cancelIdempotencyKey)
  WHERE cancelIdempotencyKey IS NOT NULL;

CREATE UNIQUE INDEX idx_documents_idem ON documents(idempotencyKey) WHERE idempotencyKey IS NOT NULL;

CREATE INDEX idx_documents_cashier_user_id ON documents(cashier_user_id);

CREATE UNIQUE INDEX idx_documents_idempotency_key ON documents(idempotencyKey) WHERE idempotencyKey IS NOT NULL;

CREATE TRIGGER "trg_money_cents_documents_amount_ai"
      AFTER INSERT ON "documents"
      FOR EACH ROW
      WHEN (NEW."amountCents" IS NULL OR NEW."amountCents" = 0) AND NEW."amount" IS NOT NULL AND NEW."amount" != 0
      BEGIN
        UPDATE "documents"
        SET "amountCents" =
          CASE
            WHEN NEW."amount" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."amount" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER "trg_money_cents_documents_amount_au"
      AFTER UPDATE OF "amount" ON "documents"
      FOR EACH ROW
      WHEN NEW."amount" IS NOT OLD."amount" AND NEW."amountCents" IS OLD."amountCents"
      BEGIN
        UPDATE "documents"
        SET "amountCents" =
          CASE
            WHEN NEW."amount" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."amount" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER trg_money_cents_expense_templates_amount_ai
AFTER INSERT ON expense_templates FOR EACH ROW
BEGIN
  UPDATE expense_templates SET amountCents = CASE WHEN NEW.amount IS NULL THEN 0 ELSE CAST(ROUND(NEW.amount * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER trg_money_cents_expense_templates_amount_au
AFTER UPDATE OF amount ON expense_templates FOR EACH ROW
BEGIN
  UPDATE expense_templates SET amountCents = CASE WHEN NEW.amount IS NULL THEN 0 ELSE CAST(ROUND(NEW.amount * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER trg_money_cents_expenses_amount_ai
AFTER INSERT ON expenses FOR EACH ROW
BEGIN
  UPDATE expenses SET amountCents = CASE WHEN NEW.amount IS NULL THEN 0 ELSE CAST(ROUND(NEW.amount * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER trg_money_cents_expenses_amount_au
AFTER UPDATE OF amount ON expenses FOR EACH ROW
BEGIN
  UPDATE expenses SET amountCents = CASE WHEN NEW.amount IS NULL THEN 0 ELSE CAST(ROUND(NEW.amount * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER trg_money_cents_fixed_assets_purchaseValue_ai
AFTER INSERT ON fixed_assets FOR EACH ROW
BEGIN
  UPDATE fixed_assets SET purchaseValueCents = CASE WHEN NEW.purchaseValue IS NULL THEN 0 ELSE CAST(ROUND(NEW.purchaseValue * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER trg_money_cents_fixed_assets_purchaseValue_au
AFTER UPDATE OF purchaseValue ON fixed_assets FOR EACH ROW
BEGIN
  UPDATE fixed_assets SET purchaseValueCents = CASE WHEN NEW.purchaseValue IS NULL THEN 0 ELSE CAST(ROUND(NEW.purchaseValue * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER trg_money_cents_fixed_assets_salvageValue_ai
AFTER INSERT ON fixed_assets FOR EACH ROW
BEGIN
  UPDATE fixed_assets SET salvageValueCents = CASE WHEN NEW.salvageValue IS NULL THEN 0 ELSE CAST(ROUND(NEW.salvageValue * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER trg_money_cents_fixed_assets_salvageValue_au
AFTER UPDATE OF salvageValue ON fixed_assets FOR EACH ROW
BEGIN
  UPDATE fixed_assets SET salvageValueCents = CASE WHEN NEW.salvageValue IS NULL THEN 0 ELSE CAST(ROUND(NEW.salvageValue * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER trg_money_cents_fixed_assets_accumulatedDepreciation_ai
AFTER INSERT ON fixed_assets FOR EACH ROW
BEGIN
  UPDATE fixed_assets SET accumulatedDepreciationCents = CASE WHEN NEW.accumulatedDepreciation IS NULL THEN 0 ELSE CAST(ROUND(NEW.accumulatedDepreciation * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER trg_money_cents_fixed_assets_accumulatedDepreciation_au
AFTER UPDATE OF accumulatedDepreciation ON fixed_assets FOR EACH ROW
BEGIN
  UPDATE fixed_assets SET accumulatedDepreciationCents = CASE WHEN NEW.accumulatedDepreciation IS NULL THEN 0 ELSE CAST(ROUND(NEW.accumulatedDepreciation * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;

CREATE INDEX idx_adj_created_at ON inventory_adjustments(created_at);

CREATE INDEX idx_adj_session ON inventory_adjustments(sessionId);

CREATE INDEX idx_inventory_adjustments_productId ON inventory_adjustments(productId);

CREATE TRIGGER "trg_money_cents_inventory_adjustments_valueDiff_ai"
      AFTER INSERT ON "inventory_adjustments"
      FOR EACH ROW
      WHEN (NEW."valueDiffCents" IS NULL OR NEW."valueDiffCents" = 0) AND NEW."valueDiff" IS NOT NULL AND NEW."valueDiff" != 0
      BEGIN
        UPDATE "inventory_adjustments"
        SET "valueDiffCents" =
          CASE
            WHEN NEW."valueDiff" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."valueDiff" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER "trg_money_cents_inventory_adjustments_valueDiff_au"
      AFTER UPDATE OF "valueDiff" ON "inventory_adjustments"
      FOR EACH ROW
      WHEN NEW."valueDiff" IS NOT OLD."valueDiff" AND NEW."valueDiffCents" IS OLD."valueDiffCents"
      BEGIN
        UPDATE "inventory_adjustments"
        SET "valueDiffCents" =
          CASE
            WHEN NEW."valueDiff" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."valueDiff" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE INDEX idx_ledger_ref ON ledger(documentRef);

CREATE INDEX idx_ledger_date ON ledger(date);

CREATE TRIGGER "trg_money_cents_ledger_credit_ai"
      AFTER INSERT ON "ledger"
      FOR EACH ROW
      WHEN (NEW."creditCents" IS NULL OR NEW."creditCents" = 0) AND NEW."credit" IS NOT NULL AND NEW."credit" != 0
      BEGIN
        UPDATE "ledger"
        SET "creditCents" =
          CASE
            WHEN NEW."credit" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."credit" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER "trg_money_cents_ledger_credit_au"
      AFTER UPDATE OF "credit" ON "ledger"
      FOR EACH ROW
      WHEN NEW."credit" IS NOT OLD."credit" AND NEW."creditCents" IS OLD."creditCents"
      BEGIN
        UPDATE "ledger"
        SET "creditCents" =
          CASE
            WHEN NEW."credit" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."credit" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER "trg_money_cents_ledger_debit_ai"
      AFTER INSERT ON "ledger"
      FOR EACH ROW
      WHEN (NEW."debitCents" IS NULL OR NEW."debitCents" = 0) AND NEW."debit" IS NOT NULL AND NEW."debit" != 0
      BEGIN
        UPDATE "ledger"
        SET "debitCents" =
          CASE
            WHEN NEW."debit" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."debit" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER "trg_money_cents_ledger_debit_au"
      AFTER UPDATE OF "debit" ON "ledger"
      FOR EACH ROW
      WHEN NEW."debit" IS NOT OLD."debit" AND NEW."debitCents" IS OLD."debitCents"
      BEGIN
        UPDATE "ledger"
        SET "debitCents" =
          CASE
            WHEN NEW."debit" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."debit" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER trg_money_cents_loan_payments_amount_ai
AFTER INSERT ON loan_payments FOR EACH ROW
BEGIN
  UPDATE loan_payments SET amountCents = CASE WHEN NEW.amount IS NULL THEN 0 ELSE CAST(ROUND(NEW.amount * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER trg_money_cents_loan_payments_amount_au
AFTER UPDATE OF amount ON loan_payments FOR EACH ROW
BEGIN
  UPDATE loan_payments SET amountCents = CASE WHEN NEW.amount IS NULL THEN 0 ELSE CAST(ROUND(NEW.amount * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;

CREATE INDEX idx_loan_payments_loan_id ON loan_payments(loan_id);

CREATE TRIGGER trg_money_cents_loans_totalAmount_ai
AFTER INSERT ON loans FOR EACH ROW
BEGIN
  UPDATE loans SET totalAmountCents = CASE WHEN NEW.totalAmount IS NULL THEN 0 ELSE CAST(ROUND(NEW.totalAmount * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER trg_money_cents_loans_totalAmount_au
AFTER UPDATE OF totalAmount ON loans FOR EACH ROW
BEGIN
  UPDATE loans SET totalAmountCents = CASE WHEN NEW.totalAmount IS NULL THEN 0 ELSE CAST(ROUND(NEW.totalAmount * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER trg_money_cents_loans_paidAmount_ai
AFTER INSERT ON loans FOR EACH ROW
BEGIN
  UPDATE loans SET paidAmountCents = CASE WHEN NEW.paidAmount IS NULL THEN 0 ELSE CAST(ROUND(NEW.paidAmount * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER trg_money_cents_loans_paidAmount_au
AFTER UPDATE OF paidAmount ON loans FOR EACH ROW
BEGIN
  UPDATE loans SET paidAmountCents = CASE WHEN NEW.paidAmount IS NULL THEN 0 ELSE CAST(ROUND(NEW.paidAmount * 100) AS INTEGER) END WHERE rowid = NEW.rowid;
END;

CREATE INDEX idx_products_category ON products(category);

CREATE UNIQUE INDEX idx_products_idem ON products(idempotencyKey) WHERE idempotencyKey IS NOT NULL;

CREATE INDEX idx_products_search ON products(barcode, name);

CREATE INDEX idx_products_status ON products(status);

CREATE UNIQUE INDEX idx_products_unique_barcode ON products(barcode) WHERE barcode IS NOT NULL AND barcode != '';

CREATE TRIGGER products_set_updated_at
  AFTER UPDATE ON products FOR EACH ROW
  WHEN NEW.updated_at = OLD.updated_at
  BEGIN
    UPDATE products SET updated_at = datetime('now') WHERE id = NEW.id;
  END;

CREATE TRIGGER products_set_updated_at_insert
  AFTER INSERT ON products FOR EACH ROW
  WHEN NEW.updated_at IS NULL
  BEGIN
    UPDATE products SET updated_at = datetime('now') WHERE id = NEW.id;
  END;

CREATE TRIGGER "trg_money_cents_products_buyPrice_ai"
      AFTER INSERT ON "products"
      FOR EACH ROW
      WHEN (NEW."buyPriceCents" IS NULL OR NEW."buyPriceCents" = 0) AND NEW."buyPrice" IS NOT NULL AND NEW."buyPrice" != 0
      BEGIN
        UPDATE "products"
        SET "buyPriceCents" =
          CASE
            WHEN NEW."buyPrice" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."buyPrice" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER "trg_money_cents_products_buyPrice_au"
      AFTER UPDATE OF "buyPrice" ON "products"
      FOR EACH ROW
      WHEN NEW."buyPrice" IS NOT OLD."buyPrice" AND NEW."buyPriceCents" IS OLD."buyPriceCents"
      BEGIN
        UPDATE "products"
        SET "buyPriceCents" =
          CASE
            WHEN NEW."buyPrice" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."buyPrice" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER "trg_money_cents_products_creditPrice_ai"
      AFTER INSERT ON "products"
      FOR EACH ROW
      WHEN (NEW."creditPriceCents" IS NULL OR NEW."creditPriceCents" = 0) AND NEW."creditPrice" IS NOT NULL AND NEW."creditPrice" != 0
      BEGIN
        UPDATE "products"
        SET "creditPriceCents" =
          CASE
            WHEN NEW."creditPrice" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."creditPrice" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER "trg_money_cents_products_creditPrice_au"
      AFTER UPDATE OF "creditPrice" ON "products"
      FOR EACH ROW
      WHEN NEW."creditPrice" IS NOT OLD."creditPrice" AND NEW."creditPriceCents" IS OLD."creditPriceCents"
      BEGIN
        UPDATE "products"
        SET "creditPriceCents" =
          CASE
            WHEN NEW."creditPrice" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."creditPrice" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER "trg_money_cents_products_sellPrice_ai"
      AFTER INSERT ON "products"
      FOR EACH ROW
      WHEN (NEW."sellPriceCents" IS NULL OR NEW."sellPriceCents" = 0) AND NEW."sellPrice" IS NOT NULL AND NEW."sellPrice" != 0
      BEGIN
        UPDATE "products"
        SET "sellPriceCents" =
          CASE
            WHEN NEW."sellPrice" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."sellPrice" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER "trg_money_cents_products_sellPrice_au"
      AFTER UPDATE OF "sellPrice" ON "products"
      FOR EACH ROW
      WHEN NEW."sellPrice" IS NOT OLD."sellPrice" AND NEW."sellPriceCents" IS OLD."sellPriceCents"
      BEGIN
        UPDATE "products"
        SET "sellPriceCents" =
          CASE
            WHEN NEW."sellPrice" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."sellPrice" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER "trg_money_cents_products_semiWholesalePrice_ai"
      AFTER INSERT ON "products"
      FOR EACH ROW
      WHEN (NEW."semiWholesalePriceCents" IS NULL OR NEW."semiWholesalePriceCents" = 0) AND NEW."semiWholesalePrice" IS NOT NULL AND NEW."semiWholesalePrice" != 0
      BEGIN
        UPDATE "products"
        SET "semiWholesalePriceCents" =
          CASE
            WHEN NEW."semiWholesalePrice" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."semiWholesalePrice" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER "trg_money_cents_products_semiWholesalePrice_au"
      AFTER UPDATE OF "semiWholesalePrice" ON "products"
      FOR EACH ROW
      WHEN NEW."semiWholesalePrice" IS NOT OLD."semiWholesalePrice" AND NEW."semiWholesalePriceCents" IS OLD."semiWholesalePriceCents"
      BEGIN
        UPDATE "products"
        SET "semiWholesalePriceCents" =
          CASE
            WHEN NEW."semiWholesalePrice" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."semiWholesalePrice" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER "trg_money_cents_products_wholesalePrice_ai"
      AFTER INSERT ON "products"
      FOR EACH ROW
      WHEN (NEW."wholesalePriceCents" IS NULL OR NEW."wholesalePriceCents" = 0) AND NEW."wholesalePrice" IS NOT NULL AND NEW."wholesalePrice" != 0
      BEGIN
        UPDATE "products"
        SET "wholesalePriceCents" =
          CASE
            WHEN NEW."wholesalePrice" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."wholesalePrice" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER "trg_money_cents_products_wholesalePrice_au"
      AFTER UPDATE OF "wholesalePrice" ON "products"
      FOR EACH ROW
      WHEN NEW."wholesalePrice" IS NOT OLD."wholesalePrice" AND NEW."wholesalePriceCents" IS OLD."wholesalePriceCents"
      BEGIN
        UPDATE "products"
        SET "wholesalePriceCents" =
          CASE
            WHEN NEW."wholesalePrice" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."wholesalePrice" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE INDEX idx_stock_ledger_date ON stock_ledger(posting_date);

CREATE INDEX idx_stock_ledger_prod ON stock_ledger(product_id);

CREATE TRIGGER "trg_money_cents_stock_ledger_valuation_rate_ai"
      AFTER INSERT ON "stock_ledger"
      FOR EACH ROW
      WHEN (NEW."valuationRateCents" IS NULL OR NEW."valuationRateCents" = 0) AND NEW."valuation_rate" IS NOT NULL AND NEW."valuation_rate" != 0
      BEGIN
        UPDATE "stock_ledger"
        SET "valuationRateCents" =
          CASE
            WHEN NEW."valuation_rate" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."valuation_rate" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER "trg_money_cents_stock_ledger_valuation_rate_au"
      AFTER UPDATE OF "valuation_rate" ON "stock_ledger"
      FOR EACH ROW
      WHEN NEW."valuation_rate" IS NOT OLD."valuation_rate" AND NEW."valuationRateCents" IS OLD."valuationRateCents"
      BEGIN
        UPDATE "stock_ledger"
        SET "valuationRateCents" =
          CASE
            WHEN NEW."valuation_rate" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."valuation_rate" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE INDEX idx_transactions_date ON transactions(date);

CREATE INDEX idx_transactions_customer ON transactions(customerName);

CREATE TRIGGER "trg_money_cents_transactions_amount_ai"
      AFTER INSERT ON "transactions"
      FOR EACH ROW
      WHEN (NEW."amountCents" IS NULL OR NEW."amountCents" = 0) AND NEW."amount" IS NOT NULL AND NEW."amount" != 0
      BEGIN
        UPDATE "transactions"
        SET "amountCents" =
          CASE
            WHEN NEW."amount" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."amount" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER "trg_money_cents_transactions_amount_au"
      AFTER UPDATE OF "amount" ON "transactions"
      FOR EACH ROW
      WHEN NEW."amount" IS NOT OLD."amount" AND NEW."amountCents" IS OLD."amountCents"
      BEGIN
        UPDATE "transactions"
        SET "amountCents" =
          CASE
            WHEN NEW."amount" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."amount" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER "trg_money_cents_transactions_remainingDebt_ai"
      AFTER INSERT ON "transactions"
      FOR EACH ROW
      WHEN (NEW."remainingDebtCents" IS NULL OR NEW."remainingDebtCents" = 0) AND NEW."remainingDebt" IS NOT NULL AND NEW."remainingDebt" != 0
      BEGIN
        UPDATE "transactions"
        SET "remainingDebtCents" =
          CASE
            WHEN NEW."remainingDebt" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."remainingDebt" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER "trg_money_cents_transactions_remainingDebt_au"
      AFTER UPDATE OF "remainingDebt" ON "transactions"
      FOR EACH ROW
      WHEN NEW."remainingDebt" IS NOT OLD."remainingDebt" AND NEW."remainingDebtCents" IS OLD."remainingDebtCents"
      BEGIN
        UPDATE "transactions"
        SET "remainingDebtCents" =
          CASE
            WHEN NEW."remainingDebt" IS NULL THEN 0
            ELSE CAST(ROUND(NEW."remainingDebt" * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;

CREATE TRIGGER trigger_update_suppliers_time 
AFTER UPDATE ON suppliers 
BEGIN 
  UPDATE suppliers SET updated_at = datetime('now') WHERE id = NEW.id; 
END;

CREATE TRIGGER trigger_update_purchase_orders_time 
AFTER UPDATE ON purchase_orders 
BEGIN 
  UPDATE purchase_orders SET updated_at = datetime('now') WHERE id = NEW.id; 
END;

CREATE INDEX idx_purchase_orders_supplierId ON purchase_orders(supplierId);

CREATE TRIGGER trigger_update_supplier_invoices_time 
AFTER UPDATE ON supplier_invoices 
BEGIN 
  UPDATE supplier_invoices SET updated_at = datetime('now') WHERE id = NEW.id; 
END;

CREATE INDEX idx_supplier_invoices_supplierId ON supplier_invoices(supplierId);

CREATE INDEX idx_supplier_invoices_purchaseOrderId ON supplier_invoices(purchaseOrderId);

CREATE INDEX idx_supplier_invoice_items_invoice ON supplier_invoice_items(invoiceId);

CREATE INDEX idx_supplier_invoice_items_product ON supplier_invoice_items(productId);

