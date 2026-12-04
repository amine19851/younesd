// ==========================================
// Database - SQLite engine (db.js) — better-sqlite3 (sync driver)
// ==========================================
const Database = require('better-sqlite3');
const path = require('path');

const dbUrl = process.env.TURSO_DATABASE_URL;
const authToken = process.env.TURSO_AUTH_TOKEN;

// better-sqlite3 is a local-file driver. Every call site in this codebase
// (routes, services, tests, migrate.js) uses its synchronous API:
//   db.prepare(...).get()/.run()/.all(), db.pragma(), db.transaction(), db.exec()
// A remote Turso connection requires the libsql async driver, which is not
// drop-in compatible with any of those call sites. Rather than silently
// opening the wrong file or crashing deep inside a request, fail fast with
// an actionable error when Turso env vars are set.
if (dbUrl || authToken) {
  throw new Error(
    '[DB] TURSO_DATABASE_URL / TURSO_AUTH_TOKEN are set, but the remote Turso ' +
      'driver is not supported by this build (better-sqlite3 is a local-file driver). ' +
      'Unset both variables to use the local SQLite database, or run Turso via an ' +
      'embedded-replica architecture. Refusing to start.'
  );
}

const dbDir = process.env.DATABASE_DIR || __dirname;
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { isTestEnvironment } = require('./lib/isTestEnvironment');
fs.mkdirSync(dbDir, { recursive: true });
const targetDbPath = path.join(dbDir, 'database.sqlite');

function computeMigrationsSchemaHash(migrationsDir) {
  try {
    if (!fs.existsSync(migrationsDir)) return null;
    const files = fs
      .readdirSync(migrationsDir)
      .filter(f => f.endsWith('.sql'))
      .sort();
    const h = crypto.createHash('sha256');
    for (const f of files) {
      h.update(f);
      h.update(fs.readFileSync(path.join(migrationsDir, f)));
    }
    h.update(process.env.ADMIN_INITIAL_PASSWORD || 'admin123');
    return h.digest('hex').slice(0, 16);
  } catch {
    return null;
  }
}

let testTemplatePath = null;
let shouldPersistTestTemplate = false;
if (isTestEnvironment() && !process.env.SUPERPOS_FRESH_DB && !fs.existsSync(targetDbPath)) {
  const schemaHash = computeMigrationsSchemaHash(path.join(__dirname, 'migrations'));
  if (schemaHash) {
    testTemplatePath = path.join(os.tmpdir(), `superpos-vitest-tpl-${schemaHash}.sqlite`);
    if (fs.existsSync(testTemplatePath)) {
      try {
        if (fs.statSync(testTemplatePath).size > 0) {
          fs.copyFileSync(testTemplatePath, targetDbPath);
        } else {
          shouldPersistTestTemplate = true;
        }
      } catch {
        shouldPersistTestTemplate = true;
      }
    } else {
      shouldPersistTestTemplate = true;
    }
  }
}

const db = new Database(targetDbPath);
db.pragma('journal_mode = WAL');
db.pragma('synchronous = FULL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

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

// 2) Seed Initial Admin into unified users table
function seedInitialAdmin() {
  try {
    const adminRole = db.prepare(`SELECT id FROM roles WHERE name = 'admin'`).get();
    const adminRoleId = adminRole ? adminRole.id : 3;

    const existingAdmin = db
      .prepare(
        `SELECT id, username, password_hash, must_change_credentials
         FROM users
         WHERE LOWER(username) = 'admin' OR id = 1
         ORDER BY CASE WHEN LOWER(username) = 'admin' THEN 0 ELSE 1 END, id ASC
         LIMIT 1`
      )
      .get();

    if (existingAdmin) {
      if (existingAdmin.username && existingAdmin.password_hash) {
        return; // already seeded
      }
      const initialPw = process.env.ADMIN_INITIAL_PASSWORD || 'admin123';
      const pwHash = hash(initialPw);
      const nextMustChange = isTestEnvironment() ? 0 : (existingAdmin.must_change_credentials ?? 1);
      db.prepare(
        `UPDATE users
         SET username = COALESCE(username, 'admin'),
             password_hash = COALESCE(password_hash, ?),
             must_change_credentials = ?
         WHERE id = ?`
      ).run(pwHash, nextMustChange, existingAdmin.id);

      if (!process.env.ADMIN_INITIAL_PASSWORD && process.env.NODE_ENV !== 'test') {
        console.log('\n===== INITIAL ADMIN (shown ONCE) =====');
        console.log('  username: admin');
        console.log('  password: ' + initialPw);
        console.log('  You MUST change this on first login.');
        console.log('======================================\n');
      }
      return;
    }

    const { c } = db.prepare(`SELECT COUNT(*) AS c FROM users`).get();
    if (c > 0) return;

    const initialPw = process.env.ADMIN_INITIAL_PASSWORD || 'admin123'; // ~12 chars, URL-safe
    const pwHash = hash(initialPw);
    const mustChange = isTestEnvironment() ? 0 : 1;
    const defaultPinHash =
      '$argon2id$v=19$m=65536,p=4,t=3$VbmPrHyYA/Oih18P/G7uiA$Vn7Foqa5CbuTj0iaBzVjQuB1ea4HeALSUjGl1OjZFc8';

    db.prepare(
      `
        INSERT INTO users (full_name, username, pin_hash, password_hash, role_id, is_active, created_at, must_change_credentials)
        VALUES ('Admin', 'admin', ?, ?, ?, 1, datetime('now'), ?)
      `
    ).run(defaultPinHash, pwHash, adminRoleId, mustChange);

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

if (shouldPersistTestTemplate && testTemplatePath && !fs.existsSync(testTemplatePath)) {
  const stagingTpl = `${testTemplatePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    db.prepare('VACUUM INTO ?').run(stagingTpl);
    if (!fs.existsSync(testTemplatePath)) {
      fs.renameSync(stagingTpl, testTemplatePath);
    }
  } catch {
    /* ignore template caching failure or concurrent race */
  } finally {
    if (fs.existsSync(stagingTpl)) {
      try {
        fs.unlinkSync(stagingTpl);
      } catch {
        /* ignored */
      }
    }
  }
}

const { InvalidStockLedgerInputError } = require('./errors/stockLedgerErrors');

const VALID_VOUCHER_TYPES = new Set([
  'Sales Invoice',
  'Sales Invoice - Composite Component',
  'Purchase Receipt',
  'Purchase Return',
  'Sales Return',
  'Sales Return - Composite Component',
  'Manual Adjustment',
  'Stock Reconciliation',
  'Stock Transfer',
  'Damaged Stock',
  'Sales Invoice Cancel',
  'تصحيح',
]);

// Helper to record stock ledger entry (ADR-STOCK-LEDGER-01)
function recordStockLedgerEntry(dbHandle, options) {
  if (!dbHandle || typeof dbHandle.prepare !== 'function') {
    throw new InvalidStockLedgerInputError(
      'DB_HANDLE_REQUIRED',
      'A valid database handle must be provided.'
    );
  }
  if (!dbHandle.inTransaction) {
    throw new InvalidStockLedgerInputError(
      'TRANSACTION_REQUIRED',
      'Stock ledger entries must be recorded within an active database transaction.'
    );
  }

  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new InvalidStockLedgerInputError(
      'OPTIONS_REQUIRED',
      'Options object must be provided to recordStockLedgerEntry.'
    );
  }

  const {
    productId,
    location,
    qtyChange,
    valuationRateCents,
    valuationRate,
    voucherType,
    voucherRef,
    createdBy,
  } = options;

  // 1. Validate productId: safe integer > 0
  if (typeof productId !== 'number' || !Number.isSafeInteger(productId) || productId <= 0) {
    throw new InvalidStockLedgerInputError(
      'INVALID_PRODUCT_ID',
      `productId must be a positive safe integer. Received: ${productId}`
    );
  }

  // 2. Validate location: 'shop' | 'warehouse'
  if (location !== 'shop' && location !== 'warehouse') {
    throw new InvalidStockLedgerInputError(
      'INVALID_LOCATION',
      `location must be 'shop' or 'warehouse'. Received: ${location}`
    );
  }

  // 3. Validate qtyChange: finite non-zero number
  if (typeof qtyChange !== 'number' || !Number.isFinite(qtyChange) || qtyChange === 0) {
    throw new InvalidStockLedgerInputError(
      'INVALID_QTY_CHANGE',
      `qtyChange must be a finite non-zero number. Received: ${qtyChange}`
    );
  }

  // 4. Validate valuation rates: conflict check & resolution
  if (valuationRateCents !== undefined && valuationRate !== undefined) {
    throw new InvalidStockLedgerInputError(
      'VALUATION_RATE_CONFLICT',
      'Cannot specify both valuationRateCents and valuationRate; specify valuationRateCents (preferred) or valuationRate.'
    );
  }

  let finalCents = 0;
  let finalRate = 0;

  if (valuationRateCents !== undefined && valuationRateCents !== null) {
    if (
      typeof valuationRateCents !== 'number' ||
      !Number.isSafeInteger(valuationRateCents) ||
      valuationRateCents < 0
    ) {
      throw new InvalidStockLedgerInputError(
        'INVALID_VALUATION_RATE',
        `valuationRateCents must be a non-negative safe integer. Received: ${valuationRateCents}`
      );
    }
    finalCents = valuationRateCents;
    finalRate = finalCents / 100;
  } else if (valuationRate !== undefined && valuationRate !== null) {
    if (typeof valuationRate !== 'number' || !Number.isFinite(valuationRate) || valuationRate < 0) {
      throw new InvalidStockLedgerInputError(
        'INVALID_VALUATION_RATE',
        `valuationRate must be a non-negative finite number. Received: ${valuationRate}`
      );
    }
    finalRate = valuationRate;
    finalCents = Math.round(finalRate * 100);
  }

  // 5. Validate voucherType: closed enum of 8 live strings
  if (typeof voucherType !== 'string' || !VALID_VOUCHER_TYPES.has(voucherType)) {
    throw new InvalidStockLedgerInputError(
      'INVALID_VOUCHER_TYPE',
      `voucherType must be one of allowed strings: ${Array.from(VALID_VOUCHER_TYPES).join(', ')}. Received: ${voucherType}`
    );
  }

  // 6. Sanitize voucherRef and createdBy
  const cleanRef =
    voucherRef !== undefined && voucherRef !== null ? String(voucherRef).trim() : null;
  const cleanCreatedBy =
    createdBy !== undefined && createdBy !== null ? String(createdBy).trim() : 'system';

  // 7. Write both columns explicitly to eliminate trigger churn and float divergence
  const stmt = dbHandle.prepare(`
    INSERT INTO stock_ledger (
      product_id,
      location,
      qty_change,
      valuation_rate,
      voucher_type,
      voucher_ref,
      created_by,
      "valuationRateCents"
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  stmt.run(
    productId,
    location,
    qtyChange,
    finalRate,
    voucherType,
    cleanRef || null,
    cleanCreatedBy || 'system',
    finalCents
  );
}

// 3) Removed legacy customers, products, and inventory_adjustments schema migrations

// 4) Removed legacy money cents schema migrations (now handled in 0002_full_schema.sql)

console.log('✅ Database Engine Ready.');

module.exports = {
  db,
  recordStockLedgerEntry,
};
