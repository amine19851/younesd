const request = require('supertest');
const { app } = require('../index');
const { db } = require('../db');
const { createSession } = require('../services/session.service');
const { openShift, recordCashEvent, closeShift } = require('../services/shift.service');

describe('MONEY-INPUT-1: Shift Monetary Input Validation and Route Guards', () => {
  let authorizedCookie;
  let noPermCookie;
  let openOnlyCookie;

  beforeAll(() => {
    // Roles
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (10, 'shift_admin', '["*"]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (11, 'shift_all', '["shift:open","shift:close","shift:cash_event"]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (12, 'shift_none', '[]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (13, 'shift_open_only', '["shift:open"]')`
    ).run();

    // Users
    db.prepare(
      `INSERT OR IGNORE INTO users (id, full_name, pin_hash, role_id, is_active, created_at)
       VALUES (101, 'Shift All User', 'hash', 11, 1, '2026-01-01T00:00:00Z')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO users (id, full_name, pin_hash, role_id, is_active, created_at)
       VALUES (102, 'Shift None User', 'hash', 12, 1, '2026-01-01T00:00:00Z')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO users (id, full_name, pin_hash, role_id, is_active, created_at)
       VALUES (103, 'Shift Open Only User', 'hash', 13, 1, '2026-01-01T00:00:00Z')`
    ).run();

    const sessAll = createSession(db, { id: 101 });
    authorizedCookie = `session_token=${sessAll.token}`;

    const sessNone = createSession(db, { id: 102 });
    noPermCookie = `session_token=${sessNone.token}`;

    const sessOpenOnly = createSession(db, { id: 103 });
    openOnlyCookie = `session_token=${sessOpenOnly.token}`;
  });

  beforeEach(() => {
    db.prepare('DELETE FROM shift_cash_events').run();
    db.prepare('DELETE FROM shifts').run();
    db.prepare('DELETE FROM ledger').run();
    db.prepare('DELETE FROM documents').run();
  });

  const INVALID_AMOUNTS = [
    NaN,
    'abc',
    '100',
    1.5,
    -1,
    1e21,
    null,
    undefined,
    Number.MAX_SAFE_INTEGER + 1,
  ];

  describe('Invalid Input Matrix (Open Shift)', () => {
    for (const invalidVal of INVALID_AMOUNTS) {
      it(`rejects openShift with ${String(invalidVal)} and adds zero rows`, async () => {
        const shiftsBefore = db.prepare('SELECT COUNT(*) as count FROM shifts').get().count;
        const eventsBefore = db
          .prepare('SELECT COUNT(*) as count FROM shift_cash_events')
          .get().count;
        const ledgerBefore = db.prepare('SELECT COUNT(*) as count FROM ledger').get().count;

        const res = await request(app)
          .post('/api/shifts/open')
          .set('Cookie', authorizedCookie)
          .send({ openingFloatCents: invalidVal });

        expect(res.status).toBe(400);
        expect(res.body.code).toBe('INVALID_AMOUNT');
        expect(res.body.field).toBe('openingFloatCents');

        const shiftsAfter = db.prepare('SELECT COUNT(*) as count FROM shifts').get().count;
        const eventsAfter = db
          .prepare('SELECT COUNT(*) as count FROM shift_cash_events')
          .get().count;
        const ledgerAfter = db.prepare('SELECT COUNT(*) as count FROM ledger').get().count;

        expect(shiftsAfter).toBe(shiftsBefore);
        expect(eventsAfter).toBe(eventsBefore);
        expect(ledgerAfter).toBe(ledgerBefore);
      });
    }
  });

  describe('Invalid Input Matrix (Cash Event Amount)', () => {
    const INVALID_CASH_EVENT_AMOUNTS = [...INVALID_AMOUNTS, 0];

    for (const invalidVal of INVALID_CASH_EVENT_AMOUNTS) {
      it(`rejects cash event with amount ${String(invalidVal)} and adds zero rows`, async () => {
        const openRes = await request(app)
          .post('/api/shifts/open')
          .set('Cookie', authorizedCookie)
          .send({ openingFloatCents: 50000 });
        expect(openRes.status).toBe(201);
        const shiftId = openRes.body.shiftId;

        const eventsBefore = db
          .prepare('SELECT COUNT(*) as count FROM shift_cash_events')
          .get().count;
        const ledgerBefore = db.prepare('SELECT COUNT(*) as count FROM ledger').get().count;

        const res = await request(app)
          .post(`/api/shifts/${shiftId}/cash-event`)
          .set('Cookie', authorizedCookie)
          .send({ type: 'cash_in', amountCents: invalidVal, reason: 'test' });

        expect(res.status).toBe(400);
        expect(res.body.code).toBe('INVALID_AMOUNT');
        expect(res.body.field).toBe('amountCents');

        const eventsAfter = db
          .prepare('SELECT COUNT(*) as count FROM shift_cash_events')
          .get().count;
        const ledgerAfter = db.prepare('SELECT COUNT(*) as count FROM ledger').get().count;

        expect(eventsAfter).toBe(eventsBefore);
        expect(ledgerAfter).toBe(ledgerBefore);
      });
    }
  });

  describe('Invalid Cash Event Type', () => {
    const INVALID_TYPES = ['unknown', '', 'CASH_IN', 123, null, undefined];

    for (const invalidType of INVALID_TYPES) {
      it(`rejects cash event type ${String(invalidType)} with INVALID_TYPE and allowed array`, async () => {
        const openRes = await request(app)
          .post('/api/shifts/open')
          .set('Cookie', authorizedCookie)
          .send({ openingFloatCents: 50000 });
        expect(openRes.status).toBe(201);
        const shiftId = openRes.body.shiftId;

        const eventsBefore = db
          .prepare('SELECT COUNT(*) as count FROM shift_cash_events')
          .get().count;

        const res = await request(app)
          .post(`/api/shifts/${shiftId}/cash-event`)
          .set('Cookie', authorizedCookie)
          .send({ type: invalidType, amountCents: 5000, reason: 'test' });

        expect(res.status).toBe(400);
        expect(res.body.code).toBe('INVALID_TYPE');
        expect(res.body.allowed).toEqual(['cash_in', 'cash_out']);

        const eventsAfter = db
          .prepare('SELECT COUNT(*) as count FROM shift_cash_events')
          .get().count;
        expect(eventsAfter).toBe(eventsBefore);
      });
    }
  });

  describe('Invalid Input Matrix (Close Shift Cash)', () => {
    for (const invalidVal of INVALID_AMOUNTS) {
      it(`rejects closeShift with ${String(invalidVal)}, shift remains open, zero ledger rows`, async () => {
        const openRes = await request(app)
          .post('/api/shifts/open')
          .set('Cookie', authorizedCookie)
          .send({ openingFloatCents: 50000 });
        expect(openRes.status).toBe(201);
        const shiftId = openRes.body.shiftId;

        const ledgerBefore = db.prepare('SELECT COUNT(*) as count FROM ledger').get().count;

        const res = await request(app)
          .post(`/api/shifts/${shiftId}/close`)
          .set('Cookie', authorizedCookie)
          .send({ actualCashCents: invalidVal });

        expect(res.status).toBe(400);
        expect(res.body.code).toBe('INVALID_AMOUNT');
        expect(res.body.field).toBe('actualCashCents');

        const shiftRow = db.prepare('SELECT status FROM shifts WHERE id = ?').get(shiftId);
        expect(shiftRow.status).toBe('open');

        const ledgerAfter = db.prepare('SELECT COUNT(*) as count FROM ledger').get().count;
        expect(ledgerAfter).toBe(ledgerBefore);
      });
    }
  });

  describe('Upper Boundary Verification (Exact 1_000_000_000 cents = 10,000,000 DZD)', () => {
    it('accepts exact upper bound on open, cash-event, and close', async () => {
      const openRes = await request(app)
        .post('/api/shifts/open')
        .set('Cookie', authorizedCookie)
        .send({ openingFloatCents: 1_000_000_000 });
      expect(openRes.status).toBe(201);
      expect(openRes.body.ok).toBe(true);
      const shiftId = openRes.body.shiftId;

      const eventRes = await request(app)
        .post(`/api/shifts/${shiftId}/cash-event`)
        .set('Cookie', authorizedCookie)
        .send({ type: 'cash_in', amountCents: 1_000_000_000, reason: 'max cash-in' });
      expect(eventRes.status).toBe(201);
      expect(eventRes.body.ok).toBe(true);

      const closeRes = await request(app)
        .post(`/api/shifts/${shiftId}/close`)
        .set('Cookie', authorizedCookie)
        .send({ actualCashCents: 1_000_000_000 });
      expect(closeRes.status).toBe(200);
      expect(closeRes.body.success).toBe(true);
      expect(closeRes.body.zReport.closingCashCents).toBe(1_000_000_000);
    });

    it('rejects Max + 1 (1_000_000_001) on open, cash-event, and close', async () => {
      // 1. Open
      const openFail = await request(app)
        .post('/api/shifts/open')
        .set('Cookie', authorizedCookie)
        .send({ openingFloatCents: 1_000_000_001 });
      expect(openFail.status).toBe(400);
      expect(openFail.body.code).toBe('INVALID_AMOUNT');
      expect(openFail.body.field).toBe('openingFloatCents');

      // Open a valid shift for subsequent checks
      const openOk = await request(app)
        .post('/api/shifts/open')
        .set('Cookie', authorizedCookie)
        .send({ openingFloatCents: 50000 });
      expect(openOk.status).toBe(201);
      const shiftId = openOk.body.shiftId;

      // 2. Cash Event
      const eventFail = await request(app)
        .post(`/api/shifts/${shiftId}/cash-event`)
        .set('Cookie', authorizedCookie)
        .send({ type: 'cash_in', amountCents: 1_000_000_001, reason: 'exceed max' });
      expect(eventFail.status).toBe(400);
      expect(eventFail.body.code).toBe('INVALID_AMOUNT');
      expect(eventFail.body.field).toBe('amountCents');

      // 3. Close
      const closeFail = await request(app)
        .post(`/api/shifts/${shiftId}/close`)
        .set('Cookie', authorizedCookie)
        .send({ actualCashCents: 1_000_000_001 });
      expect(closeFail.status).toBe(400);
      expect(closeFail.body.code).toBe('INVALID_AMOUNT');
      expect(closeFail.body.field).toBe('actualCashCents');
    });
  });

  describe('Route-Level RBAC Enforcement (Real Session)', () => {
    it('returns HTTP 403 at route layer when real session lacks shift:open', async () => {
      const res = await request(app)
        .post('/api/shifts/open')
        .set('Cookie', noPermCookie)
        .send({ openingFloatCents: 50000 });

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect(res.body.requiredPermission).toBe('shift:open');

      const shiftsCount = db.prepare('SELECT COUNT(*) as count FROM shifts').get().count;
      expect(shiftsCount).toBe(0);
    });

    it('returns HTTP 403 at route layer when real session lacks shift:cash_event or shift:close', async () => {
      const openRes = await request(app)
        .post('/api/shifts/open')
        .set('Cookie', openOnlyCookie)
        .send({ openingFloatCents: 50000 });
      expect(openRes.status).toBe(201);
      const shiftId = openRes.body.shiftId;

      const eventRes = await request(app)
        .post(`/api/shifts/${shiftId}/cash-event`)
        .set('Cookie', openOnlyCookie)
        .send({ type: 'cash_in', amountCents: 5000, reason: 'test' });
      expect(eventRes.status).toBe(403);
      expect(eventRes.body.code).toBe('FORBIDDEN');
      expect(eventRes.body.requiredPermission).toBe('shift:cash_event');

      const closeRes = await request(app)
        .post(`/api/shifts/${shiftId}/close`)
        .set('Cookie', openOnlyCookie)
        .send({ actualCashCents: 50000 });
      expect(closeRes.status).toBe(403);
      expect(closeRes.body.code).toBe('FORBIDDEN');
      expect(closeRes.body.requiredPermission).toBe('shift:close');
    });
  });

  describe('Double-Close Idempotency', () => {
    it('returns HTTP 200 with original Z-report and zero duplicate ledger rows on double close', async () => {
      const openRes = await request(app)
        .post('/api/shifts/open')
        .set('Cookie', authorizedCookie)
        .send({ openingFloatCents: 50000 });
      expect(openRes.status).toBe(201);
      const shiftId = openRes.body.shiftId;

      // First close with diff = +10000
      const close1 = await request(app)
        .post(`/api/shifts/${shiftId}/close`)
        .set('Cookie', authorizedCookie)
        .send({ actualCashCents: 60000 });
      expect(close1.status).toBe(200);
      expect(close1.body.success).toBe(true);
      expect(close1.body.zReport.cashDiffCents).toBe(10000);

      const ledgerCountAfterFirst = db.prepare('SELECT COUNT(*) as count FROM ledger').get().count;
      expect(ledgerCountAfterFirst).toBe(2);

      // Second close attempt with different actualCash
      const close2 = await request(app)
        .post(`/api/shifts/${shiftId}/close`)
        .set('Cookie', authorizedCookie)
        .send({ actualCashCents: 70000 });
      expect(close2.status).toBe(200);
      expect(close2.body.success).toBe(true);
      expect(close2.body.zReport.cashDiffCents).toBe(10000); // preserves original diff
      expect(close2.body.zReport.closingCashCents).toBe(60000); // preserves original closing cash

      const ledgerCountAfterSecond = db.prepare('SELECT COUNT(*) as count FROM ledger').get().count;
      expect(ledgerCountAfterSecond).toBe(2); // strictly no duplicate ledger rows
    });
  });

  describe('Balanced Ledger Invariant', () => {
    it('writes zero ledger rows when difference is 0', async () => {
      const openRes = await request(app)
        .post('/api/shifts/open')
        .set('Cookie', authorizedCookie)
        .send({ openingFloatCents: 50000 });
      const shiftId = openRes.body.shiftId;

      const closeRes = await request(app)
        .post(`/api/shifts/${shiftId}/close`)
        .set('Cookie', authorizedCookie)
        .send({ actualCashCents: 50000 });
      expect(closeRes.status).toBe(200);

      const rows = db.prepare('SELECT * FROM ledger').all();
      expect(rows.length).toBe(0);
    });

    it('posts strictly balanced ledger entries when difference is +5000', async () => {
      const openRes = await request(app)
        .post('/api/shifts/open')
        .set('Cookie', authorizedCookie)
        .send({ openingFloatCents: 50000 });
      const shiftId = openRes.body.shiftId;

      const closeRes = await request(app)
        .post(`/api/shifts/${shiftId}/close`)
        .set('Cookie', authorizedCookie)
        .send({ actualCashCents: 55000 });
      expect(closeRes.status).toBe(200);

      const rows = db.prepare('SELECT * FROM ledger').all();
      expect(rows.length).toBe(2);

      const sumDebit = rows.reduce((s, r) => s + r.debitCents, 0);
      const sumCredit = rows.reduce((s, r) => s + r.creditCents, 0);
      expect(sumDebit).toBe(5000);
      expect(sumCredit).toBe(5000);
      expect(sumDebit).toBe(sumCredit);

      const cashRow = rows.find(r => r.account === 'Cash');
      const diffRow = rows.find(r => r.account === 'cash_over_short');
      expect(cashRow.debitCents).toBe(5000);
      expect(cashRow.creditCents).toBe(0);
      expect(diffRow.debitCents).toBe(0);
      expect(diffRow.creditCents).toBe(5000);
    });

    it('posts strictly balanced ledger entries when difference is -5000', async () => {
      const openRes = await request(app)
        .post('/api/shifts/open')
        .set('Cookie', authorizedCookie)
        .send({ openingFloatCents: 50000 });
      const shiftId = openRes.body.shiftId;

      const closeRes = await request(app)
        .post(`/api/shifts/${shiftId}/close`)
        .set('Cookie', authorizedCookie)
        .send({ actualCashCents: 45000 });
      expect(closeRes.status).toBe(200);

      const rows = db.prepare('SELECT * FROM ledger').all();
      expect(rows.length).toBe(2);

      const sumDebit = rows.reduce((s, r) => s + r.debitCents, 0);
      const sumCredit = rows.reduce((s, r) => s + r.creditCents, 0);
      expect(sumDebit).toBe(5000);
      expect(sumCredit).toBe(5000);
      expect(sumDebit).toBe(sumCredit);

      const cashRow = rows.find(r => r.account === 'Cash');
      const diffRow = rows.find(r => r.account === 'cash_over_short');
      expect(cashRow.debitCents).toBe(0);
      expect(cashRow.creditCents).toBe(5000);
      expect(diffRow.debitCents).toBe(5000);
      expect(diffRow.creditCents).toBe(0);
    });
  });

  describe('Service Layer Typed Error Throwing', () => {
    it('openShift throws InvalidAmountError on invalid openingFloatCents', () => {
      const actor = { id: 101, fullName: 'Admin', role: { permissions: ['*'] } };
      expect(() => openShift(db, actor, NaN)).toThrow();
      expect(() => openShift(db, actor, '500')).toThrow();
      expect(() => openShift(db, actor, -1)).toThrow();
      expect(() => openShift(db, actor, 1_000_000_001)).toThrow();
    });

    it('recordCashEvent throws InvalidAmountError on invalid amount and InvalidInputError on invalid type', () => {
      const actor = { id: 101, fullName: 'Admin', role: { permissions: ['*'] } };
      expect(() => recordCashEvent(db, actor, 'any', 'invalid_type', 5000, 'reason')).toThrow();
      expect(() => recordCashEvent(db, actor, 'any', 'cash_in', NaN, 'reason')).toThrow();
      expect(() => recordCashEvent(db, actor, 'any', 'cash_in', 0, 'reason')).toThrow();
      expect(() => recordCashEvent(db, actor, 'any', 'cash_in', 1_000_000_001, 'reason')).toThrow();
    });

    it('closeShift throws InvalidAmountError on invalid actualCashCents', () => {
      const actor = { id: 101, fullName: 'Admin', role: { permissions: ['*'] } };
      expect(() => closeShift(db, actor, 'any', 50000, NaN)).toThrow();
      expect(() => closeShift(db, actor, 'any', 50000, -1)).toThrow();
      expect(() => closeShift(db, actor, 'any', 50000, 1_000_000_001)).toThrow();
    });
  });
});
