const request = require('supertest');
const { app } = require('../index');
const { db } = require('../db');

describe('Treasury Balances API (Phase 2)', () => {
  beforeEach(() => {
    db.prepare('DELETE FROM ledger WHERE id LIKE ?').run('test-trf-%');
  });

  afterEach(() => {
    db.prepare('DELETE FROM ledger WHERE id LIKE ?').run('test-trf-%');
  });

  it('rejects unauthorized roles with 403', async () => {
    const resCashier = await request(app)
      .get('/api/treasury/balances')
      .set('x-test-role', 'cashier');
    expect(resCashier.status).toBe(403);

    const resNone = await request(app).get('/api/treasury/balances').set('x-test-role', 'guest');
    expect(resNone.status).toBe(403);
  });

  it('allows manager and admin roles and returns accurate balances', async () => {
    const resAdmin = await request(app).get('/api/treasury/balances').set('x-test-role', 'admin');
    expect(resAdmin.status).toBe(200);
    expect(resAdmin.body.success).toBe(true);
    expect(resAdmin.body.balances).toBeDefined();

    const resManager = await request(app)
      .get('/api/treasury/balances')
      .set('x-test-role', 'manager');
    expect(resManager.status).toBe(200);
    expect(resManager.body.success).toBe(true);
  });

  it('computes exact balances and liquidity from ledger debit/credit cents', async () => {
    const now = new Date().toISOString();
    const insertLedger = db.prepare(
      'INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );

    // Initial balances before our additions
    const initialRes = await request(app).get('/api/treasury/balances').set('x-test-role', 'admin');
    const initCash = initialRes.body.balances.cash.balanceCents;
    const initSafe = initialRes.body.balances.safe.balanceCents;
    const initBank = initialRes.body.balances.bank.balanceCents;

    // Add +5000 DZD to Cash (debit: 500000 cents)
    insertLedger.run('test-trf-1', now, 'cash', 5000, 0, 500000, 0, 'Sale deposit', 'DOC-1');

    // Transfer 2000 DZD from Cash to Safe (Cash credit 200000, Safe debit 200000)
    insertLedger.run('test-trf-2', now, 'cash', 0, 2000, 0, 200000, 'Safe transfer', 'DOC-2');
    insertLedger.run('test-trf-3', now, 'safe', 2000, 0, 200000, 0, 'Safe transfer', 'DOC-2');

    // Deposit 1000 DZD into Bank from Safe (Safe credit 100000, Bank debit 100000)
    insertLedger.run('test-trf-4', now, 'safe', 0, 1000, 0, 100000, 'Bank deposit', 'DOC-3');
    insertLedger.run('test-trf-5', now, 'bank', 1000, 0, 100000, 0, 'Bank deposit', 'DOC-3');

    const res = await request(app).get('/api/treasury/balances').set('x-test-role', 'admin');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    // Expected changes:
    // Cash: +5000 - 2000 = +3000 DZD (+300000 cents)
    // Safe: +2000 - 1000 = +1000 DZD (+100000 cents)
    // Bank: +1000 DZD (+100000 cents)
    // Total liquidity change: +5000 DZD (+500000 cents)
    expect(res.body.balances.cash.balanceCents).toBe(initCash + 300000);
    expect(res.body.balances.cash.balance).toBe((initCash + 300000) / 100);

    expect(res.body.balances.safe.balanceCents).toBe(initSafe + 100000);
    expect(res.body.balances.safe.balance).toBe((initSafe + 100000) / 100);

    expect(res.body.balances.bank.balanceCents).toBe(initBank + 100000);
    expect(res.body.balances.bank.balance).toBe((initBank + 100000) / 100);

    expect(res.body.totalLiquidityCents).toBe(
      res.body.balances.cash.balanceCents +
        res.body.balances.safe.balanceCents +
        res.body.balances.bank.balanceCents
    );
  });

  it('includes 10-char YYYY-MM-DD same-day ledger entries in GET /api/sync/ledger cursor queries', async () => {
    const insertLedger = db.prepare(
      'INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    insertLedger.run(
      'test-trf-ymd-1',
      '2026-11-26',
      'expense',
      1500,
      0,
      150000,
      0,
      '10-char expense entry',
      'DOC-EXP-YMD-1'
    );

    const res = await request(app)
      .get('/api/sync/ledger?since=2026-11-26%2000%3A00%3A01')
      .set('x-test-role', 'admin');

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.ledger)).toBe(true);
    expect(res.body.ledger.some(r => r.id === 'test-trf-ymd-1')).toBe(true);
  });
});
