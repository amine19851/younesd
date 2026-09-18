# Database & Migrations

<!-- vector-sync: commit=7a21798 | date=2026-09-17T17:03:00.865Z | branch=feat/pro-cart-panel-v2 -->

## File: server/db.js

```javascript
// ==========================================
// قاعدة البيانات - محرك SQLite (db.js)
// ==========================================
const Database = require('libsql');
const path = require('path');

const dbUrl = process.env.TURSO_DATABASE_URL;
const authToken = process.env.TURSO_AUTH_TOKEN;

let db;
if (dbUrl && authToken) {
  console.log('[DB] Connecting to remote Turso database...');
  db = new Database(dbUrl, { authToken });
} else {
  const dbDir = process.env.DATABASE_DIR || __dirname;
  require('fs').mkdirSync(dbDir, { recursive: true });
  db = new Database(path.join(dbDir, 'database.sqlite'));
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
}

const { runMigrations } = require('./migrate');
// H2-U2: versioned migrations; full schema freeze deferred to W3-A0
runMigrations(db);

// integrity check on boot; if it fails, do NOT keep writing to a corrupt file
const integrity = db.pragma('integrity_check', { simple: true });
const isOk = integrity === 'ok' || (integrity && integrity.integrity_check === 'ok');
if (!isOk) {
  console.error('[DB] integrity_check FAILED:', integrity);
  console.error('[DB] Restore from the latest backup before continuing.');
  // Auto-restore could go here; for now, fail fast
  process.exit(1);
}

const bcrypt = require('bcryptjs');
const hash = pw => bcrypt.hashSync(pw, 10);

// 1) Removed legacy must_change_password migration

// 2) Seed Initial Admin
function seedInitialAdmin() {
  try {
    const { c } = db.prepare(`SELECT COUNT(*) AS c FROM app_users`).get();
    if (c > 0) return; // never overwrite existing users

    const initialPw = process.env.ADMIN_INITIAL_PASSWORD || 'admin123'; // ~12 chars, URL-safe
    const pwHash = hash(initialPw);

    const mustChange = process.env.E2E_TEST === '1' ? 0 : 1;
    db.prepare(
      `
        INSERT INTO app_users (username, password_hash, role, display_name, must_change_password)
        VALUES (?, ?, 'admin', 'Admin', ?)
      `
    ).run('admin', pwHash, mustChange);

    if (!process.env.ADMIN_INITIAL_PASSWORD && process.env.NODE_ENV !== 'test') {
      console.log('\n===== INITIAL ADMIN (shown ONCE) =====');
      console.log('  username: admin');
      console.log('  password: ' + initialPw);
      console.log('  You MUST change this on first login.');
      console.log('======================================\n');
    }
  } catch (e) {
    console.error('[db] seed admin failed:', e.message);
  }
}

seedInitialAdmin();

// Helper to record stock ledger entry
function recordStockLedgerEntry(
  productId,
  location,
  qtyChange,
  valuationRate,
  voucherType,
  voucherRef,
  createdBy
) {
  try {
    const stmt = db.prepare(`
      INSERT INTO stock_ledger (product_id, location, qty_change, valuation_rate, voucher_type, voucher_ref, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      productId,
      location,
      qtyChange,
      valuationRate,
      voucherType,
      voucherRef || null,
      createdBy || null
    );
  } catch (err) {
    console.error('Error logging stock ledger entry:', err);
  }
}

// 3) Removed legacy customers, products, and inventory_adjustments schema migrations

// 4) Removed legacy money cents schema migrations (now handled in 0002_full_schema.sql)

console.log('✅ Database Engine Ready.');

module.exports = {
  db,
  recordStockLedgerEntry,
};

```

## File: server/migrate.js

```javascript
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function runMigrations(db, opts = {}) {
  const migrationsDir = opts.migrationsDir || path.join(__dirname, 'migrations');

  // 1. Ensure table exists
  db.exec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      sha256 TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  if (!fs.existsSync(migrationsDir)) return;

  // 2. Read *.sql files from migrationsDir, sort lexicographically
  const files = fs
    .readdirSync(migrationsDir)
    .filter(f => f.endsWith('.sql'))
    .sort();

  let maxAppliedVersion = 0;

  for (const file of files) {
    const filePath = path.join(migrationsDir, file);
    let content = fs.readFileSync(filePath, 'utf8');
    if (content.charCodeAt(0) === 0xfeff) {
      content = content.slice(1);
    }
    const sha = crypto.createHash('sha256').update(content).digest('hex');

    const prefixMatch = file.match(/^(\d+)_/);
    if (!prefixMatch) continue;
    const version = parseInt(prefixMatch[1], 10);

    const row = db.prepare('SELECT sha256 FROM _migrations WHERE name = ?').get(file);
    if (row) {
      if (row.sha256 !== sha) {
        const err = new Error(
          `MIGRATION_TAMPERED: Migration ${file} has been modified since it was applied.`
        );
        err.code = 'MIGRATION_TAMPERED';
        throw err;
      }
      maxAppliedVersion = Math.max(maxAppliedVersion, version);
      continue; // skip if already applied
    }

    // Apply migration
    db.exec('BEGIN;');
    try {
      db.exec(content);
      db.prepare('INSERT INTO _migrations (name, sha256) VALUES (?, ?)').run(file, sha);
      if (!opts.isRemote && !process.env.TURSO_DATABASE_URL) {
        db.pragma(`user_version = ${version}`);
      }
      db.exec('COMMIT;');
      maxAppliedVersion = Math.max(maxAppliedVersion, version);
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  // 4. Verification
  if (!opts.isRemote && !process.env.TURSO_DATABASE_URL) {
    let dbVersionRes = db.pragma('user_version', { simple: true });
    let dbVersion = dbVersionRes?.user_version ?? dbVersionRes;

    if (dbVersion !== maxAppliedVersion) {
      db.pragma(`user_version = ${maxAppliedVersion}`);
      let checkVersionRes = db.pragma('user_version', { simple: true });
      let checkVersion = checkVersionRes?.user_version ?? checkVersionRes;
      if (checkVersion !== maxAppliedVersion) {
        throw new Error(
          `Migration verification failed: user_version ${checkVersion} does not match max applied ${maxAppliedVersion}`
        );
      }
    }
  }
}

module.exports = { runMigrations };

```

## File: server/migrations/0001_baseline.sql

```sql
-- H2-U2 baseline marker. Full schema freeze is W3-A0.
CREATE TABLE IF NOT EXISTS _schema_baseline_marker (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  note TEXT NOT NULL
);
INSERT OR IGNORE INTO _schema_baseline_marker (id, note)
VALUES (1, 'h2-u2-0001');

```

## File: server/migrations/0002_full_schema.sql

```sql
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

```

## File: server/migrations/0003_money_cents_extensions.sql

```sql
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

```

## File: server/migrations/0004_suppliers_purchases.sql

```sql
-- 0004_suppliers_purchases.sql
-- Table definitions for Suppliers, Purchase Orders, and Supplier Invoices
-- This migration brings backend persistence for Phase 3 (ERP features)

CREATE TABLE IF NOT EXISTS suppliers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    company TEXT,
    phone TEXT,
    email TEXT,
    address TEXT,
    tax_id TEXT,
    status TEXT DEFAULT 'active',
    balanceCents INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS purchase_orders (
    id TEXT PRIMARY KEY,
    supplierId TEXT NOT NULL,
    date TEXT NOT NULL,
    status TEXT DEFAULT 'pending',
    totalAmountCents INTEGER DEFAULT 0,
    expectedDelivery TEXT,
    notes TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY(supplierId) REFERENCES suppliers(id)
);

CREATE TABLE IF NOT EXISTS supplier_invoices (
    id TEXT PRIMARY KEY,
    supplierId TEXT NOT NULL,
    purchaseOrderId TEXT,
    date TEXT NOT NULL,
    status TEXT DEFAULT 'unpaid',
    totalAmountCents INTEGER NOT NULL,
    paidAmountCents INTEGER DEFAULT 0,
    dueAmountCents INTEGER NOT NULL,
    ocr_raw_text TEXT,
    notes TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY(supplierId) REFERENCES suppliers(id),
    FOREIGN KEY(purchaseOrderId) REFERENCES purchase_orders(id)
);

-- Triggers for auto-updating updated_at
CREATE TRIGGER IF NOT EXISTS trigger_update_suppliers_time 
AFTER UPDATE ON suppliers 
BEGIN 
  UPDATE suppliers SET updated_at = datetime('now') WHERE id = NEW.id; 
END;

CREATE TRIGGER IF NOT EXISTS trigger_update_purchase_orders_time 
AFTER UPDATE ON purchase_orders 
BEGIN 
  UPDATE purchase_orders SET updated_at = datetime('now') WHERE id = NEW.id; 
END;

CREATE TRIGGER IF NOT EXISTS trigger_update_supplier_invoices_time 
AFTER UPDATE ON supplier_invoices 
BEGIN 
  UPDATE supplier_invoices SET updated_at = datetime('now') WHERE id = NEW.id; 
END;

```

## File: server/migrations/0005_database_integrity.sql

```sql
-- 0005_database_integrity.sql
-- Description: Adds missing indices for performance and simulates ON DELETE CASCADE for referential integrity.

-- 1. Performance Indexes for high-volume tables
CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(date);
CREATE INDEX IF NOT EXISTS idx_transactions_customer ON transactions(customerName);
CREATE INDEX IF NOT EXISTS idx_ledger_date ON ledger(date);
CREATE INDEX IF NOT EXISTS idx_documents_type ON documents(type);
CREATE INDEX IF NOT EXISTS idx_documents_status ON documents(status);

-- 2. Referential Integrity: Clean up orphaned ledger entries if a document is deleted
CREATE TRIGGER IF NOT EXISTS trg_cascade_delete_documents_ledger
AFTER DELETE ON documents
FOR EACH ROW
BEGIN
  DELETE FROM ledger WHERE documentRef = OLD.id;
END;

-- 3. Cleanup existing orphaned records just in case
DELETE FROM ledger WHERE documentRef IS NOT NULL AND documentRef NOT IN (SELECT id FROM documents);

```

## File: server/migrations/0006_audit_logs.sql

```sql
-- 0006_audit_logs.sql
CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    timestamp TEXT DEFAULT (datetime('now', 'localtime')),
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT,
    details TEXT,
    ip_address TEXT
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_timestamp ON audit_logs(timestamp);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs(actor);

```

## File: server/migrations/0007_performance_indexes.sql

```sql
-- Migration 0007: Performance Indexes

CREATE INDEX IF NOT EXISTS idx_purchase_orders_supplierId ON purchase_orders(supplierId);
CREATE INDEX IF NOT EXISTS idx_supplier_invoices_supplierId ON supplier_invoices(supplierId);
CREATE INDEX IF NOT EXISTS idx_supplier_invoices_purchaseOrderId ON supplier_invoices(purchaseOrderId);
CREATE INDEX IF NOT EXISTS idx_loan_payments_loan_id ON loan_payments(loan_id);
CREATE INDEX IF NOT EXISTS idx_inventory_adjustments_productId ON inventory_adjustments(productId);
CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone);
CREATE INDEX IF NOT EXISTS idx_customers_name ON customers(name);

```

## File: server/migrations/0008_user_token_version.sql

```sql
-- 0007_user_token_version.sql
-- Adds token_version to support JWT Revocation (S2 fix)

-- Add the token_version column (if not exists)
ALTER TABLE app_users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1;

```

## File: server/migrations/0009_update_suppliers_schema.sql

```sql
﻿-- 0009_update_suppliers_schema.sql
-- Adds missing columns to the suppliers table for the new Suppliers Page feature

ALTER TABLE suppliers ADD COLUMN category TEXT DEFAULT 'مواد غذائية عامة';
ALTER TABLE suppliers ADD COLUMN creditLimitCents INTEGER DEFAULT 50000000;
ALTER TABLE suppliers ADD COLUMN communicationMethod TEXT DEFAULT 'هاتف';
ALTER TABLE suppliers ADD COLUMN driverName TEXT;
ALTER TABLE suppliers ADD COLUMN paymentTerms TEXT;
ALTER TABLE suppliers ADD COLUMN internalNotes TEXT;
ALTER TABLE suppliers ADD COLUMN isArchived INTEGER DEFAULT 0;

```

## File: server/migrations/0010_cancel_invoice.sql

```sql
-- 0010_cancel_invoice.sql
-- Additive, audit-preserving invoice cancellation support.
-- No PRAGMA user_version: migrations are tracked by _migrations in server/migrate.js.

ALTER TABLE documents ADD COLUMN cancelledAt TEXT;
ALTER TABLE documents ADD COLUMN cancelledBy TEXT;
ALTER TABLE documents ADD COLUMN cancelReason TEXT;
ALTER TABLE documents ADD COLUMN cancelIdempotencyKey TEXT;

CREATE TABLE IF NOT EXISTS invoice_cancellations (
  id TEXT PRIMARY KEY,
  invoiceId TEXT NOT NULL,
  idempotencyKey TEXT NOT NULL UNIQUE,
  reason TEXT,
  cancelledBy TEXT NOT NULL,
  cancelledAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  previousStatus TEXT,
  metadata TEXT NOT NULL DEFAULT '{}',
  FOREIGN KEY (invoiceId) REFERENCES documents(id)
);

CREATE INDEX IF NOT EXISTS idx_invoice_cancellations_invoiceId
  ON invoice_cancellations(invoiceId);

CREATE INDEX IF NOT EXISTS idx_documents_cancelledAt
  ON documents(cancelledAt);

CREATE UNIQUE INDEX IF NOT EXISTS idx_documents_cancel_idem
  ON documents(cancelIdempotencyKey)
  WHERE cancelIdempotencyKey IS NOT NULL;

```

## File: server/migrations/0011_ai_token_optimization.sql

```sql
-- Migration: 0011_ai_token_optimization.sql
-- Description: AI prompt cache table for token optimization and cost reduction
-- Compatible: SQLite / Turso (libsql)

CREATE TABLE IF NOT EXISTS ai_prompt_cache (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    cache_key      TEXT    NOT NULL UNIQUE,
    prompt_hash    TEXT    NOT NULL,
    response_json  TEXT    NOT NULL,
    model_used     TEXT    NOT NULL,
    tokens_used    INTEGER NOT NULL DEFAULT 0,
    status         TEXT    NOT NULL DEFAULT 'نشط',   -- 'نشط' | 'ملغى'
    cached_at_unix INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    created_at     TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_ai_prompt_cache_key
    ON ai_prompt_cache (cache_key);

CREATE INDEX IF NOT EXISTS idx_ai_prompt_cache_status
    ON ai_prompt_cache (status);

```

## File: server/migrations/0012_idempotency_log.sql

```sql
-- Migration 0012_idempotency_log.sql
CREATE TABLE IF NOT EXISTS idempotency_log (
  idempotency_key   TEXT        PRIMARY KEY,
  endpoint          TEXT        NOT NULL,
  user_id           INTEGER     NOT NULL REFERENCES app_users(id),
  response_snapshot JSON        NOT NULL,
  created_at        DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_idempotency_created
  ON idempotency_log (created_at);

```

## File: server/migrations/0013_mobile_sync.sql

```sql
﻿-- Migration: 0013_mobile_sync
-- Purpose: Schema for Mobile App integration (Offline-First Event Sourcing)

-- Table to register and authenticate mobile devices
CREATE TABLE IF NOT EXISTS mobile_devices (
    device_id TEXT PRIMARY KEY,
    device_name TEXT NOT NULL,
    auth_token_hash TEXT,
    is_active INTEGER DEFAULT 1,
    last_sync_at INTEGER,
    created_at INTEGER DEFAULT (CAST(strftime('%s', 'now') AS INTEGER))
);

-- Table for the Hub-and-Spoke Outbox Pattern
CREATE TABLE IF NOT EXISTS sync_events (
    event_id TEXT PRIMARY KEY,
    device_id TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    action TEXT NOT NULL,
    payload JSON NOT NULL,
    created_at INTEGER NOT NULL,
    sync_status TEXT DEFAULT 'pending',
    processed_at INTEGER,
    error_message TEXT,
    FOREIGN KEY(device_id) REFERENCES mobile_devices(device_id)
);

CREATE INDEX IF NOT EXISTS idx_sync_events_status ON sync_events(sync_status);
CREATE INDEX IF NOT EXISTS idx_sync_events_device ON sync_events(device_id);
CREATE INDEX IF NOT EXISTS idx_sync_events_created_at ON sync_events(created_at);


```

## File: server/migrations/0014_pending_mobile_counts.sql

```sql
﻿-- Migration: 0014_pending_mobile_counts
-- Purpose: Store blind counts from mobile devices pending admin approval

CREATE TABLE IF NOT EXISTS pending_mobile_counts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id TEXT UNIQUE NOT NULL,       -- Link back to sync_events.event_id
    device_id TEXT NOT NULL,
    barcode TEXT NOT NULL,               -- Product barcode
    counted_quantity INTEGER NOT NULL,   -- The blind count from the phone
    status TEXT DEFAULT 'pending',       -- 'pending', 'approved', 'rejected'
    created_at INTEGER NOT NULL,         -- Unix timestamp
    processed_at INTEGER,
    
    FOREIGN KEY(event_id) REFERENCES sync_events(event_id)
);

CREATE INDEX IF NOT EXISTS idx_pending_mobile_counts_status ON pending_mobile_counts(status);


```

## File: server/migrations/0015_shifts.sql

```sql
﻿-- 0015_shifts.sql: Cash shift / Z-Report system
PRAGMA user_version = 15;

CREATE TABLE IF NOT EXISTS shifts (
  id            TEXT    PRIMARY KEY,
  cashier       TEXT    NOT NULL,
  openedAt      TEXT    NOT NULL,
  closedAt      TEXT,
  openingCash   INTEGER NOT NULL DEFAULT 0,
  closingCash   INTEGER,
  expectedCash  INTEGER,
  cashDiff      INTEGER,
  status        TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  salesCount    INTEGER,
  totalSalesCents INTEGER,
  zReportJson   TEXT
);

CREATE INDEX IF NOT EXISTS idx_shifts_status   ON shifts(status);
CREATE INDEX IF NOT EXISTS idx_shifts_cashier  ON shifts(cashier);
CREATE INDEX IF NOT EXISTS idx_shifts_openedAt ON shifts(openedAt);

```

## File: server/migrations/0016_batches.sql

```sql
﻿-- 0016_batches.sql: Product batch & expiry tracking (FEFO)
PRAGMA user_version = 16;

CREATE TABLE IF NOT EXISTS product_batches (
  id            TEXT    PRIMARY KEY,
  productId     INTEGER NOT NULL REFERENCES products(id),
  batchNumber   TEXT    NOT NULL,
  expiryDate    TEXT    NOT NULL,
  quantityCents INTEGER NOT NULL DEFAULT 0,
  costCents     INTEGER NOT NULL DEFAULT 0,
  createdAt     TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_batches_product ON product_batches(productId);
CREATE INDEX IF NOT EXISTS idx_batches_expiry  ON product_batches(productId, expiryDate);

```

## File: server/migrations/0017_product_daily_sales.sql

```sql
PRAGMA user_version = 17;

CREATE TABLE IF NOT EXISTS product_daily_sales (
  productId INTEGER NOT NULL REFERENCES products(id),
  date TEXT NOT NULL,
  qty REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (productId, date)
);

CREATE INDEX IF NOT EXISTS idx_daily_sales_date ON product_daily_sales(date);

```

## File: server/migrations/0018_idempotency.sql

```sql
ALTER TABLE documents ADD COLUMN idempotencyKey TEXT;
CREATE UNIQUE INDEX idx_documents_idem ON documents(idempotencyKey) WHERE idempotencyKey IS NOT NULL;

```

