const path = require('path');
const fs = require('fs');
const os = require('os');
const express = require('express');
const request = require('supertest');

let db;
let dbDir;
let posRoutes;
let customerRoutes;
let ShiftsRepository;
let closeShift;
let app;
let cashierUser;
let userWithoutShift;

beforeAll(() => {
  dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-q39b-test-'));
  process.env.DATABASE_DIR = dbDir;
  process.env.JWT_SECRET = '12345678901234567890123456789012';
  process.env.NODE_ENV = 'test';

  const dbModule = require('../db');
  db = dbModule.db;

  const { runMigrations } = require('../migrate');
  runMigrations(db, { migrationsDir: path.join(__dirname, '..', 'migrations') });

  posRoutes = require('../routes/posRoutes');
  customerRoutes = require('../routes/customerRoutes');
  ShiftsRepository = require('../repositories/shifts.repository').ShiftsRepository;
  closeShift = require('../services/shift.service').closeShift;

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

  userWithoutShift = db.prepare('SELECT * FROM users WHERE id = 2').get();
  if (!userWithoutShift) {
    db.prepare(
      `
      INSERT INTO users (id, full_name, pin_hash, password_hash, role_id, is_active, created_at)
      VALUES (2, 'User Without Shift', 'dummy_pin_hash', NULL, 1, 1, datetime('now'))
    `
    ).run();
    userWithoutShift = db.prepare('SELECT * FROM users WHERE id = 2').get();
  }

  const { authMiddleware } = require('../middleware/auth');
  app = express();
  app.use(express.json());
  app.use('/api', authMiddleware);
  app.use('/api', posRoutes.router);
  app.use('/api', customerRoutes.router);
});

beforeEach(() => {
  const repo = new ShiftsRepository(db);
  const open1 = repo.findOpenShiftForCashier(cashierUser.id);
  if (open1) closeTestShift(open1.id, 0);
  const open2 = repo.findOpenShiftForCashier(userWithoutShift.id);
  if (open2) closeTestShift(open2.id, 0);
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

function openTestShift(userId = cashierUser.id, openingFloatCents = 10000) {
  const sid = `SHIFT-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
  const repo = new ShiftsRepository(db);
  const existing = repo.findOpenShiftForCashier(userId);
  if (existing) {
    return existing;
  }
  repo.openShift(sid, userId, openingFloatCents, new Date().toISOString());
  return repo.findById(sid);
}

function closeTestShift(shiftId, actualCashCents = 10000) {
  return closeShift(
    db,
    { id: cashierUser.id, role: { name: 'admin', permissions: ['*'] } },
    shiftId,
    0,
    actualCashCents
  );
}

function createProduct(name = 'Test Prod', buyPrice = 50, sellPrice = 100, shopStock = 50) {
  const res = db
    .prepare(
      `
    INSERT INTO products (name, buyPrice, sellPrice, shopStock, warehouseStock)
    VALUES (?, ?, ?, ?, 0)
  `
    )
    .run(name, buyPrice, sellPrice, shopStock);
  return res.lastInsertRowid;
}

function createCustomer(name = 'Test Customer', debt = 0, creditBalance = 0) {
  const debtCents = Math.round(debt * 100);
  const creditBalanceCents = Math.round(creditBalance * 100);
  const res = db
    .prepare(
      `
    INSERT INTO customers (name, currentDebt, currentDebtCents, creditBalance, creditBalanceCents)
    VALUES (?, ?, ?, ?, ?)
  `
    )
    .run(name, debt, debtCents, creditBalance, creditBalanceCents);
  return res.lastInsertRowid;
}

async function createSale(
  productId,
  qty = 2,
  price = 100,
  cashierId = 1,
  customerId = null,
  paymentMethod = 'cash'
) {
  const total = qty * price;
  const body = {
    idempotencyKey: nextKey('sale'),
    cart: [{ id: productId, qty, price, cost: 50 }],
    paymentMethod,
    amountPaid: paymentMethod === 'cash' ? total : 0,
  };
  if (customerId) {
    body.customerId = customerId;
  }
  const res = await request(app)
    .post('/api/checkout')
    .set('x-test-role', 'admin')
    .set('x-test-uid', String(cashierId))
    .send(body);
  expect(res.status).toBe(200);
  return res.body.document;
}

describe('Task Q-39b: Shift Expected Cash for Returns and Customer Debt Payments', () => {
  test('T1 cash sale 200 DA in an open shift, then POST /api/returns refundMethod cash for 1 of 2 units (refund 100 DA): close the shift => expectedCashCents = opening + 20000 - 10000', async () => {
    const openingFloatCents = 10000;
    const shift = openTestShift(cashierUser.id, openingFloatCents);
    const repo = new ShiftsRepository(db);

    const prodId = createProduct('Prod T1', 50, 100, 20);
    const saleDoc = await createSale(prodId, 2, 100, cashierUser.id);

    expect(repo.sumCashMovementsForShift(shift.id)).toBe(20000);

    const returnRes = await request(app)
      .post('/api/returns')
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(cashierUser.id))
      .send({
        idempotencyKey: nextKey('ret-t1'),
        originalDocId: saleDoc.id,
        items: [{ productId: prodId, returnQty: 1 }],
        refundMethod: 'cash',
      });

    expect(returnRes.status).toBe(200);
    expect(returnRes.body.success).toBe(true);

    const expectedCashMovements = 20000 - 10000; // 10000 cents
    expect(repo.sumCashMovementsForShift(shift.id)).toBe(expectedCashMovements);

    const closeRes = closeTestShift(shift.id, openingFloatCents + expectedCashMovements);
    expect(closeRes.ok).toBe(true);
    expect(closeRes.zReport.expectedCashCents).toBe(openingFloatCents + 20000 - 10000);
    expect(closeRes.zReport.cashDiffCents).toBe(0);
  });

  test('T2 sale in shift A, close A, open shift B (same user), return on that sale => repo.sumCashMovementsForShift(B) = -refund; sumCashMovementsForShift(A) unchanged (= +sale only); the return document metadata.shiftId === B (not A)', async () => {
    const shiftA = openTestShift(cashierUser.id, 10000);
    const repo = new ShiftsRepository(db);

    const prodId = createProduct('Prod T2', 50, 100, 20);
    const saleDoc = await createSale(prodId, 2, 100, cashierUser.id);
    expect(repo.sumCashMovementsForShift(shiftA.id)).toBe(20000);

    closeTestShift(shiftA.id, 30000);

    const shiftB = openTestShift(cashierUser.id, 15000);
    expect(shiftB.id).not.toBe(shiftA.id);

    const returnRes = await request(app)
      .post('/api/returns')
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(cashierUser.id))
      .send({
        idempotencyKey: nextKey('ret-t2'),
        originalDocId: saleDoc.id,
        items: [{ productId: prodId, returnQty: 1 }],
        refundMethod: 'cash',
      });

    expect(returnRes.status).toBe(200);
    expect(returnRes.body.success).toBe(true);

    const returnDoc = db
      .prepare('SELECT * FROM documents WHERE id = ?')
      .get(returnRes.body.document.id);
    const metadata =
      typeof returnDoc.metadata === 'string' ? JSON.parse(returnDoc.metadata) : returnDoc.metadata;

    expect(metadata.shiftId).toBe(shiftB.id);
    expect(metadata.shiftId).not.toBe(shiftA.id);
    expect(repo.sumCashMovementsForShift(shiftB.id)).toBe(-10000);
    expect(repo.sumCashMovementsForShift(shiftA.id)).toBe(20000);

    closeTestShift(shiftB.id, 5000);
  });

  test('T3 return by a user with no open shift => HTTP 200, return document metadata has NO shiftId, and no shift sums change', async () => {
    const shiftA = openTestShift(cashierUser.id, 10000);
    const repo = new ShiftsRepository(db);

    const prodId = createProduct('Prod T3', 50, 100, 20);
    const saleDoc = await createSale(prodId, 2, 100, cashierUser.id);
    closeTestShift(shiftA.id, 30000);

    // userWithoutShift (id: 2) has no open shift
    expect(repo.findOpenShiftForCashier(userWithoutShift.id)).toBeUndefined();

    const returnRes = await request(app)
      .post('/api/returns')
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(userWithoutShift.id))
      .send({
        idempotencyKey: nextKey('ret-t3'),
        originalDocId: saleDoc.id,
        items: [{ productId: prodId, returnQty: 1 }],
        refundMethod: 'cash',
      });

    expect(returnRes.status).toBe(200);
    expect(returnRes.body.success).toBe(true);

    const returnDoc = db
      .prepare('SELECT * FROM documents WHERE id = ?')
      .get(returnRes.body.document.id);
    const metadata =
      typeof returnDoc.metadata === 'string' ? JSON.parse(returnDoc.metadata) : returnDoc.metadata;

    expect(metadata.shiftId).toBeUndefined();
    expect(repo.sumCashMovementsForShift(shiftA.id)).toBe(20000);
  });

  test('T4 refundMethod credit for a customer with debt => the shift cash movements are unchanged (refund goes to AccountsReceivable, not Cash)', async () => {
    const custId = createCustomer('Cust T4', 100, 0); // 10000 cents debt
    const shift = openTestShift(cashierUser.id, 10000);
    const repo = new ShiftsRepository(db);

    const prodId = createProduct('Prod T4', 50, 100, 20);
    const saleDoc = await createSale(prodId, 2, 100, cashierUser.id, custId);

    const cashBeforeReturn = repo.sumCashMovementsForShift(shift.id);
    expect(cashBeforeReturn).toBe(20000);

    const returnRes = await request(app)
      .post('/api/returns')
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(cashierUser.id))
      .send({
        idempotencyKey: nextKey('ret-t4'),
        originalDocId: saleDoc.id,
        items: [{ productId: prodId, returnQty: 1 }],
        refundMethod: 'credit',
      });

    expect(returnRes.status).toBe(200);
    expect(returnRes.body.success).toBe(true);

    // Cash movement on shift is UNCHANGED because refund went to AccountsReceivable
    expect(repo.sumCashMovementsForShift(shift.id)).toBe(20000);

    const custAfter = db.prepare('SELECT currentDebtCents FROM customers WHERE id = ?').get(custId);
    expect(custAfter.currentDebtCents).toBe(0);

    closeTestShift(shift.id, 30000);
  });

  test('T5 POST /api/customers/:id/payment amountCents 5000 (customer has debt 10000) in an open shift => sumCashMovementsForShift increases by exactly 5000; document metadata has shiftId === the open shift AND still has customerId; customer debt decreases by 5000', async () => {
    const custId = createCustomer('Cust T5', 100, 0); // 10000 cents
    const shift = openTestShift(cashierUser.id, 10000);
    const repo = new ShiftsRepository(db);

    const beforeCash = repo.sumCashMovementsForShift(shift.id);

    const payRes = await request(app)
      .post(`/api/customers/${custId}/payment`)
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(cashierUser.id))
      .send({
        amountCents: 5000,
        amount: 50,
        idempotencyKey: nextKey('pay-t5'),
      });

    expect(payRes.status).toBe(200);
    expect(payRes.body.success).toBe(true);

    const afterCash = repo.sumCashMovementsForShift(shift.id);
    expect(afterCash).toBe(beforeCash + 5000);

    const payDoc = db.prepare('SELECT * FROM documents WHERE id = ?').get(payRes.body.document.id);
    const metadata =
      typeof payDoc.metadata === 'string' ? JSON.parse(payDoc.metadata) : payDoc.metadata;

    expect(metadata.shiftId).toBe(shift.id);
    expect(metadata.customerId).toBe(Number(custId));

    const custAfter = db.prepare('SELECT currentDebtCents FROM customers WHERE id = ?').get(custId);
    expect(custAfter.currentDebtCents).toBe(5000);

    closeTestShift(shift.id, 15000);
  });

  test('T6 the same payment by a user with no open shift => no shiftId in metadata (customerId kept), shift sums unchanged', async () => {
    const custId = createCustomer('Cust T6', 100, 0);
    const shift = openTestShift(cashierUser.id, 10000);
    const repo = new ShiftsRepository(db);
    closeTestShift(shift.id, 10000);

    const shiftSumBefore = repo.sumCashMovementsForShift(shift.id);

    // User without shift
    expect(repo.findOpenShiftForCashier(userWithoutShift.id)).toBeUndefined();

    const payRes = await request(app)
      .post(`/api/customers/${custId}/payment`)
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(userWithoutShift.id))
      .send({
        amountCents: 5000,
        amount: 50,
        idempotencyKey: nextKey('pay-t6'),
      });

    expect(payRes.status).toBe(200);
    expect(payRes.body.success).toBe(true);

    const payDoc = db.prepare('SELECT * FROM documents WHERE id = ?').get(payRes.body.document.id);
    const metadata =
      typeof payDoc.metadata === 'string' ? JSON.parse(payDoc.metadata) : payDoc.metadata;

    expect(metadata.shiftId).toBeUndefined();
    expect(metadata.customerId).toBe(Number(custId));
    expect(repo.sumCashMovementsForShift(shift.id)).toBe(shiftSumBefore);
  });

  test('T7 a forged shiftId in the request body (and in body.metadata) of /api/returns and of /api/customers/:id/payment is ignored', async () => {
    const shift = openTestShift(cashierUser.id, 10000);
    const repo = new ShiftsRepository(db);

    const prodId = createProduct('Prod T7', 50, 100, 20);
    const saleDoc = await createSale(prodId, 2, 100, cashierUser.id);

    // 1. Forged return
    const returnRes = await request(app)
      .post('/api/returns')
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(cashierUser.id))
      .send({
        idempotencyKey: nextKey('ret-t7'),
        originalDocId: saleDoc.id,
        items: [{ productId: prodId, returnQty: 1 }],
        refundMethod: 'cash',
        shiftId: 'FORGED-SHIFT-999',
        metadata: { shiftId: 'FORGED-SHIFT-888' },
      });

    expect(returnRes.status).toBe(200);
    const returnDoc = db
      .prepare('SELECT * FROM documents WHERE id = ?')
      .get(returnRes.body.document.id);
    const retMeta =
      typeof returnDoc.metadata === 'string' ? JSON.parse(returnDoc.metadata) : returnDoc.metadata;
    expect(retMeta.shiftId).toBe(shift.id);
    expect(retMeta.shiftId).not.toBe('FORGED-SHIFT-999');
    expect(retMeta.shiftId).not.toBe('FORGED-SHIFT-888');

    // 2. Forged customer payment
    const custId = createCustomer('Cust T7', 100, 0);
    const payRes = await request(app)
      .post(`/api/customers/${custId}/payment`)
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(cashierUser.id))
      .send({
        amountCents: 5000,
        amount: 50,
        idempotencyKey: nextKey('pay-t7'),
        shiftId: 'FORGED-SHIFT-777',
        metadata: { shiftId: 'FORGED-SHIFT-666' },
      });

    expect(payRes.status).toBe(200);
    const payDoc = db.prepare('SELECT * FROM documents WHERE id = ?').get(payRes.body.document.id);
    const payMeta =
      typeof payDoc.metadata === 'string' ? JSON.parse(payDoc.metadata) : payDoc.metadata;
    expect(payMeta.shiftId).toBe(shift.id);
    expect(payMeta.shiftId).not.toBe('FORGED-SHIFT-777');
    expect(payMeta.shiftId).not.toBe('FORGED-SHIFT-666');

    closeTestShift(shift.id, 25000);
  });

  test('T8 replaying the same idempotencyKey for the return and for the payment does not double count (sum unchanged on replay)', async () => {
    const shift = openTestShift(cashierUser.id, 10000);
    const repo = new ShiftsRepository(db);

    const prodId = createProduct('Prod T8', 50, 100, 20);
    const saleDoc = await createSale(prodId, 2, 100, cashierUser.id);
    expect(repo.sumCashMovementsForShift(shift.id)).toBe(20000);

    // Return replay
    const retKey = nextKey('ret-t8');
    const ret1 = await request(app)
      .post('/api/returns')
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(cashierUser.id))
      .send({
        idempotencyKey: retKey,
        originalDocId: saleDoc.id,
        items: [{ productId: prodId, returnQty: 1 }],
        refundMethod: 'cash',
      });
    expect(ret1.status).toBe(200);
    expect(ret1.body.duplicate).toBeFalsy();
    expect(repo.sumCashMovementsForShift(shift.id)).toBe(10000);

    const ret2 = await request(app)
      .post('/api/returns')
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(cashierUser.id))
      .send({
        idempotencyKey: retKey,
        originalDocId: saleDoc.id,
        items: [{ productId: prodId, returnQty: 1 }],
        refundMethod: 'cash',
      });
    expect(ret2.status).toBe(200);
    expect(ret2.body.duplicate).toBe(true);
    expect(repo.sumCashMovementsForShift(shift.id)).toBe(10000); // Unchanged

    // Payment replay
    const custId = createCustomer('Cust T8', 200, 0); // 20000 cents debt
    const payKey = nextKey('pay-t8');

    const pay1 = await request(app)
      .post(`/api/customers/${custId}/payment`)
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(cashierUser.id))
      .send({
        amountCents: 5000,
        amount: 50,
        idempotencyKey: payKey,
      });
    expect(pay1.status).toBe(200);
    expect(pay1.body.duplicate).toBeFalsy();
    expect(repo.sumCashMovementsForShift(shift.id)).toBe(15000);

    const custDebt1 = db
      .prepare('SELECT currentDebtCents FROM customers WHERE id = ?')
      .get(custId).currentDebtCents;
    expect(custDebt1).toBe(15000);

    const pay2 = await request(app)
      .post(`/api/customers/${custId}/payment`)
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(cashierUser.id))
      .send({
        amountCents: 5000,
        amount: 50,
        idempotencyKey: payKey,
      });
    expect(pay2.status).toBe(200);
    expect(pay2.body.duplicate).toBe(true);
    expect(repo.sumCashMovementsForShift(shift.id)).toBe(15000); // Unchanged

    const custDebt2 = db
      .prepare('SELECT currentDebtCents FROM customers WHERE id = ?')
      .get(custId).currentDebtCents;
    expect(custDebt2).toBe(15000); // Unchanged

    closeTestShift(shift.id, 25000);
  });

  test('T9 return metadata keeps customerId and refundMethod (customer statement via json_extract still works) while shiftId is the current shifts', async () => {
    const custId = createCustomer('Cust T9', 0, 0);
    const shiftA = openTestShift(cashierUser.id, 10000);
    const repo = new ShiftsRepository(db);

    const prodId = createProduct('Prod T9', 50, 100, 20);
    const saleDoc = await createSale(prodId, 2, 100, cashierUser.id, custId);

    const origDocRow = db.prepare('SELECT * FROM documents WHERE id = ?').get(saleDoc.id);
    const origMeta =
      typeof origDocRow.metadata === 'string'
        ? JSON.parse(origDocRow.metadata)
        : origDocRow.metadata;
    expect(origMeta.customerId).toBe(Number(custId));
    expect(origMeta.shiftId).toBe(shiftA.id);

    closeTestShift(shiftA.id, 30000);

    const shiftB = openTestShift(cashierUser.id, 15000);
    expect(shiftB.id).not.toBe(shiftA.id);

    const returnRes = await request(app)
      .post('/api/returns')
      .set('x-test-role', 'admin')
      .set('x-test-uid', String(cashierUser.id))
      .send({
        idempotencyKey: nextKey('ret-t9'),
        originalDocId: saleDoc.id,
        items: [{ productId: prodId, returnQty: 1 }],
        refundMethod: 'cash',
      });

    expect(returnRes.status).toBe(200);
    expect(returnRes.body.success).toBe(true);

    const returnDocRow = db
      .prepare('SELECT * FROM documents WHERE id = ?')
      .get(returnRes.body.document.id);
    const retMeta =
      typeof returnDocRow.metadata === 'string'
        ? JSON.parse(returnDocRow.metadata)
        : returnDocRow.metadata;

    expect(retMeta.customerId).toBe(Number(custId));
    expect(retMeta.refundMethod).toBe('cash');
    expect(retMeta.shiftId).toBe(shiftB.id);
    expect(retMeta.shiftId).not.toBe(shiftA.id);

    // Verify json_extract queries works
    const extracted = db
      .prepare(
        `SELECT json_extract(metadata, '$.customerId') as cid, json_extract(metadata, '$.shiftId') as sid FROM documents WHERE id = ?`
      )
      .get(returnRes.body.document.id);

    expect(extracted.cid).toBe(Number(custId));
    expect(extracted.sid).toBe(shiftB.id);

    closeTestShift(shiftB.id, 5000);
  });
});
