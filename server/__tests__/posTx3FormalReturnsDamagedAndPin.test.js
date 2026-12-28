const request = require('supertest');
const argon2 = require('argon2');
const { app } = require('../index');
const { db } = require('../db');
const { calculateProfit } = require('../services/profitService');

describe('Wave POS-TX-3 — Formal Returns Cashier+PIN, Damaged Disposition (scrap_expense) & Cashier Void', () => {
  const MANAGER_PIN = '2468';
  let managerPinHash;

  beforeAll(async () => {
    managerPinHash = await argon2.hash(MANAGER_PIN);
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (1, 'admin', '["*"]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (2, 'manager', '["*"]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (3, 'cashier', '["*"]')`
    ).run();
    db.prepare(
      `INSERT OR REPLACE INTO users (id, username, full_name, pin_hash, role_id, is_active, created_at)
       VALUES (11, 'mgr_tx3', 'Manager TX3', ?, 2, 1, '2026-01-01T00:00:00Z')`
    ).run(managerPinHash);
    db.prepare(
      `INSERT OR REPLACE INTO users (id, username, full_name, pin_hash, role_id, is_active, created_at)
       VALUES (12, 'cashier_tx3', 'Cashier TX3', 'hash', 3, 1, '2026-01-01T00:00:00Z')`
    ).run();
  });

  beforeEach(() => {
    db.prepare('DELETE FROM invoice_cancellations').run();
    db.prepare('DELETE FROM document_items').run();
    db.prepare('DELETE FROM stock_ledger').run();
    db.prepare('DELETE FROM ledger').run();
    db.prepare('DELETE FROM documents').run();
    db.prepare('DELETE FROM shifts').run();
    db.prepare('DELETE FROM product_daily_sales').run();
    db.prepare('DELETE FROM products WHERE id = 701').run();
    db.prepare(
      `INSERT INTO products (id, name, barcode, sellPrice, buyPrice, sellPriceCents, buyPriceCents, shopStock, warehouseStock)
       VALUES (701, 'ياغورت طازج', '613000701', 1000, 700, 100000, 70000, 10, 0)`
    ).run();
  });

  async function createCashierSale(qty = 2, idem = 'tx3-sale-1') {
    const res = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '12')
      .send({
        cart: [{ id: 701, qty, price: 1000 }],
        paymentMethod: 'cash',
        amountPaid: qty * 1000,
        idempotencyKey: idem,
      });
    expect(res.status).toBe(200);
    return res.body.document.id;
  }

  it('1. requires valid supervisor PIN when cashier submits formal return and stamps manager approver_id', async () => {
    const saleId = await createCashierSale(2, 'tx3-sale-pin');

    // Missing PIN -> 403 VOID_PIN_REQUIRED
    const missingPin = await request(app)
      .post('/api/returns')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '12')
      .send({
        originalDocId: saleId,
        items: [{ productId: 701, returnQty: 1 }],
        refundMethod: 'cash',
        reason: 'customer_change',
        idempotencyKey: 'tx3-ret-nopin',
      });
    expect(missingPin.status).toBe(403);
    expect(missingPin.body.code).toBe('VOID_PIN_REQUIRED');

    // Wrong PIN -> 403 INVALID_SUPERVISOR_PIN (never 401 to avoid triggering global force-logout)
    const wrongPin = await request(app)
      .post('/api/returns')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '12')
      .send({
        originalDocId: saleId,
        items: [{ productId: 701, returnQty: 1 }],
        refundMethod: 'cash',
        reason: 'customer_change',
        supervisorPin: '0000',
        idempotencyKey: 'tx3-ret-badpin',
      });
    expect(wrongPin.status).toBe(403);
    expect(wrongPin.body.code).toBe('INVALID_SUPERVISOR_PIN');

    // Valid manager PIN -> 200 and approver_id stamped to Manager (11), even on cashier's own sale
    const ok = await request(app)
      .post('/api/returns')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '12')
      .send({
        originalDocId: saleId,
        items: [{ productId: 701, returnQty: 1 }],
        refundMethod: 'bank',
        reason: 'customer_change',
        restockDisposition: 'restock',
        supervisorPin: MANAGER_PIN,
        idempotencyKey: 'tx3-ret-goodpin',
      });
    expect(ok.status).toBe(200);
    expect(ok.body.success).toBe(true);
    const retRow = db
      .prepare('SELECT cashier_user_id, approver_id FROM documents WHERE id = ?')
      .get(ok.body.document.id);
    expect(retRow.cashier_user_id).toBe(12);
    expect(retRow.approver_id).toBe(11);
    expect(db.prepare('SELECT shopStock FROM products WHERE id = 701').get().shopStock).toBe(9);
  });

  it('2. damaged return skips shopStock restock, posts Debit scrap_expense / Credit COGS, preserves exact profitService netProfit, and permits subsequent return on remaining unit', async () => {
    const saleId = await createCashierSale(2, 'tx3-sale-damaged');
    // Stock after selling 2 units: 10 - 2 = 8
    expect(db.prepare('SELECT shopStock FROM products WHERE id = 701').get().shopStock).toBe(8);

    // Return 1 damaged unit -> shopStock stays 8, Debit scrap_expense 700 / Credit COGS 700
    const dmgRes = await request(app)
      .post('/api/returns')
      .set('x-test-role', 'manager')
      .set('x-test-uid', '11')
      .send({
        originalDocId: saleId,
        items: [{ productId: 701, returnQty: 1 }],
        refundMethod: 'cash',
        reason: 'damaged',
        restockDisposition: 'damaged',
        idempotencyKey: 'tx3-ret-dmg-1',
      });
    expect(dmgRes.status).toBe(200);
    expect(dmgRes.body.document.details.restockDisposition).toBe('damaged');
    expect(db.prepare('SELECT shopStock FROM products WHERE id = 701').get().shopStock).toBe(8);

    // Zero positive shop stock_ledger rows for damaged return doc
    const stockLedgerRows = db
      .prepare('SELECT * FROM stock_ledger WHERE voucher_ref = ?')
      .all(dmgRes.body.document.id);
    expect(stockLedgerRows.length).toBe(0);

    // Ledger balanced with Debit scrap_expense 70,000 cents / Credit COGS 70,000 cents
    const ledgerRows = db
      .prepare('SELECT account, debitCents, creditCents FROM ledger WHERE documentRef = ?')
      .all(dmgRes.body.document.id);
    const totalDr = ledgerRows.reduce((s, r) => s + r.debitCents, 0);
    const totalCr = ledgerRows.reduce((s, r) => s + r.creditCents, 0);
    expect(totalDr).toBe(totalCr);
    expect(
      ledgerRows.find(r => r.account === 'scrap_expense' && r.debitCents === 70000)
    ).toBeDefined();
    expect(ledgerRows.find(r => r.account === 'Inventory')).toBeUndefined();

    // Profit check:
    // Remaining 1 sold unit: +1000 rev, +700 COGS -> +300 gross profit
    // Returned damaged unit: 0 rev, 0 COGS, -700 scrap_expense
    // Total: revenue = 1000 DZD (100,000), cogs = 700 DZD (70,000), gross = +300 (30,000), expenses = 700 (70,000), netProfit = -400 DZD (-40,000)
    const profit = calculateProfit(db, '2020-01-01', '2035-12-31');
    expect(profit.revenueCents).toBe(100000);
    expect(profit.cogsCents).toBe(70000);
    expect(profit.grossProfitCents).toBe(30000);
    expect(profit.expensesCents).toBe(70000);
    expect(profit.netProfitCents).toBe(-40000);

    // Follow-up normal restock return for the 2nd remaining unit must pass AMBIGUOUS_RETURN_COGS checks!
    const secondRet = await request(app)
      .post('/api/returns')
      .set('x-test-role', 'manager')
      .set('x-test-uid', '11')
      .send({
        originalDocId: saleId,
        items: [{ productId: 701, returnQty: 1 }],
        refundMethod: 'cash',
        reason: 'customer_change',
        restockDisposition: 'restock',
        idempotencyKey: 'tx3-ret-restock-2',
      });
    expect(secondRet.status).toBe(200);
    // Stock restored by +1 (from 8 -> 9; 1 unit permanently scrapped)
    expect(db.prepare('SELECT shopStock FROM products WHERE id = 701').get().shopStock).toBe(9);
  });

  it('3. allows cashier to void an invoice via POST /api/invoices/:id/cancel only with valid supervisor PIN', async () => {
    const shiftRes = await request(app)
      .post('/api/shifts/open')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '12')
      .send({ openingFloatCents: 200000 });
    expect([200, 201]).toContain(shiftRes.status);

    const saleId = await createCashierSale(1, 'tx3-sale-void');
    expect(db.prepare('SELECT shopStock FROM products WHERE id = 701').get().shopStock).toBe(9);

    const noPin = await request(app)
      .post(`/api/invoices/${saleId}/cancel`)
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '12')
      .send({
        idempotencyKey: 'tx3-void-nopin',
        reason: 'خطأ في الإدخال',
      });
    expect(noPin.status).toBe(403);
    expect(noPin.body.code).toBe('VOID_PIN_REQUIRED');

    const withPin = await request(app)
      .post(`/api/invoices/${saleId}/cancel`)
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '12')
      .send({
        idempotencyKey: 'tx3-void-ok',
        reason: 'خطأ في الإدخال',
        supervisorPin: MANAGER_PIN,
      });
    expect(withPin.status).toBe(200);
    expect(withPin.body.success).toBe(true);
    expect(db.prepare('SELECT status FROM documents WHERE id = ?').get(saleId).status).toBe(
      'cancelled'
    );
    expect(db.prepare('SELECT shopStock FROM products WHERE id = 701').get().shopStock).toBe(10);
  });
});
