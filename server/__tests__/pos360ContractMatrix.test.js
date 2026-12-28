const request = require('supertest');
const argon2 = require('argon2');
const { app } = require('../index');
const { db } = require('../db');

/**
 * Wave POS-360-W4 — Comprehensive Backend POS Contract Matrix
 *
 * Locks cross-product invariants across all 6 POS endpoints:
 *   1. /api/checkout
 *   2. /api/returns/quick
 *   3. /api/pos/exchange
 *   4. /api/returns (formal return)
 *   5. /api/customers (cashier opening-balance policy + 404 ghost guard)
 *   6. /api/carts/suspend & resume (linkedOriginalDocId round-trip)
 *
 * Every mutation asserts strict Double-Entry General Ledger balance:
 *   SUM(debitCents) === SUM(creditCents)
 */
describe('Wave POS-360-W4 — POS 360° Backend Contract Matrix', () => {
  const MANAGER_PIN = '4826';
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
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (3, 'cashier', '["sale:create"]')`
    ).run();
    db.prepare(
      `INSERT OR REPLACE INTO users (id, username, full_name, pin_hash, role_id, is_active, created_at)
       VALUES (61, 'mgr_w4', 'Manager W4', ?, 2, 1, '2026-01-01T00:00:00Z')`
    ).run(managerPinHash);
    db.prepare(
      `INSERT OR REPLACE INTO users (id, username, full_name, pin_hash, role_id, is_active, created_at)
       VALUES (62, 'cashier_w4', 'Cashier W4', 'hash', 3, 1, '2026-01-01T00:00:00Z')`
    ).run();
  });

  beforeEach(() => {
    db.prepare('DELETE FROM invoice_cancellations').run();
    db.prepare('DELETE FROM document_items').run();
    db.prepare('DELETE FROM stock_ledger').run();
    db.prepare('DELETE FROM ledger').run();
    db.prepare('DELETE FROM documents').run();
    db.prepare('DELETE FROM shift_cash_events').run();
    db.prepare('DELETE FROM shifts').run();
    db.prepare('DELETE FROM product_daily_sales').run();
    db.prepare('DELETE FROM loyalty_ledger').run();
    db.prepare('DELETE FROM customers WHERE id >= 9200').run();
    db.prepare('DELETE FROM products WHERE id IN (9201, 9202, 9203, 9204, 9205, 9206)').run();
    db.prepare(
      `DELETE FROM settings WHERE key IN (
        'requirePinForVoid', 'negativeStockMode', 'requirePinForNegativeStock',
        'negativeStockBlockFefo', 'creditMarkupPct', 'loyaltyEnabled',
        'earnDzdPerPoint', 'tvaEnabled', 'taxPercent', 'tvaMode'
      )`
    ).run();

    // 9201: Retail + wholesale carton (packTiers: [])
    db.prepare(
      `INSERT INTO products (id, name, barcode, sellPrice, buyPrice, wholesalePrice, sellPriceCents, buyPriceCents, wholesalePriceCents, wholesaleBarcode, unitsPerPack, shopStock, warehouseStock, metadata)
       VALUES (9201, 'حليب كرتون', '613009201', 1000, 700, 850, 100000, 70000, 85000, '613009201-BOX', 4, 30, 0, '{"packTiers":[]}')`
    ).run();

    // 9202: Scale / weighted item
    db.prepare(
      `INSERT INTO products (id, name, barcode, sellPrice, buyPrice, sellPriceCents, buyPriceCents, shopStock, warehouseStock, unitType)
       VALUES (9202, 'جبن ميزان', '2100092', 2000, 1400, 200000, 140000, 15, 0, 'kg')`
    ).run();

    // 9203: Open-price misc item 999999999 (0 stock, 0 buyPrice)
    db.prepare(
      `INSERT INTO products (id, name, barcode, sellPrice, buyPrice, sellPriceCents, buyPriceCents, shopStock, warehouseStock)
       VALUES (9203, 'مواد مختلفة', '999999999', 0, 0, 0, 0, 0, 0)`
    ).run();

    // 9204: Composite bundle = 2 x 9201
    db.prepare(
      `INSERT INTO products (id, name, barcode, sellPrice, buyPrice, sellPriceCents, buyPriceCents, shopStock, warehouseStock, metadata)
       VALUES (9204, 'باقة حليب ثنائية', '613009204', 1900, 1400, 190000, 140000, 0, 0, '{"isComposite":true,"components":[{"productId":9201,"quantity":2}]}')`
    ).run();

    // 9205: FEFO tracked product (2 units in batch)
    db.prepare(
      `INSERT INTO products (id, name, barcode, sellPrice, buyPrice, sellPriceCents, buyPriceCents, shopStock, warehouseStock, expiryBatches)
       VALUES (9205, 'ياغورت FEFO', '613009205', 500, 350, 50000, 35000, 2, 0, '[{"batchNumber":"LOT-W4","expiryDate":"2028-01-01","qty":2,"location":"shop"}]')`
    ).run();

    // 9206: Zero-stock standard item for negative stock policy tests
    db.prepare(
      `INSERT INTO products (id, name, barcode, sellPrice, buyPrice, sellPriceCents, buyPriceCents, shopStock, warehouseStock)
       VALUES (9206, 'صنف نافد للاختبار', '613009206', 600, 400, 60000, 40000, 0, 0)`
    ).run();

    // Customer 9201 with 200 DA credit balance
    db.prepare(
      `INSERT INTO customers (id, name, phone, currentDebt, currentDebtCents, creditBalance, creditBalanceCents, loyaltyPoints)
       VALUES (9201, 'زبون المصفوفة', '0550009201', 0, 0, 200, 20000, 0)`
    ).run();
  });

  const assertLedgerBalanced = () => {
    const sums = db
      .prepare(
        'SELECT COALESCE(SUM(debitCents), 0) as d, COALESCE(SUM(creditCents), 0) as c FROM ledger'
      )
      .get();
    expect(sums.d).toBe(sums.c);
  };

  it('1. Payment matrix: cash, split, overpay->creditBalance, and credit+creditMarkupPct+creditBalance keep GL balanced', async () => {
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('creditMarkupPct', '10')"
    ).run();

    // 1a. Normal cash sale with overpay added to customer creditBalance
    const cashOverpay = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '62')
      .send({
        idempotencyKey: 'w4-m1-cash-overpay',
        cart: [{ id: 9201, qty: 1 }], // 1000 DA
        customerId: 9201,
        paymentMethod: 'cash',
        amountPaid: 1250,
        addChangeToCredit: true,
      });
    expect(cashOverpay.status).toBe(200);
    assertLedgerBalanced();

    const custAfterOverpay = db
      .prepare('SELECT creditBalanceCents, currentDebtCents FROM customers WHERE id = 9201')
      .get();
    // Initial 200 DA + 250 DA overpay = 450 DA (45000 cents)
    expect(custAfterOverpay.creditBalanceCents).toBe(45000);
    expect(custAfterOverpay.currentDebtCents).toBe(0);

    // 1b. Split sale (cash 300 + card 200 = 500 paid + credit balance 450 + remainder 50 + 10% markup 5 = 55 DA debt)
    const splitSale = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '62')
      .send({
        idempotencyKey: 'w4-m1-split',
        cart: [{ id: 9201, qty: 1 }], // 1000 DA
        customerId: 9201,
        paymentMethod: 'split',
        amountPaid: 300,
        cardPaid: 200,
      });
    expect(splitSale.status).toBe(200);
    assertLedgerBalanced();

    const custAfterSplit = db
      .prepare('SELECT creditBalanceCents, currentDebtCents FROM customers WHERE id = 9201')
      .get();
    expect(custAfterSplit.creditBalanceCents).toBe(0);
    expect(custAfterSplit.currentDebtCents).toBe(5500);

    // 1c. Credit sale with creditMarkupPct
    const creditSale = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '62')
      .send({
        idempotencyKey: 'w4-m1-credit',
        cart: [{ id: 9201, qty: 1 }],
        customerId: 9201,
        paymentMethod: 'credit',
        amountPaid: 0,
      });
    expect(creditSale.status).toBe(200);
    expect(creditSale.body.document.amountCents).toBe(110000); // 1000 + 10% markup
    assertLedgerBalanced();
  });

  it('2. Product type matrix: wholesaleBarcode (packTiers:[]), scale weighted, misc 999999999, composite & FEFO', async () => {
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('negativeStockMode', 'global')"
    ).run();
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('negativeStockBlockFefo', 'true')"
    ).run();

    // 2a. Combined checkout with wholesale carton + weighted scale + misc 999999999 + composite bundle
    const stockBefore = db
      .prepare('SELECT shopStock FROM products WHERE id = 9201')
      .get().shopStock;
    const mixedCheckout = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '62')
      .send({
        idempotencyKey: 'w4-m2-product-types',
        cart: [
          { id: 9201, qty: 4, packBarcode: '613009201-BOX', isWholesale: true }, // 4 * 850 = 3400
          { id: 9202, qty: 1.5, isScale: true }, // 1.5 * 2000 = 3000
          {
            id: 9203,
            barcode: '999999999',
            qty: 1,
            price: 250,
            priceCents: 25000,
            isManualPrice: true,
          }, // 250
          { id: 9204, qty: 1 }, // composite = 1900 (deducts 2 units of 9201)
        ],
        paymentMethod: 'cash',
        amountPaid: 8550,
      });
    expect(mixedCheckout.status).toBe(200);
    expect(mixedCheckout.body.document.amountCents).toBe(855000);
    assertLedgerBalanced();

    // 9201 deducted 4 (wholesale carton) + 2 (composite bundle) = 6 units
    const stockAfter = db.prepare('SELECT shopStock FROM products WHERE id = 9201').get().shopStock;
    expect(stockAfter).toBe(stockBefore - 6);
    // 9203 misc item stayed at 0 stock (never deducted negative)
    expect(db.prepare('SELECT shopStock FROM products WHERE id = 9203').get().shopStock).toBe(0);

    // 2b. FEFO item blocked from selling negative even under negativeStockMode=global
    const fefoOversell = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '62')
      .send({
        idempotencyKey: 'w4-m2-fefo-block',
        cart: [{ id: 9205, qty: 5 }],
        paymentMethod: 'cash',
        amountPaid: 2500,
      });
    expect(fefoOversell.status).toBe(409);
    expect(fefoOversell.body.code).toBe('NEGATIVE_STOCK_FEFO_BLOCKED');

    // 2c. FEFO item succeeds when within available stock
    const fefoOk = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '62')
      .send({
        idempotencyKey: 'w4-m2-fefo-ok',
        cart: [{ id: 9205, qty: 2 }],
        paymentMethod: 'cash',
        amountPaid: 1000,
      });
    expect(fefoOk.status).toBe(200);
    assertLedgerBalanced();
  });

  it('3. Negative stock with PIN: returns 403 INVALID_SUPERVISOR_PIN on wrong PIN and 200 OK on valid manager PIN', async () => {
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('negativeStockMode', 'global')"
    ).run();
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('requirePinForNegativeStock', 'true')"
    ).run();

    const badPin = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '62')
      .send({
        idempotencyKey: 'w4-m3-neg-badpin',
        cart: [{ id: 9206, qty: 1 }],
        paymentMethod: 'cash',
        amountPaid: 600,
        supervisorPin: '0000',
      });
    expect(badPin.status).toBe(403);
    expect(badPin.body.code).toBe('INVALID_SUPERVISOR_PIN');

    const okPin = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '62')
      .send({
        idempotencyKey: 'w4-m3-neg-okpin',
        cart: [{ id: 9206, qty: 1 }],
        paymentMethod: 'cash',
        amountPaid: 600,
        supervisorPin: MANAGER_PIN,
      });
    expect(okPin.status).toBe(200);
    expect(db.prepare('SELECT shopStock FROM products WHERE id = 9206').get().shopStock).toBe(-1);
    assertLedgerBalanced();
  });

  it('4. TVA Exclusive/Inclusive + 5-DA settlement rounding maintain exact GL balance across checkout & exchange', async () => {
    // 4a. Exclusive 19% TVA on 1000 DA -> 1190 DA (already multiple of 5 DA)
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('tvaEnabled', 'true')").run();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('taxPercent', '19')").run();
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('tvaMode', 'exclusive')"
    ).run();

    const exclSale = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '62')
      .send({
        idempotencyKey: 'w4-m4-tva-excl-sale',
        cart: [{ id: 9201, qty: 1 }],
        paymentMethod: 'cash',
        amountPaid: 1190,
      });
    expect(exclSale.status).toBe(200);
    expect(exclSale.body.document.amountCents).toBe(119000);
    assertLedgerBalanced();

    // 4b. Exclusive 19% TVA unified exchange (return 1x 500 -> 595, buy 1x 1000 -> 1190 => net 595 DA)
    const exclEx = await request(app)
      .post('/api/pos/exchange')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '62')
      .send({
        idempotencyKey: 'w4-m4-tva-excl-ex',
        returnCart: [{ id: 9205, qty: 1, price: 500 }],
        saleCart: [{ id: 9201, qty: 1 }],
        paymentMethod: 'cash',
        amountPaid: 595,
      });
    expect(exclEx.status).toBe(200);
    expect(exclEx.body.returnTotalCents).toBe(59500);
    expect(exclEx.body.saleTotalCents).toBe(119000);
    expect(exclEx.body.netDiffCents).toBe(59500);
    assertLedgerBalanced();

    // 4c. Inclusive 19% TVA with weighed item carrying centimes (0.1683 kg * 2000 DA = 336.60 DA -> rounded to nearest 5 DA = 335 DA)
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('tvaMode', 'inclusive')"
    ).run();
    const inclSale = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '62')
      .send({
        idempotencyKey: 'w4-m4-tva-incl-round',
        cart: [{ id: 9202, qty: 0.1683, isScale: true }],
        paymentMethod: 'cash',
        amountPaid: 335,
      });
    expect(inclSale.status).toBe(200);
    expect(inclSale.body.document.amountCents).toBe(33500);
    expect(inclSale.body.document.amountCents % 500).toBe(0);
    assertLedgerBalanced();
  });

  it('5. Drawer float guard (409 INSUFFICIENT_CASH_FLOAT) across formal return, quick return, and negative exchange', async () => {
    // Open shift with only 400 DA cash float
    db.prepare(
      `INSERT INTO shifts (id, cashier_user_id, opening_float_cents, status, opened_at)
       VALUES ('SHIFT-W4-FLOAT', 62, 40000, 'open', '2026-12-28T08:00:00Z')`
    ).run();

    // Create a genuine sale paid by card (0 cash) so drawer cash stays at 400 DA
    const origSale = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '62')
      .send({
        idempotencyKey: 'w4-m5-orig-sale',
        cart: [{ id: 9201, qty: 1 }], // 1000 DA
        customerId: 9201,
        paymentMethod: 'split',
        amountPaid: 0,
        cardPaid: 1000,
      });
    expect(origSale.status).toBe(200);
    const origDocId = origSale.body.document.id;

    // 5a. Formal return of 1000 DA in cash exceeds 400 DA drawer -> 409 INSUFFICIENT_CASH_FLOAT
    const formalShort = await request(app)
      .post('/api/returns')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '62')
      .send({
        idempotencyKey: 'w4-m5-formal-short',
        originalDocId: origDocId,
        items: [{ productId: 9201, returnQty: 1 }],
        refundMethod: 'cash',
        reason: 'customer_change',
        supervisorPin: MANAGER_PIN,
      });
    expect(formalShort.status).toBe(409);
    expect(formalShort.body.code).toBe('INSUFFICIENT_CASH_FLOAT');

    // 5b. Same formal return refunded via bank -> 200 OK & balanced GL
    const formalBank = await request(app)
      .post('/api/returns')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '62')
      .send({
        idempotencyKey: 'w4-m5-formal-bank-ok',
        originalDocId: origDocId,
        items: [{ productId: 9201, returnQty: 1 }],
        refundMethod: 'bank',
        reason: 'customer_change',
        supervisorPin: MANAGER_PIN,
      });
    expect(formalBank.status).toBe(200);
    assertLedgerBalanced();

    // 5c. Quick return 1000 DA cash -> 409 INSUFFICIENT_CASH_FLOAT
    const quickShort = await request(app)
      .post('/api/returns/quick')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '62')
      .send({
        idempotencyKey: 'w4-m5-quick-short',
        cart: [{ id: 9201, qty: 1, price: 1000 }],
        refundMethod: 'cash',
      });
    expect(quickShort.status).toBe(409);
    expect(quickShort.body.code).toBe('INSUFFICIENT_CASH_FLOAT');

    // 5d. Net-negative exchange (-500 DA cash > 400 DA drawer) -> 409 INSUFFICIENT_CASH_FLOAT
    const exShort = await request(app)
      .post('/api/pos/exchange')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '62')
      .send({
        idempotencyKey: 'w4-m5-ex-short',
        returnCart: [{ id: 9201, qty: 1, price: 1000 }],
        saleCart: [{ id: 9205, qty: 1 }], // 500 DA => -500 DA refund
        refundMethod: 'cash',
      });
    expect(exShort.status).toBe(409);
    expect(exShort.body.code).toBe('INSUFFICIENT_CASH_FLOAT');
  });

  it('6. Cashier customer creation (zero-balance only), 404 CUSTOMER_NOT_FOUND, and suspended cart linkedOriginalDocId round-trip', async () => {
    // 6a. Cashier creating customer with 0 opening balance -> ALLOWED
    const okCust = await request(app)
      .post('/api/customers')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '62')
      .send({
        name: 'زبون كاشير جديد',
        phone: '0551234567',
        debt: 0,
        creditBalance: 0,
      });
    expect([200, 201]).toContain(okCust.status);
    expect(okCust.body.success).toBe(true);

    // 6b. Cashier creating customer with non-zero opening debt -> 403 OPENING_BALANCE_FORBIDDEN_FOR_CASHIER
    const badCustDebt = await request(app)
      .post('/api/customers')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '62')
      .send({
        name: 'زبون بدين غير مصرح',
        phone: '0551234568',
        debt: 500,
      });
    expect(badCustDebt.status).toBe(403);
    expect(badCustDebt.body.code).toBe('OPENING_BALANCE_FORBIDDEN_FOR_CASHIER');

    // 6c. Non-existent customerId rejected with 404 CUSTOMER_NOT_FOUND on quick return too
    const ghostQuick = await request(app)
      .post('/api/returns/quick')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '62')
      .send({
        idempotencyKey: 'w4-m6-ghost-qr',
        cart: [{ id: 9201, qty: 1, price: 1000 }],
        customerId: 'ghost_999999',
        refundMethod: 'credit',
      });
    expect(ghostQuick.status).toBe(404);
    expect(ghostQuick.body.code).toBe('CUSTOMER_NOT_FOUND');

    // 6d. Suspended cart linkedOriginalDocId round-trip
    const sus = await request(app)
      .post('/api/carts/suspend')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '62')
      .send({
        items: [{ id: 9201, name: 'حليب كرتون', qty: -1, price: 1000 }],
        paymentMethod: 'cash',
        linkedOriginalDocId: 'DOC-SAL-W4-999',
      });
    expect(sus.status).toBe(201);

    const resumed = await request(app)
      .post(`/api/carts/${sus.body.suspendedCartId}/resume`)
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '62');
    expect(resumed.status).toBe(200);
    expect(resumed.body.cart.linkedOriginalDocId).toBe('DOC-SAL-W4-999');
  });
});
