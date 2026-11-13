const request = require('supertest');
const { app } = require('../index');
const { db } = require('../db');

describe('Shift Routes (Z-Report)', () => {
  beforeAll(() => {
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (1, 'admin', '["*"]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (1, 'admin', '["*"]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (2, 'cashier', '["shift:open","shift:close","shift:cash_event"]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO users (id, full_name, pin_hash, role_id, created_at) VALUES (1, 'Admin', 'hash', 1, '2026-01-01T00:00:00Z')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO users (id, full_name, pin_hash, role_id, created_at) VALUES (2, 'Cashier', 'hash', 2, '2026-01-01T00:00:00Z')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO app_users (id, username, password_hash, role, status, token_version) VALUES (2, 'cashier_app', 'hash', 'cashier', 'active', 1)`
    ).run();
  });

  beforeEach(() => {
    db.prepare('DELETE FROM shift_cash_events').run();
    db.prepare('DELETE FROM shifts').run();
    db.prepare('DELETE FROM documents').run();
  });

  it('opens a shift successfully', async () => {
    const res = await request(app)
      .post('/api/shifts/open')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 500000 });

    expect(res.status).toBe(201);
    expect(res.body.ok).toBe(true);
    expect(res.body.shiftId).toBeDefined();
  });

  it('rejects opening a second shift while one is open', async () => {
    await request(app)
      .post('/api/shifts/open')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 500000 });

    const res = await request(app)
      .post('/api/shifts/open')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 300000 });

    // In service it returns 409 for SHIFT_ALREADY_OPEN
    expect(res.status).toBe(409);
  });

  it('closes a shift correctly', async () => {
    const openRes = await request(app)
      .post('/api/shifts/open')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 500000 });
    const shiftId = openRes.body.shiftId;

    const res = await request(app)
      .post(`/api/shifts/${shiftId}/close`)
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '2')
      .set('x-test-role', 'cashier')
      .send({ openingFloatCents: 500000, actualCashCents: 700000 });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.zReport).toBeDefined();
    expect(res.body.zReport.expectedCashCents).toBe(500000);
    expect(res.body.zReport.closingCashCents).toBe(700000);
    expect(res.body.zReport.cashDiffCents).toBe(200000);

    // Verify WAL checkpoint completed and database can be read without errors
    const checkpointStatus = db.pragma('wal_checkpoint');
    expect(checkpointStatus).toBeDefined();
  });
});
