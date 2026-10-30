const path = require('path');
const express = require('express');
const request = require('supertest');
const { db } = require('../db');
const { authMiddleware } = require('../middleware/auth');
const reportRoutes = require('../routes/reportRoutes');

const app = express();
app.use(express.json());
app.use(authMiddleware);
app.use('/api', reportRoutes.router);

describe('REPORTS-FIX-1: reportRoutes role permissions and top-products sort', () => {
  beforeEach(() => {
    db.prepare('DELETE FROM documents').run();
    db.prepare('DELETE FROM products').run();
    db.prepare('DELETE FROM stock_ledger').run();
  });

  it('allows manager and admin, but blocks cashier with 403', async () => {
    // 1. Cashier should be blocked (403)
    const cashierRes = await request(app).get('/api/reports/summary').set('x-test-role', 'cashier');
    expect(cashierRes.status).toBe(403);
    expect(cashierRes.body.error).toContain('Insufficient permission');

    const cashierValRes = await request(app)
      .get('/api/reports/valuation')
      .set('x-test-role', 'cashier');
    expect(cashierValRes.status).toBe(403);

    const cashierMovRes = await request(app)
      .get('/api/reports/movements')
      .set('x-test-role', 'cashier');
    expect(cashierMovRes.status).toBe(403);

    const cashierTopRes = await request(app)
      .get('/api/reports/top-products')
      .set('x-test-role', 'cashier');
    expect(cashierTopRes.status).toBe(403);

    const cashierLowRes = await request(app)
      .get('/api/reports/low-stock')
      .set('x-test-role', 'cashier');
    expect(cashierLowRes.status).toBe(403);

    // 2. Manager should be allowed (200)
    const managerRes = await request(app).get('/api/reports/summary').set('x-test-role', 'manager');
    expect(managerRes.status).toBe(200);

    const managerValRes = await request(app)
      .get('/api/reports/valuation')
      .set('x-test-role', 'manager');
    expect(managerValRes.status).toBe(200);

    const managerMovRes = await request(app)
      .get('/api/reports/movements')
      .set('x-test-role', 'manager');
    expect(managerMovRes.status).toBe(200);

    const managerTopRes = await request(app)
      .get('/api/reports/top-products')
      .set('x-test-role', 'manager');
    expect(managerTopRes.status).toBe(200);

    const managerLowRes = await request(app)
      .get('/api/reports/low-stock')
      .set('x-test-role', 'manager');
    expect(managerLowRes.status).toBe(200);

    // 3. Admin should be allowed (200)
    const adminRes = await request(app).get('/api/reports/summary').set('x-test-role', 'admin');
    expect(adminRes.status).toBe(200);
  });

  it('sorts top-products by profit (default), revenue, or qty BEFORE truncating', async () => {
    const today = new Date().toISOString().slice(0, 10);

    // Seed 3 products:
    // Product HighQty: sell=10, cost=9. qty=100 -> revenue=1000, profit=100
    // Product HighProfit: sell=500, cost=100. qty=2 -> revenue=1000, profit=800
    // Product HighRevenue: sell=2000, cost=1900. qty=1 -> revenue=2000, profit=100
    const saleDoc = {
      id: 'doc-top-sort',
      type: 'sale',
      date: `${today}T12:00:00Z`,
      status: 'completed',
      details: JSON.stringify({
        cart: [
          {
            id: 'p-high-qty',
            name: 'High Qty Item',
            qty: 100,
            price: 10,
            cost: 9,
            priceCents: 1000,
            costCents: 900,
          },
          {
            id: 'p-high-profit',
            name: 'High Profit Item',
            qty: 2,
            price: 500,
            cost: 100,
            priceCents: 50000,
            costCents: 10000,
          },
          {
            id: 'p-high-rev',
            name: 'High Revenue Item',
            qty: 1,
            price: 2000,
            cost: 1900,
            priceCents: 200000,
            costCents: 190000,
          },
        ],
      }),
    };

    db.prepare(
      'INSERT INTO documents (id, type, date, status, details) VALUES (?, ?, ?, ?, ?)'
    ).run(saleDoc.id, saleDoc.type, saleDoc.date, saleDoc.status, saleDoc.details);

    // 1. Default sort = profit (with limit=1, top product must be High Profit Item)
    const defaultRes = await request(app)
      .get(`/api/reports/top-products?from=${today}&to=${today}&limit=1`)
      .set('x-test-role', 'manager');
    expect(defaultRes.status).toBe(200);
    expect(defaultRes.body.items).toHaveLength(1);
    expect(defaultRes.body.items[0].name).toBe('High Profit Item');
    expect(defaultRes.body.items[0].profit).toBe(800);

    // 2. Sort by revenue (with limit=1, top product must be High Revenue Item)
    const revRes = await request(app)
      .get(`/api/reports/top-products?from=${today}&to=${today}&limit=1&sortBy=revenue`)
      .set('x-test-role', 'admin');
    expect(revRes.status).toBe(200);
    expect(revRes.body.items).toHaveLength(1);
    expect(revRes.body.items[0].name).toBe('High Revenue Item');
    expect(revRes.body.items[0].revenue).toBe(2000);

    // 3. Sort by qty (with limit=1, top product must be High Qty Item)
    const qtyRes = await request(app)
      .get(`/api/reports/top-products?from=${today}&to=${today}&limit=1&sortBy=qty`)
      .set('x-test-role', 'admin');
    expect(qtyRes.status).toBe(200);
    expect(qtyRes.body.items).toHaveLength(1);
    expect(qtyRes.body.items[0].name).toBe('High Qty Item');
    expect(qtyRes.body.items[0].qty).toBe(100);
  });

  it('aggregates inventory-movements per product over the whole range', async () => {
    const today = new Date().toISOString().slice(0, 10);

    // Seed product and movements (id is INTEGER in products schema)
    db.prepare(
      "INSERT INTO products (id, name, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock) VALUES (101, 'Product Mov 1', 10, 20, 1000, 2000, 5, 0)"
    ).run();

    // 3 movements for the same product
    db.prepare(
      "INSERT INTO stock_ledger (product_id, location, qty_change, valuation_rate, posting_date, voucher_type) VALUES (101, 'shop', 10, 10, ?, 'purchase')"
    ).run(`${today} 10:00:00`);
    db.prepare(
      "INSERT INTO stock_ledger (product_id, location, qty_change, valuation_rate, posting_date, voucher_type) VALUES (101, 'shop', -2, 10, ?, 'sale')"
    ).run(`${today} 11:00:00`);
    db.prepare(
      "INSERT INTO stock_ledger (product_id, location, qty_change, valuation_rate, posting_date, voucher_type) VALUES (101, 'shop', -3, 10, ?, 'sale')"
    ).run(`${today} 12:00:00`);

    const res = await request(app)
      .get(`/api/reports/movements?from=${today}&to=${today}`)
      .set('x-test-role', 'manager');
    expect(res.status).toBe(200);
    expect(res.body.movements).toHaveLength(3);
    expect(res.body.aggregatedProducts).toBeDefined();
    expect(res.body.aggregatedProducts).toHaveLength(1);
    expect(res.body.aggregatedProducts[0].productName).toBe('Product Mov 1');
    // Net qty change = 10 - 2 - 3 = 5
    expect(res.body.aggregatedProducts[0].qty_change).toBe(5);
    // Total movement = 10 + 2 + 3 = 15
    expect(res.body.aggregatedProducts[0].total_movement).toBe(15);
  });
});
