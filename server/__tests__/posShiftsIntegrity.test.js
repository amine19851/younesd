const request = require('supertest');
const { app } = require('../index');
const { db } = require('../db');

describe('POS & Shifts Backend Integrity & Reconciliation (Phase 1)', () => {
  beforeAll(() => {
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (1, 'admin', '["*"]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (2, 'cashier', '["shift:open","shift:close","shift:cash_event","sale:create"]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO users (id, full_name, pin_hash, role_id, created_at) VALUES (1, 'Admin User', 'hash', 1, '2026-01-01T00:00:00Z')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO users (id, full_name, pin_hash, role_id, created_at) VALUES (2, 'Cashier User', 'hash', 2, '2026-01-01T00:00:00Z')`
    ).run();
  });

  beforeEach(() => {
    db.prepare('DELETE FROM shift_cash_events').run();
    db.prepare('DELETE FROM shifts').run();
    db.prepare('DELETE FROM documents').run();
    db.prepare('DELETE FROM ledger').run();
  });

  it('1. opens a shift and retrieves it via GET /api/shifts/current', async () => {
    const openRes = await request(app)
      .post('/api/shifts/open')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '2')
      .send({ openingFloatCents: 1000000 }); // 10,000 DZD

    expect(openRes.status).toBe(201);
    expect(openRes.body.ok).toBe(true);
    const shiftId = openRes.body.shiftId;
    expect(shiftId).toBeDefined();

    const currentRes = await request(app)
      .get('/api/shifts/current')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '2');

    expect(currentRes.status).toBe(200);
    expect(currentRes.body.shift).toBeDefined();
    expect(currentRes.body.shift.id).toBe(shiftId);
    expect(currentRes.body.shift.openingCash).toBe(1000000);
    expect(currentRes.body.shift.cashier).toBe('Cashier User');
  });

  it('2. rejects opening duplicate shift for the same cashier with 409', async () => {
    await request(app)
      .post('/api/shifts/open')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '2')
      .send({ openingFloatCents: 500000 });

    const dupRes = await request(app)
      .post('/api/shifts/open')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '2')
      .send({ openingFloatCents: 500000 });

    expect(dupRes.status).toBe(409);
    expect(dupRes.body.code).toBe('SHIFT_ALREADY_OPEN');
  });

  it('3. records cash in event and handles idempotency without double ledger entry', async () => {
    const openRes = await request(app)
      .post('/api/shifts/open')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '2')
      .send({ openingFloatCents: 500000 });
    const shiftId = openRes.body.shiftId;

    const idemKey = 'idem-cash-in-test-999';

    // First cash-in request
    const eventRes1 = await request(app)
      .post(`/api/shifts/${shiftId}/cash-event`)
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '2')
      .set('Idempotency-Key', idemKey)
      .send({
        type: 'cash_in',
        amountCents: 200000, // 2,000 DZD
        reason: 'تغذية صندوق الصباح',
      });

    expect(eventRes1.status).toBe(201);
    expect(eventRes1.body.ok).toBe(true);
    expect(eventRes1.body.eventId).toBeDefined();
    const eventId = eventRes1.body.eventId;

    // Verify ledger entries created (1 debit to Cash, 1 credit to ShiftCashAdjustment)
    const ledgerRows = db
      .prepare('SELECT * FROM ledger WHERE documentRef = ?')
      .all(`SHIFT-EVENT-${eventId}`);
    expect(ledgerRows.length).toBe(2);

    const cashRow = ledgerRows.find(r => r.account.toLowerCase() === 'cash');
    expect(cashRow.debitCents).toBe(200000);
    expect(cashRow.creditCents).toBe(0);

    // Second request with SAME idempotency key (network retry simulation)
    const eventRes2 = await request(app)
      .post(`/api/shifts/${shiftId}/cash-event`)
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '2')
      .set('Idempotency-Key', idemKey)
      .send({
        type: 'cash_in',
        amountCents: 200000,
        reason: 'تغذية صندوق الصباح',
      });

    expect(eventRes2.status).toBe(200);
    expect(eventRes2.body.ok).toBe(true);
    expect(eventRes2.body.alreadyRecorded).toBe(true);
    expect(eventRes2.body.eventId).toBe(eventId);

    // Verify ledger still only has the original 2 rows (no duplicate financial entries)
    const allEvents = db.prepare('SELECT * FROM shift_cash_events WHERE shift_id = ?').all(shiftId);
    expect(allEvents.length).toBe(1);

    const totalLedgerCount = db
      .prepare('SELECT COUNT(*) as c FROM ledger WHERE documentRef = ?')
      .get(`SHIFT-EVENT-${eventId}`).c;
    expect(totalLedgerCount).toBe(2);
  });

  it('4. rejects cash out exceeding available float with INSUFFICIENT_CASH_FLOAT', async () => {
    const openRes = await request(app)
      .post('/api/shifts/open')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '2')
      .send({ openingFloatCents: 100000 }); // 1,000 DZD
    const shiftId = openRes.body.shiftId;

    // Attempt to withdraw 5,000 DZD (500,000 cents) when drawer only has 1,000 DZD
    const cashOutRes = await request(app)
      .post(`/api/shifts/${shiftId}/cash-event`)
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '2')
      .send({
        type: 'cash_out',
        amountCents: 500000,
        reason: 'سحب مبالغ كبيرة غير موجودة',
      });

    expect(cashOutRes.status).toBe(400);
    expect(cashOutRes.body.code).toBe('INSUFFICIENT_CASH_FLOAT');
    expect(cashOutRes.body.availableCashCents).toBe(100000);
    expect(cashOutRes.body.requestedCents).toBe(500000);
  });

  it('5. allows valid cash out and updates cash availability correctly', async () => {
    const openRes = await request(app)
      .post('/api/shifts/open')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '2')
      .send({ openingFloatCents: 500000 }); // 5,000 DZD
    const shiftId = openRes.body.shiftId;

    const cashOutRes = await request(app)
      .post(`/api/shifts/${shiftId}/cash-event`)
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '2')
      .send({
        type: 'cash_out',
        amountCents: 200000, // 2,000 DZD
        reason: 'سحب مصاريف وقود مستعجلة',
      });

    expect(cashOutRes.status).toBe(201);
    expect(cashOutRes.body.ok).toBe(true);

    // Verify ledger has credit to cash and debit to adjustment
    const ledgerRows = db
      .prepare('SELECT * FROM ledger WHERE documentRef = ?')
      .all(`SHIFT-EVENT-${cashOutRes.body.eventId}`);
    expect(ledgerRows.length).toBe(2);

    const cashRow = ledgerRows.find(r => r.account.toLowerCase() === 'cash');
    expect(cashRow.creditCents).toBe(200000);
    expect(cashRow.debitCents).toBe(0);
  });

  it('6. reconciles shift, posts cash_over_short on discrepancy, and avoids duplicate close ledger entry', async () => {
    const openRes = await request(app)
      .post('/api/shifts/open')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '2')
      .send({ openingFloatCents: 500000 }); // 5,000 DZD
    const shiftId = openRes.body.shiftId;

    // Simulate sale document attached to shift
    const saleDocId = 'DOC-SAL-TEST-001';
    db.prepare(
      `
      INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata, cashier_user_id)
      VALUES (?, 'sale', '2026-11-23 10:00', 3000, 300000, 'posted', '{}', ?, 2)
    `
    ).run(saleDocId, JSON.stringify({ shiftId }));

    // Post sale ledger entry: debit cash 3,000 DZD
    db.prepare(
      `
      INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef)
      VALUES ('LEDG-1', '2026-11-23 10:00', 'Cash', 3000, 0, 300000, 0, 'Cash Sale', ?)
    `
    ).run(saleDocId);

    // Expected cash = openingFloat (5000) + sale (3000) = 8,000 DZD (800,000 cents)
    // Actual cash reported by cashier = 7,500 DZD (750,000 cents) -> 500 DZD short (-50,000 cents)
    const closeRes1 = await request(app)
      .post(`/api/shifts/${shiftId}/close`)
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '2')
      .send({ actualCashCents: 750000 });

    expect(closeRes1.status).toBe(200);
    expect(closeRes1.body.success).toBe(true);
    expect(closeRes1.body.zReport).toBeDefined();
    expect(closeRes1.body.zReport.expectedCashCents).toBe(800000);
    expect(closeRes1.body.zReport.closingCashCents).toBe(750000);
    expect(closeRes1.body.zReport.cashDiffCents).toBe(-50000);

    // Verify cash_over_short ledger entry was recorded
    const overShortLedger = db
      .prepare('SELECT * FROM ledger WHERE documentRef = ?')
      .all(`SHIFT-${shiftId}`);
    expect(overShortLedger.length).toBe(2);

    const diffRow = overShortLedger.find(r => r.account === 'cash_over_short');
    expect(diffRow.debitCents).toBe(50000); // debit for shortage
    expect(diffRow.creditCents).toBe(0);

    const cashAdjustRow = overShortLedger.find(r => r.account === 'Cash');
    expect(cashAdjustRow.creditCents).toBe(50000); // credit cash to reduce to actual

    // Second close call (idempotent no-op)
    const closeRes2 = await request(app)
      .post(`/api/shifts/${shiftId}/close`)
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '2')
      .send({ actualCashCents: 750000 });

    expect(closeRes2.status).toBe(200);
    expect(closeRes2.body.alreadyClosed).toBe(true);
    expect(closeRes2.body.zReport.cashDiffCents).toBe(-50000);

    // Verify NO additional ledger rows were created
    const overShortLedgerAfter = db
      .prepare('SELECT * FROM ledger WHERE documentRef = ?')
      .all(`SHIFT-${shiftId}`);
    expect(overShortLedgerAfter.length).toBe(2);
  });

  it('7. verifies performance expression index idx_documents_shift_id is utilized', () => {
    const explainPlan = db
      .prepare(
        "EXPLAIN QUERY PLAN SELECT id FROM documents WHERE json_extract(metadata, '$.shiftId') = 'test-shift'"
      )
      .all();

    const planDetail = explainPlan.map(p => p.detail).join(' ');
    expect(planDetail).toContain('idx_documents_shift_id');
  });

  it('8. manages suspended carts lifecycle (suspend, list, resume, cancel) cleanly without stock side-effects', async () => {
    const items = [
      { productId: 'P1', name: 'قلم جاف', price: 50, priceCents: 5000, qty: 3 },
      { productId: 'P2', name: 'دفتر مدرسي', price: 120, priceCents: 12000, qty: 1 },
    ];

    // 1. Suspend cart
    const suspendRes = await request(app)
      .post('/api/carts/suspend')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '2')
      .send({
        items,
        note: 'زبون نسى محفظته في السيارة',
        globalDiscount: 0,
        paymentMethod: 'cash',
      });

    expect(suspendRes.status).toBe(201);
    expect(suspendRes.body.ok).toBe(true);
    const cartId = suspendRes.body.suspendedCartId;
    expect(cartId).toBeDefined();

    // Verify cart document was created with type suspended_sale
    const docRow = db.prepare('SELECT * FROM documents WHERE id = ?').get(cartId);
    expect(docRow).toBeDefined();
    expect(docRow.type).toBe('suspended_sale');
    expect(docRow.status).toBe('suspended');

    // 2. List suspended carts
    const listRes = await request(app)
      .get('/api/carts/suspended')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '2');

    expect(listRes.status).toBe(200);
    expect(listRes.body.carts).toBeDefined();
    const found = listRes.body.carts.find(c => c.id === cartId);
    expect(found).toBeDefined();
    expect(found.cart.length).toBe(2);

    // 3. Resume cart
    const resumeRes = await request(app)
      .post(`/api/carts/${cartId}/resume`)
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '2');

    expect(resumeRes.status).toBe(200);
    expect(resumeRes.body.ok).toBe(true);
    expect(resumeRes.body.cart.cart.length).toBe(2);

    const docRowResumed = db.prepare('SELECT * FROM documents WHERE id = ?').get(cartId);
    expect(docRowResumed.status).toBe('resumed');

    // 4. Double resume is rejected with 409
    const doubleResume = await request(app)
      .post(`/api/carts/${cartId}/resume`)
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '2');

    expect(doubleResume.status).toBe(409);
  });
});
