const request = require('supertest');
const { app } = require('../index');
const { db } = require('../db');

describe('Wave POS-TX-4 — Open-Shift Drawer Cash Float Guard (INSUFFICIENT_CASH_FLOAT)', () => {
  beforeAll(() => {
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (1, 'admin', '["*"]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (3, 'cashier', '["*"]')`
    ).run();
    db.prepare(
      `INSERT OR REPLACE INTO users (id, username, full_name, pin_hash, role_id, is_active, created_at)
       VALUES (21, 'cashier_tx4', 'Cashier TX4', 'hash', 3, 1, '2026-01-01T00:00:00Z')`
    ).run();
  });

  beforeEach(() => {
    db.prepare('DELETE FROM ledger').run();
    db.prepare('DELETE FROM documents').run();
    db.prepare('DELETE FROM shifts').run();
    db.prepare("DELETE FROM suppliers WHERE id = 'sup-tx4-1'").run();
    db.prepare(
      `INSERT INTO suppliers (id, name, balanceCents, isArchived, status)
       VALUES ('sup-tx4-1', 'مورد السيولة', 1000000, 0, 'active')`
    ).run();
  });

  function openShift(openingFloatCents) {
    return request(app)
      .post('/api/shifts/open')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '21')
      .send({ openingFloatCents });
  }

  function makeCashflowBody(docId, amountDzd, type, account = 'cash', idem = `idem-${docId}`) {
    const amountCents = amountDzd * 100;
    const now = new Date().toISOString();
    return {
      cart: [],
      total: amountDzd,
      totalCents: amountCents,
      paymentMethod: 'cash',
      idempotencyKey: idem,
      newDoc: {
        id: docId,
        type: 'cashflow',
        date: now,
        amount: amountDzd,
        amountCents,
        status: 'مكتمل',
        details: 'مصروف اختباري',
        metadata: {},
      },
      entries: [
        {
          id: `LED-${docId}-1`,
          date: now,
          account,
          debit: type === 'in' ? amountDzd : 0,
          credit: type === 'out' ? amountDzd : 0,
          debitCents: type === 'in' ? amountCents : 0,
          creditCents: type === 'out' ? amountCents : 0,
          description: 'حركة اختبارية',
          documentRef: docId,
        },
        {
          id: `LED-${docId}-2`,
          date: now,
          account: type === 'in' ? 'equity' : 'expense',
          debit: type === 'out' ? amountDzd : 0,
          credit: type === 'in' ? amountDzd : 0,
          debitCents: type === 'out' ? amountCents : 0,
          creditCents: type === 'in' ? amountCents : 0,
          description: 'حركة اختبارية',
          documentRef: docId,
        },
      ],
    };
  }

  it('1. blocks POS cashflow payout exceeding open-shift drawer cash with 409 INSUFFICIENT_CASH_FLOAT and allows payouts within float or after Pay-In', async () => {
    const sh = await openShift(50000); // 500 DZD float
    expect([200, 201]).toContain(sh.status);

    // Try withdrawing 800 DZD (> 500 DZD) -> 409 INSUFFICIENT_CASH_FLOAT
    const blocked = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '21')
      .send(makeCashflowBody('CF-TX4-OVER', 800, 'out'));
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('INSUFFICIENT_CASH_FLOAT');
    expect(blocked.body.availableCashCents).toBe(50000);
    expect(blocked.body.requestedCents).toBe(80000);

    // Pay-In +500 DZD -> drawer now has 1,000 DZD
    const payIn = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '21')
      .send(makeCashflowBody('CF-TX4-IN', 500, 'in'));
    expect(payIn.status).toBe(200);

    // Now withdrawing 800 DZD succeeds!
    const ok = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '21')
      .send(makeCashflowBody('CF-TX4-OK', 800, 'out'));
    expect(ok.status).toBe(200);
    expect(ok.body.success).toBe(true);
  });

  it('2. blocks cash supplier payout exceeding open-shift drawer cash, while allowing Safe/Bank or payouts with no open shift', async () => {
    const sh = await openShift(30000); // 300 DZD float
    expect([200, 201]).toContain(sh.status);

    // Cash supplier payout of 500 DZD -> 409 INSUFFICIENT_CASH_FLOAT
    const blockedSup = await request(app)
      .post('/api/suppliers/sup-tx4-1/payment')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '21')
      .send({
        amountCents: 50000,
        paymentMethod: 'cash',
        idempotencyKey: 'tx4-sup-over',
      });
    expect(blockedSup.status).toBe(409);
    expect(blockedSup.body.code).toBe('INSUFFICIENT_CASH_FLOAT');
    expect(blockedSup.body.availableCashCents).toBe(30000);
    expect(blockedSup.body.requestedCents).toBe(50000);

    // Safe payment of 500 DZD is NOT blocked by drawer cash float!
    const safeSup = await request(app)
      .post('/api/suppliers/sup-tx4-1/payment')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '21')
      .send({
        amountCents: 50000,
        paymentMethod: 'safe',
        idempotencyKey: 'tx4-sup-safe',
      });
    expect(safeSup.status).toBe(200);

    // Close/remove shift -> cash supplier payment without an open shift is NOT blocked
    db.prepare('DELETE FROM shifts').run();
    const noShiftSup = await request(app)
      .post('/api/suppliers/sup-tx4-1/payment')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '21')
      .send({
        amountCents: 50000,
        paymentMethod: 'cash',
        idempotencyKey: 'tx4-sup-noshift',
      });
    expect(noShiftSup.status).toBe(200);
  });
});
