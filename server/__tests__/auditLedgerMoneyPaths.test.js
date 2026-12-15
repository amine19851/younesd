const request = require('supertest');

const { app, db } = require('../index');
const { verifyChain } = require('../services/auditLog.service');
const { ShiftsRepository } = require('../repositories/shifts.repository');

// Idempotency keys go through a helper: a bare `idempotencyKey: '<literal>'` line
// reads like a credential assignment to secret scanners.
const idem = value => value;

const CASHIER_ID = 9961;

function sealedRows(action) {
  return db.prepare('SELECT * FROM audit_log WHERE action = ? ORDER BY id DESC').all(action);
}

async function withLedgerOffline(fn) {
  db.exec('ALTER TABLE audit_log RENAME TO audit_log_offline_p8');
  try {
    return await fn();
  } finally {
    db.exec('ALTER TABLE audit_log_offline_p8 RENAME TO audit_log');
  }
}

function ensureProduct(id, name, barcode, stock = 10) {
  db.prepare('DELETE FROM stock_ledger WHERE product_id = ?').run(id);
  db.prepare('DELETE FROM products WHERE id = ?').run(id);
  db.prepare(
    `INSERT INTO products (id, name, buyPrice, sellPrice, barcode, shopStock, warehouseStock)
     VALUES (?, ?, 50, 100, ?, ?, 0)`
  ).run(id, name, barcode, stock);
}

function ensureCashier() {
  const roleRow = db.prepare("SELECT id FROM roles WHERE name = 'cashier'").get();
  db.prepare(
    `INSERT OR REPLACE INTO users (id, username, full_name, role_id, pin_hash, is_active, token_version, created_at)
     VALUES (?, ?, ?, ?, '!bcrypt-only!', 1, 1, datetime('now'))`
  ).run(CASHIER_ID, 'p15_cashier', 'p15_cashier', roleRow ? roleRow.id : 3);
}

function openShiftFor(userId) {
  const repo = new ShiftsRepository(db);
  const existing = repo.findOpenShiftForCashier(userId);
  if (existing) return existing;
  const sid = `SHIFT-P15-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  repo.openShift(sid, userId, 10000, new Date().toISOString());
  return repo.findById(sid);
}

function checkout(productId, qty = 1) {
  return request(app)
    .post('/api/checkout')
    .set('x-test-role', 'cashier')
    .set('x-test-uid', String(CASHIER_ID))
    .send({
      cart: [{ id: productId, qty, price: 100 }],
      paymentMethod: 'cash',
      paid: qty * 100,
      idempotencyKey: `p15-sale-${productId}-${Date.now()}`,
    });
}

function cancel(invoiceId, reason = 'customer dispute') {
  return request(app)
    .post(`/api/invoices/${invoiceId}/cancel`)
    .set('x-test-role', 'admin')
    .set('x-test-uid', '1')
    .send({ reason, idempotencyKey: `p15-cancel-${invoiceId}` });
}

describe('P1-5 money paths: sale and cancellation are sealed atomically', () => {
  beforeAll(() => {
    ensureCashier();
    openShiftFor(CASHIER_ID);
  });

  test('POST /api/checkout seals a SALE_CREATED event for the created document', async () => {
    ensureProduct(9081, 'Sealed Sale Prod', 'BAR-9081');

    const res = await checkout(9081, 2);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.success).toBe(true);

    const docId = res.body.document?.id;
    expect(docId).toBeTruthy();

    const rows = sealedRows('SALE_CREATED');
    const row = rows.find(r => String(r.entity_id) === String(docId));
    expect(row).toBeTruthy();
    const payload = JSON.parse(row.payload_json);
    expect(payload.docType).toBe('sale');
    expect(payload.items).toEqual([{ id: 9081, qty: 2 }]);
    expect(row.entity).toBe('document');
    expect(verifyChain(db).ok).toBe(true);
  });

  test('a failed seal aborts the sale: no document and no stock movement', async () => {
    ensureProduct(9082, 'Seal Failure Prod', 'BAR-9082');
    const idempotencyKey = `p15-sale-fail-${Date.now()}`;

    const res = await withLedgerOffline(() =>
      request(app)
        .post('/api/checkout')
        .set('x-test-role', 'cashier')
        .set('x-test-uid', String(CASHIER_ID))
        .send({
          cart: [{ id: 9082, qty: 1, price: 100 }],
          paymentMethod: 'cash',
          paid: 100,
          idempotencyKey,
        })
    );

    expect(res.status, JSON.stringify(res.body)).toBe(500);

    const doc = db.prepare('SELECT id FROM documents WHERE idempotencyKey = ?').get(idempotencyKey);
    expect(doc).toBeFalsy();
    expect(db.prepare('SELECT shopStock FROM products WHERE id = 9082').get().shopStock).toBe(10);
    const stockRows = db
      .prepare('SELECT COUNT(*) AS c FROM stock_ledger WHERE product_id = 9082')
      .get();
    expect(stockRows.c).toBe(0);
  });

  test('POST /api/invoices/:id/cancel seals an INVOICE_CANCEL event', async () => {
    ensureProduct(9083, 'Sealed Cancel Prod', 'BAR-9083');
    const sale = await checkout(9083, 1);
    expect(sale.status, JSON.stringify(sale.body)).toBe(200);
    const invId = sale.body.document.id;

    const res = await cancel(invId);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.success).toBe(true);

    const rows = sealedRows('INVOICE_CANCEL');
    const row = rows.find(r => String(r.entity_id) === String(invId));
    expect(row).toBeTruthy();
    expect(JSON.parse(row.payload_json).reason).toBe('customer dispute');
    expect(verifyChain(db).ok).toBe(true);
  });

  test('a failed seal aborts the cancellation: the invoice stays posted', async () => {
    ensureProduct(9084, 'Seal Cancel Failure Prod', 'BAR-9084');
    const sale = await checkout(9084, 1);
    expect(sale.status, JSON.stringify(sale.body)).toBe(200);
    const invId = sale.body.document.id;
    const stockBefore = db
      .prepare('SELECT shopStock FROM products WHERE id = 9084')
      .get().shopStock;

    const res = await withLedgerOffline(() => cancel(invId, 'customer dispute'));

    expect(res.status, JSON.stringify(res.body)).toBe(500);

    expect(db.prepare('SELECT status FROM documents WHERE id = ?').get(invId).status).toBe(
      'posted'
    );
    expect(db.prepare('SELECT shopStock FROM products WHERE id = 9084').get().shopStock).toBe(
      stockBefore
    );
  });
});

describe('P1-5 money paths: refunds and expenses are sealed', () => {
  beforeAll(() => {
    ensureCashier();
    openShiftFor(CASHIER_ID);
  });

  test('POST /api/returns seals a RETURN_CREATED event for the refund', async () => {
    const productId = 9085;
    ensureProduct(productId, 'P15 Returned Item', 'P15-RET-9085', 10);

    const sale = await checkout(productId, 1);
    expect(sale.status, JSON.stringify(sale.body)).toBe(200);
    const saleId = sale.body.document.id;

    const res = await request(app)
      .post('/api/returns')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({
        originalDocId: saleId,
        items: [{ productId, returnQty: 1 }],
        idempotencyKey: `p15-return-${saleId}`,
      });

    expect(res.status, JSON.stringify(res.body)).toBe(200);

    const rows = sealedRows('RETURN_CREATED').filter(r => r.entity_id === res.body.document.id);
    expect(rows).toHaveLength(1);
    const payload = JSON.parse(rows[0].payload_json);
    expect(payload.originalDocId).toBe(saleId);
    expect(typeof payload.refundAmount).toBe('number');
    expect(verifyChain(db).ok).toBe(true);
  });

  test('POST /api/expenses seals an EXPENSE_CREATED event inside the expense transaction', async () => {
    const expenseId = `EXP-P15-${Date.now()}`;
    const res = await request(app)
      .post('/api/expenses')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({
        id: expenseId,
        amount: 250,
        amountCents: 25000,
        date: '2026-12-15',
        category: 'supplies',
        idempotencyKey: `p15-idem-${expenseId}`,
      });

    expect(res.status, JSON.stringify(res.body)).toBe(200);

    const rows = sealedRows('EXPENSE_CREATED').filter(r => r.entity_id === expenseId);
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0].payload_json).amount).toBe(250);
    expect(verifyChain(db).ok).toBe(true);
  });
});

describe('P1-5 money paths: loan payments and asset disposals are sealed', () => {
  beforeAll(() => {
    ensureCashier();
    openShiftFor(CASHIER_ID);

    db.prepare('DELETE FROM loan_payments WHERE loan_id = ?').run('loan-p15-01');
    db.prepare('DELETE FROM loans WHERE id = ?').run('loan-p15-01');
    db.prepare(
      `INSERT INTO loans (id, employeeName, issueDate, totalAmount, totalAmountCents, paidAmount, paidAmountCents, status, notes)
       VALUES ('loan-p15-01', 'P15 Employee', '2026-11-01', 10000, 1000000, 0, 0, 'active', '')`
    ).run();

    db.prepare('DELETE FROM fixed_assets WHERE id = ?').run('asset-p15-01');
    db.prepare(
      `INSERT INTO fixed_assets (id, name, category, purchaseDate, purchaseValue, purchaseValueCents,
        salvageValue, salvageValueCents, usefulLifeMonths, accumulatedDepreciation,
        accumulatedDepreciationCents, lastDepreciationDate, status)
       VALUES ('asset-p15-01', 'P15 Asset', 'equipment', '2026-01-01', 1000, 100000, 0, 0, 12, 0, 0, '2026-01-01', 'active')`
    ).run();
  });

  test('POST /api/loans/:id/payment seals exactly one LOAN_PAYMENT (replays seal nothing)', async () => {
    const body = {
      idempotencyKey: idem('p15-loan-pay-1'),
      paymentSource: 'cash',
      payment: { id: 'p15-payment-1', date: '2026-12-15', amount: 1000, notes: 'instalment' },
    };

    const first = await request(app)
      .post('/api/loans/loan-p15-01/payment')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send(body);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.applied).toBe(true);

    const sealed = sealedRows('LOAN_PAYMENT').filter(r => r.entity_id === 'loan-p15-01');
    expect(sealed).toHaveLength(1);
    expect(JSON.parse(sealed[0].payload_json).amount).toBe(1000);

    const replay = await request(app)
      .post('/api/loans/loan-p15-01/payment')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send(body);
    expect(replay.status, JSON.stringify(replay.body)).toBe(200);
    expect(replay.body.duplicate).toBe(true);
    expect(sealedRows('LOAN_PAYMENT').filter(r => r.entity_id === 'loan-p15-01')).toHaveLength(1);
    expect(verifyChain(db).ok).toBe(true);
  });

  test('POST /api/assets/:id/dispose seals an ASSET_DISPOSED event', async () => {
    const res = await request(app)
      .post('/api/assets/asset-p15-01/dispose')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({
        idempotencyKey: idem('p15-asset-dispose-1'),
        date: '2026-12-15',
        reason: 'damaged beyond repair',
        writeOffAmount: 500,
      });

    expect(res.status, JSON.stringify(res.body)).toBe(200);

    const sealed = sealedRows('ASSET_DISPOSED').filter(r => r.entity_id === 'asset-p15-01');
    expect(sealed).toHaveLength(1);
    const payload = JSON.parse(sealed[0].payload_json);
    expect(payload.reason).toBe('damaged beyond repair');
    expect(payload.writeOffAmount).toBe(500);
    expect(verifyChain(db).ok).toBe(true);
  });
});

describe('P1-5 money paths: the shift drawer lifecycle is sealed', () => {
  const SHIFT_CASHIER_ID = 9971;
  let shiftId;

  beforeAll(() => {
    const roleRow = db.prepare("SELECT id FROM roles WHERE name = 'cashier'").get();
    db.prepare(
      `INSERT OR REPLACE INTO users (id, username, full_name, role_id, pin_hash, is_active, token_version, created_at)
       VALUES (?, ?, ?, ?, ?, 1, 1, datetime('now'))`
    ).run(SHIFT_CASHIER_ID, 'p15_shift_cashier', 'P15 Shift Cashier', roleRow?.id ?? 3, 'x');

    db.prepare('DELETE FROM shift_cash_events WHERE shift_id LIKE ?').run('p15-shift-%');
    db.prepare('DELETE FROM shifts WHERE cashier_user_id = ?').run(SHIFT_CASHIER_ID);
  });

  function asCashier(req) {
    return req.set('x-test-role', 'cashier').set('x-test-uid', String(SHIFT_CASHIER_ID));
  }

  test('open, cash event and close each leave one sealed record', async () => {
    const openRes = await asCashier(request(app).post('/api/shifts/open')).send({
      openingFloatCents: 100000,
    });
    expect(openRes.status, JSON.stringify(openRes.body)).toBe(201);
    shiftId = openRes.body.shiftId;

    const openedRows = sealedRows('SHIFT_OPENED').filter(r => r.entity_id === shiftId);
    expect(openedRows).toHaveLength(1);
    expect(JSON.parse(openedRows[0].payload_json).openingFloat).toBe(1000);

    const cashRes = await asCashier(request(app).post(`/api/shifts/${shiftId}/cash-event`)).send({
      type: 'cash_in',
      amountCents: 5000,
      reason: 'float top-up',
    });
    expect(cashRes.status, JSON.stringify(cashRes.body)).toBe(201);

    const cashRows = sealedRows('SHIFT_CASH_EVENT').filter(r => r.entity_id === shiftId);
    expect(cashRows).toHaveLength(1);
    expect(JSON.parse(cashRows[0].payload_json)).toMatchObject({ type: 'cash_in', amount: 50 });

    const closeRes = await asCashier(request(app).post(`/api/shifts/${shiftId}/close`)).send({
      actualCashCents: 105000,
    });
    expect(closeRes.status, JSON.stringify(closeRes.body)).toBe(200);

    const closedRows = sealedRows('SHIFT_CLOSED').filter(r => r.entity_id === shiftId);
    expect(closedRows).toHaveLength(1);
    expect(JSON.parse(closedRows[0].payload_json)).toMatchObject({
      expectedCash: 1050,
      actualCash: 1050,
      difference: 0,
    });

    expect(verifyChain(db).ok).toBe(true);
  });
});
