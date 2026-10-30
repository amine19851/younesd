const express = require('express');
const request = require('supertest');
const { db } = require('../db');
const { authMiddleware } = require('../middleware/auth');
const reportRoutes = require('../routes/reportRoutes');
const { calculateProfit } = require('../services/profitService');

const app = express();
app.use(express.json());
app.use(authMiddleware);
app.use('/api', reportRoutes.router);

describe('REPORTS-FIX-1: Financial numbers invariance test', () => {
  const testRange = { from: '2026-10-01', to: '2026-10-31' };

  beforeEach(() => {
    db.prepare('DELETE FROM documents').run();
    db.prepare('DELETE FROM products').run();
    db.prepare('DELETE FROM expenses').run();
    db.prepare('DELETE FROM stock_ledger').run();
  });

  it('guarantees profit, sales, cogs, expenses and returns calculations remain 100% invariant', async () => {
    // 1. Seed Sale 1: Normal item with cost
    // Sale price: 100 DZD (10000 cents), cost: 60 DZD (6000 cents), qty: 2
    // Revenue = 200 DZD, COGS = 120 DZD, Profit = 80 DZD
    db.prepare(
      `
      INSERT INTO documents (id, type, date, status, details, amount, amountCents)
      VALUES ('sale-inv-1', 'sale', '2026-10-15T10:00:00Z', 'completed', ?, 200, 20000)
    `
    ).run(
      JSON.stringify({
        cart: [
          {
            id: 'p-1',
            name: 'Item 1',
            qty: 2,
            price: 100,
            cost: 60,
            priceCents: 10000,
            costCents: 6000,
          },
        ],
      })
    );

    // 2. Seed Sale 2: Item with discount
    // Original price: 150 DZD (15000 cents), discount: 20 DZD (2000 cents) -> net 130 DZD (13000 cents)
    // Cost: 90 DZD (9000 cents), qty: 1
    // Revenue = 130 DZD, COGS = 90 DZD, Profit = 40 DZD
    db.prepare(
      `
      INSERT INTO documents (id, type, date, status, details, amount, amountCents)
      VALUES ('sale-inv-2', 'sale', '2026-10-16T14:00:00Z', 'completed', ?, 130, 13000)
    `
    ).run(
      JSON.stringify({
        cart: [
          {
            id: 'p-2',
            name: 'Item 2',
            qty: 1,
            price: 150,
            cost: 90,
            discount: 20,
            priceCents: 15000,
            costCents: 9000,
            discountCents: 2000,
          },
        ],
      })
    );

    // 3. Seed Return 1: Return of 1 unit of Item 1
    // Return amount = 100 DZD (10000 cents), restored cost = 60 DZD (6000 cents)
    db.prepare(
      `
      INSERT INTO documents (id, type, date, status, details, amount, amountCents)
      VALUES ('ret-inv-1', 'return', '2026-10-17T11:00:00Z', 'completed', ?, 100, 10000)
    `
    ).run(
      JSON.stringify({
        items: [
          {
            id: 'p-1',
            name: 'Item 1',
            qty: 1,
            lineRefundCents: 10000,
            lineCogsCents: 6000,
          },
        ],
      })
    );

    // 4. Seed Operating Expense: 30 DZD (3000 cents)
    db.prepare(
      `
      INSERT INTO expenses (id, date, amount, amountCents, category, notes)
      VALUES ('exp-inv-1', '2026-10-18', 30, 3000, 'Electricity', 'Monthly power bill')
    `
    ).run();

    // 5. Direct service calculation
    const directCalc = calculateProfit({ from: testRange.from, to: testRange.to, db });

    // 6. API endpoint calculation
    const res = await request(app)
      .get(`/api/reports/summary?from=${testRange.from}&to=${testRange.to}`)
      .set('x-test-role', 'admin');
    expect(res.status).toBe(200);

    const apiSummary = res.body;

    // Expected Financial Numbers Invariants:
    // Net Revenue = Gross Sales (200 + 130) - Returns (100) = 230 DZD
    expect(apiSummary.revenue).toBe(230);
    expect(directCalc.revenue).toBe(230);

    // COGS = Gross COGS (120 + 90) - Returned Cost (60) = 150 DZD
    expect(apiSummary.cogs).toBe(150);
    expect(directCalc.cogs).toBe(150);

    // Gross Profit = Net Revenue (230) - COGS (150) = 80 DZD
    expect(apiSummary.grossProfit).toBe(80);
    expect(apiSummary.profit).toBe(80);
    expect(directCalc.profit).toBe(80);

    // Returns Total = 100 DZD
    expect(apiSummary.returnsTotal).toBe(100);
    expect(directCalc.returnsTotal).toBe(100);

    // Expenses = 30 DZD
    expect(apiSummary.expenses).toBe(30);
    expect(directCalc.expenses).toBe(30);

    // Net Profit = Gross Profit (80) - Expenses (30) = 50 DZD
    expect(apiSummary.netProfit).toBe(50);
    expect(directCalc.netProfit).toBe(50);

    // Margin = (Gross Profit 80 / Revenue 230) * 100 = ~34.8%
    expect(apiSummary.marginPercent).toBeCloseTo(34.8, 1);
    expect(directCalc.marginPercent).toBeCloseTo(34.8, 1);

    // Sales Count = 2
    expect(apiSummary.salesCount).toBe(2);
    expect(directCalc.salesCount).toBe(2);
  });
});
