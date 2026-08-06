// ==========================================
// قاعدة البيانات - محرك SQLite (db.js)
// ==========================================
const Database = require('better-sqlite3');
const path = require('path');

const dbDir = process.env.DATABASE_DIR || __dirname;
// Ensure the DB directory exists before opening (fixes "directory does not exist" in tests and fresh installs)
require('fs').mkdirSync(dbDir, { recursive: true });
const db = new Database(path.join(dbDir, 'database.sqlite'));
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

const { runMigrations } = require('./migrate');
// H2-U2: versioned migrations; full schema freeze deferred to W3-A0
runMigrations(db);

// integrity check on boot; if it fails, do NOT keep writing to a corrupt file
const integrity = db.pragma('integrity_check', { simple: true });
if (integrity !== 'ok') {
  console.error('[DB] integrity_check FAILED:', integrity);
  console.error('[DB] Restore from the latest backup before continuing.');
  // Auto-restore could go here; for now, fail fast
  process.exit(1);
}

db.exec(`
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
  );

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
  );

  CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY,
    type TEXT,
    date TEXT,
    amount REAL CHECK (amount IS NULL OR amount = CAST(amount AS INTEGER)),
    status TEXT,
    details TEXT,
    metadata TEXT DEFAULT '{}'
  );

  CREATE TABLE IF NOT EXISTS ledger (
    id TEXT PRIMARY KEY,
    date TEXT,
    account TEXT,
    debit REAL DEFAULT 0 CHECK (debit IS NULL OR debit = CAST(debit AS INTEGER)),
    credit REAL DEFAULT 0 CHECK (credit IS NULL OR credit = CAST(credit AS INTEGER)),
    description TEXT,
    documentRef TEXT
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
  );

  CREATE INDEX IF NOT EXISTS idx_products_search ON products(barcode, name);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_products_unique_barcode ON products(barcode) WHERE barcode IS NOT NULL AND barcode != '';
  CREATE INDEX IF NOT EXISTS idx_docs_date ON documents(date);
  CREATE INDEX IF NOT EXISTS idx_ledger_ref ON ledger(documentRef);

  CREATE TABLE IF NOT EXISTS stock_ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL,
    location TEXT NOT NULL, -- 'shop' or 'warehouse'
    qty_change REAL NOT NULL,
    valuation_rate REAL NOT NULL,
    posting_date TEXT DEFAULT (datetime('now', 'localtime')),
    voucher_type TEXT NOT NULL, -- (Sales Invoice, Purchase Receipt, Stock Reconciliation, Manual Adjustment)
    voucher_ref TEXT,
    created_by TEXT,
    FOREIGN KEY (product_id) REFERENCES products(id)
  );

  CREATE INDEX IF NOT EXISTS idx_stock_ledger_prod ON stock_ledger(product_id);
  CREATE INDEX IF NOT EXISTS idx_stock_ledger_date ON stock_ledger(posting_date);

  CREATE TABLE IF NOT EXISTS idempotency_keys (
    key TEXT PRIMARY KEY,
    document_id TEXT
  );

  CREATE TABLE IF NOT EXISTS processed_ops (
    op_id TEXT PRIMARY KEY,
    result_payload TEXT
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

  CREATE TABLE IF NOT EXISTS loans (
    id TEXT PRIMARY KEY,
    employeeName TEXT NOT NULL,
    issueDate TEXT,
    totalAmount INTEGER NOT NULL,
    paidAmount INTEGER DEFAULT 0,
    status TEXT,
    notes TEXT
  );

  CREATE TABLE IF NOT EXISTS loan_payments (
    id TEXT PRIMARY KEY,
    loan_id TEXT NOT NULL,
    date TEXT,
    amount INTEGER NOT NULL,
    notes TEXT
  );

  CREATE TABLE IF NOT EXISTS expenses (
    id TEXT PRIMARY KEY,
    amount INTEGER NOT NULL,
    date TEXT,
    notes TEXT,
    category TEXT,
    reference TEXT
  );

  CREATE TABLE IF NOT EXISTS expense_templates (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    amount INTEGER NOT NULL,
    category TEXT,
    frequency TEXT,
    isFixed INTEGER DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS app_users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'cashier',
    display_name TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT DEFAULT (datetime('now'))
  );
`);

const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const hash = pw => bcrypt.hashSync(pw, 10);

// 1) Ensure must_change_password column exists
const cols = db
  .prepare(`PRAGMA table_info(app_users)`)
  .all()
  .map(c => c.name);
if (!cols.includes('must_change_password')) {
  db.exec(`ALTER TABLE app_users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0`);
}

// 2) Seed Initial Admin
function seedInitialAdmin() {
  try {
    const { c } = db.prepare(`SELECT COUNT(*) AS c FROM app_users`).get();
    if (c > 0) return; // never overwrite existing users

    const initialPw =
      process.env.ADMIN_INITIAL_PASSWORD || crypto.randomBytes(9).toString('base64url'); // ~12 chars, URL-safe
    const pwHash = hash(initialPw);

    db.prepare(
      `
        INSERT INTO app_users (username, password_hash, role, display_name, must_change_password)
        VALUES (?, ?, 'admin', 'Admin', 1)
      `
    ).run('admin', pwHash);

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

const tableInfo = db.pragma('table_info(customers)');
const hasCreditBalance = tableInfo.some(col => col.name === 'creditBalance');
if (!hasCreditBalance) {
  db.exec('ALTER TABLE customers ADD COLUMN creditBalance REAL DEFAULT 0;');
}

const pcols = db.prepare('PRAGMA table_info(products)').all();
if (!pcols.some(c => c.name === 'updated_at')) {
  db.exec('ALTER TABLE products ADD COLUMN updated_at TEXT');
  db.exec("UPDATE products SET updated_at = datetime('now') WHERE updated_at IS NULL");
}
if (!pcols.some(c => c.name === 'idempotencyKey')) {
  db.exec('ALTER TABLE products ADD COLUMN idempotencyKey TEXT');
}
db.exec(
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_products_idem ON products(idempotencyKey) WHERE idempotencyKey IS NOT NULL'
);

db.exec(`
  CREATE TRIGGER IF NOT EXISTS products_set_updated_at
  AFTER UPDATE ON products FOR EACH ROW
  WHEN NEW.updated_at = OLD.updated_at
  BEGIN
    UPDATE products SET updated_at = datetime('now') WHERE id = NEW.id;
  END;
`);
db.exec(`
  CREATE TRIGGER IF NOT EXISTS products_set_updated_at_insert
  AFTER INSERT ON products FOR EACH ROW
  WHEN NEW.updated_at IS NULL
  BEGIN
    UPDATE products SET updated_at = datetime('now') WHERE id = NEW.id;
  END;
`);

db.exec(`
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
  );
`);
const acols = db.prepare('PRAGMA table_info(inventory_adjustments)').all();
if (!acols.some(c => c.name === 'sessionId')) {
  db.exec('ALTER TABLE inventory_adjustments ADD COLUMN sessionId TEXT');
}
db.exec('CREATE INDEX IF NOT EXISTS idx_adj_session ON inventory_adjustments(sessionId)');
db.exec('CREATE INDEX IF NOT EXISTS idx_adj_created_at ON inventory_adjustments(created_at)');

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}
function columnExists(tableName, columnName) {
  return db
    .prepare(`PRAGMA table_info(${quoteIdent(tableName)})`)
    .all()
    .some(col => col.name === columnName);
}
function addColumnIfMissing(tableName, columnName, definition) {
  if (!columnExists(tableName, columnName)) {
    db.exec(
      `ALTER TABLE ${quoteIdent(tableName)} ADD COLUMN ${quoteIdent(columnName)} ${definition}`
    );
  }
}
const MONEY_CENTS_COLUMNS = [
  { table: 'products', source: 'buyPrice', target: 'buyPriceCents' },
  { table: 'products', source: 'sellPrice', target: 'sellPriceCents' },
  { table: 'products', source: 'creditPrice', target: 'creditPriceCents' },
  { table: 'products', source: 'wholesalePrice', target: 'wholesalePriceCents' },
  { table: 'products', source: 'semiWholesalePrice', target: 'semiWholesalePriceCents' },
  { table: 'customers', source: 'creditLimit', target: 'creditLimitCents' },
  { table: 'customers', source: 'currentDebt', target: 'currentDebtCents' },
  { table: 'customers', source: 'creditBalance', target: 'creditBalanceCents' },
  { table: 'customers', source: 'lifetimeValue', target: 'lifetimeValueCents' },
  { table: 'documents', source: 'amount', target: 'amountCents' },
  { table: 'ledger', source: 'debit', target: 'debitCents' },
  { table: 'ledger', source: 'credit', target: 'creditCents' },
  { table: 'transactions', source: 'amount', target: 'amountCents' },
  { table: 'transactions', source: 'remainingDebt', target: 'remainingDebtCents' },
  { table: 'stock_ledger', source: 'valuation_rate', target: 'valuationRateCents' },
  { table: 'inventory_adjustments', source: 'valueDiff', target: 'valueDiffCents' },
];
function tableExists(tableName) {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(tableName);
  return !!row;
}
function ensureMoneyCentsColumns() {
  for (const { table, source, target } of MONEY_CENTS_COLUMNS) {
    if (!tableExists(table)) continue;
    if (!columnExists(table, source)) continue;
    addColumnIfMissing(table, target, 'INTEGER');
    db.exec(`
      UPDATE ${quoteIdent(table)}
      SET ${quoteIdent(target)} =
        CASE
          WHEN ${quoteIdent(source)} IS NULL THEN NULL
          ELSE CAST(ROUND(${quoteIdent(source)} * 100) AS INTEGER)
        END
      WHERE ${quoteIdent(target)} IS NULL
        AND ${quoteIdent(source)} IS NOT NULL
    `);
  }
}

function triggerName(tableName, sourceColumn, suffix) {
  return `trg_money_cents_${tableName}_${sourceColumn}_${suffix}`.replace(/[^a-zA-Z0-9_]/g, '_');
}

function ensureMoneyCentsTriggers() {
  for (const { table, source, target } of MONEY_CENTS_COLUMNS) {
    if (!tableExists(table)) continue;
    if (!columnExists(table, source)) continue;
    if (!columnExists(table, target)) continue;

    const insertTrigger = triggerName(table, source, 'ai');
    const updateTrigger = triggerName(table, source, 'au');

    db.exec(`
      CREATE TRIGGER IF NOT EXISTS ${quoteIdent(insertTrigger)}
      AFTER INSERT ON ${quoteIdent(table)}
      FOR EACH ROW
      BEGIN
        UPDATE ${quoteIdent(table)}
        SET ${quoteIdent(target)} =
          CASE
            WHEN NEW.${quoteIdent(source)} IS NULL THEN NULL
            ELSE CAST(ROUND(NEW.${quoteIdent(source)} * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
    `);

    db.exec(`
      CREATE TRIGGER IF NOT EXISTS ${quoteIdent(updateTrigger)}
      AFTER UPDATE OF ${quoteIdent(source)} ON ${quoteIdent(table)}
      FOR EACH ROW
      BEGIN
        UPDATE ${quoteIdent(table)}
        SET ${quoteIdent(target)} =
          CASE
            WHEN NEW.${quoteIdent(source)} IS NULL THEN NULL
            ELSE CAST(ROUND(NEW.${quoteIdent(source)} * 100) AS INTEGER)
          END
        WHERE rowid = NEW.rowid;
      END;
    `);
  }
}

function ensureWholeDinarConstraints() {
  const checkTable = tableName => {
    const row = db
      .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?")
      .get(tableName);
    if (!row || row.sql.includes('CAST(')) return false;
    return true;
  };

  const needsDocuments = checkTable('documents');
  const needsLedger = checkTable('ledger');

  if (!needsDocuments && !needsLedger) return;

  // FAIL-CLOSED: Count fractional rows
  if (needsDocuments) {
    const fractionalDocs = db
      .prepare(
        'SELECT COUNT(*) as c FROM documents WHERE amount IS NOT NULL AND amount <> CAST(amount AS INTEGER)'
      )
      .get().c;
    if (fractionalDocs > 0) {
      console.error(`[DB] WHOLE_DINAR_BLOCKED table=documents fractional_rows=${fractionalDocs}`);
      throw new Error(`[DB] WHOLE_DINAR_BLOCKED table=documents fractional_rows=${fractionalDocs}`);
    }
  }

  if (needsLedger) {
    const fractionalLedger = db
      .prepare(
        'SELECT COUNT(*) as c FROM ledger WHERE (debit IS NOT NULL AND debit <> CAST(debit AS INTEGER)) OR (credit IS NOT NULL AND credit <> CAST(credit AS INTEGER))'
      )
      .get().c;
    if (fractionalLedger > 0) {
      console.error(`[DB] WHOLE_DINAR_BLOCKED table=ledger fractional_rows=${fractionalLedger}`);
      throw new Error(`[DB] WHOLE_DINAR_BLOCKED table=ledger fractional_rows=${fractionalLedger}`);
    }
  }

  db.pragma('foreign_keys=OFF');
  db.exec('BEGIN;');
  try {
    if (needsDocuments) {
      db.exec(`
        CREATE TABLE documents_new (
          id TEXT PRIMARY KEY,
          type TEXT,
          date TEXT,
          amount REAL CHECK (amount IS NULL OR amount = CAST(amount AS INTEGER)),
          status TEXT,
          details TEXT,
          metadata TEXT DEFAULT '{}'
        );
      `);
      db.exec(`
        INSERT INTO documents_new (id, type, date, amount, status, details, metadata)
        SELECT id, type, date, amount, status, details, metadata FROM documents;
      `);
      db.exec('DROP TABLE documents;');
      db.exec('ALTER TABLE documents_new RENAME TO documents;');
      db.exec('CREATE INDEX idx_docs_date ON documents(date);');
    }

    if (needsLedger) {
      db.exec(`
        CREATE TABLE ledger_new (
          id TEXT PRIMARY KEY,
          date TEXT,
          account TEXT,
          debit REAL DEFAULT 0 CHECK (debit IS NULL OR debit = CAST(debit AS INTEGER)),
          credit REAL DEFAULT 0 CHECK (credit IS NULL OR credit = CAST(credit AS INTEGER)),
          description TEXT,
          documentRef TEXT
        );
      `);
      db.exec(`
        INSERT INTO ledger_new (id, date, account, debit, credit, description, documentRef)
        SELECT id, date, account, debit, credit, description, documentRef FROM ledger;
      `);
      db.exec('DROP TABLE ledger;');
      db.exec('ALTER TABLE ledger_new RENAME TO ledger;');
      db.exec('CREATE INDEX idx_ledger_ref ON ledger(documentRef);');
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    db.pragma('foreign_keys=ON');
    throw err;
  }
  db.pragma('foreign_keys=ON');
  const fkCheck = db.pragma('foreign_key_check');
  if (fkCheck.length > 0) {
    console.error('Foreign key check failed after rebuild', fkCheck);
  }
}

ensureWholeDinarConstraints();
ensureMoneyCentsColumns();
ensureMoneyCentsTriggers();

console.log('✅ Database Engine Ready.');

module.exports = {
  db,
  recordStockLedgerEntry,
  ensureMoneyCentsColumns,
  ensureMoneyCentsTriggers,
  ensureWholeDinarConstraints,
};
