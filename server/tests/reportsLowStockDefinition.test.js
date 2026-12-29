const express = require('express');
const request = require('supertest');
const { db } = require('../db');
const { authMiddleware } = require('../middleware/auth');
const reportRoutes = require('../routes/reportRoutes');
const fixtureCases = require('./fixtures/lowStockCases.json');

const app = express();
app.use(express.json());
app.use(authMiddleware);
app.use('/api', reportRoutes.router);

describe('INV-CLEAN-1: server /api/reports/low-stock definition and boundary rules', () => {
  beforeEach(() => {
    db.prepare('DELETE FROM products').run();

    const insertStmt = db.prepare(`
      INSERT INTO products (id, name, barcode, category, buyPrice, sellPrice, minStock, shopStock, warehouseStock)
      VALUES (@id, @name, @barcode, @category, @buyPrice, @sellPrice, @minStock, @shopStock, @warehouseStock)
    `);

    for (const item of fixtureCases) {
      insertStmt.run(item);
    }
  });

  afterAll(() => {
    db.prepare('DELETE FROM products').run();
  });

  it('asserts exact returned count and product IDs from hand-written expectations', async () => {
    const res = await request(app).get('/api/reports/low-stock').set('x-test-role', 'admin');

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('count');
    expect(res.body).toHaveProperty('items');

    const returnedProducts = res.body.items;
    const returnedIds = returnedProducts.map(p => p.id).sort((a, b) => a - b);

    // Hard-coded expected count (Owner Decision 3: minStock = 0 disables low-stock alerts -> 8 of 14 match)
    const EXPECTED_COUNT = 8;
    const EXPECTED_IDS = [101, 103, 107, 109, 110, 111, 113, 114];
    const EXCLUDED_IDS = [102, 104, 105, 106, 108, 112];

    expect(returnedProducts.length).toBe(EXPECTED_COUNT);
    expect(returnedIds).toEqual(EXPECTED_IDS);

    for (const excludedId of EXCLUDED_IDS) {
      expect(returnedIds).not.toContain(excludedId);
    }

    // Specific boundary assertions:
    // 1. Total == threshold (included: 101, excluded: 102)
    expect(returnedIds).toContain(101);
    expect(returnedIds).not.toContain(102);

    // 2. minStock NULL (default 10: 103 included, 104 excluded)
    expect(returnedIds).toContain(103);
    expect(returnedIds).not.toContain(104);

    // 3. minStock 0 (explicitly disables alerts: both 105 and 106 excluded)
    expect(returnedIds).not.toContain(105);
    expect(returnedIds).not.toContain(106);

    // 4. minStock negative (default 10: 107 included, 108 excluded)
    expect(returnedIds).toContain(107);
    expect(returnedIds).not.toContain(108);

    // 5. shopStock/warehouseStock NULL (COALESCE to 0: 109, 110, 111 included; 112 excluded)
    expect(returnedIds).toContain(109);
    expect(returnedIds).toContain(110);
    expect(returnedIds).toContain(111);
    expect(returnedIds).not.toContain(112);

    // 6. Stock 0 (included: 113, 114)
    expect(returnedIds).toContain(113);
    expect(returnedIds).toContain(114);
  });
});
