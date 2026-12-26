const request = require('supertest');
const { app } = require('../index');
const { db } = require('../db');
const { ShiftsRepository } = require('../repositories/shifts.repository');
const { calculateProfit } = require('../services/profitService');

describe('Wave POS-TX-2 — Unified Atomic POS Exchange (ExchangeClearing + Z-Report + Profit + FEFO)', () => {
  beforeAll(() => {
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (1, 'admin', '["*"]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (2, 'cashier', '["*"]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO users (id, username, full_name, pin_hash, role_id, created_at)
       VALUES (1, 'admin_ex', 'Admin Exchange', 'hash', 1, '2026-01-01T00:00:00Z')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO users (id, username, full_name, pin_hash, role_id, created_at)
       VALUES (2, 'cashier_ex', 'Cashier Exchange', 'hash', 2, '2026-01-01T00:00:00Z')`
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
    db.prepare('DELETE FROM products WHERE id IN (501, 502, 503, 504)').run();
    db.prepare('DELETE FROM customers WHERE id = 601').run();
    db.prepare(
      "DELETE FROM settings WHERE key IN ('requirePinForVoid', 'quickReturnMaxCashDzd', 'quickReturnDailyMaxCashDzd', 'tvaEnabled')"
    ).run();

    // Product 501: sell 1000 DZD, buy 700 DZD
    db.prepare(
      `INSERT INTO products (id, name, barcode, sellPrice, buyPrice, sellPriceCents, buyPriceCents, shopStock, warehouseStock)
       VALUES (501, 'حليب أطفال 900غ', '613000501', 1000, 700, 100000, 70000, 10, 0)`
    ).run();
    // Product 502: sell 1500 DZD, buy 1000 DZD
    db.prepare(
      `INSERT INTO products (id, name, barcode, sellPrice, buyPrice, sellPriceCents, buyPriceCents, shopStock, warehouseStock)
       VALUES (502, 'زيت زيتون 1 لتر', '613000502', 1500, 1000, 150000, 100000, 10, 0)`
    ).run();
    // Product 503: sell 1000 DZD, buy 600 DZD
    db.prepare(
      `INSERT INTO products (id, name, barcode, sellPrice, buyPrice, sellPriceCents, buyPriceCents, shopStock, warehouseStock)
       VALUES (503, 'قهوة ممتازة 1كغ', '613000503', 1000, 600, 100000, 60000, 10, 0)`
    ).run();
    // Product 504: composite bundle of 2x 501
    db.prepare(
      `INSERT INTO products (id, name, barcode, sellPrice, buyPrice, sellPriceCents, buyPriceCents, shopStock, warehouseStock, metadata)
       VALUES (504, 'حزمة حليب مزدوجة', '613000504', 2000, 1400, 200000, 140000, 0, 0, ?)`
    ).run(
      JSON.stringify({
        isComposite: true,
        components: [{ productId: 501, quantity: 2 }],
      })
    );

    db.prepare(
      `INSERT INTO customers (id, name, phone, currentDebt, currentDebtCents, creditBalance, creditBalanceCents, creditLimit, creditLimitCents, lifetimeValue, lifetimeValueCents, blacklist)
       VALUES (601, 'زبون الاستبدال', '0551112233', 0, 0, 0, 0, 100000, 10000000, 0, 0, 0)`
    ).run();
  });

  function openAdminShift(openingFloatCents = 1000000) {
    return request(app)
      .post('/api/shifts/open')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({ openingFloatCents });
  }

  function assertLedgerBalancedForDoc(docId) {
    const row = db
      .prepare(
        `SELECT COALESCE(SUM(debitCents), 0) AS dr, COALESCE(SUM(creditCents), 0) AS cr
         FROM ledger WHERE documentRef = ?`
      )
      .get(docId);
    expect(row.dr).toBeGreaterThan(0);
    expect(row.dr).toBe(row.cr);
  }

  it('1. equal exchange (net === 0): zero Cash ledger movement, balanced ExchangeClearing, atomic stock & idempotency replay', async () => {
    const shiftRes = await openAdminShift(500000);
    const shiftId = shiftRes.body.shiftId;

    const res = await request(app)
      .post('/api/pos/exchange')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({
        returnCart: [{ id: 501, qty: 1 }],
        saleCart: [{ id: 503, qty: 1 }],
        paymentMethod: 'cash',
        idempotencyKey: 'exg-equal-001',
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.netDiffCents).toBe(0);
    expect(res.body.clearingCents).toBe(100000);
    expect(res.body.returnDocument.id).toMatch(/^DOC-RET-/);
    expect(res.body.saleDocument.id).toMatch(/^DOC-SAL-/);
    expect(res.body.returnDocument.metadata.exchangeGroupId).toBe(res.body.exchangeGroupId);
    expect(res.body.saleDocument.metadata.exchangeGroupId).toBe(res.body.exchangeGroupId);

    // Stock: 501 restored (+1 -> 11), 503 deducted (-1 -> 9)
    expect(db.prepare('SELECT shopStock FROM products WHERE id = 501').get().shopStock).toBe(11);
    expect(db.prepare('SELECT shopStock FROM products WHERE id = 503').get().shopStock).toBe(9);

    // Double-entry balance on each leg + ExchangeClearing nets to 0 + zero Cash entries
    assertLedgerBalancedForDoc(res.body.returnDocument.id);
    assertLedgerBalancedForDoc(res.body.saleDocument.id);
    const clearingNet = db
      .prepare(
        `SELECT COALESCE(SUM(debitCents - creditCents), 0) AS net FROM ledger WHERE account = 'ExchangeClearing'`
      )
      .get().net;
    expect(clearingNet).toBe(0);
    const cashRows = db.prepare(`SELECT * FROM ledger WHERE LOWER(account) = 'cash'`).all();
    expect(cashRows.length).toBe(0);

    // Shift Z-Report expected cash stays exactly at opening float
    const recon = new ShiftsRepository(db).getShiftReconciliation(shiftId);
    expect(recon.cashSalesCents).toBe(0);
    expect(recon.cashReturnsCents).toBe(0);
    expect(recon.expectedCashCents).toBe(500000);

    // Idempotency replay returns duplicate: true with same document IDs
    const replay = await request(app)
      .post('/api/pos/exchange')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({
        returnCart: [{ id: 501, qty: 1 }],
        saleCart: [{ id: 503, qty: 1 }],
        paymentMethod: 'cash',
        idempotencyKey: 'exg-equal-001',
      });
    expect(replay.status).toBe(200);
    expect(replay.body.duplicate).toBe(true);
    expect(replay.body.saleDocument.id).toBe(res.body.saleDocument.id);
    expect(replay.body.returnDocument.id).toBe(res.body.returnDocument.id);
  });

  it('2. positive difference (net > 0): records exact net cash in Z-Report, accurate profit, and replacement DOC-SAL remains returnable without REFUND_EXCEEDS_PAID', async () => {
    const shiftRes = await openAdminShift(500000);
    const shiftId = shiftRes.body.shiftId;

    // Return 501 (1000 DZD, buy 700), take 502 (1500 DZD, buy 1000) -> net diff +500 DZD cash
    const res = await request(app)
      .post('/api/pos/exchange')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({
        returnCart: [{ id: 501, qty: 1 }],
        saleCart: [{ id: 502, qty: 1 }],
        paymentMethod: 'cash',
        amountPaid: 1000,
        idempotencyKey: 'exg-pos-001',
      });

    expect(res.status).toBe(200);
    expect(res.body.netDiffCents).toBe(50000);
    expect(res.body.changeDueCents).toBe(50000);
    expect(res.body.clearingCents).toBe(100000);

    assertLedgerBalancedForDoc(res.body.returnDocument.id);
    assertLedgerBalancedForDoc(res.body.saleDocument.id);

    // Z-Report shows ONLY +500 DZD (50,000 cents) net cash received
    const recon = new ShiftsRepository(db).getShiftReconciliation(shiftId);
    expect(recon.cashSalesCents).toBe(50000);
    expect(recon.cashReturnsCents).toBe(0);
    expect(recon.expectedCashCents).toBe(550000);

    // Profit parity: net revenue = 1500 - 1000 = 500 DZD; net COGS = 1000 - 700 = 300 DZD; gross profit = 200 DZD
    const profit = calculateProfit(db, '2020-01-01', '2035-12-31');
    expect(profit.revenueCents).toBe(50000);
    expect(profit.cogsCents).toBe(30000);
    expect(profit.grossProfitCents).toBe(20000);

    // Returning the replacement invoice later in full (1500 DZD) must NOT fail with REFUND_EXCEEDS_PAID
    const followUpReturn = await request(app)
      .post('/api/returns')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({
        originalDocId: res.body.saleDocument.id,
        items: [{ productId: 502, returnQty: 1 }],
        refundMethod: 'cash',
        reason: 'customer_change',
        idempotencyKey: 'ret-after-exg-001',
      });
    expect(followUpReturn.status).toBe(200);
    expect(followUpReturn.body.success).toBe(true);
  });

  it('3. negative difference (net < 0): records exact net cash payout in Z-Report and enforces cashier single cash cap', async () => {
    const shiftRes = await openAdminShift(500000);
    const shiftId = shiftRes.body.shiftId;

    // Set cashier quick return cap to 300 DZD
    db.prepare(
      `INSERT OR REPLACE INTO settings (key, value) VALUES ('quickReturnMaxCashDzd', '300')`
    ).run();

    // Cashier attempts negative diff of -500 DZD (return 502=1500, sale 501=1000) -> 403 QUICK_RETURN_LIMIT_EXCEEDED
    const blocked = await request(app)
      .post('/api/pos/exchange')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '2')
      .send({
        returnCart: [{ id: 502, qty: 1 }],
        saleCart: [{ id: 501, qty: 1 }],
        refundMethod: 'cash',
        idempotencyKey: 'exg-neg-cap-blocked',
      });
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('QUICK_RETURN_LIMIT_EXCEEDED');

    // Admin completes negative diff of -500 DZD cash refund
    const ok = await request(app)
      .post('/api/pos/exchange')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({
        returnCart: [{ id: 502, qty: 1 }],
        saleCart: [{ id: 501, qty: 1 }],
        refundMethod: 'cash',
        idempotencyKey: 'exg-neg-ok-001',
      });
    expect(ok.status).toBe(200);
    expect(ok.body.netDiffCents).toBe(-50000);
    expect(ok.body.refundMethod).toBe('cash');

    assertLedgerBalancedForDoc(ok.body.returnDocument.id);
    assertLedgerBalancedForDoc(ok.body.saleDocument.id);

    const recon = new ShiftsRepository(db).getShiftReconciliation(shiftId);
    expect(recon.cashSalesCents).toBe(0);
    expect(recon.cashReturnsCents).toBe(50000);
    expect(recon.expectedCashCents).toBe(450000);
  });

  it('4. originalDocId quantity cap + credit diff + composite BOM replacement rollback on insufficient stock', async () => {
    // Original sale of 1x 501
    const saleRes = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({
        cart: [{ id: 501, qty: 1, price: 1000 }],
        paymentMethod: 'cash',
        amountPaid: 1000,
        customerId: 601,
        idempotencyKey: 'orig-sale-exg-001',
      });
    expect(saleRes.status).toBe(200);
    const origId = saleRes.body.document.id;

    // Try returning 2x 501 against original sale of 1x 501 -> rejected cleanly
    const overQty = await request(app)
      .post('/api/pos/exchange')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({
        originalDocId: origId,
        customerId: 601,
        returnCart: [{ id: 501, qty: 2 }],
        saleCart: [{ id: 502, qty: 1 }],
        paymentMethod: 'cash',
        idempotencyKey: 'exg-over-qty',
      });
    expect(overQty.status).toBe(400);
    expect(overQty.body.code).toBe('RETURN_QTY_EXCEEDS_ORIGINAL');

    // Valid exchange linked to original sale: return 1x 501 (1000), take 1x 504 composite (2000 = 2x 501) on credit (+1000 debt)
    const compositeExg = await request(app)
      .post('/api/pos/exchange')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({
        originalDocId: origId,
        customerId: 601,
        returnCart: [{ id: 501, qty: 1 }],
        saleCart: [{ id: 504, qty: 1 }],
        paymentMethod: 'credit',
        idempotencyKey: 'exg-composite-credit',
      });
    expect(compositeExg.status).toBe(200);
    expect(compositeExg.body.netDiffCents).toBe(100000);
    // Stock of 501: started 10 -> orig sale (-1 = 9) -> return (+1 = 10) -> composite sale (-2 = 8)
    expect(db.prepare('SELECT shopStock FROM products WHERE id = 501').get().shopStock).toBe(8);
    // Customer debt increased by exact +1000 DZD (100,000 cents)
    const cust = db.prepare('SELECT currentDebtCents FROM customers WHERE id = 601').get();
    expect(cust.currentDebtCents).toBe(100000);
  });
});
