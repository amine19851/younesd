const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const request = require('supertest');

describe('REPORT-DATE-1 Regression Test Suite', () => {
  let tmpDir;
  let db;
  let app;
  let calculateProfit;
  let reportRoutes;

  beforeAll(() => {
    // Isolated temporary database
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `superpos-reg-date-${Date.now()}-`));
    process.env.DATABASE_DIR = tmpDir;
    process.env.JWT_SECRET = 'regression-test-secret-must-be-very-long-32-chars';
    process.env.NODE_ENV = 'test';

    const dbModule = require('../db');
    db = dbModule.db;

    // Verify isolation
    const openedPath = db.name;
    const expectedPath = path.join(tmpDir, 'database.sqlite');
    console.log(`[ISOLATION-REGRESSION] Opened DB: ${openedPath}`);
    if (openedPath !== expectedPath) {
      throw new Error(`ISOLATION_FAILURE: opened ${openedPath} instead of ${expectedPath}`);
    }

    const profitService = require('../services/profitService');
    calculateProfit = profitService.calculateProfit;
    reportRoutes = require('../routes/reportRoutes');

    const { authMiddleware } = require('../middleware/auth');
    app = express();
    app.use(express.json());
    app.use('/api', authMiddleware);
    app.use('/api', reportRoutes.router);
  });

  afterAll(() => {
    try {
      if (db) db.close();
    } catch {
      /* ignore */
    }
    try {
      if (tmpDir && fs.existsSync(tmpDir)) {
        fs.rmSync(tmpDir, { recursive: true, force: true });
        console.log(`[ISOLATION-CLEANUP] Removed temporary directory: ${tmpDir}`);
      }
    } catch {
      /* ignore on Windows file lock */
    }
  });

  beforeEach(() => {
    db.prepare('DELETE FROM documents').run();
    db.prepare('DELETE FROM expenses').run();
    db.prepare('DELETE FROM supplier_invoices').run();
  });

  function insertSale({
    id,
    date,
    productName = 'Item',
    productId = 1,
    qty = 1,
    price = 100,
    cost = 60,
    priceCents = 10000,
    costCents = 6000,
    status = 'posted',
    metadata = {},
  }) {
    const details = {
      cart: [{ id: productId, name: productName, qty, price, cost, priceCents, costCents }],
      paymentMethod: 'cash',
    };
    db.prepare(
      `
      INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
      VALUES (?, 'sale', ?, ?, ?, ?, ?, ?)
    `
    ).run(
      id,
      date,
      price * qty,
      priceCents * qty,
      status,
      JSON.stringify(details),
      JSON.stringify(metadata)
    );
  }

  function insertReturn({
    id,
    date,
    productId = 1,
    returnQty = 1,
    refund = 100,
    refundCents = 10000,
    restoredCogsCents = 6000,
    status = 'completed',
  }) {
    const details = {
      items: [
        {
          productId,
          returnQty,
          lineRefund: refund,
          lineRefundCents: refundCents,
          lineCogsCents: restoredCogsCents,
        },
      ],
    };
    db.prepare(
      `
      INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
      VALUES (?, 'return', ?, ?, ?, ?, ?, '{}')
    `
    ).run(id, date, refund, refundCents, status, JSON.stringify(details));
  }

  function insertExpense({ id, date, amount = 30, amountCents = 3000, category = 'ops' }) {
    db.prepare(
      `
      INSERT INTO expenses (id, date, amount, amountCents, category, notes)
      VALUES (?, ?, ?, ?, ?, 'diagnostic')
    `
    ).run(id, date, amount, amountCents, category);
  }

  function insertPurchase({ id, date, amountCents = 4000, status = 'completed' }) {
    db.prepare(
      `INSERT OR IGNORE INTO suppliers (id, name) VALUES ('SUPP-1', 'Test Supplier')`
    ).run();
    db.prepare(
      `
      INSERT INTO supplier_invoices (id, supplierId, date, totalAmountCents, dueAmountCents, paidAmountCents, status)
      VALUES (?, 'SUPP-1', ?, ?, ?, 0, ?)
    `
    ).run(id, date, amountCents, amountCents, status);
  }

  // 1. Candidate-Window Inclusion (ISO T and ms) in summary
  it('1. summary includes final-day ISO sale with T and ms', async () => {
    insertSale({
      id: 'DOC-ISO-REG',
      date: '2026-10-25T14:30:00.123Z',
      productName: 'Prod_ISO_Regression',
      price: 150,
      priceCents: 15000,
      cost: 90,
      costCents: 9000,
    });

    // Test service
    const serviceSummary = calculateProfit({ from: '2026-10-25', to: '2026-10-25', db });
    expect(serviceSummary.salesCount).toBe(1);
    expect(serviceSummary.revenue).toBe(150);

    // Test HTTP endpoint
    const res = await request(app)
      .get('/api/reports/summary?from=2026-10-25&to=2026-10-25')
      .set('x-test-role', 'admin');
    expect(res.status).toBe(200);
    expect(res.body.salesCount).toBe(1);
    expect(res.body.revenue).toBe(150);
  });

  // 2. Working controls: Space-separated and Date-only
  it('2. summary and top-products include space-separated and date-only formats', async () => {
    insertSale({
      id: 'DOC-SPACE-REG',
      date: '2026-10-25 11:00:00',
      productId: 101,
      productName: 'Prod_Space_Reg',
      price: 100,
      priceCents: 10000,
    });
    insertSale({
      id: 'DOC-DATEONLY-REG',
      date: '2026-10-25',
      productId: 102,
      productName: 'Prod_DateOnly_Reg',
      price: 200,
      priceCents: 20000,
    });

    const summary = calculateProfit({ from: '2026-10-25', to: '2026-10-25', db });
    expect(summary.salesCount).toBe(2);
    expect(summary.revenue).toBe(300);

    const resTop = await request(app)
      .get('/api/reports/top-products?from=2026-10-25&to=2026-10-25')
      .set('x-test-role', 'admin');
    expect(resTop.status).toBe(200);
    const names = resTop.body.items.map(i => i.name);
    expect(names).toContain('Prod_Space_Reg');
    expect(names).toContain('Prod_DateOnly_Reg');
  });

  // 3. Multi-day range final boundary inclusion in summary
  it('3. multi-day range includes intermediate day and final day ISO sales', async () => {
    insertSale({
      id: 'DOC-MULTI-1',
      date: '2026-10-21T10:00:00.000Z',
      productName: 'Prod_Multi_1',
      price: 100,
      priceCents: 10000,
    });
    insertSale({
      id: 'DOC-MULTI-2',
      date: '2026-10-25T19:00:00.000Z',
      productName: 'Prod_Multi_2',
      price: 100,
      priceCents: 10000,
    });

    const summary = calculateProfit({ from: '2026-10-20', to: '2026-10-25', db });
    expect(summary.salesCount).toBe(2);
    expect(summary.revenue).toBe(200);
  });

  // 4. Algeria Midnight Boundary in top-products (HTTP)
  it('4. top-products correctly assigns sales on both sides of Algeria midnight', async () => {
    // Sale T1: 22:59:50 UTC on Oct 24 -> 23:59:50 Algiers on Oct 24
    insertSale({
      id: 'DOC-REG-T1',
      date: '2026-10-24 22:59:50',
      productId: 301,
      productName: 'Prod_Reg_T1_Oct24',
      price: 100,
      priceCents: 10000,
    });

    // Sale T2: 23:00:05 UTC on Oct 24 -> 00:00:05 Algiers on Oct 25
    insertSale({
      id: 'DOC-REG-T2',
      date: '2026-10-24 23:00:05',
      productId: 302,
      productName: 'Prod_Reg_T2_Oct25',
      price: 200,
      priceCents: 20000,
    });

    // Sale T3: 22:59:55 UTC on Oct 25 -> 23:59:55 Algiers on Oct 25
    insertSale({
      id: 'DOC-REG-T3',
      date: '2026-10-25 22:59:55',
      productId: 303,
      productName: 'Prod_Reg_T3_Oct25',
      price: 300,
      priceCents: 30000,
    });

    // Sale T4: 23:00:10 UTC on Oct 25 -> 00:00:10 Algiers on Oct 26
    insertSale({
      id: 'DOC-REG-T4',
      date: '2026-10-25 23:00:10',
      productId: 304,
      productName: 'Prod_Reg_T4_Oct26',
      price: 400,
      priceCents: 40000,
    });

    // Query for 2026-10-25: Must contain T2 and T3, must NOT contain T1 or T4
    const res25 = await request(app)
      .get('/api/reports/top-products?from=2026-10-25&to=2026-10-25')
      .set('x-test-role', 'admin');
    expect(res25.status).toBe(200);
    const names25 = res25.body.items.map(i => i.name);
    expect(names25).toContain('Prod_Reg_T2_Oct25');
    expect(names25).toContain('Prod_Reg_T3_Oct25');
    expect(names25).not.toContain('Prod_Reg_T1_Oct24');
    expect(names25).not.toContain('Prod_Reg_T4_Oct26');

    // Query for adjacent day 2026-10-24: Must contain T1, must NOT contain T2
    const res24 = await request(app)
      .get('/api/reports/top-products?from=2026-10-24&to=2026-10-24')
      .set('x-test-role', 'admin');
    expect(res24.status).toBe(200);
    const names24 = res24.body.items.map(i => i.name);
    expect(names24).toContain('Prod_Reg_T1_Oct24');
    expect(names24).not.toContain('Prod_Reg_T2_Oct25');
  });

  // 5. Returns, Expenses and Purchases sharing the candidate window in summary
  it('5. returns, expenses and purchases with ISO timestamps on final day are included and calculated accurately', async () => {
    // Normal sale
    insertSale({
      id: 'DOC-SALE-FIN',
      date: '2026-10-25T10:00:00.000Z',
      productId: 401,
      productName: 'Prod_Fin',
      price: 200,
      priceCents: 20000,
      cost: 80,
      costCents: 8000,
    });

    // Return with ISO on final day
    insertReturn({
      id: 'DOC-RET-FIN',
      date: '2026-10-25T14:00:00.000Z',
      productId: 401,
      returnQty: 1,
      refund: 50,
      refundCents: 5000,
      restoredCogsCents: 2000,
    });

    // Expense with ISO on final day
    insertExpense({
      id: 'EXP-FIN',
      date: '2026-10-25T15:00:00.000Z',
      amount: 30,
      amountCents: 3000,
    });

    // Purchase with ISO on final day
    insertPurchase({
      id: 'PUR-FIN',
      date: '2026-10-25T16:00:00.000Z',
      amount: 40,
      amountCents: 4000,
    });

    const summary = calculateProfit({ from: '2026-10-25', to: '2026-10-25', db });

    // Net Revenue: 200 - 50 = 150
    expect(summary.revenue).toBe(150);
    // Net COGS: 80 - 20 = 60
    expect(summary.cogs).toBe(60);
    // Gross Profit: 150 - 60 = 90
    expect(summary.grossProfit).toBe(90);
    // Expenses: 30
    expect(summary.expenses).toBe(30);
    // Net Profit: 90 - 30 = 60
    expect(summary.netProfit).toBe(60);
    // Purchases: 40
    expect(summary.totalPurchases).toBe(40);
    // Cash Flow: 150 - 40 - 30 = 80
    expect(summary.cashFlow).toBe(80);
  });

  // 6. Top-products sort, limit, and response shape preservation
  it('6. top-products preserves sort (qty/revenue/profit), limit, and response shape', async () => {
    insertSale({
      id: 'DOC-TOP-1',
      date: '2026-10-25 10:00:00',
      productId: 501,
      productName: 'HighQty',
      qty: 10,
      price: 10,
      priceCents: 1000,
      cost: 5,
      costCents: 500,
    });
    insertSale({
      id: 'DOC-TOP-2',
      date: '2026-10-25 11:00:00',
      productId: 502,
      productName: 'HighProfit',
      qty: 1,
      price: 500,
      priceCents: 50000,
      cost: 100,
      costCents: 10000,
    });

    const res = await request(app)
      .get('/api/reports/top-products?from=2026-10-25&to=2026-10-25&limit=1&sortBy=profit')
      .set('x-test-role', 'admin');

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('from', '2026-10-25');
    expect(res.body).toHaveProperty('to', '2026-10-25');
    expect(res.body).toHaveProperty('items');
    expect(res.body).toHaveProperty('corruptedDataCount');
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0].name).toBe('HighProfit');
  });
});
