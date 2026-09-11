const request = require('supertest');
const { app } = require('../index');
const { db } = require('../db');
const jwt = require('jsonwebtoken');

describe('Product Batches & FEFO', () => {
  let token;

  beforeAll(() => {
    token = jwt.sign({ id: 'admin', role: 'admin' }, process.env.JWT_SECRET || 'testsecret');
  });

  beforeEach(() => {
    db.prepare('DELETE FROM product_batches').run();
    db.prepare('DELETE FROM stock_ledger').run();
    db.prepare('DELETE FROM documents').run();
    db.prepare('DELETE FROM ledger').run();
    db.prepare('DELETE FROM products').run();
    db.prepare(
      `INSERT INTO products (id, name, buyPrice, sellPrice, shopStock) VALUES (1, 'Test', 10, 15, 0)`
    ).run();
  });

  it('records a batch when purchasing with batchNumber and expiryDate', async () => {
    const res = await request(app)
      .post('/api/purchase')
      .set('Authorization', `Bearer ${token}`)
      .send({
        idempotencyKey: 'batch-test-001',
        products: [
          {
            id: 1,
            qtyAdded: 10,
            buyPrice: 10,
            batchNumber: 'LOT-A',
            expiryDate: '2027-01-01',
          },
        ],
      });
    expect(res.status).toBe(200);

    const batch = db.prepare(`SELECT * FROM product_batches WHERE productId = 1`).get();
    expect(batch).toBeDefined();
    expect(batch.batchNumber).toBe('LOT-A');
    expect(batch.expiryDate).toBe('2027-01-01');
    expect(batch.quantityCents).toBe(1000); // 10 * 100
  });

  it('returns expiring batches via /api/batches/expiring', async () => {
    db.prepare(
      `INSERT INTO product_batches (id, productId, batchNumber, expiryDate, quantityCents, costCents, createdAt)
                VALUES ('B1', 1, 'LOT-X', '2026-09-15', 500, 1000, datetime('now'))`
    ).run();

    const res = await request(app)
      .get('/api/batches/expiring?days=60')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.batches.length).toBeGreaterThan(0);
    expect(res.body.batches[0].batchNumber).toBe('LOT-X');
  });
});
