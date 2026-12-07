const request = require('supertest');
const argon2 = require('argon2');
const jwt = require('jsonwebtoken');
const Database = require('better-sqlite3');
const { app, db } = require('../index');
const { ShiftsRepository } = require('../repositories/shifts.repository');
const { calculateProfit, getTodayAlgiers } = require('../services/profitService');
const { runIntegrityChecks } = require('../services/integrityCheck');

const JWT_SECRET = process.env.JWT_SECRET || 'test-secret-at-least-24-chars-long';

function signToken(payload) {
  return jwt.sign({ tokenVersion: 1, ...payload }, JWT_SECRET, { expiresIn: '1h' });
}

describe('Wave 4 (P1-FIN-01): Mobile approve lockDateGuard & strict *Cents SQL reads', () => {
  let adminToken;
  const adminActorId = 9941;
  const devId = 'dev-w4-scanner';
  const barcode = 'W4-LOCK-PROD-1';
  const shiftId = 'w4-pos-shift-1';
  const vaultAcc = 'wave4_test_vault';
  const invSessionId = 'W4-SESS-CENTS-1';

  beforeAll(async () => {
    const adminPinHash = await argon2.hash('7788');
    const adminRoleRow = db.prepare("SELECT id FROM roles WHERE name = 'admin'").get();
    const adminRoleId = adminRoleRow ? adminRoleRow.id : 1;
    const nowIso = new Date().toISOString();

    const userCols = db
      .prepare("PRAGMA table_info('users')")
      .all()
      .map(c => c.name);
    if (userCols.includes('username')) {
      db.prepare(
        `INSERT OR REPLACE INTO users (id, username, full_name, role_id, pin_hash, is_active, token_version, created_at)
         VALUES (?, ?, ?, ?, ?, 1, 1, ?)`
      ).run(adminActorId, 'w4_admin', 'Wave4 Admin', adminRoleId, adminPinHash, nowIso);
    } else {
      db.prepare(
        `INSERT OR REPLACE INTO users (id, full_name, role_id, pin_hash, is_active, token_version, created_at)
         VALUES (?, ?, ?, ?, 1, 1, ?)`
      ).run(adminActorId, 'Wave4 Admin', adminRoleId, adminPinHash, nowIso);
    }

    adminToken = signToken({ id: adminActorId, username: 'w4_admin', role: 'admin' });

    db.prepare(
      `INSERT OR IGNORE INTO mobile_devices (device_id, device_name, is_active, created_at)
       VALUES (?, 'Wave4 Scanner', 1, CAST(strftime('%s', 'now') AS INTEGER))`
    ).run(devId);

    db.prepare(
      `INSERT OR IGNORE INTO products (barcode, name, category, shopStock, warehouseStock, minStock, buyPrice, buyPriceCents, sellPrice, sellPriceCents, status)
       VALUES (?, 'Wave4 Lock Test Product', 'General', 10, 0, 2, 100, 10000, 150, 15000, 'good')`
    ).run(barcode);
  });

  afterAll(() => {
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('lockDate', '')").run();
    db.prepare('DELETE FROM pending_mobile_counts WHERE device_id = ?').run(devId);
    db.prepare('DELETE FROM sync_events WHERE device_id = ?').run(devId);
    db.prepare(
      "DELETE FROM inventory_adjustments WHERE idempotencyKey LIKE 'MOB-COUNT-%' OR sessionId = ?"
    ).run(invSessionId);
    db.prepare("DELETE FROM stock_ledger WHERE voucher_ref LIKE 'MOB-COUNT-%'").run();
    db.prepare(`DELETE FROM ledger WHERE documentRef LIKE 'W4-%' OR LOWER(account) = ?`).run(
      vaultAcc
    );
    db.prepare("DELETE FROM documents WHERE id LIKE 'W4-%' OR id LIKE 'MOB-COUNT-%'").run();
    db.prepare('DELETE FROM shifts WHERE id = ?').run(shiftId);
    db.prepare('DELETE FROM products WHERE barcode = ?').run(barcode);
    db.prepare('DELETE FROM mobile_devices WHERE device_id = ?').run(devId);
    db.prepare('DELETE FROM users WHERE id = ?').run(adminActorId);
  });

  function seedPendingCount(eventId, countedQty) {
    const ts = Math.floor(Date.now() / 1000);
    db.prepare(
      `INSERT INTO sync_events (event_id, device_id, entity_type, entity_id, action, payload, created_at, sync_status)
       VALUES (?, ?, 'inventory_count', ?, 'INSERT', ?, ?, 'processed')`
    ).run(eventId, devId, barcode, JSON.stringify({ counted: countedQty }), ts);

    return db
      .prepare(
        `INSERT INTO pending_mobile_counts (event_id, device_id, barcode, counted_quantity, status, created_at)
         VALUES (?, ?, ?, ?, 'pending', ?)`
      )
      .run(eventId, devId, barcode, countedQty, ts);
  }

  test('POST /api/mobile/counts/:id/approve is blocked by lockDateGuard when today or request date <= lockDate', async () => {
    const today = getTodayAlgiers();
    const inserted = seedPendingCount(`evt-w4-lock-${Date.now()}`, 15);
    const countId = inserted.lastInsertRowid;

    try {
      // 1. Lock today's date -> single approve without body.date uses today's Algiers date and must fail with 403
      db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('lockDate', ?)").run(today);

      const lockedTodayRes = await request(app)
        .post(`/api/mobile/counts/${countId}/approve`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('x-test-role', 'admin');
      expect(lockedTodayRes.status).toBe(403);
      expect(lockedTodayRes.body.code).toBe('LOCK_DATE_VIOLATION');

      // Stock & pending status must stay untouched
      expect(
        db.prepare('SELECT shopStock FROM products WHERE barcode = ?').get(barcode).shopStock
      ).toBe(10);
      expect(
        db.prepare('SELECT status FROM pending_mobile_counts WHERE id = ?').get(countId).status
      ).toBe('pending');

      // 2. Unlock today to '2026-01-05', but send backdated date in payload -> still 403 LOCK_DATE_VIOLATION
      db.prepare(
        "INSERT OR REPLACE INTO settings (key, value) VALUES ('lockDate', '2026-01-05')"
      ).run();
      const lockedBackdatedRes = await request(app)
        .post(`/api/mobile/counts/${countId}/approve`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('x-test-role', 'admin')
        .send({ date: '2025-12-31' });
      expect(lockedBackdatedRes.status).toBe(403);
      expect(lockedBackdatedRes.body.code).toBe('LOCK_DATE_VIOLATION');

      // 3. Clear lockDate -> approve succeeds and updates stock cleanly
      db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('lockDate', '')").run();
      const okRes = await request(app)
        .post(`/api/mobile/counts/${countId}/approve`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('x-test-role', 'admin')
        .send({});
      expect(okRes.status).toBe(200);
      expect(okRes.body.approved).toBe(true);
      expect(
        db.prepare('SELECT shopStock FROM products WHERE barcode = ?').get(barcode).shopStock
      ).toBe(15);
    } finally {
      db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('lockDate', '')").run();
    }
  });

  test('ShiftsRepository reads *Cents SQL columns directly without ROUND(float * 100) fallback', () => {
    const memDb = new Database(':memory:');
    try {
      memDb.exec(`
        CREATE TABLE shifts (
          id TEXT PRIMARY KEY,
          status TEXT,
          cashier_user_id INTEGER,
          opening_float_cents INTEGER DEFAULT 0,
          expected_cash_cents INTEGER DEFAULT 0,
          actual_cash_cents INTEGER DEFAULT 0,
          difference_cents INTEGER DEFAULT 0,
          opened_at TEXT,
          closed_at TEXT
        );
        CREATE TABLE documents (
          id TEXT PRIMARY KEY,
          type TEXT,
          date TEXT,
          amount REAL,
          amountCents INTEGER DEFAULT 0,
          status TEXT,
          details TEXT,
          metadata TEXT DEFAULT '{}'
        );
        CREATE TABLE ledger (
          id TEXT PRIMARY KEY,
          date TEXT,
          account TEXT,
          debit REAL,
          credit REAL,
          debitCents INTEGER DEFAULT 0,
          creditCents INTEGER DEFAULT 0,
          description TEXT,
          documentRef TEXT
        );
        CREATE TABLE shift_cash_events (
          id TEXT PRIMARY KEY,
          shift_id TEXT,
          type TEXT,
          amount_cents INTEGER DEFAULT 0,
          reason TEXT,
          created_at TEXT,
          idempotency_key TEXT
        );
      `);

      const sid = 'SHIFT-W4-1';
      memDb
        .prepare(
          "INSERT INTO shifts (id, status, cashier_user_id, opening_float_cents, opened_at) VALUES (?, 'open', 1, 10000, '2026-12-07T08:00:00Z')"
        )
        .run(sid);

      const meta = JSON.stringify({ shiftId: sid });
      // Intentionally set conflicting legacy floats (1, 999) alongside exact sub-dinar *Cents
      memDb
        .prepare(
          "INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata) VALUES ('D-SALE', 'sale', '2026-12-07', 1, 12345, 'posted', '{}', ?)"
        )
        .run(meta);
      memDb
        .prepare(
          "INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, documentRef) VALUES ('L-SALE', '2026-12-07', 'cash', 1, 0, 12345, 0, 'D-SALE')"
        )
        .run();

      const custMeta = JSON.stringify({ shiftId: sid, customerId: 1 });
      const supMeta = JSON.stringify({ shiftId: sid, supplierId: 1 });
      memDb
        .prepare(
          "INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata) VALUES ('D-CPAY', 'payment', '2026-12-07', 1, 4567, 'posted', '{}', ?)"
        )
        .run(custMeta);
      memDb
        .prepare(
          "INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, documentRef) VALUES ('L-CPAY', '2026-12-07', 'cash', 1, 0, 4567, 0, 'D-CPAY')"
        )
        .run();

      memDb
        .prepare(
          "INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata) VALUES ('D-SPAY', 'payment', '2026-12-07', 1, 2345, 'posted', '{}', ?)"
        )
        .run(supMeta);
      memDb
        .prepare(
          "INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, documentRef) VALUES ('L-SPAY', '2026-12-07', 'cash', 0, 1, 0, 2345, 'D-SPAY')"
        )
        .run();

      memDb
        .prepare(
          "INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata) VALUES ('D-EXP', 'expense', '2026-12-07', 1, 1789, 'posted', '{}', ?)"
        )
        .run(meta);
      memDb
        .prepare(
          "INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, documentRef) VALUES ('L-EXP-C', '2026-12-07', 'cash', 0, 1, 0, 1789, 'D-EXP')"
        )
        .run();
      memDb
        .prepare(
          "INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, documentRef) VALUES ('L-EXP-D', '2026-12-07', 'Operating Expenses', 1, 0, 1789, 0, 'D-EXP')"
        )
        .run();

      memDb
        .prepare(
          "INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata) VALUES ('D-RET', 'return', '2026-12-07', 1, 890, 'posted', '{}', ?)"
        )
        .run(meta);
      memDb
        .prepare(
          "INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, documentRef) VALUES ('L-RET', '2026-12-07', 'cash', 0, 1, 0, 890, 'D-RET')"
        )
        .run();

      // Cash event (+500 cents)
      memDb
        .prepare(
          "INSERT INTO shift_cash_events (id, shift_id, type, amount_cents, reason, created_at) VALUES ('CE-1', ?, 'cash_in', 500, 'topup', '2026-12-07')"
        )
        .run(sid);

      const repo = new ShiftsRepository(memDb);
      expect(repo.sumCashMovementsForShift(sid)).toBe(12345 + 4567 - 2345 - 1789 - 890);

      const recon = repo.getShiftReconciliation(sid);
      expect(recon.openingCashCents).toBe(10000);
      expect(recon.cashSalesCents).toBe(12345);
      expect(recon.customerPaymentsCents).toBe(4567);
      expect(recon.supplierPaymentsCents).toBe(2345);
      expect(recon.expensesCents).toBe(1789);
      expect(recon.cashReturnsCents).toBe(890);
      expect(recon.cashInEventsCents).toBe(500);
      expect(recon.expectedCashCents).toBe(10000 + 12345 + 4567 + 500 - 2345 - 1789 - 890);
    } finally {
      memDb.close();
    }
  });

  test('GET /api/sales/today reads documents.amountCents directly when legacy amount disagrees', async () => {
    const today = getTodayAlgiers();
    const meta = JSON.stringify({ shiftId });

    db.prepare(
      `INSERT OR IGNORE INTO shifts (id, status, cashier_user_id, opening_float_cents, opened_at)
       VALUES (?, 'open', ?, 0, ?)`
    ).run(shiftId, adminActorId, new Date().toISOString());

    // Authoritative cents (15075 = 150.75 DA sale, 2525 = 25.25 DA return), divergent legacy REAL = 1
    db.prepare(
      `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
       VALUES ('W4-POS-SALE-1', 'sale', ?, 1, 15075, 'posted', '{}', ?)`
    ).run(`${today} 12:00:00`, meta);
    db.prepare(
      `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
       VALUES ('W4-POS-RET-1', 'return', ?, 1, 2525, 'posted', '{}', ?)`
    ).run(`${today} 12:15:00`, meta);

    const res = await request(app)
      .get(`/api/sales/today?shiftId=${encodeURIComponent(shiftId)}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-test-role', 'admin');

    expect(res.status).toBe(200);
    expect(res.body.total).toBe(150.75);
    expect(res.body.returnsTotal).toBe(25.25);
    expect(res.body.netTotal).toBe(125.5);
    expect(res.body.count).toBe(1);
    expect(res.body.returns).toBe(1);
  });

  test('GET /api/treasury/balances and GET /api/inventory/sessions read *Cents directly without ROUND fallback', async () => {
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
       VALUES ('W4-TREAS-1', 'cashflow', ?, 1, 9875, 'posted', '{}', '{}')`
    ).run(now);
    db.prepare(
      `INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef)
       VALUES ('W4-LED-1', ?, ?, 1, 0, 9875, 0, 'w4 debit', 'W4-TREAS-1')`
    ).run(now, vaultAcc);
    db.prepare(
      `INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef)
       VALUES ('W4-LED-2', ?, ?, 0, 50, 0, 1250, 'w4 credit', 'W4-TREAS-1')`
    ).run(now, vaultAcc);

    const treasRes = await request(app)
      .get('/api/treasury/balances')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-test-role', 'admin');
    expect(treasRes.status).toBe(200);
    expect(treasRes.body.accounts[vaultAcc].balanceCents).toBe(8625);
    expect(treasRes.body.accounts[vaultAcc].balance).toBe(86.25);

    const prod = db.prepare('SELECT id FROM products WHERE barcode = ?').get(barcode);
    db.prepare(
      `INSERT INTO inventory_adjustments
         (productId, oldShop, oldWarehouse, countedShop, countedWarehouse, diffShop, diffWarehouse, valueDiff, valueDiffCents, reason, created_by, sessionId, idempotencyKey)
       VALUES (?, 10, 0, 12, 0, 2, 0, 1, 4325, 'w4 cents check', 'w4_admin', ?, ?)`
    ).run(prod.id, invSessionId, `MOB-COUNT-W4-${Date.now()}`);

    const sessRes = await request(app)
      .get('/api/inventory/sessions')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-test-role', 'admin');
    expect(sessRes.status).toBe(200);
    const matched = sessRes.body.sessions.find(s => s.sessionId === invSessionId);
    expect(matched).toBeDefined();
    expect(matched.totalValueDiff).toBe(43.25);
  });

  test('profitService & integrityCheck read *Cents columns directly without ROUND(float * 100) fallback', () => {
    const memDb = new Database(':memory:');
    try {
      memDb.exec(`
        CREATE TABLE documents (
          id TEXT PRIMARY KEY,
          type TEXT,
          date TEXT,
          amount REAL,
          amountCents INTEGER DEFAULT 0,
          status TEXT,
          details TEXT,
          metadata TEXT DEFAULT '{}'
        );
        CREATE TABLE ledger (
          id TEXT PRIMARY KEY,
          date TEXT,
          account TEXT,
          debit REAL,
          credit REAL,
          debitCents INTEGER DEFAULT 0,
          creditCents INTEGER DEFAULT 0,
          description TEXT,
          documentRef TEXT
        );
        CREATE TABLE products (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT,
          shopStock INTEGER DEFAULT 0,
          warehouseStock INTEGER DEFAULT 0,
          buyPrice REAL DEFAULT 0,
          buyPriceCents INTEGER DEFAULT 0,
          metadata TEXT,
          status TEXT
        );
        CREATE TABLE stock_ledger (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          product_id INTEGER,
          location TEXT,
          qty_change INTEGER,
          valuation_rate REAL DEFAULT 0,
          valuationRateCents INTEGER DEFAULT 0,
          voucher_type TEXT,
          voucher_ref TEXT
        );
        CREATE TABLE shifts (
          id TEXT PRIMARY KEY,
          status TEXT,
          cashier_user_id INTEGER,
          opened_at TEXT,
          closed_at TEXT
        );
        CREATE TABLE customers (
          id INTEGER PRIMARY KEY,
          currentDebtCents INTEGER DEFAULT 0,
          creditBalanceCents INTEGER DEFAULT 0
        );
        CREATE TABLE supplier_invoices (
          id TEXT PRIMARY KEY,
          totalAmountCents INTEGER DEFAULT 0,
          paidAmountCents INTEGER DEFAULT 0,
          dueAmountCents INTEGER DEFAULT 0
        );
        CREATE TABLE expenses (
          id TEXT PRIMARY KEY,
          amount REAL DEFAULT 0,
          amountCents INTEGER DEFAULT 0,
          date TEXT
        );
      `);

      const today = getTodayAlgiers();

      // 1) Split sale without newDebtCents/effectiveTotalCents forces line 161 ledger AR debitCents SQL query
      memDb
        .prepare(
          "INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata) VALUES ('DOC-CR-1', 'sale', ?, 1, 7654, 'posted', ?, '{\"isCredit\":true}')"
        )
        .run(
          `${today} 10:00:00`,
          JSON.stringify({
            cart: [{ id: 1, name: 'Item', qty: 1, priceCents: 7654, costCents: 4000 }],
            paymentMethod: 'split',
          })
        );
      memDb
        .prepare(
          "INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, documentRef) VALUES ('L-AR-1', ?, 'accountsreceivable', 1, 0, 7654, 0, 'DOC-CR-1')"
        )
        .run(`${today} 10:00:00`);
      memDb
        .prepare(
          "INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, documentRef) VALUES ('L-REV-1', ?, 'Sales Revenue', 0, 1, 0, 7604, 'DOC-CR-1')"
        )
        .run(`${today} 10:00:00`);
      memDb
        .prepare(
          "INSERT INTO stock_ledger (product_id, location, qty_change, valuation_rate, valuationRateCents, voucher_type, voucher_ref) VALUES (1, 'shop', 3, 1, 2550, 'Purchase Receipt', 'DOC-CR-1')"
        )
        .run();

      // Product stock 3 * buyPriceCents 2550 = 7650 cents, matching Inventory GL debitCents 7650 (while legacy buyPrice = 1)
      memDb
        .prepare(
          "INSERT INTO products (id, name, shopStock, warehouseStock, buyPrice, buyPriceCents, status) VALUES (1, 'StockProd', 3, 0, 1, 2550, 'good')"
        )
        .run();
      memDb
        .prepare(
          "INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, documentRef) VALUES ('L-INV-1', ?, 'Inventory', 1, 0, 7650, 0, 'DOC-INV-1')"
        )
        .run(`${today} 10:00:00`);
      memDb
        .prepare(
          "INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, documentRef) VALUES ('L-INV-C', ?, 'cash', 0, 1, 0, 7650, 'DOC-INV-1')"
        )
        .run(`${today} 10:00:00`);

      const profit = calculateProfit({ from: today, to: today, db: memDb });
      expect(profit.creditSalesAmountCents).toBe(7654);
      expect(profit.creditSalesAmount).toBe(76.54);

      const integrity = runIntegrityChecks(memDb, {
        backupStatus: { lastBackupAt: new Date().toISOString() },
      });
      // DOC-CR-1 has 7654 vs 7604 (50 centime imbalance) even though float debit=1 vs credit=1 looks equal
      const docImb = integrity.checks.find(c => c.id === 'ledger_unbalanced');
      const accBal = integrity.checks.find(c => c.id === 'ledger_account_balances');
      const invVal = integrity.checks.find(c => c.id === 'inventory_gl_vs_stock_valuation');
      expect(docImb.status).toBe('fail');
      expect(
        docImb.samples.some(s => (typeof s === 'string' ? s : s.documentRef) === 'DOC-CR-1')
      ).toBe(true);
      const arSample = accBal.samples.find(s => s.account === 'accountsreceivable');
      expect(arSample).toBeDefined();
      expect(arSample.debitCents).toBe(7654);
      expect(invVal.status).toBe('pass');
      expect(invVal.count).toBe(0);

      // Diverge buyPriceCents vs buyPrice (buyPrice still 25.50 matching GL 7650, buyPriceCents changed to 3000 -> drift detected)
      memDb.prepare('UPDATE products SET buyPrice = 25.5, buyPriceCents = 3000 WHERE id = 1').run();
      const integrityDrift = runIntegrityChecks(memDb, {
        backupStatus: { lastBackupAt: new Date().toISOString() },
      });
      const invValDrift = integrityDrift.checks.find(
        c => c.id === 'inventory_gl_vs_stock_valuation'
      );
      expect(invValDrift.count).toBe(1);
    } finally {
      memDb.close();
    }
  });
});
