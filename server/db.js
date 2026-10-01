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

    const { isTestEnvironment } = require('./lib/isTestEnvironment');
    const mustChange = isTestEnvironment() ? 0 : 1;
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
