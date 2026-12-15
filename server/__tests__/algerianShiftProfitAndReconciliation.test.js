// @ts-check
const Database = require('better-sqlite3');
const { ShiftsRepository } = require('../repositories/shifts.repository');
const { openShift, closeShift } = require('../services/shift.service');

function createTestDb() {
  const db = new Database(':memory:');
  // P1-5: money-writing services seal events in the audit ledger.
  require('./helpers/sealedLedgerSchema').applySealedLedgerSchema(db);
  db.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'cashier'
    );
    INSERT INTO users (id, username, full_name, role) VALUES (1, 'cashier1', 'الكاشير التجريبي', 'cashier');
    INSERT INTO users (id, username, full_name, role) VALUES (2, 'admin1', 'المدير التجريبي', 'admin');

    CREATE TABLE shifts (
      id TEXT PRIMARY KEY,
      cashier_user_id INTEGER NOT NULL REFERENCES users(id),
      opening_float_cents INTEGER NOT NULL,
      expected_cash_cents INTEGER,
      actual_cash_cents INTEGER,
      difference_cents INTEGER,
      status TEXT NOT NULL DEFAULT 'open',
      opened_at TEXT NOT NULL,
      closed_at TEXT
    );

    CREATE TABLE shift_cash_events (
      id TEXT PRIMARY KEY,
      shift_id TEXT NOT NULL REFERENCES shifts(id),
      type TEXT NOT NULL,
      amount_cents INTEGER NOT NULL,
      reason TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE documents (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      date TEXT NOT NULL,
      amount REAL,
      amountCents INTEGER,
      status TEXT,
      details TEXT,
      metadata TEXT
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

    CREATE TABLE products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      buyPrice REAL,
      buyPriceCents INTEGER,
      sellPrice REAL,
      sellPriceCents INTEGER
    );

    INSERT INTO products (id, name, buyPrice, buyPriceCents, sellPrice, sellPriceCents)
    VALUES (1, 'حليب كانديا 1 لتر', 100, 10000, 135, 13500);
  `);
  return db;
}

describe('Algerian Shift Reconciliation & Profitability Engine', () => {
  let db;
  let repo;
  const actor = {
    id: 1,
    fullName: 'الكاشير التجريبي',
    role: { id: 1, name: 'admin', permissions: ['*'] },
  };

  beforeEach(() => {
    db = createTestDb();
    repo = new ShiftsRepository(db);
  });

  it('correctly breaks down drawer cash reconciliation equation with supplier payout & credit collection', () => {
    const shiftRes = openShift(db, actor, 10000); // 100 DA opening float
    expect(shiftRes.ok).toBe(true);
    const shiftId = /** @type {*} */ (shiftRes).shiftId;

    // 1. عملية بيع نقدية بقيمة 500 دج (50000 سنتيم)
    const saleDocId = 'DOC-SALE-01';
    db.prepare(
      `
      INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
      VALUES (?, 'sale', '2026-11-15 10:00', 500, 50000, 'posted', ?, ?)
    `
    ).run(
      saleDocId,
      JSON.stringify({
        cart: [{ id: 1, productId: 1, qty: 3, priceCents: 13500, costCents: 10000 }],
        paymentMethod: 'cash',
      }),
      JSON.stringify({ shiftId })
    );

    db.prepare(
      `
      INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef)
      VALUES ('LED-01', '2026-11-15 10:00', 'cash', 500, 0, 50000, 0, 'بيع نقدي', ?)
    `
    ).run(saleDocId);

    // 2. تحصيل دين زبون نقداً (Recouvrement crédit) بقيمة 200 دج (20000 سنتيم)
    const custPayDocId = 'DOC-CPAY-01';
    db.prepare(
      `
      INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
      VALUES (?, 'payment', '2026-11-15 11:30', 200, 20000, 'posted', ?, ?)
    `
    ).run(
      custPayDocId,
      JSON.stringify({ source: 'Customer Payment', customerId: 99 }),
      JSON.stringify({ customerId: 99, shiftId })
    );

    db.prepare(
      `
      INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef)
      VALUES ('LED-02', '2026-11-15 11:30', 'cash', 200, 0, 20000, 0, 'تحصيل دين زبون', ?)
    `
    ).run(custPayDocId);

    // 3. صرف دفعة لمورد من صندوق الكاشير (Décaissement Fournisseur) بقيمة 150 دج (15000 سنتيم)
    const supPayDocId = 'DOC-SPAY-01';
    db.prepare(
      `
      INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
      VALUES (?, 'payment', '2026-11-15 14:00', 150, 15000, 'posted', ?, ?)
    `
    ).run(
      supPayDocId,
      JSON.stringify({ source: 'Supplier Payment', supplierId: 'sup-101' }),
      JSON.stringify({ supplierId: 'sup-101', shiftId })
    );

    db.prepare(
      `
      INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef)
      VALUES ('LED-03', '2026-11-15 14:00', 'cash', 0, 150, 0, 15000, 'تسديد دفعة مورد', ?)
    `
    ).run(supPayDocId);

    // 4. سحب مصروف نثريات ونظافة من الدرج بقيمة 50 دج (5000 سنتيم)
    const expDocId = 'DOC-EXP-01';
    db.prepare(
      `
      INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
      VALUES (?, 'cashflow', '2026-11-15 16:00', 50, 5000, 'مكتمل', ?, ?)
    `
    ).run(expDocId, JSON.stringify({ details: 'شراء منظفات' }), JSON.stringify({ shiftId }));

    db.prepare(
      `
      INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef)
      VALUES ('LED-04', '2026-11-15 16:00', 'cash', 0, 50, 0, 5000, 'شراء منظفات', ?)
    `
    ).run(expDocId);

    // الفحص المحاسبي لموازنة الدرج
    const recon = repo.getShiftReconciliation(shiftId);
    expect(recon.openingCashCents).toBe(10000);
    expect(recon.cashSalesCents).toBe(50000);
    expect(recon.customerPaymentsCents).toBe(20000);
    expect(recon.supplierPaymentsCents).toBe(15000);
    expect(recon.expensesCents).toBe(5000);

    // النقد المتوقع = 10000 + 50000 + 20000 - 15000 - 5000 = 60000 سنتيم (600 دج)
    expect(recon.expectedCashCents).toBe(60000);

    // الفحص المحاسبي لبطاقة الربحية
    const profit = repo.getShiftProfitability(shiftId);
    expect(profit.revenueCents).toBe(50000); // 500 دج
    expect(profit.cogsCents).toBe(30000); // 3 قطع × 10000 = 300 دج
    expect(profit.grossProfitCents).toBe(20000); // 500 - 300 = 200 دج
    expect(profit.expensesCents).toBe(5000); // 50 دج مصاريف
    expect(profit.netProfitCents).toBe(15000); // 200 - 50 = 150 دج صافي الفائدة!
    expect(profit.grossMarginPercent).toBe(40.0);
    expect(profit.netMarginPercent).toBe(30.0);
  });

  it('embeds full reconciliation and profitability objects inside zReport when closing shift', () => {
    const shiftRes = openShift(db, actor, 20000); // 200 DA
    const shiftId = /** @type {*} */ (shiftRes).shiftId;

    const closeRes = closeShift(db, actor, shiftId, 0, 20000);
    expect(closeRes.ok).toBe(true);
    const zReport = /** @type {*} */ (closeRes).zReport;
    expect(zReport).toBeDefined();

    expect(zReport.breakdown).toBeDefined();
    expect(zReport.breakdown.openingCashCents).toBe(20000);
    expect(zReport.breakdown.expectedCashCents).toBe(20000);

    expect(zReport.profitability).toBeDefined();
    expect(zReport.profitability.netProfitCents).toBeDefined();
  });
});
