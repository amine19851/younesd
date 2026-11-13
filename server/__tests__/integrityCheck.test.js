const Database = require('better-sqlite3');
const { runIntegrityChecks } = require('../services/integrityCheck');
const fs = require('fs');
const path = require('path');
const { db } = require('../db');

describe('Integrity Check Module', () => {
  beforeEach(() => {
    db.prepare('DELETE FROM ledger').run();
    db.prepare('DELETE FROM documents').run();
    db.prepare('DELETE FROM shifts').run();
    db.prepare('DELETE FROM stock_ledger').run();
    db.prepare('DELETE FROM products').run();
    db.prepare('DELETE FROM customers').run();
    db.prepare('DELETE FROM supplier_invoices').run();
    db.prepare('DELETE FROM shift_cash_events').run();
  });

  afterEach(() => {
    db.prepare('DELETE FROM ledger').run();
    db.prepare('DELETE FROM documents').run();
    db.prepare('DELETE FROM shifts').run();
    db.prepare('DELETE FROM stock_ledger').run();
    db.prepare('DELETE FROM products').run();
    db.prepare('DELETE FROM customers').run();
    db.prepare('DELETE FROM supplier_invoices').run();
    db.prepare('DELETE FROM shift_cash_events').run();
  });

  it('clean coherent seed -> ok === true, summary.error === 0', () => {
    db.prepare(
      "INSERT INTO products (id, name, shopStock, warehouseStock) VALUES (1, 'P1', 10, 5)"
    ).run();
    db.prepare("INSERT INTO documents (id, type, status) VALUES ('DOC-1', 'sale', 'posted')").run();
    db.prepare(
      "INSERT INTO ledger (id, documentRef, debitCents, creditCents) VALUES ('L1', 'DOC-1', 1000, 1000)"
    ).run();
    db.prepare(
      "INSERT INTO stock_ledger (id, product_id, location, qty_change, voucher_ref, valuation_rate, voucher_type) VALUES (1, 1, 'shop', -2, 'DOC-1', 0, 'sale')"
    ).run();
    db.prepare(
      "INSERT INTO shifts (id, status, cashier_user_id, opening_float_cents, opened_at, closed_at, expected_cash_cents, actual_cash_cents, difference_cents) VALUES ('1', 'closed', 1, 0, '2020-01-01T00:00:00Z', '2020-01-01T08:00:00Z', 1000, 1000, 0)"
    ).run();

    const res = runIntegrityChecks(db, {
      backupStatus: { lastBackupAt: new Date().toISOString() },
    });
    expect(res.ok).toBe(true);
    expect(res.summary.error).toBe(0);
    for (const check of res.checks) {
      if (check.severity !== 'info') {
        expect(check.status).toBe('pass');
      }
    }
  });

  it('3 ledger_unbalanced', () => {
    db.prepare(
      "INSERT INTO ledger (id, documentRef, debitCents, creditCents) VALUES ('L1', 'DOC-2', 1000, 900)"
    ).run();
    const res = runIntegrityChecks(db, {
      backupStatus: { lastBackupAt: new Date().toISOString() },
    });
    const check = res.checks.find(c => c.id === 'ledger_unbalanced');
    expect(check.status).toBe('fail');
    expect(check.count).toBe(1);
    expect(check.samples[0].documentRef).toBe('DOC-2');
  });

  it('4 sale_without_ledger', () => {
    db.prepare("INSERT INTO documents (id, type, status) VALUES ('DOC-3', 'sale', 'posted')").run();
    const res = runIntegrityChecks(db, {
      backupStatus: { lastBackupAt: new Date().toISOString() },
    });
    const check = res.checks.find(c => c.id === 'sale_without_ledger');
    expect(check.status).toBe('fail');
    expect(check.count).toBe(1);
    expect(check.samples[0]).toBe('DOC-3');
  });

  it('5 shift_closed_inconsistent', () => {
    db.prepare(
      "INSERT INTO shifts (id, status, cashier_user_id, opening_float_cents, opened_at, closed_at, expected_cash_cents, actual_cash_cents, difference_cents) VALUES ('2', 'closed', 1, 0, '2020-01-01T00:00:00Z', '2020-01-01T08:00:00Z', 1000, 800, 0)"
    ).run();
    const res = runIntegrityChecks(db, {
      backupStatus: { lastBackupAt: new Date().toISOString() },
    });
    const check = res.checks.find(c => c.id === 'shift_closed_inconsistent');
    expect(check.status).toBe('fail');
    expect(check.count).toBe(1);
    expect(check.samples[0]).toBe('2');
  });

  it('6 shift_diff_entry_missing', () => {
    db.prepare(
      "INSERT INTO shifts (id, status, cashier_user_id, opening_float_cents, opened_at, closed_at, expected_cash_cents, actual_cash_cents, difference_cents) VALUES ('3', 'closed', 1, 0, '2020-01-01T00:00:00Z', '2020-01-01T08:00:00Z', 1000, 800, -200)"
    ).run();
    const res = runIntegrityChecks(db, {
      backupStatus: { lastBackupAt: new Date().toISOString() },
    });
    const check = res.checks.find(c => c.id === 'shift_diff_entry_missing');
    expect(check.status).toBe('fail');
    expect(check.count).toBe(1);
    expect(check.samples[0]).toBe('3');
  });

  it('7 multiple_open_shifts', () => {
    db.prepare(
      "INSERT INTO shifts (id, status, cashier_user_id, opening_float_cents, opened_at) VALUES ('4', 'open', 1, 0, '2020-01-01T00:00:00Z')"
    ).run();
    db.prepare(
      "INSERT INTO shifts (id, status, cashier_user_id, opening_float_cents, opened_at) VALUES ('5', 'open', 1, 0, '2020-01-02T00:00:00Z')"
    ).run();
    const res = runIntegrityChecks(db, {
      backupStatus: { lastBackupAt: new Date().toISOString() },
    });
    const check = res.checks.find(c => c.id === 'multiple_open_shifts');
    expect(check.status).toBe('fail');
    expect(check.count).toBe(1);
    expect(check.samples[0]).toBe(1);
  });

  it('8 ledger_orphan_ref', () => {
    db.prepare(
      "INSERT INTO ledger (id, documentRef, debitCents, creditCents) VALUES ('L2', 'DOC-ORPHAN', 1000, 1000)"
    ).run();
    const res = runIntegrityChecks(db, {
      backupStatus: { lastBackupAt: new Date().toISOString() },
    });
    const check = res.checks.find(c => c.id === 'ledger_orphan_ref');
    expect(check.status).toBe('fail');
    expect(check.count).toBe(1);
    expect(check.samples[0]).toBe('DOC-ORPHAN');
  });

  it('8b ledger_orphan_ref accepts inventory_adjustments idempotencyKey', () => {
    db.prepare(
      "INSERT INTO inventory_adjustments (id, productId, oldShop, oldWarehouse, countedShop, countedWarehouse, diffShop, diffWarehouse, valueDiff, reason, idempotencyKey) VALUES (99, 1, 0, 0, 1, 0, 1, 0, 10, 'Test', 'KEY-123')"
    ).run();
    db.prepare(
      "INSERT INTO ledger (id, documentRef, debitCents, creditCents) VALUES ('L2', 'DOC-ORPHAN-XYZ', 1000, 1000)"
    ).run();
    db.prepare(
      "INSERT INTO ledger (id, documentRef, debitCents, creditCents) VALUES ('L3', 'ADJ-KEY-123', 1000, 1000)"
    ).run();
    const res = runIntegrityChecks(db, {
      backupStatus: { lastBackupAt: new Date().toISOString() },
    });
    const check = res.checks.find(c => c.id === 'ledger_orphan_ref');
    expect(check.status).toBe('fail');
    expect(check.samples).toContain('DOC-ORPHAN-XYZ');
    expect(check.samples).not.toContain('ADJ-KEY-123');
  });

  it('cancelled_sale_live_effects does not flag balanced reversals', () => {
    db.prepare(
      "INSERT INTO products (id, name, shopStock, warehouseStock) VALUES (1, 'P1', 10, 5)"
    ).run();
    db.prepare(
      "INSERT INTO documents (id, type, status, details) VALUES ('DOC-CANCELLED-BAL', 'sale', 'cancelled', '{}')"
    ).run();
    db.prepare(
      "INSERT INTO ledger (id, documentRef, account, debitCents, creditCents) VALUES ('L-C1', 'DOC-CANCELLED-BAL', 'Cash', 1000, 0)"
    ).run();
    db.prepare(
      "INSERT INTO ledger (id, documentRef, account, debitCents, creditCents) VALUES ('L-C2', 'DOC-CANCELLED-BAL', 'Cash', 0, 1000)"
    ).run();
    db.prepare(
      "INSERT INTO stock_ledger (id, product_id, location, qty_change, valuation_rate, voucher_type, voucher_ref) VALUES (101, 1, 'shop', -2, 0, 'sale', 'DOC-CANCELLED-BAL')"
    ).run();
    db.prepare(
      "INSERT INTO stock_ledger (id, product_id, location, qty_change, valuation_rate, voucher_type, voucher_ref) VALUES (102, 1, 'shop', 2, 0, 'reversal', 'DOC-CANCELLED-BAL')"
    ).run();
    const res = runIntegrityChecks(db, {
      backupStatus: { lastBackupAt: new Date().toISOString() },
    });
    const check = res.checks.find(c => c.id === 'cancelled_sale_live_effects');
    expect(check.samples).not.toContain('DOC-CANCELLED-BAL');
  });

  it('cancelled_sale_live_effects flags unbalanced cancelled sale', () => {
    db.prepare(
      "INSERT INTO documents (id, type, status, details) VALUES ('DOC-CANCELLED-UNBAL', 'sale', 'cancelled', '{}')"
    ).run();
    db.prepare(
      "INSERT INTO ledger (id, documentRef, account, debitCents, creditCents) VALUES ('L-U1', 'DOC-CANCELLED-UNBAL', 'Cash', 1000, 0)"
    ).run();
    const res = runIntegrityChecks(db, {
      backupStatus: { lastBackupAt: new Date().toISOString() },
    });
    const check = res.checks.find(c => c.id === 'cancelled_sale_live_effects');
    expect(check.samples).toContain('DOC-CANCELLED-UNBAL');
  });

  it('9 sale_without_stock_ledger', () => {
    db.prepare(
      "INSERT INTO documents (id, type, status, details) VALUES ('DOC-4', 'sale', 'posted', '{\"cart\":[1]}')"
    ).run();
    const res = runIntegrityChecks(db, {
      backupStatus: { lastBackupAt: new Date().toISOString() },
    });
    const check = res.checks.find(c => c.id === 'sale_without_stock_ledger');
    expect(check.status).toBe('fail');
    expect(check.count).toBe(1);
    expect(check.samples[0]).toBe('DOC-4');
  });

  it('10 stock_ledger_orphan_product', () => {
    db.pragma('foreign_keys = OFF');
    db.prepare(
      "INSERT INTO stock_ledger (id, product_id, location, qty_change, valuation_rate, voucher_type) VALUES (2, 9999, 'shop', -2, 0, 'sale')"
    ).run();
    db.pragma('foreign_keys = ON');
    const res = runIntegrityChecks(db, {
      backupStatus: { lastBackupAt: new Date().toISOString() },
    });
    const check = res.checks.find(c => c.id === 'stock_ledger_orphan_product');
    expect(check.status).toBe('fail');
    expect(check.count).toBe(1);
    expect(check.samples[0]).toBe(9999);
  });

  it('11 negative_stock', () => {
    db.prepare(
      "INSERT INTO products (id, name, shopStock, warehouseStock) VALUES (2, 'P2', -1, 5)"
    ).run();
    const res = runIntegrityChecks(db, {
      backupStatus: { lastBackupAt: new Date().toISOString() },
    });
    const check = res.checks.find(c => c.id === 'negative_stock');
    expect(check.status).toBe('fail');
    expect(check.count).toBe(1);
    expect(check.samples[0]).toBe(2);
  });

  it('12 open_shift_stale', () => {
    db.prepare(
      "INSERT INTO shifts (id, status, cashier_user_id, opening_float_cents, opened_at) VALUES ('6', 'open', 1, 0, '2020-01-01T00:00:00Z')"
    ).run();
    const res = runIntegrityChecks(db, {
      backupStatus: { lastBackupAt: new Date().toISOString() },
    });
    const check = res.checks.find(c => c.id === 'open_shift_stale');
    expect(check.status).toBe('fail');
    expect(check.count).toBe(1);
    expect(check.samples[0]).toBe('6');
  });

  it('13 customer_negative_balance', () => {
    db.prepare(
      "INSERT INTO customers (id, name, currentDebtCents, creditBalanceCents) VALUES (1, 'C1', -100, 0)"
    ).run();
    const res = runIntegrityChecks(db, {
      backupStatus: { lastBackupAt: new Date().toISOString() },
    });
    const check = res.checks.find(c => c.id === 'customer_negative_balance');
    expect(check.status).toBe('fail');
    expect(check.count).toBe(1);
    expect(check.samples[0]).toBe(1);
  });

  it('14 supplier_invoice_arithmetic', () => {
    db.pragma('foreign_keys = OFF');
    db.prepare(
      "INSERT INTO supplier_invoices (id, supplierId, totalAmountCents, paidAmountCents, dueAmountCents, date) VALUES ('INV-1', '1', 1000, 200, 500, '2020-01-01')"
    ).run();
    db.pragma('foreign_keys = ON');
    const res = runIntegrityChecks(db, {
      backupStatus: { lastBackupAt: new Date().toISOString() },
    });
    const check = res.checks.find(c => c.id === 'supplier_invoice_arithmetic');
    expect(check.status).toBe('fail');
    expect(check.count).toBe(1);
    expect(check.samples[0]).toBe('INV-1');
  });

  it('15 backup_stale', () => {
    const res = runIntegrityChecks(db, {
      backupStatus: { lastBackupAt: '2020-01-01T00:00:00Z' },
    });
    const check = res.checks.find(c => c.id === 'backup_stale');
    expect(check.status).toBe('fail');
    expect(check.count).toBe(1);
    expect(check.samples[0]).toBe('2020-01-01T00:00:00Z');
  });

  it('1, 2 sqlite_integrity and foreign_key_check', () => {
    const memDb = new Database(':memory:');
    memDb.exec(`
      CREATE TABLE parent (id INTEGER PRIMARY KEY);
      CREATE TABLE child (id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES parent(id));
    `);
    memDb.pragma('foreign_keys = OFF');
    memDb.prepare('INSERT INTO child (id, parent_id) VALUES (1, 999)').run();
    memDb.pragma('foreign_keys = ON');

    const res = runIntegrityChecks(memDb, {
      backupStatus: { lastBackupAt: new Date().toISOString() },
    });
    const fkCheck = res.checks.find(c => c.id === 'foreign_key_check');
    expect(fkCheck.status).toBe('fail');
    expect(fkCheck.count).toBe(1);

    const intCheck = res.checks.find(c => c.id === 'sqlite_integrity');
    expect(intCheck.status).toBe('pass');
    memDb.close();
  });

  it('read-only proof: total_changes() before and after runIntegrityChecks -> equal', () => {
    const changesBefore = db.prepare('SELECT total_changes() as c').get().c;
    runIntegrityChecks(db, { backupStatus: { lastBackupAt: new Date().toISOString() } });
    const changesAfter = db.prepare('SELECT total_changes() as c').get().c;
    expect(changesBefore).toBe(changesAfter);
  });

  it('empty :memory: DB with no tables -> non-pragma checks are skipped', () => {
    const memDb = new Database(':memory:');
    const res = runIntegrityChecks(memDb, {
      backupStatus: { lastBackupAt: new Date().toISOString() },
    });
    for (const check of res.checks) {
      if (
        check.id !== 'sqlite_integrity' &&
        check.id !== 'foreign_key_check' &&
        check.id !== 'backup_stale' &&
        check.id !== 'table_counts' &&
        check.severity !== 'info'
      ) {
        expect(check.status).toBe('skipped');
      }
    }
    memDb.close();
  });

  it('source guard: no require of db, no writes', () => {
    const src = fs.readFileSync(path.join(__dirname, '../services/integrityCheck.js'), 'utf8');
    expect(src).not.toMatch(/require\(['"]\.\.\/db['"]\)/);
    expect(src).not.toMatch(/^[^/]*INSERT\s+INTO/im);
    expect(src).not.toMatch(/^[^/]*UPDATE\s+[A-Za-z_]+\s+SET/im);
  });
});
