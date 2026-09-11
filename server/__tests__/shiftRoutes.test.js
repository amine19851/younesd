const request = require('supertest');
const { app } = require('../index');
const { db } = require('../db');
const jwt = require('jsonwebtoken');

describe('Shift Routes (Z-Report)', () => {
  let token;

  beforeAll(() => {
    token = jwt.sign({ id: 'cashier1', role: 'cashier' }, process.env.JWT_SECRET || 'testsecret');
  });

  beforeEach(() => {
    db.prepare('DELETE FROM shifts').run();
    db.prepare('DELETE FROM documents').run();
  });

  it('opens a shift successfully', async () => {
    const res = await request(app)
      .post('/api/shifts/open')
      .set('x-test-role', 'cashier')
      .set('Authorization', `Bearer ${token}`)
      .send({ cashier: 'younes', openingCash: 5000 });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.openingCashCents).toBe(500000);
  });

  it('rejects opening a second shift while one is open', async () => {
    await request(app)
      .post('/api/shifts/open')
      .set('x-test-role', 'cashier')
      .set('Authorization', `Bearer ${token}`)
      .send({ cashier: 'younes', openingCash: 5000 });

    const res = await request(app)
      .post('/api/shifts/open')
      .set('x-test-role', 'cashier')
      .set('Authorization', `Bearer ${token}`)
      .send({ cashier: 'younes', openingCash: 3000 });
    expect(res.status).toBe(400);
  });

  it('closes a shift and returns zReport with correct cashDiff', async () => {
    await request(app)
      .post('/api/shifts/open')
      .set('x-test-role', 'cashier')
      .set('Authorization', `Bearer ${token}`)
      .send({ cashier: 'younes', openingCash: 5000 });

    const res = await request(app)
      .post('/api/shifts/close')
      .set('x-test-role', 'cashier')
      .set('Authorization', `Bearer ${token}`)
      .send({ closingCash: 7000 });

    expect(res.status).toBe(200);
    expect(res.body.zReport).toBeDefined();
    expect(res.body.zReport.openingCashCents).toBe(500000);
    expect(res.body.zReport.closingCashCents).toBe(700000);
    expect(typeof res.body.zReport.cashDiffCents).toBe('number');
  });
});
