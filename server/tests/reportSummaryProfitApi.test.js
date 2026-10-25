const path = require('path');
const fs = require('fs');
const os = require('os');
const express = require('express');
const request = require('supertest');

let db;
let dbDir;
let reportRoutes;
let app;

beforeAll(() => {
  dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-q100-api-test-'));
  process.env.DATABASE_DIR = dbDir;
  process.env.JWT_SECRET = '12345678901234567890123456789012';
  process.env.NODE_ENV = 'test';

  const dbModule = require('../db');
  db = dbModule.db;

  const { runMigrations } = require('../migrate');
  runMigrations(db, { migrationsDir: path.join(__dirname, '..', 'migrations') });

  reportRoutes = require('../routes/reportRoutes');

  const { authMiddleware } = require('../middleware/auth');
  app = express();
  app.use(express.json());
  app.use('/api', authMiddleware);
  app.use('/api', reportRoutes.router);
});

afterAll(() => {
  try {
    db.close();
  } catch {
    /* ignore */
  }
  try {
    fs.rmSync(dbDir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});

describe('API Test: GET /api/reports/summary (Q-100 real profit)', () => {
  it('returns real gross profit, net profit, expenses, margin, and linesWithoutCost warning', async () => {
    const testDate = '2026-10-25';

    // 1. Insert a normal sale (Item 1: 100 DA sell, 60 DA cost. Item 2 without cost: 50 DA sell)
    const saleDetails = {
      cart: [
        {
          id: 101,
          name: 'Produit A',
          qty: 2,
          priceCents: 10000,
          costCents: 6000,
          price: 100,
          cost: 60,
        },
        { id: 102, name: 'Produit Sans Coût', qty: 1, priceCents: 5000, price: 50 }, // missing cost
      ],
      paymentMethod: 'cash',
    };
    db.prepare(
      `
      INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `
    ).run(
      'DOC-API-SALE-1',
      'sale',
      `${testDate} 10:30`,
      250,
      25000,
      'posted',
      JSON.stringify(saleDetails),
      '{}'
    );

    // 2. Insert a credit sale (150 DA sell, 90 DA cost)
    const creditSaleDetails = {
      cart: [
        {
          id: 103,
          name: 'Produit Crédit',
          qty: 1,
          priceCents: 15000,
          costCents: 9000,
          price: 150,
          cost: 90,
        },
      ],
      paymentMethod: 'credit',
      amountPaidCents: 0,
      effectiveTotalCents: 15000,
    };
    db.prepare(
      `
      INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `
    ).run(
      'DOC-API-SALE-2',
      'sale',
      `${testDate} 11:15`,
      150,
      15000,
      'posted',
      JSON.stringify(creditSaleDetails),
      '{}'
    );

    // 3. Insert a cancelled sale (must be completely ignored)
    const cancelledDetails = {
      cart: [{ id: 104, name: 'Produit Annulé', qty: 1, priceCents: 50000, costCents: 20000 }],
    };
    db.prepare(
      `
      INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `
    ).run(
      'DOC-API-SALE-CANCELLED',
      'sale',
      `${testDate} 11:45`,
      500,
      50000,
      'cancelled',
      JSON.stringify(cancelledDetails),
      '{}'
    );

    // 4. Insert a partial return (returns 1 unit of Produit A: refund 100 DA, restore 60 DA cost)
    const returnDetails = {
      items: [
        {
          productId: 101,
          name: 'Produit A',
          returnQty: 1,
          lineRefundCents: 10000,
          lineCogsCents: 6000,
        },
      ],
    };
    db.prepare(
      `
      INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `
    ).run(
      'DOC-API-RET-1',
      'return',
      `${testDate} 14:00`,
      100,
      10000,
      'completed',
      JSON.stringify(returnDetails),
      '{}'
    );

    // 5. Insert operating expense (40 DA)
    db.prepare(
      `
      INSERT INTO expenses (id, amount, amountCents, date, category, notes)
      VALUES (?, ?, ?, ?, ?, ?)
    `
    ).run('EXP-API-1', 40, 4000, `${testDate} 15:00`, 'supplies', 'Shop cleaning supplies');

    // Call GET /api/reports/summary
    const res = await request(app)
      .get(`/api/reports/summary?from=${testDate}&to=${testDate}`)
      .set('x-test-role', 'admin');

    expect(res.status).toBe(200);
    const body = res.body;

    // Gross Revenue:
    // Sale 1: (2 * 100) + 50 = 250 DA
    // Sale 2 (Credit): 150 DA
    // Return: -100 DA
    // Net Revenue = 250 + 150 - 100 = 300 DA
    expect(body.revenue).toBe(300);

    // COGS:
    // Sale 1: 2 * 60 = 120 DA (item 102 has no cost, treated as 0)
    // Sale 2: 90 DA
    // Return: -60 DA restored
    // Net COGS = 120 + 90 - 60 = 150 DA
    expect(body.cogs).toBe(150);

    // Gross Profit = Net Revenue (300) - Net COGS (150) = 150 DA
    expect(body.grossProfit).toBe(150);
    expect(body.profit).toBe(150); // backwards compatibility

    // Operating Expenses: 40 DA
    expect(body.expenses).toBe(40);

    // Net Profit = Gross Profit (150) - Expenses (40) = 110 DA
    expect(body.netProfit).toBe(110);

    // Margin = 150 / 300 = 0.5 (50%)
    expect(body.margin).toBe(0.5);
    expect(body.marginPercent).toBe(50);

    // Missing Cost Flag
    expect(body.linesWithoutCost).toBe(1);
    expect(body.hasMissingCost).toBe(true);

    // Credit sales recognized at sale
    expect(body.creditSalesCount).toBe(1);
    expect(body.creditSalesAmount).toBe(150);

    // Sales and Returns Counts
    expect(body.salesCount).toBe(2); // Sale 1 and Sale 2 (cancelled excluded)
    expect(body.returnsCount).toBe(1);
    expect(body.returnsTotal).toBe(100);
  });
});
