const Database = require('better-sqlite3');
const { calculateProfit } = require('../services/profitService');

function buildIsolatedDb() {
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
    CREATE TABLE ledger (
      id TEXT PRIMARY KEY,
      date TEXT NOT NULL,
      account TEXT NOT NULL,
      debit REAL DEFAULT 0,
      credit REAL DEFAULT 0,
      debitCents INTEGER DEFAULT 0,
      creditCents INTEGER DEFAULT 0,
      description TEXT,
      documentRef TEXT
    );
  `);
  return db;
}

describe('Phase 3 profitService Audit Regressions', () => {
  it('computes exact creditSalesAmount for split / partial-paid sales and includes depreciation_expense in netProfit', () => {
    const db = buildIsolatedDb();

    // Sale 1: split payment 1000 DZD total, 400 DZD paid (cash+card), 600 DZD remaining credit debt
    db.prepare(
      `INSERT INTO documents (id, type, date, amount, amountCents, status, details)
       VALUES (?, 'sale', ?, ?, ?, 'posted', ?)`
    ).run(
      'DOC-SPLIT-1',
      '2026-11-20 10:00',
      1000,
      100000,
      JSON.stringify({
        paymentMethod: 'split',
        effectiveTotalCents: 100000,
        amountPaidCents: 40000,
        newDebtCents: 60000,
        cart: [{ id: 1, name: 'Product A', qty: 1, priceCents: 100000, costCents: 60000 }],
      })
    );

    // Sale 2: historical split payment without newDebtCents in details, falling back to ledger AccountsReceivable
    db.prepare(
      `INSERT INTO documents (id, type, date, amount, amountCents, status, details)
       VALUES (?, 'sale', ?, ?, ?, 'posted', ?)`
    ).run(
      'DOC-SPLIT-2',
      '2026-11-20 11:00',
      500,
      50000,
      JSON.stringify({
        paymentMethod: 'split',
        cart: [{ id: 2, name: 'Product B', qty: 1, priceCents: 50000, costCents: 30000 }],
      })
    );
    db.prepare(
      `INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, documentRef)
       VALUES ('LED-AR-2', '2026-11-20 11:00', 'AccountsReceivable', 250, 0, 25000, 0, 'DOC-SPLIT-2')`
    ).run();

    // Regular operating expense: 100 DZD
    db.prepare(
      `INSERT INTO expenses (id, amount, amountCents, date, category)
       VALUES ('EXP-1', 100, 10000, '2026-11-20 12:00', 'ops')`
    ).run();

    // Asset depreciation expense recorded in ledger: 50 DZD
    db.prepare(
      `INSERT INTO documents (id, type, date, amount, amountCents, status, details)
       VALUES ('DEP-1', 'depreciation', '2026-11-20 14:00', 50, 5000, 'posted', '{}')`
    ).run();
    db.prepare(
      `INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, documentRef)
       VALUES ('LED-DEP-1', '2026-11-20 14:00', 'depreciation_expense', 50, 0, 5000, 0, 'DEP-1')`
    ).run();

    const summary = calculateProfit({ from: '2026-11-20', to: '2026-11-20', db });

    // Credit sales: 600 + 250 = 850 DZD (NOT 1000 + 0)
    expect(summary.creditSalesCount).toBe(2);
    expect(summary.creditSalesAmount).toBe(850);

    // Gross profit: (1000 - 600) + (500 - 300) = 600 DZD
    expect(summary.grossProfit).toBe(600);
    // Total expenses: 100 (expenses table) + 50 (depreciation_expense) = 150 DZD
    expect(summary.expenses).toBe(150);
    // Net profit: 600 - 150 = 450 DZD
    expect(summary.netProfit).toBe(450);
  });
});
