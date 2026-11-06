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
  let getAlgiersDate;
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
    getAlgiersDate = profitService.getAlgiersDate;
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

  // 5. Inclusions and Exclusions across all four summary queries (sales, returns, expenses, purchases)
  it('5. returns, expenses and purchases with ISO timestamps on final day are included, and out-of-range documents are excluded', async () => {
    // In-range documents on 2026-10-25
    insertSale({
      id: 'DOC-SALE-IN',
      date: '2026-10-25T10:00:00.000Z',
      productId: 401,
      productName: 'Prod_In',
      price: 200,
      priceCents: 20000,
      cost: 80,
      costCents: 8000,
    });
    insertReturn({
      id: 'DOC-RET-IN',
      date: '2026-10-25T14:00:00.000Z',
      productId: 401,
      returnQty: 1,
      refund: 50,
      refundCents: 5000,
      restoredCogsCents: 2000,
    });
    insertExpense({
      id: 'EXP-IN',
      date: '2026-10-25T15:00:00.000Z',
      amount: 30,
      amountCents: 3000,
    });
    insertPurchase({
      id: 'PUR-IN',
      date: '2026-10-25T16:00:00.000Z',
      amountCents: 4000,
    });

    // Out-of-range documents: prior day (2026-10-24 22:59:00 UTC -> 23:59:00 Algiers on Oct 24)
    insertSale({
      id: 'DOC-SALE-OUT-PREV',
      date: '2026-10-24 22:59:00',
      productId: 490,
      productName: 'Prod_Out_Prev',
      price: 900,
      priceCents: 90000,
      cost: 400,
      costCents: 40000,
    });
    insertReturn({
      id: 'DOC-RET-OUT-PREV',
      date: '2026-10-24 22:59:00',
      productId: 490,
      refund: 200,
      refundCents: 20000,
      restoredCogsCents: 10000,
    });
    insertExpense({
      id: 'EXP-OUT-PREV',
      date: '2026-10-24 22:59:00',
      amount: 150,
      amountCents: 15000,
    });
    insertPurchase({
      id: 'PUR-OUT-PREV',
      date: '2026-10-24 22:59:00',
      amountCents: 18000,
    });

    // Out-of-range documents: next day (2026-10-25 23:01:00 UTC -> 00:01:00 Algiers on Oct 26)
    insertSale({
      id: 'DOC-SALE-OUT-NEXT',
      date: '2026-10-25 23:01:00',
      productId: 491,
      productName: 'Prod_Out_Next',
      price: 700,
      priceCents: 70000,
      cost: 300,
      costCents: 30000,
    });
    insertReturn({
      id: 'DOC-RET-OUT-NEXT',
      date: '2026-10-25 23:01:00',
      productId: 491,
      refund: 100,
      refundCents: 10000,
      restoredCogsCents: 5000,
    });
    insertExpense({
      id: 'EXP-OUT-NEXT',
      date: '2026-10-25 23:01:00',
      amount: 80,
      amountCents: 8000,
    });
    insertPurchase({
      id: 'PUR-OUT-NEXT',
      date: '2026-10-25 23:01:00',
      amountCents: 9000,
    });

    const summary = calculateProfit({ from: '2026-10-25', to: '2026-10-25', db });

    // Net Revenue: only in-range (200 - 50 = 150)
    expect(summary.revenue).toBe(150);
    expect(summary.salesCount).toBe(1);
    expect(summary.returnsCount).toBe(1);
    // Net COGS: only in-range (80 - 20 = 60)
    expect(summary.cogs).toBe(60);
    // Gross Profit: 150 - 60 = 90
    expect(summary.grossProfit).toBe(90);
    // Expenses: only in-range (30)
    expect(summary.expenses).toBe(30);
    // Net Profit: 90 - 30 = 60
    expect(summary.netProfit).toBe(60);
    // Purchases: only in-range (40)
    expect(summary.totalPurchases).toBe(40);
    // Cash Flow: 150 - 40 - 30 = 80
    expect(summary.cashFlow).toBe(80);
  });

  // 6. Top-products independent sort (qty, revenue, profit), limit, and response shape
  it('6. top-products independently covers sort by profit, revenue, qty, limit truncation, and response shape', async () => {
    // Item Qty: high quantity (100 units), low unit price/cost
    insertSale({
      id: 'DOC-SORT-QTY',
      date: '2026-10-25 10:00:00',
      productId: 501,
      productName: 'LeaderQty',
      qty: 100,
      price: 10,
      priceCents: 1000,
      cost: 9,
      costCents: 900,
    });
    // Item Rev: high revenue (2 units @ 1000 = 2000), low margin
    insertSale({
      id: 'DOC-SORT-REV',
      date: '2026-10-25 11:00:00',
      productId: 502,
      productName: 'LeaderRevenue',
      qty: 2,
      price: 1000,
      priceCents: 100000,
      cost: 950,
      costCents: 95000,
    });
    // Item Profit: high profit (5 units @ 300 = 1500, cost = 100, profit = 1000)
    insertSale({
      id: 'DOC-SORT-PROF',
      date: '2026-10-25 12:00:00',
      productId: 503,
      productName: 'LeaderProfit',
      qty: 5,
      price: 300,
      priceCents: 30000,
      cost: 100,
      costCents: 10000,
    });

    // 6a. Default sort = profit (top product must be LeaderProfit)
    const resDefault = await request(app)
      .get('/api/reports/top-products?from=2026-10-25&to=2026-10-25&limit=1')
      .set('x-test-role', 'admin');
    expect(resDefault.status).toBe(200);
    expect(resDefault.body.items).toHaveLength(1);
    expect(resDefault.body.items[0].name).toBe('LeaderProfit');
    expect(resDefault.body.items[0].profit).toBe(1000);

    // 6b. Explicit sort = revenue (top product must be LeaderRevenue)
    const resRev = await request(app)
      .get('/api/reports/top-products?from=2026-10-25&to=2026-10-25&limit=1&sortBy=revenue')
      .set('x-test-role', 'admin');
    expect(resRev.status).toBe(200);
    expect(resRev.body.items).toHaveLength(1);
    expect(resRev.body.items[0].name).toBe('LeaderRevenue');
    expect(resRev.body.items[0].revenue).toBe(2000);

    // 6c. Explicit sort = qty (top product must be LeaderQty)
    const resQty = await request(app)
      .get('/api/reports/top-products?from=2026-10-25&to=2026-10-25&limit=1&sortBy=qty')
      .set('x-test-role', 'admin');
    expect(resQty.status).toBe(200);
    expect(resQty.body.items).toHaveLength(1);
    expect(resQty.body.items[0].name).toBe('LeaderQty');
    expect(resQty.body.items[0].qty).toBe(100);

    // 6d. Limit truncation and response shape contract
    const resLimit = await request(app)
      .get('/api/reports/top-products?from=2026-10-25&to=2026-10-25&limit=2&sortBy=revenue')
      .set('x-test-role', 'admin');
    expect(resLimit.status).toBe(200);
    expect(resLimit.body).toHaveProperty('from', '2026-10-25');
    expect(resLimit.body).toHaveProperty('to', '2026-10-25');
    expect(resLimit.body).toHaveProperty('corruptedDataCount', 0);
    expect(resLimit.body.items).toHaveLength(2);
    for (const item of resLimit.body.items) {
      expect(item).toHaveProperty('id');
      expect(item).toHaveProperty('name');
      expect(item).toHaveProperty('qty');
      expect(item).toHaveProperty('revenue');
      expect(item).toHaveProperty('profit');
      expect(item).not.toHaveProperty('revenueCents');
      expect(item).not.toHaveProperty('profitCents');
    }
  });

  // 7. Reversed and invalid date range handling in top-products (Contract Preservation)
  it('7. top-products preserves contract on reversed and invalid date ranges without throwing 500', async () => {
    insertSale({
      id: 'DOC-REV-1',
      date: '2026-10-25 10:00:00',
      productId: 601,
      productName: 'SampleItem',
      price: 50,
      priceCents: 5000,
    });

    // 7a. Reversed range: from > to echoes requested params and returns empty items (no silent swap)
    const resReversed = await request(app)
      .get('/api/reports/top-products?from=2026-10-26&to=2026-10-25')
      .set('x-test-role', 'admin');
    expect(resReversed.status).toBe(200);
    expect(resReversed.body.from).toBe('2026-10-26');
    expect(resReversed.body.to).toBe('2026-10-25');
    expect(resReversed.body.items).toEqual([]);
    expect(resReversed.body.corruptedDataCount).toBe(0);

    // 7b. Invalid date strings: does not throw 500, returns empty items
    const resInvalid = await request(app)
      .get('/api/reports/top-products?from=not-a-date&to=invalid-date')
      .set('x-test-role', 'admin');
    expect(resInvalid.status).toBe(200);
    expect(resInvalid.body.from).toBe('not-a-date');
    expect(resInvalid.body.to).toBe('invalid-date');
    expect(resInvalid.body.items).toEqual([]);
    expect(resInvalid.body.corruptedDataCount).toBe(0);
  });

  // 8. Timezone offsets (+02:00, +0200, -05:00) at endpoint and unit levels
  it('8. handles ISO with colon offset, non-colon offset, and negative offset at endpoint and unit levels', async () => {
    // Sale 1: +02:00 colon offset (00:30 on Oct 25 in +02 is 22:30 on Oct 24 in UTC -> 23:30 on Oct 24 in Algiers)
    insertSale({
      id: 'DOC-OFFSET-COLON',
      date: '2026-10-25T00:30:00+02:00',
      productId: 701,
      productName: 'OffsetColonItem',
      price: 100,
      priceCents: 10000,
    });

    // Sale 2: +0200 non-colon offset (00:45 on Oct 25 in +02 is 22:45 on Oct 24 in UTC -> 23:45 on Oct 24 in Algiers)
    insertSale({
      id: 'DOC-OFFSET-NOCOLON',
      date: '2026-10-25T00:45:00+0200',
      productId: 702,
      productName: 'OffsetNoColonItem',
      price: 150,
      priceCents: 15000,
    });

    // Endpoint checks on Oct 24: top-products includes both
    const res24Top = await request(app)
      .get('/api/reports/top-products?from=2026-10-24&to=2026-10-24')
      .set('x-test-role', 'admin');
    expect(res24Top.status).toBe(200);
    const names24 = res24Top.body.items.map(i => i.name);
    expect(names24).toContain('OffsetColonItem');
    expect(names24).toContain('OffsetNoColonItem');

    // Service check on Oct 24: calculateProfit includes both
    const sum24 = calculateProfit({ from: '2026-10-24', to: '2026-10-24', db });
    expect(sum24.salesCount).toBe(2);
    expect(sum24.revenue).toBe(250);

    // Endpoint checks on Oct 25: top-products excludes both
    const res25Top = await request(app)
      .get('/api/reports/top-products?from=2026-10-25&to=2026-10-25')
      .set('x-test-role', 'admin');
    expect(res25Top.status).toBe(200);
    const names25 = res25Top.body.items.map(i => i.name);
    expect(names25).not.toContain('OffsetColonItem');
    expect(names25).not.toContain('OffsetNoColonItem');

    // Service check on Oct 25: calculateProfit excludes both
    const sum25 = calculateProfit({ from: '2026-10-25', to: '2026-10-25', db });
    expect(sum25.salesCount).toBe(0);
    expect(sum25.revenue).toBe(0);

    // Unit-level assertions on getAlgiersDate
    expect(getAlgiersDate('2026-10-25T00:30:00+02:00')).toBe('2026-10-24');
    expect(getAlgiersDate('2026-10-25T00:30:00+0200')).toBe('2026-10-24');
    expect(getAlgiersDate('2026-10-25T20:00:00-05:00')).toBe('2026-10-26');
    expect(getAlgiersDate('2026-10-24 22:59:59')).toBe('2026-10-24');
    expect(getAlgiersDate('2026-10-24 23:00:00')).toBe('2026-10-25');
    expect(getAlgiersDate('2026-10-25 22:59:59')).toBe('2026-10-25');
    expect(getAlgiersDate('2026-10-25 23:00:00')).toBe('2026-10-26');
  });
});
