const { spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

describe('CLI: server/scripts/integrity-check.js', () => {
  const cliPath = path.join(__dirname, '../scripts/integrity-check.js');
  let dbPath;
  let db;

  beforeEach(() => {
    dbPath = path.join(process.env.DATABASE_DIR, `cli-test-${Date.now()}.db`);
    db = new Database(dbPath);
    db.exec(`
      CREATE TABLE ledger (id TEXT PRIMARY KEY, documentRef TEXT, debitCents INTEGER, creditCents INTEGER, debit REAL, credit REAL);
      CREATE TABLE documents (id TEXT PRIMARY KEY, type TEXT, status TEXT);
      CREATE TABLE shifts (id TEXT PRIMARY KEY, status TEXT, cashier_user_id INTEGER, opened_at TEXT, closed_at TEXT, expected_cash_cents INTEGER, actual_cash_cents INTEGER, difference_cents INTEGER);
      CREATE TABLE products (id INTEGER PRIMARY KEY, shopStock INTEGER, warehouseStock INTEGER);
      CREATE TABLE stock_ledger (id INTEGER PRIMARY KEY, product_id INTEGER, location TEXT, qty_change INTEGER, voucher_ref TEXT);
      CREATE TABLE customers (id INTEGER PRIMARY KEY, currentDebtCents INTEGER, creditBalanceCents INTEGER);
      CREATE TABLE supplier_invoices (id TEXT PRIMARY KEY, totalAmountCents INTEGER, paidAmountCents INTEGER, dueAmountCents INTEGER);
      CREATE TABLE shift_cash_events (id TEXT PRIMARY KEY);
      CREATE TABLE suppliers (id INTEGER PRIMARY KEY);
    `);
    db.pragma('wal_checkpoint(TRUNCATE)');
  });

  afterEach(() => {
    try {
      db.close();
      if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
      if (fs.existsSync(dbPath + '-wal')) fs.unlinkSync(dbPath + '-wal');
      if (fs.existsSync(dbPath + '-shm')) fs.unlinkSync(dbPath + '-shm');
    } catch {
      /* ignore */
    }
  });

  it('clean DB -> status 0 and parseable JSON', () => {
    const res = spawnSync(process.execPath, [cliPath, '--db', dbPath, '--json']);
    expect(res.status).toBe(0);
    const parsed = JSON.parse(res.stdout.toString());
    expect(parsed.ok).toBe(true);
  });

  it('planted ledger imbalance -> status 1', () => {
    db.prepare(
      "INSERT INTO ledger (id, documentRef, debitCents, creditCents) VALUES ('l1', 'DOC1', 100, 50)"
    ).run();
    db.pragma('wal_checkpoint(TRUNCATE)');
    const res = spawnSync(process.execPath, [cliPath, '--db', dbPath, '--json']);
    expect(res.status).toBe(1);
  });

  it('missing file -> status 2', () => {
    const res = spawnSync(process.execPath, [cliPath, '--db', dbPath + '_nonexistent', '--json']);
    expect(res.status).toBe(2);
  });

  it('--strict with only a warning planted -> status 1, without -> 0', () => {
    // Plant a negative stock product
    db.prepare('INSERT INTO products (id, shopStock, warehouseStock) VALUES (1, -5, 10)').run();
    db.pragma('wal_checkpoint(TRUNCATE)');

    const resNoStrict = spawnSync(process.execPath, [cliPath, '--db', dbPath, '--json']);
    expect(resNoStrict.status).toBe(0);

    const resStrict = spawnSync(process.execPath, [cliPath, '--db', dbPath, '--json', '--strict']);
    expect(resStrict.status).toBe(1);
  });
});
