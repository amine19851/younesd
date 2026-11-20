const path = require('path');
const fs = require('fs');
const os = require('os');
const express = require('express');
const request = require('supertest');

let db;
let dbDir;
let posRoutes;
let reportRoutes;
let statsService;
let ShiftsRepository;
let closeShift;
let app;
let cashierUser;

beforeAll(() => {
  dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-q41-test-'));
  process.env.DATABASE_DIR = dbDir;
  process.env.JWT_SECRET = '12345678901234567890123456789012';
  process.env.NODE_ENV = 'test';

  const dbModule = require('../db');
  db = dbModule.db;

  const { runMigrations } = require('../migrate');
  runMigrations(db, { migrationsDir: path.join(__dirname, '..', 'migrations') });

  posRoutes = require('../routes/posRoutes');
  reportRoutes = require('../routes/reportRoutes');
  statsService = require('../services/statsService');
  ShiftsRepository = require('../repositories/shifts.repository').ShiftsRepository;
  closeShift = require('../services/shift.service').closeShift;

  // Ensure cashier user exists in users table (role 1 = cashier)
  cashierUser = db.prepare('SELECT * FROM users WHERE id = 1').get();
  if (!cashierUser) {
    db.prepare(
      `
      INSERT INTO users (id, full_name, pin_hash, password_hash, role_id, is_active, created_at)
      VALUES (1, 'Test Cashier', 'dummy_pin_hash', NULL, 1, 1, datetime('now'))
    `
    ).run();
    cashierUser = db.prepare('SELECT * FROM users WHERE id = 1').get();
  }

  const { authMiddleware } = require('../middleware/auth');
  app = express();
  app.use(express.json());
  app.use('/api', authMiddleware);
  app.use('/api', posRoutes.router);
  app.use('/api', reportRoutes.router);
});

afterAll(() => {
  try {
    db.close();
  } catch {
    /* ignore */
  }
  try {
    fs.rmSync(dbDir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});

let testCounter = 0;
function nextKey(prefix = 'idem') {
  testCounter++;
  return `${prefix}-${Date.now()}-${testCounter}`;
}

function openTestShift(shiftId = null, openingFloatCents = 10000) {
  const sid = shiftId || `SHIFT-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const repo = new ShiftsRepository(db);
  const existing = repo.findOpenShiftForCashier(cashierUser.id);
  if (existing) {
    return existing;
  }
  repo.openShift(sid, cashierUser.id, openingFloatCents, new Date().toISOString());
  return repo.findById(sid);
}

function takeSnapshot(invoiceId, productIds = [], customerId = null, dateStr = null) {
  const products = productIds.map(id => {
    return db
      .prepare(
        'SELECT id, name, shopStock, warehouseStock, buyPrice, buyPriceCents FROM products WHERE id = ?'
      )
      .get(id);
  });

  const ledgerRows = db.prepare('SELECT * FROM ledger WHERE documentRef = ?').all(invoiceId);
  const ledgerCount = ledgerRows.length;
  const ledgerPerAccount = {};
  let totalDebit = 0;
  let totalCredit = 0;
  for (const row of ledgerRows) {
    const acc = row.account;
    if (!ledgerPerAccount[acc]) {
      ledgerPerAccount[acc] = { debit: 0, credit: 0, net: 0, count: 0 };
    }
    ledgerPerAccount[acc].debit += row.debit;
    ledgerPerAccount[acc].credit += row.credit;
    ledgerPerAccount[acc].net = ledgerPerAccount[acc].debit - ledgerPerAccount[acc].credit;
    ledgerPerAccount[acc].count++;
    totalDebit += row.debit;
    totalCredit += row.credit;
  }

  const stockLedgerRows = db
    .prepare('SELECT * FROM stock_ledger WHERE voucher_ref = ?')
    .all(invoiceId);
  const totalStockLedgerCount = db.prepare('SELECT COUNT(*) as cnt FROM stock_ledger').get().cnt;

  let customer = null;
  if (customerId) {
    customer = db
      .prepare(
        'SELECT id, currentDebt, currentDebtCents, creditBalance, creditBalanceCents, lifetimeValue FROM customers WHERE id = ?'
      )
      .get(customerId);
  }

  const document = db.prepare('SELECT * FROM documents WHERE id = ?').get(invoiceId);
  const cancellationsCount = db
    .prepare('SELECT COUNT(*) as cnt FROM invoice_cancellations WHERE invoiceId = ?')
    .get(invoiceId).cnt;
  const totalCancellationsCount = db
    .prepare('SELECT COUNT(*) as cnt FROM invoice_cancellations')
    .get().cnt;

  const dailySales = [];
  if (dateStr && productIds.length) {
    for (const pid of productIds) {
      const row = db
        .prepare('SELECT * FROM product_daily_sales WHERE productId = ? AND date = ?')
        .get(pid, dateStr);
      dailySales.push({ productId: pid, date: dateStr, qty: row ? row.qty : 0 });
    }
  }

  return {
    products,
    ledgerRows,
    ledgerCount,
    ledgerPerAccount,
    totalDebit,
    totalCredit,
    stockLedgerRows,
    totalStockLedgerCount,
    customer,
    document,
    cancellationsCount,
    totalCancellationsCount,
    dailySales,
  };
}

describe('Task Q-41: Invoice Cancellation Full Atomic Reversal', () => {
  test('T1 anonymous cash sale in an open shift -> cancel: full reversal, zero net ledger, restored stock and shift totals', async () => {
    const shift = openTestShift();
    const prodRes = db
      .prepare(
        `
      INSERT INTO products (name, buyPrice, sellPrice, shopStock, warehouseStock)
      VALUES (?, 50, 100, 20, 0)
    `
      )
      .run('Prod T1');
    const productId = prodRes.lastInsertRowid;

    const saleRes = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(cashierUser.id))
      .send({
        idempotencyKey: nextKey('sale-t1'),
        cart: [{ id: productId, qty: 2, price: 100, cost: 50 }],
        paymentMethod: 'cash',
        amountPaid: 200,
      });

    expect(saleRes.status).toBe(200);
    const invoiceId = saleRes.body.document.id;
    const today = new Date().toISOString().substring(0, 10);

    const prodAfterSale = db.prepare('SELECT shopStock FROM products WHERE id = ?').get(productId);
    expect(prodAfterSale.shopStock).toBe(18);

    const cancelRes = await request(app)
      .post(`/api/invoices/${invoiceId}/cancel`)
      .set('x-test-role', 'admin')
      .send({ idempotencyKey: nextKey('cancel-t1'), reason: 'Customer cancel' });

    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.success).toBe(true);
    expect(cancelRes.body.duplicate).toBe(false);

    // 1. shopStock restored
    const prodAfterCancel = db
      .prepare('SELECT shopStock FROM products WHERE id = ?')
      .get(productId);
    expect(prodAfterCancel.shopStock).toBe(20);

    // 2. new POSITIVE stock_ledger row with voucher_type 'Sales Invoice Cancel'
    const reversalStockRow = db
      .prepare(
        `
      SELECT * FROM stock_ledger 
      WHERE voucher_ref = ? AND voucher_type = 'Sales Invoice Cancel'
    `
      )
      .get(invoiceId);
    expect(reversalStockRow).toBeDefined();
    expect(reversalStockRow.qty_change).toBe(2);
    expect(reversalStockRow.valuation_rate).toBe(50);

    // 3. per account (EVERY account incl COGS/Inventory) net debit-credit = 0
    const snapshot = takeSnapshot(invoiceId, [productId], null, today);
    for (const [, accData] of Object.entries(snapshot.ledgerPerAccount)) {
      expect(accData.net).toBe(0);
    }

    // 4. documents.status 'cancelled'
    expect(snapshot.document.status).toBe('cancelled');

    // 5. product_daily_sales restored
    expect(snapshot.dailySales[0].qty).toBe(0);

    // 6. ShiftsRepository sums are 0
    const repo = new ShiftsRepository(db);
    expect(repo.sumCashMovementsForShift(shift.id)).toBe(0);
    expect(repo.sumSalesForShift(shift.id)).toBe(0);

    // 7. Expected cash equals opening float
    const closeRes = closeShift(
      db,
      { id: cashierUser.id, role: { name: 'admin', permissions: ['*'] } },
      shift.id,
      shift.opening_float_cents,
      shift.opening_float_cents
    );
    expect(closeRes.ok).toBe(true);
    expect(closeRes.zReport.expectedCashCents).toBe(shift.opening_float_cents);
  });

  test('T2 credit sale with a customer: currentDebt and currentDebtCents restored, lifetimeValue reduced', async () => {
    openTestShift();
    const custRes = db
      .prepare(
        `
      INSERT INTO customers (name, currentDebt, currentDebtCents, creditBalance, creditBalanceCents, lifetimeValue)
      VALUES ('Cust T2', 500, 50000, 0, 0, 1000)
    `
      )
      .run();
    const customerId = custRes.lastInsertRowid;

    const prodRes = db
      .prepare(
        `
      INSERT INTO products (name, buyPrice, sellPrice, shopStock)
      VALUES ('Prod T2', 80, 150, 10)
    `
      )
      .run();
    const productId = prodRes.lastInsertRowid;

    const saleRes = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(cashierUser.id))
      .send({
        idempotencyKey: nextKey('sale-t2'),
        customerId,
        cart: [{ id: productId, qty: 2, price: 150, cost: 80 }],
        paymentMethod: 'credit',
        amountPaid: 100, // 200 DA new debt
      });

    expect(saleRes.status).toBe(200);
    const invoiceId = saleRes.body.document.id;

    const custAfterSale = db
      .prepare('SELECT currentDebt, currentDebtCents, lifetimeValue FROM customers WHERE id = ?')
      .get(customerId);
    expect(custAfterSale.currentDebt).toBe(700);
    expect(custAfterSale.currentDebtCents).toBe(70000);
    expect(custAfterSale.lifetimeValue).toBe(1300);

    const cancelRes = await request(app)
      .post(`/api/invoices/${invoiceId}/cancel`)
      .set('x-test-role', 'admin')
      .send({ idempotencyKey: nextKey('cancel-t2'), reason: 'Cancel credit sale' });

    expect(cancelRes.status).toBe(200);

    const custAfterCancel = db
      .prepare('SELECT currentDebt, currentDebtCents, lifetimeValue FROM customers WHERE id = ?')
      .get(customerId);
    expect(custAfterCancel.currentDebt).toBe(500);
    expect(custAfterCancel.currentDebtCents).toBe(50000);
    expect(custAfterCancel.lifetimeValue).toBe(1000);
  });

  test('T3 customer paid part of the debt after the sale: debt becomes 0 and remainder goes to creditBalance', async () => {
    openTestShift();
    const custRes = db
      .prepare(
        `
      INSERT INTO customers (name, currentDebt, currentDebtCents, creditBalance, creditBalanceCents, lifetimeValue)
      VALUES ('Cust T3', 0, 0, 0, 0, 0)
    `
      )
      .run();
    const customerId = custRes.lastInsertRowid;

    const prodRes = db
      .prepare(
        `
      INSERT INTO products (name, buyPrice, sellPrice, shopStock)
      VALUES ('Prod T3', 50, 200, 10)
    `
      )
      .run();
    const productId = prodRes.lastInsertRowid;

    const saleRes = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(cashierUser.id))
      .send({
        idempotencyKey: nextKey('sale-t3'),
        customerId,
        cart: [{ id: productId, qty: 1, price: 200, cost: 50 }],
        paymentMethod: 'credit',
        amountPaid: 0, // 200 DA debt
      });

    expect(saleRes.status).toBe(200);
    const invoiceId = saleRes.body.document.id;

    // Simulate customer paying 150 DA towards their debt later: debt is now 50 DA
    db.prepare('UPDATE customers SET currentDebt = 50, currentDebtCents = 5000 WHERE id = ?').run(
      customerId
    );

    const cancelRes = await request(app)
      .post(`/api/invoices/${invoiceId}/cancel`)
      .set('x-test-role', 'admin')
      .send({
        idempotencyKey: nextKey('cancel-t3'),
        reason: 'Cancel with partial post-sale payment',
      });

    expect(cancelRes.status).toBe(200);

    const custAfterCancel = db
      .prepare(
        'SELECT currentDebt, currentDebtCents, creditBalance, creditBalanceCents FROM customers WHERE id = ?'
      )
      .get(customerId);
    expect(custAfterCancel.currentDebt).toBe(0);
    expect(custAfterCancel.currentDebtCents).toBe(0);
    expect(custAfterCancel.creditBalance).toBe(150);
    expect(custAfterCancel.creditBalanceCents).toBe(15000);
  });

  test('T4 card / split sale: reversal includes Bank row and returns manualRefundRequired', async () => {
    openTestShift();
    const prodRes = db
      .prepare(
        `
      INSERT INTO products (name, buyPrice, sellPrice, shopStock)
      VALUES ('Prod T4', 50, 200, 10)
    `
      )
      .run();
    const productId = prodRes.lastInsertRowid;

    const saleRes = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(cashierUser.id))
      .send({
        idempotencyKey: nextKey('sale-t4'),
        cart: [{ id: productId, qty: 1, price: 200, cost: 50 }],
        paymentMethod: 'split',
        amountPaid: 50,
        cardPaid: 150,
      });

    expect(saleRes.status).toBe(200);
    const invoiceId = saleRes.body.document.id;

    const cancelRes = await request(app)
      .post(`/api/invoices/${invoiceId}/cancel`)
      .set('x-test-role', 'admin')
      .send({ idempotencyKey: nextKey('cancel-t4'), reason: 'Cancel split card sale' });

    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.reversal).toBeDefined();
    expect(cancelRes.body.reversal.bankCents).toBe(15000);
    expect(cancelRes.body.manualRefundRequired).toBe(true);

    const bankReversal = db
      .prepare(
        `
      SELECT * FROM ledger 
      WHERE documentRef = ? AND account = 'Bank' AND credit = 150
    `
      )
      .get(invoiceId);
    expect(bankReversal).toBeDefined();
  });

  test('T5 composite product sale: component stock restored from composite component rows', async () => {
    openTestShift();
    const c1 = db
      .prepare('INSERT INTO products (name, buyPrice, sellPrice, shopStock) VALUES (?, 10, 20, 10)')
      .run('Comp 1').lastInsertRowid;
    const c2 = db
      .prepare('INSERT INTO products (name, buyPrice, sellPrice, shopStock) VALUES (?, 15, 30, 10)')
      .run('Comp 2').lastInsertRowid;

    const bundle = db
      .prepare(
        `
      INSERT INTO products (name, buyPrice, sellPrice, shopStock, metadata)
      VALUES (?, 0, 100, 0, ?)
    `
      )
      .run(
        'Bundle T5',
        JSON.stringify({
          isComposite: true,
          components: [
            { productId: c1, quantity: 2 },
            { productId: c2, quantity: 1 },
          ],
        })
      ).lastInsertRowid;

    const saleRes = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(cashierUser.id))
      .send({
        idempotencyKey: nextKey('sale-t5'),
        cart: [{ id: bundle, qty: 2, price: 100, cost: 35 }],
        paymentMethod: 'cash',
        amountPaid: 200,
      });

    expect(saleRes.status).toBe(200);
    const invoiceId = saleRes.body.document.id;

    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(c1).shopStock).toBe(6);
    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(c2).shopStock).toBe(8);

    const cancelRes = await request(app)
      .post(`/api/invoices/${invoiceId}/cancel`)
      .set('x-test-role', 'admin')
      .send({ idempotencyKey: nextKey('cancel-t5'), reason: 'Cancel composite sale' });

    expect(cancelRes.status).toBe(200);

    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(c1).shopStock).toBe(10);
    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(c2).shopStock).toBe(10);
  });

  test('T6 invoice without metadata.shiftId -> 409 INVOICE_NOT_IN_OPEN_SHIFT, snapshot unchanged', async () => {
    const invId = 'INV-NO-SHIFT-' + Date.now();
    db.prepare(
      `
      INSERT INTO documents (id, type, date, amount, status, details, metadata)
      VALUES (?, 'sale', '2026-10-15', 500, 'posted', ?, ?)
    `
    ).run(invId, JSON.stringify({ cart: [{ id: 1, qty: 1 }] }), JSON.stringify({}));

    const beforeSnap = takeSnapshot(invId);

    const res = await request(app)
      .post(`/api/invoices/${invId}/cancel`)
      .set('x-test-role', 'admin')
      .send({ idempotencyKey: nextKey('cancel-t6') });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('INVOICE_NOT_IN_OPEN_SHIFT');

    const afterSnap = takeSnapshot(invId);
    expect(afterSnap.document.status).toBe('posted');
    expect(afterSnap.cancellationsCount).toBe(beforeSnap.cancellationsCount);
  });

  test('T7 invoice of a CLOSED shift -> 409 INVOICE_SHIFT_CLOSED, snapshot unchanged', async () => {
    const shift = openTestShift();
    const prodRes = db
      .prepare('INSERT INTO products (name, buyPrice, sellPrice, shopStock) VALUES (?, 10, 20, 10)')
      .run('Prod T7');
    const productId = prodRes.lastInsertRowid;

    const saleRes = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(cashierUser.id))
      .send({
        idempotencyKey: nextKey('sale-t7'),
        cart: [{ id: productId, qty: 1, price: 20, cost: 10 }],
        paymentMethod: 'cash',
        amountPaid: 20,
      });

    const invoiceId = saleRes.body.document.id;

    // Close the shift
    const closeRes = closeShift(
      db,
      { id: cashierUser.id, role: { name: 'admin', permissions: ['*'] } },
      shift.id,
      shift.opening_float_cents,
      shift.opening_float_cents
    );
    expect(closeRes.ok).toBe(true);

    const beforeSnap = takeSnapshot(invoiceId, [productId]);

    const res = await request(app)
      .post(`/api/invoices/${invoiceId}/cancel`)
      .set('x-test-role', 'admin')
      .send({ idempotencyKey: nextKey('cancel-t7') });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('INVOICE_SHIFT_CLOSED');

    const afterSnap = takeSnapshot(invoiceId, [productId]);
    expect(afterSnap.document.status).toBe('posted');
    expect(afterSnap.products[0].shopStock).toBe(beforeSnap.products[0].shopStock);
  });

  test('T8 invoice that already has a return -> 409 INVOICE_HAS_RETURNS; return on cancelled invoice -> 400 INVOICE_CANCELLED', async () => {
    openTestShift();
    const prodRes = db
      .prepare('INSERT INTO products (name, buyPrice, sellPrice, shopStock) VALUES (?, 10, 20, 10)')
      .run('Prod T8');
    const productId = prodRes.lastInsertRowid;

    // 1. Sale with a return document
    const saleRes1 = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(cashierUser.id))
      .send({
        idempotencyKey: nextKey('sale-t8a'),
        cart: [{ id: productId, qty: 2, price: 20, cost: 10 }],
        paymentMethod: 'cash',
        amountPaid: 40,
      });

    const inv1 = saleRes1.body.document.id;

    // Add a return document linking to inv1
    db.prepare(
      `
      INSERT INTO documents (id, type, date, amount, status, details, metadata)
      VALUES (?, 'return', '2026-10-15', 20, 'completed', ?, '{}')
    `
    ).run('RET-T8', JSON.stringify({ originalDocId: inv1, items: [{ productId, returnQty: 1 }] }));

    const beforeSnap1 = takeSnapshot(inv1, [productId]);

    const cancelRes1 = await request(app)
      .post(`/api/invoices/${inv1}/cancel`)
      .set('x-test-role', 'admin')
      .send({ idempotencyKey: nextKey('cancel-t8a') });

    expect(cancelRes1.status).toBe(409);
    expect(cancelRes1.body.code).toBe('INVOICE_HAS_RETURNS');
    const afterSnap1 = takeSnapshot(inv1, [productId]);
    expect(afterSnap1.document.status).toBe(beforeSnap1.document.status);

    // 2. Cancelled invoice cannot be returned
    const saleRes2 = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(cashierUser.id))
      .send({
        idempotencyKey: nextKey('sale-t8b'),
        cart: [{ id: productId, qty: 1, price: 20, cost: 10 }],
        paymentMethod: 'cash',
        amountPaid: 20,
      });

    const inv2 = saleRes2.body.document.id;
    await request(app)
      .post(`/api/invoices/${inv2}/cancel`)
      .set('x-test-role', 'admin')
      .send({ idempotencyKey: nextKey('cancel-t8b') });

    const beforeSnap2 = takeSnapshot(inv2, [productId]);

    const returnRes = await request(app)
      .post('/api/returns')
      .set('x-test-role', 'admin')
      .send({
        idempotencyKey: nextKey('ret-t8'),
        originalDocId: inv2,
        items: [{ productId, returnQty: 1 }],
      });

    expect(returnRes.status).toBe(400);
    expect(returnRes.body.code).toBe('INVOICE_CANCELLED');

    const afterSnap2 = takeSnapshot(inv2, [productId]);
    expect(afterSnap2.totalStockLedgerCount).toBe(beforeSnap2.totalStockLedgerCount);
  });

  test('T9 customer sale that used credit balance or surplus-to-credit -> 409 CANCEL_UNSUPPORTED_CUSTOMER_BALANCE, snapshot unchanged', async () => {
    openTestShift();
    const custRes = db
      .prepare(
        `
      INSERT INTO customers (name, currentDebt, currentDebtCents, creditBalance, creditBalanceCents)
      VALUES ('Cust T9', 0, 0, 100, 10000)
    `
      )
      .run();
    const customerId = custRes.lastInsertRowid;

    const prodRes = db
      .prepare('INSERT INTO products (name, buyPrice, sellPrice, shopStock) VALUES (?, 10, 50, 10)')
      .run('Prod T9');
    const productId = prodRes.lastInsertRowid;

    const saleRes = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(cashierUser.id))
      .send({
        idempotencyKey: nextKey('sale-t9'),
        customerId,
        cart: [{ id: productId, qty: 1, price: 50, cost: 10 }],
        paymentMethod: 'credit',
        amountPaid: 0, // uses 50 DA credit balance
      });

    const invoiceId = saleRes.body.document.id;
    const beforeSnap = takeSnapshot(invoiceId, [productId], customerId);

    const cancelRes = await request(app)
      .post(`/api/invoices/${invoiceId}/cancel`)
      .set('x-test-role', 'admin')
      .send({ idempotencyKey: nextKey('cancel-t9') });

    expect(cancelRes.status).toBe(409);
    expect(cancelRes.body.code).toBe('CANCEL_UNSUPPORTED_CUSTOMER_BALANCE');

    const afterSnap = takeSnapshot(invoiceId, [productId], customerId);
    expect(afterSnap.document.status).toBe('posted');
    expect(afterSnap.customer.creditBalanceCents).toBe(beforeSnap.customer.creditBalanceCents);
  });

  test('T10 debt-settlement document (type sale with empty cart) -> 400 INVOICE_NOT_CANCELABLE', async () => {
    openTestShift();
    const invId = 'INV-SETTLE-' + Date.now();
    db.prepare(
      `
      INSERT INTO documents (id, type, date, amount, status, details, metadata)
      VALUES (?, 'sale', '2026-10-15', 500, 'posted', ?, ?)
    `
    ).run(invId, JSON.stringify({ cart: [] }), JSON.stringify({ shiftId: 'dummy-shift' }));

    const res = await request(app)
      .post(`/api/invoices/${invId}/cancel`)
      .set('x-test-role', 'admin')
      .send({ idempotencyKey: nextKey('cancel-t10') });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVOICE_NOT_CANCELABLE');
  });

  test('T11 idempotency: same key returns duplicate:true with no second reversal; different key returns 409 INVOICE_ALREADY_CANCELLED', async () => {
    openTestShift();
    const prodRes = db
      .prepare('INSERT INTO products (name, buyPrice, sellPrice, shopStock) VALUES (?, 10, 20, 10)')
      .run('Prod T11');
    const productId = prodRes.lastInsertRowid;

    const saleRes = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(cashierUser.id))
      .send({
        idempotencyKey: nextKey('sale-t11'),
        cart: [{ id: productId, qty: 1, price: 20, cost: 10 }],
        paymentMethod: 'cash',
        amountPaid: 20,
      });

    const invoiceId = saleRes.body.document.id;
    const key = nextKey('cancel-t11');

    const res1 = await request(app)
      .post(`/api/invoices/${invoiceId}/cancel`)
      .set('x-test-role', 'admin')
      .send({ idempotencyKey: key, reason: 'First' });

    expect(res1.status).toBe(200);
    expect(res1.body.duplicate).toBe(false);
    const snap1 = takeSnapshot(invoiceId, [productId]);

    // Same key -> duplicate
    const res2 = await request(app)
      .post(`/api/invoices/${invoiceId}/cancel`)
      .set('x-test-role', 'admin')
      .send({ idempotencyKey: key, reason: 'Retry' });

    expect(res2.status).toBe(200);
    expect(res2.body.duplicate).toBe(true);
    const snap2 = takeSnapshot(invoiceId, [productId]);
    expect(snap2.ledgerCount).toBe(snap1.ledgerCount);
    expect(snap2.totalStockLedgerCount).toBe(snap1.totalStockLedgerCount);

    // Different key -> 409
    const res3 = await request(app)
      .post(`/api/invoices/${invoiceId}/cancel`)
      .set('x-test-role', 'admin')
      .send({ idempotencyKey: nextKey('cancel-t11-diff'), reason: 'Different key' });

    expect(res3.status).toBe(409);
    expect(res3.body.code).toBe('INVOICE_ALREADY_CANCELLED');
  });

  test('T12 fault injection: mid-transaction throw results in 500 and untouched snapshot', async () => {
    openTestShift();
    const p1 = db
      .prepare('INSERT INTO products (name, buyPrice, sellPrice, shopStock) VALUES (?, 10, 20, 10)')
      .run('Prod T12-1').lastInsertRowid;
    const p2 = db
      .prepare('INSERT INTO products (name, buyPrice, sellPrice, shopStock) VALUES (?, 15, 30, 10)')
      .run('Prod T12-2').lastInsertRowid;

    const saleRes = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(cashierUser.id))
      .send({
        idempotencyKey: nextKey('sale-t12'),
        cart: [
          { id: p1, qty: 1, price: 20, cost: 10 },
          { id: p2, qty: 1, price: 30, cost: 15 },
        ],
        paymentMethod: 'cash',
        amountPaid: 50,
      });

    const invoiceId = saleRes.body.document.id;
    const beforeSnap = takeSnapshot(invoiceId, [p1, p2]);

    // Mock recordStockLedgerEntry to throw on the second call
    const dbModule = require('../db');
    const originalRecord = dbModule.recordStockLedgerEntry;
    let callCount = 0;
    dbModule.recordStockLedgerEntry = (...args) => {
      callCount++;
      if (callCount === 2) {
        throw new Error('SIMULATED_CRASH_MID_REVERSAL');
      }
      return originalRecord(...args);
    };

    try {
      const cancelRes = await request(app)
        .post(`/api/invoices/${invoiceId}/cancel`)
        .set('x-test-role', 'admin')
        .send({ idempotencyKey: nextKey('cancel-t12'), reason: 'Fault injection test' });

      expect(cancelRes.status).toBe(500);

      const afterSnap = takeSnapshot(invoiceId, [p1, p2]);
      expect(afterSnap.document.status).toBe('posted');
      expect(afterSnap.cancellationsCount).toBe(0);
      expect(afterSnap.ledgerCount).toBe(beforeSnap.ledgerCount);
      expect(afterSnap.products[0].shopStock).toBe(beforeSnap.products[0].shopStock);
      expect(afterSnap.products[1].shopStock).toBe(beforeSnap.products[1].shopStock);
    } finally {
      dbModule.recordStockLedgerEntry = originalRecord;
    }
  });

  test('T13 reports exclude cancelled documents: summary, top-products, ticker, and sales/today', async () => {
    openTestShift();
    const prodRes = db
      .prepare('INSERT INTO products (name, buyPrice, sellPrice, shopStock) VALUES (?, 10, 20, 20)')
      .run('Prod T13');
    const productId = prodRes.lastInsertRowid;
    const { getTodayAlgiers } = require('../services/profitService');
    const today = getTodayAlgiers();

    // Sale 1: valid posted sale
    await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(cashierUser.id))
      .send({
        idempotencyKey: nextKey('sale-t13-1'),
        cart: [{ id: productId, qty: 1, price: 20, cost: 10 }],
        paymentMethod: 'cash',
        amountPaid: 20,
      });

    // Capture baseline reports with only Sale 1
    const baseSummary = (
      await request(app)
        .get(`/api/reports/summary?from=${today}&to=${today}`)
        .set('x-test-role', 'admin')
    ).body;
    const baseTop = (
      await request(app)
        .get(`/api/reports/top-products?from=${today}&to=${today}`)
        .set('x-test-role', 'admin')
    ).body;
    const baseTicker = statsService.getLiveTickerData();
    const baseSalesToday = (await request(app).get('/api/sales/today').set('x-test-role', 'admin'))
      .body;

    // Sale 2: to be cancelled
    const sale2 = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(cashierUser.id))
      .send({
        idempotencyKey: nextKey('sale-t13-2'),
        cart: [{ id: productId, qty: 3, price: 20, cost: 10 }],
        paymentMethod: 'cash',
        amountPaid: 60,
      });

    const inv2 = sale2.body.document.id;

    // Cancel Sale 2
    await request(app)
      .post(`/api/invoices/${inv2}/cancel`)
      .set('x-test-role', 'admin')
      .send({ idempotencyKey: nextKey('cancel-t13'), reason: 'Cancel for reports parity' });

    // Measure reports again after cancellation
    const curSummary = (
      await request(app)
        .get(`/api/reports/summary?from=${today}&to=${today}`)
        .set('x-test-role', 'admin')
    ).body;
    const curTop = (
      await request(app)
        .get(`/api/reports/top-products?from=${today}&to=${today}`)
        .set('x-test-role', 'admin')
    ).body;
    const curTicker = statsService.getLiveTickerData();
    const curSalesToday = (await request(app).get('/api/sales/today').set('x-test-role', 'admin'))
      .body;

    expect(curSummary.salesCount).toBe(baseSummary.salesCount);
    expect(curSummary.revenue).toBe(baseSummary.revenue);
    expect(curSummary.profit).toBe(baseSummary.profit);

    const topItem = curTop.items.find(i => i.id === productId);
    const baseItem = baseTop.items.find(i => i.id === productId);
    expect(topItem.qty).toBe(baseItem.qty);

    expect(curTicker.dailyRevenue).toBe(baseTicker.dailyRevenue);
    expect(curTicker.recentTransactionsCount).toBe(baseTicker.recentTransactionsCount);

    expect(curSalesToday.total).toBe(baseSalesToday.total);
    expect(curSalesToday.count).toBe(baseSalesToday.count);
  });

  test('T14 cashier role -> 403', async () => {
    openTestShift();
    const res = await request(app)
      .post('/api/invoices/INV-ANY/cancel')
      .set('x-test-role', 'cashier')
      .send({ idempotencyKey: nextKey('cancel-t14') });

    expect(res.status).toBe(403);
  });

  test('T15 reversal ledger rows carry the cancellation timestamp, originals keep theirs', async () => {
    openTestShift();
    const prodRes = db
      .prepare('INSERT INTO products (name, buyPrice, sellPrice, shopStock) VALUES (?, 10, 20, 10)')
      .run('Prod T15');
    const productId = prodRes.lastInsertRowid;

    const saleRes = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(cashierUser.id))
      .send({
        idempotencyKey: nextKey('sale-t15'),
        cart: [{ id: productId, qty: 1, price: 20, cost: 10 }],
        paymentMethod: 'cash',
        amountPaid: 20,
      });

    const invoiceId = saleRes.body.document.id;

    // Simulate sale was placed 1 hour ago
    const pastDate = new Date(Date.now() - 3600000).toISOString();
    db.prepare('UPDATE ledger SET date = ? WHERE documentRef = ?').run(pastDate, invoiceId);
    db.prepare('UPDATE documents SET date = ? WHERE id = ?').run(pastDate, invoiceId);

    const cancelRes = await request(app)
      .post(`/api/invoices/${invoiceId}/cancel`)
      .set('x-test-role', 'admin')
      .send({ idempotencyKey: nextKey('cancel-t15'), reason: 'Cancel timestamp check' });

    expect(cancelRes.status).toBe(200);

    const rows = db.prepare('SELECT * FROM ledger WHERE documentRef = ?').all(invoiceId);
    const originalRows = rows.filter(r => !r.id.startsWith('LED-CANCEL-'));
    const reversalRows = rows.filter(r => r.id.startsWith('LED-CANCEL-'));

    expect(originalRows.length).toBeGreaterThan(0);
    expect(reversalRows.length).toBeGreaterThan(0);

    originalRows.forEach(r => expect(r.date).toBe(pastDate));
    reversalRows.forEach(r => expect(r.date).not.toBe(pastDate));
  });

  test('T16 product buy price changed between sale and cancel: reversal carries original valuation rate', async () => {
    openTestShift();
    const prodRes = db
      .prepare(
        'INSERT INTO products (name, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock) VALUES (?, 50, 5000, 100, 10000, 10)'
      )
      .run('Prod T16');
    const productId = prodRes.lastInsertRowid;

    const saleRes = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(cashierUser.id))
      .send({
        idempotencyKey: nextKey('sale-t16'),
        cart: [{ id: productId, qty: 1, price: 100, cost: 50 }],
        paymentMethod: 'cash',
        amountPaid: 100,
      });

    const invoiceId = saleRes.body.document.id;

    // Change product buy price afterwards
    db.prepare('UPDATE products SET buyPrice = 80, buyPriceCents = 8000 WHERE id = ?').run(
      productId
    );

    const cancelRes = await request(app)
      .post(`/api/invoices/${invoiceId}/cancel`)
      .set('x-test-role', 'admin')
      .send({ idempotencyKey: nextKey('cancel-t16') });

    expect(cancelRes.status).toBe(200);

    const reversalEntry = db
      .prepare(
        `
      SELECT * FROM stock_ledger 
      WHERE voucher_ref = ? AND voucher_type = 'Sales Invoice Cancel'
    `
      )
      .get(invoiceId);

    expect(reversalEntry).toBeDefined();
    expect(reversalEntry.valuation_rate).toBe(50);
  });

  test('T17 inserted reversal rows have sum(debit) == sum(credit) and no row has both debit and credit equal to zero', async () => {
    openTestShift();
    const prodRes = db
      .prepare('INSERT INTO products (name, buyPrice, sellPrice, shopStock) VALUES (?, 25, 50, 10)')
      .run('Prod T17');
    const productId = prodRes.lastInsertRowid;

    const saleRes = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(cashierUser.id))
      .send({
        idempotencyKey: nextKey('sale-t17'),
        cart: [{ id: productId, qty: 2, price: 50, cost: 25 }],
        paymentMethod: 'cash',
        amountPaid: 100,
      });

    const invoiceId = saleRes.body.document.id;

    const cancelRes = await request(app)
      .post(`/api/invoices/${invoiceId}/cancel`)
      .set('x-test-role', 'admin')
      .send({ idempotencyKey: nextKey('cancel-t17') });

    expect(cancelRes.status).toBe(200);

    const reversalRows = db
      .prepare(
        `
      SELECT * FROM ledger 
      WHERE documentRef = ? AND id LIKE 'LED-CANCEL-%'
    `
      )
      .all(invoiceId);

    expect(reversalRows.length).toBeGreaterThan(0);

    let sumDebit = 0;
    let sumCredit = 0;
    for (const row of reversalRows) {
      sumDebit += row.debit;
      sumCredit += row.credit;
      expect(row.debit === 0 && row.credit === 0).toBe(false);
    }
    expect(sumDebit).toBe(sumCredit);
  });

  test('T18 [R-02] cancelSaleInvoice writes explicit debitCents/creditCents and restores FEFO batches accurately when two composite lines share one component', async () => {
    openTestShift();
    const compCRes = db
      .prepare(
        'INSERT INTO products (name, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock) VALUES (?, 20, 30, 2000, 3000, 8)'
      )
      .run('Shared Component C');
    const compCId = Number(compCRes.lastInsertRowid);

    db.prepare(
      `INSERT INTO product_batches (id, productId, batchNumber, location, expiryDate, quantityCents, costCents, createdAt)
       VALUES (?, ?, ?, 'shop', ?, ?, 2000, datetime('now'))`
    ).run(`BATCH-T18-1-${compCId}`, compCId, 'LOT-C1', '2027-01-01', 300);
    db.prepare(
      `INSERT INTO product_batches (id, productId, batchNumber, location, expiryDate, quantityCents, costCents, createdAt)
       VALUES (?, ?, ?, 'shop', ?, ?, 2000, datetime('now'))`
    ).run(`BATCH-T18-2-${compCId}`, compCId, 'LOT-C2', '2028-01-01', 500);

    const compARes = db
      .prepare(
        'INSERT INTO products (name, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, metadata) VALUES (?, 40, 60, 4000, 6000, 0, ?)'
      )
      .run(
        'Composite A',
        JSON.stringify({ isComposite: true, components: [{ productId: compCId, quantity: 2 }] })
      );
    const compBRes = db
      .prepare(
        'INSERT INTO products (name, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, metadata) VALUES (?, 60, 90, 6000, 9000, 0, ?)'
      )
      .run(
        'Composite B',
        JSON.stringify({ isComposite: true, components: [{ productId: compCId, quantity: 3 }] })
      );

    const saleRes = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(cashierUser.id))
      .send({
        idempotencyKey: nextKey('sale-t18'),
        cart: [
          { id: Number(compARes.lastInsertRowid), qty: 1, price: 60 },
          { id: Number(compBRes.lastInsertRowid), qty: 1, price: 90 },
        ],
        paymentMethod: 'cash',
        amountPaid: 150,
      });
    expect(saleRes.status).toBe(200);
    const invoiceId = saleRes.body.document.id;

    const batchC1AfterSale = db
      .prepare('SELECT quantityCents FROM product_batches WHERE id = ?')
      .get(`BATCH-T18-1-${compCId}`);
    const batchC2AfterSale = db
      .prepare('SELECT quantityCents FROM product_batches WHERE id = ?')
      .get(`BATCH-T18-2-${compCId}`);
    expect(batchC1AfterSale.quantityCents).toBe(0);
    expect(batchC2AfterSale.quantityCents).toBe(300);

    const cancelRes = await request(app)
      .post(`/api/invoices/${invoiceId}/cancel`)
      .set('x-test-role', 'admin')
      .send({ idempotencyKey: nextKey('cancel-t18') });
    expect(cancelRes.status).toBe(200);

    const batchC1AfterCancel = db
      .prepare('SELECT quantityCents FROM product_batches WHERE id = ?')
      .get(`BATCH-T18-1-${compCId}`);
    const batchC2AfterCancel = db
      .prepare('SELECT quantityCents FROM product_batches WHERE id = ?')
      .get(`BATCH-T18-2-${compCId}`);
    const compCAfterCancel = db.prepare('SELECT shopStock FROM products WHERE id = ?').get(compCId);

    expect(batchC1AfterCancel.quantityCents).toBe(300);
    expect(batchC2AfterCancel.quantityCents).toBe(500);
    expect(compCAfterCancel.shopStock).toBe(8);

    const reversalRows = db
      .prepare("SELECT * FROM ledger WHERE documentRef = ? AND id LIKE 'LED-CANCEL-%'")
      .all(invoiceId);
    expect(reversalRows.length).toBeGreaterThan(0);

    let sumDebitCents = 0;
    let sumCreditCents = 0;
    for (const row of reversalRows) {
      expect(Number.isInteger(row.debitCents)).toBe(true);
      expect(Number.isInteger(row.creditCents)).toBe(true);
      sumDebitCents += row.debitCents;
      sumCreditCents += row.creditCents;
    }
    expect(sumDebitCents).toBeGreaterThan(0);
    expect(sumDebitCents).toBe(sumCreditCents);
  });
});
