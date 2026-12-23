const Database = require('better-sqlite3');
// globals: true in vitest provides describe, it, expect, beforeEach
const { calculateProfit } = require('../profitService');

function seedDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE documents (
      id TEXT PRIMARY KEY,
      type TEXT,
      date TEXT,
      amount REAL,
      amountCents INTEGER DEFAULT 0,
      status TEXT,
      details TEXT,
      metadata TEXT DEFAULT '{}'
    );
    CREATE TABLE expenses (
      id TEXT PRIMARY KEY,
      amount INTEGER,
      amountCents INTEGER DEFAULT 0,
      date TEXT,
      notes TEXT,
      category TEXT,
      reference TEXT
    );
    CREATE TABLE supplier_invoices (
      id TEXT PRIMARY KEY,
      totalAmount REAL,
      totalAmountCents INTEGER DEFAULT 0,
      date TEXT,
      status TEXT
    );
  `);
  return db;
}

describe('profitService (Q-100 real profit calculation)', () => {
  let db;

  beforeEach(() => {
    db = seedDb();
  });

  it('1. normal sale: real profit = revenue - COGS', () => {
    const details = {
      cart: [
        { id: 1, name: 'Prod A', qty: 2, price: 100, cost: 60, priceCents: 10000, costCents: 6000 },
        { id: 2, name: 'Prod B', qty: 1, price: 50, cost: 30, priceCents: 5000, costCents: 3000 },
      ],
    };
    db.prepare(
      `
      INSERT INTO documents (id, type, date, amount, amountCents, status, details)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `
    ).run('DOC-S1', 'sale', '2026-10-25 10:00', 250, 25000, 'posted', JSON.stringify(details));

    const result = calculateProfit({ from: '2026-10-25', to: '2026-10-25', db });

    expect(result.salesCount).toBe(1);
    expect(result.revenue).toBe(250);
    expect(result.cogs).toBe(150);
    expect(result.grossProfit).toBe(100);
    expect(result.profit).toBe(100);
    expect(result.marginPercent).toBe(40);
    expect(result.linesWithoutCost).toBe(0);
    expect(result.hasMissingCost).toBe(false);
  });

  it('2. discounted sale: revenue is net of order-level discount, profit = net revenue - COGS', () => {
    const details = {
      globalDiscount: 20,
      globalDiscountCents: 2000,
      cart: [
        { id: 1, name: 'Prod A', qty: 1, price: 100, cost: 60, priceCents: 10000, costCents: 6000 },
        { id: 2, name: 'Prod B', qty: 1, price: 100, cost: 40, priceCents: 10000, costCents: 4000 },
      ],
    };
    db.prepare(
      `
      INSERT INTO documents (id, type, date, amount, amountCents, status, details)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `
    ).run('DOC-S2', 'sale', '2026-10-25 11:00', 180, 18000, 'posted', JSON.stringify(details));

    const result = calculateProfit({ from: '2026-10-25', to: '2026-10-25', db });

    expect(result.salesCount).toBe(1);
    expect(result.revenue).toBe(180); // 200 - 20 discount
    expect(result.cogs).toBe(100); // 60 + 40
    expect(result.grossProfit).toBe(80); // 180 - 100
    expect(result.marginPercent).toBe(44.44);
  });

  it('3. partial return: returned revenue and restored COGS are subtracted, remaining profit exact', () => {
    const saleDetails = {
      cart: [
        {
          id: 1,
          name: 'Prod A',
          qty: 1,
          priceCents: 10000,
          costCents: 6000,
          effectiveLineTotalCents: 9000, // 100 - 10 discount
        },
        {
          id: 2,
          name: 'Prod B',
          qty: 1,
          priceCents: 10000,
          costCents: 4000,
          effectiveLineTotalCents: 9000, // 100 - 10 discount
        },
      ],
    };
    db.prepare(
      `
      INSERT INTO documents (id, type, date, amount, amountCents, status, details)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `
    ).run('DOC-S3', 'sale', '2026-10-25 12:00', 180, 18000, 'posted', JSON.stringify(saleDetails));

    // Return Prod A
    const returnDetails = {
      items: [
        {
          productId: 1,
          name: 'Prod A',
          returnQty: 1,
          lineRefundCents: 9000,
          lineCogsCents: 6000,
        },
      ],
    };
    db.prepare(
      `
      INSERT INTO documents (id, type, date, amount, amountCents, status, details)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `
    ).run(
      'DOC-R1',
      'return',
      '2026-10-25 14:00',
      90,
      9000,
      'completed',
      JSON.stringify(returnDetails)
    );

    const result = calculateProfit({ from: '2026-10-25', to: '2026-10-25', db });

    expect(result.salesCount).toBe(1);
    expect(result.returnsCount).toBe(1);
    expect(result.returnsTotal).toBe(90);
    expect(result.revenue).toBe(90); // 180 - 90
    expect(result.cogs).toBe(40); // 100 - 60
    expect(result.grossProfit).toBe(50); // 90 - 40 (Prod B's profit)
  });

  it('4. full return: net revenue = 0, net COGS = 0, profit = 0', () => {
    const saleDetails = {
      cart: [
        {
          id: 1,
          name: 'Prod A',
          qty: 2,
          priceCents: 5000,
          costCents: 3000,
          effectiveLineTotalCents: 10000,
        },
      ],
    };
    db.prepare(
      `
      INSERT INTO documents (id, type, date, amount, amountCents, status, details)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `
    ).run('DOC-S4', 'sale', '2026-10-25 10:00', 100, 10000, 'posted', JSON.stringify(saleDetails));

    const returnDetails = {
      items: [
        { productId: 1, name: 'Prod A', returnQty: 2, lineRefundCents: 10000, lineCogsCents: 6000 },
      ],
    };
    db.prepare(
      `
      INSERT INTO documents (id, type, date, amount, amountCents, status, details)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `
    ).run(
      'DOC-R2',
      'return',
      '2026-10-25 15:00',
      100,
      10000,
      'completed',
      JSON.stringify(returnDetails)
    );

    const result = calculateProfit({ from: '2026-10-25', to: '2026-10-25', db });

    expect(result.revenue).toBe(0);
    expect(result.cogs).toBe(0);
    expect(result.grossProfit).toBe(0);
    expect(result.profit).toBe(0);
    expect(result.marginPercent).toBe(0);
  });

  it('5. voided sale: cancelled sales are excluded from revenue and profit', () => {
    const activeDetails = {
      cart: [{ id: 1, name: 'Active Prod', qty: 1, priceCents: 10000, costCents: 6000 }],
    };
    db.prepare(
      `
      INSERT INTO documents (id, type, date, amount, amountCents, status, details)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `
    ).run(
      'DOC-ACT',
      'sale',
      '2026-10-25 10:00',
      100,
      10000,
      'posted',
      JSON.stringify(activeDetails)
    );

    const cancelledDetails = {
      cart: [{ id: 2, name: 'Cancelled Prod', qty: 2, priceCents: 20000, costCents: 10000 }],
    };
    db.prepare(
      `
      INSERT INTO documents (id, type, date, amount, amountCents, status, details)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `
    ).run(
      'DOC-CAN',
      'sale',
      '2026-10-25 11:00',
      400,
      40000,
      'cancelled',
      JSON.stringify(cancelledDetails)
    );

    const result = calculateProfit({ from: '2026-10-25', to: '2026-10-25', db });

    expect(result.salesCount).toBe(1);
    expect(result.revenue).toBe(100);
    expect(result.cogs).toBe(60);
    expect(result.grossProfit).toBe(40);
  });

  it('6. credit sale: recognized at sale time, tracked in creditSalesCount and amount', () => {
    const creditDetails = {
      paymentMethod: 'credit',
      amountPaidCents: 0,
      effectiveTotalCents: 15000,
      cart: [{ id: 1, name: 'Credit Item', qty: 1, priceCents: 15000, costCents: 9000 }],
    };
    db.prepare(
      `
      INSERT INTO documents (id, type, date, amount, amountCents, status, details)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `
    ).run(
      'DOC-CRED',
      'sale',
      '2026-10-25 16:00',
      150,
      15000,
      'posted',
      JSON.stringify(creditDetails)
    );

    const result = calculateProfit({ from: '2026-10-25', to: '2026-10-25', db });

    expect(result.salesCount).toBe(1);
    expect(result.revenue).toBe(150);
    expect(result.cogs).toBe(90);
    expect(result.grossProfit).toBe(60);
    expect(result.creditSalesCount).toBe(1);
    expect(result.creditSalesAmount).toBe(150);
  });

  it('7. line without cost: counted in linesWithoutCost, COGS is not guessed, warning flagged', () => {
    const details = {
      cart: [
        { id: 1, name: 'Item With Cost', qty: 1, priceCents: 10000, costCents: 6000 },
        { id: 2, name: 'Item Without Cost', qty: 1, priceCents: 5000 }, // No cost!
      ],
    };
    db.prepare(
      `
      INSERT INTO documents (id, type, date, amount, amountCents, status, details)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `
    ).run('DOC-NOCOST', 'sale', '2026-10-25 17:00', 150, 15000, 'posted', JSON.stringify(details));

    const result = calculateProfit({ from: '2026-10-25', to: '2026-10-25', db });

    expect(result.salesCount).toBe(1);
    expect(result.revenue).toBe(150);
    expect(result.cogs).toBe(60); // only Item 1 cost
    expect(result.grossProfit).toBe(90);
    expect(result.linesWithoutCost).toBe(1);
    expect(result.hasMissingCost).toBe(true);
  });

  it('8. period edge at midnight Africa/Algiers (UTC+1)', () => {
    // 2026-10-25 in Algiers begins at 2026-10-24 23:00:00 UTC and ends at 2026-10-25 22:59:59 UTC.
    const item = { id: 1, name: 'Item', qty: 1, priceCents: 10000, costCents: 5000 };

    // Sale A: 22:59 UTC on Oct 24 -> 23:59 Algiers on Oct 24 (yesterday)
    db.prepare(
      `
      INSERT INTO documents (id, type, date, amount, amountCents, status, details)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `
    ).run(
      'DOC-A',
      'sale',
      '2026-10-24 22:59',
      100,
      10000,
      'posted',
      JSON.stringify({ cart: [item] })
    );

    // Sale B: 23:00 UTC on Oct 24 -> 00:00 Algiers on Oct 25 (today midnight start)
    db.prepare(
      `
      INSERT INTO documents (id, type, date, amount, amountCents, status, details)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `
    ).run(
      'DOC-B',
      'sale',
      '2026-10-24 23:00',
      100,
      10000,
      'posted',
      JSON.stringify({ cart: [item] })
    );

    // Sale C: 22:59 UTC on Oct 25 -> 23:59 Algiers on Oct 25 (today midnight end)
    db.prepare(
      `
      INSERT INTO documents (id, type, date, amount, amountCents, status, details)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `
    ).run(
      'DOC-C',
      'sale',
      '2026-10-25 22:59',
      100,
      10000,
      'posted',
      JSON.stringify({ cart: [item] })
    );

    // Sale D: 23:00 UTC on Oct 25 -> 00:00 Algiers on Oct 26 (tomorrow)
    db.prepare(
      `
      INSERT INTO documents (id, type, date, amount, amountCents, status, details)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `
    ).run(
      'DOC-D',
      'sale',
      '2026-10-25 23:00',
      100,
      10000,
      'posted',
      JSON.stringify({ cart: [item] })
    );

    const result = calculateProfit({ from: '2026-10-25', to: '2026-10-25', db });

    // ONLY Sale B and Sale C belong to 2026-10-25 in Algiers!
    expect(result.salesCount).toBe(2);
    expect(result.revenue).toBe(200);
    expect(result.cogs).toBe(100);
    expect(result.grossProfit).toBe(100);
  });

  it('9. expenses: gross profit vs net profit (net profit = gross profit - expenses)', () => {
    const saleDetails = {
      cart: [{ id: 1, name: 'Prod A', qty: 1, priceCents: 10000, costCents: 4000 }],
    };
    db.prepare(
      `
      INSERT INTO documents (id, type, date, amount, amountCents, status, details)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `
    ).run('DOC-S5', 'sale', '2026-10-25 10:00', 100, 10000, 'posted', JSON.stringify(saleDetails));

    // Add operating expense
    db.prepare(
      `
      INSERT INTO expenses (id, amount, amountCents, date, category, notes)
      VALUES (?, ?, ?, ?, ?, ?)
    `
    ).run('EXP-1', 25, 2500, '2026-10-25 11:00', 'utilities', 'Electricity bill');

    const result = calculateProfit({ from: '2026-10-25', to: '2026-10-25', db });

    expect(result.revenue).toBe(100);
    expect(result.cogs).toBe(40);
    expect(result.grossProfit).toBe(60);
    expect(result.expenses).toBe(25);
    expect(result.netProfit).toBe(35); // 60 - 25
  });

  it('10. rejects invalid date ranges with 400 status instead of RangeError', () => {
    expect(() => calculateProfit({ from: '2026-02-30', to: '2026-02-30', db })).toThrow(
      'صيغة تاريخ التقرير غير صالحة'
    );
    expect(() => calculateProfit({ from: 'invalid-date', to: '2026-10-25', db })).toThrow();
  });

  it('11. free promo return line (lineRefundCents: 0) does not subtract full catalog price', () => {
    db.prepare(
      `INSERT INTO documents (id, type, date, amount, amountCents, status, details)
       VALUES ('DOC-FREE-SALE', 'sale', '2026-10-25 10:00', 100, 10000, 'posted', ?)`
    ).run(
      JSON.stringify({
        cart: [
          {
            id: 1,
            name: 'Paid Item',
            qty: 1,
            priceCents: 10000,
            costCents: 5000,
            effectiveLineTotalCents: 10000,
          },
          {
            id: 2,
            name: 'Free Promo Item',
            qty: 1,
            priceCents: 5000,
            costCents: 2000,
            effectiveLineTotalCents: 0,
          },
        ],
      })
    );

    db.prepare(
      `INSERT INTO documents (id, type, date, amount, amountCents, status, details)
       VALUES ('DOC-FREE-RET', 'return', '2026-10-25 12:00', 0, 0, 'completed', ?)`
    ).run(
      JSON.stringify({
        items: [
          {
            productId: 2,
            name: 'Free Promo Item',
            returnQty: 1,
            priceCents: 5000,
            costCents: 2000,
            lineRefundCents: 0,
            lineCogsCents: 2000,
          },
        ],
      })
    );

    const result = calculateProfit({ from: '2026-10-25', to: '2026-10-25', db });
    expect(result.revenue).toBe(100);
    expect(result.returnsTotal).toBe(0);
    expect(result.cogs).toBe(50);
    expect(result.grossProfit).toBe(50);
  });

  it('12. respects explicit zero amountCents without falling back to stale float amount (M-P6)', () => {
    db.prepare(
      `INSERT INTO documents (id, type, date, amount, amountCents, status, details)
       VALUES ('DOC-SALE-ZERO-EXP', 'sale', '2026-10-25 10:00', 200, 20000, 'posted', ?)`
    ).run(
      JSON.stringify({
        cart: [{ id: 1, name: 'Item', qty: 1, priceCents: 20000, costCents: 10000 }],
      })
    );

    // Explicit amountCents=0 must NOT fall back to stale float amount=99
    db.prepare(
      `INSERT INTO expenses (id, amount, amountCents, date, category)
       VALUES ('EXP-ZERO', 99, 0, '2026-10-25 11:00', 'adjustment')`
    ).run();

    const result = calculateProfit({ from: '2026-10-25', to: '2026-10-25', db });
    expect(result.expenses).toBe(0);
    expect(result.netProfit).toBe(100);
  });
});
