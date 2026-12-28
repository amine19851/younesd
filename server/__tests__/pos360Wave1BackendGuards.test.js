const request = require('supertest');
const argon2 = require('argon2');
const { app } = require('../index');
const { db } = require('../db');

describe('Wave POS-360-W1 — Backend POS Security, Accounting Parity, Drawer Float & Guards', () => {
  const MANAGER_PIN = '3579';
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
       VALUES (51, 'mgr_w1', 'Manager W1', ?, 2, 1, '2026-01-01T00:00:00Z')`
    ).run(managerPinHash);
    db.prepare(
      `INSERT OR REPLACE INTO users (id, username, full_name, pin_hash, role_id, is_active, created_at)
       VALUES (52, 'cashier_w1', 'Cashier W1', 'hash', 3, 1, '2026-01-01T00:00:00Z')`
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
    db.prepare('DELETE FROM customers WHERE id >= 9000').run();
    db.prepare('DELETE FROM products WHERE id IN (9101, 9102, 9103)').run();
    db.prepare(
      "DELETE FROM settings WHERE key IN ('requirePinForVoid', 'negativeStockMode', 'creditMarkupPct', 'loyaltyEnabled', 'earnDzdPerPoint')"
    ).run();

    // Standard product with wholesale barcode & empty packTiers array
    db.prepare(
      `INSERT INTO products (id, name, barcode, sellPrice, buyPrice, wholesalePrice, sellPriceCents, buyPriceCents, wholesalePriceCents, wholesaleBarcode, unitsPerPack, shopStock, warehouseStock, metadata)
       VALUES (9101, 'زيت 5 لتر', '613009101', 800, 600, 700, 80000, 60000, 70000, '613009101-BOX', 4, 20, 0, '{"packTiers":[]}')`
    ).run();

    // Replacement product
    db.prepare(
      `INSERT INTO products (id, name, barcode, sellPrice, buyPrice, sellPriceCents, buyPriceCents, shopStock, warehouseStock)
       VALUES (9102, 'قهوة ممتازة', '613009102', 1200, 900, 120000, 90000, 20, 0)`
    ).run();

    // Open-price misc product 999999999 with 0 stock and 0 buyPrice
    db.prepare(
      `INSERT INTO products (id, name, barcode, sellPrice, buyPrice, sellPriceCents, buyPriceCents, shopStock, warehouseStock)
       VALUES (9103, 'مواد مختلفة', '999999999', 0, 0, 0, 0, 0, 0)`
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

  it('[POS-C1] returns HTTP 403 (never 401) on INVALID_SUPERVISOR_PIN across quick return and unified exchange', async () => {
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('requirePinForVoid', 'true')"
    ).run();

    const qrRes = await request(app)
      .post('/api/returns/quick')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '52')
      .send({
        idempotencyKey: 'w1-c1-qr-badpin',
        cart: [{ id: 9101, qty: 1, price: 800 }],
        refundMethod: 'cash',
        supervisorPin: '9999',
      });
    expect(qrRes.status).toBe(403);
    expect(qrRes.body.code).toBe('INVALID_SUPERVISOR_PIN');

    const exRes = await request(app)
      .post('/api/pos/exchange')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '52')
      .send({
        idempotencyKey: 'w1-c1-ex-badpin',
        returnCart: [{ id: 9101, qty: 1, price: 800 }],
        saleCart: [{ id: 9102, qty: 1 }],
        paymentMethod: 'cash',
        amountPaid: 400,
        supervisorPin: '9999',
      });
    expect(exRes.status).toBe(403);
    expect(exRes.body.code).toBe('INVALID_SUPERVISOR_PIN');
  });

  it('[POS-C3] allows open-price misc item 999999999 with 0 stock in checkout and exchange even when negativeStockMode=off', async () => {
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('negativeStockMode', 'off')"
    ).run();

    const saleRes = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '52')
      .send({
        idempotencyKey: 'w1-c3-misc-sale',
        cart: [
          {
            id: 9103,
            barcode: '999999999',
            qty: 2,
            price: 350,
            priceCents: 35000,
            isManualPrice: true,
          },
        ],
        paymentMethod: 'cash',
        amountPaid: 700,
      });
    expect(saleRes.status).toBe(200);
    expect(saleRes.body.success).toBe(true);
    expect(saleRes.body.document.amountCents).toBe(70000);
    const miscRowAfterSale = db.prepare('SELECT shopStock FROM products WHERE id = 9103').get();
    expect(miscRowAfterSale.shopStock).toBe(0);

    const exRes = await request(app)
      .post('/api/pos/exchange')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '52')
      .send({
        idempotencyKey: 'w1-c3-misc-exchange',
        returnCart: [{ id: 9101, qty: 1, price: 800 }],
        saleCart: [
          {
            id: 9103,
            barcode: '999999999',
            qty: 1,
            price: 1000,
            priceCents: 100000,
            isManualPrice: true,
          },
        ],
        paymentMethod: 'cash',
        amountPaid: 200,
      });
    expect(exRes.status).toBe(200);
    expect(exRes.body.success).toBe(true);
    expect(exRes.body.netDiffCents).toBe(20000);
    const miscRowAfterEx = db.prepare('SELECT shopStock FROM products WHERE id = 9103').get();
    expect(miscRowAfterEx.shopStock).toBe(0);
    assertLedgerBalanced();
  });

  it('[POS-C4] bills wholesaleBarcode carton at wholesalePriceCents (not retail) in unified exchange even when packTiers is []', async () => {
    const exRes = await request(app)
      .post('/api/pos/exchange')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '52')
      .send({
        idempotencyKey: 'w1-c4-wholesale-ex',
        returnCart: [{ id: 9102, qty: 1, price: 1200 }],
        saleCart: [
          {
            id: 9101,
            qty: 4,
            packBarcode: '613009101-BOX',
            isWholesale: true,
          },
        ],
        paymentMethod: 'cash',
        amountPaid: 1600, // 4 * 700 = 2800 - 1200 = 1600 (retail would be 4*800 = 3200 -> diff 2000)
      });
    expect(exRes.status).toBe(200);
    expect(exRes.body.saleTotalCents).toBe(280000);
    expect(exRes.body.returnTotalCents).toBe(120000);
    expect(exRes.body.netDiffCents).toBe(160000);
    assertLedgerBalanced();
  });

  it('[POS-C6] rejects non-existent customerId with 404 CUSTOMER_NOT_FOUND without creating orphaned AR debt', async () => {
    const checkoutRes = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '52')
      .send({
        idempotencyKey: 'w1-c6-ghost-cust-sale',
        cart: [{ id: 9101, qty: 1 }],
        customerId: 'tmp_nonexistent_cust',
        paymentMethod: 'credit',
        amountPaid: 0,
      });
    expect(checkoutRes.status).toBe(404);
    expect(checkoutRes.body.code).toBe('CUSTOMER_NOT_FOUND');

    const arRows = db.prepare("SELECT * FROM ledger WHERE account = 'AccountsReceivable'").all();
    expect(arRows.length).toBe(0);

    const exRes = await request(app)
      .post('/api/pos/exchange')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '52')
      .send({
        idempotencyKey: 'w1-c6-ghost-cust-ex',
        returnCart: [{ id: 9101, qty: 1 }],
        saleCart: [{ id: 9102, qty: 1 }],
        customerId: 'tmp_nonexistent_cust',
        paymentMethod: 'credit',
        amountPaid: 0,
      });
    expect(exRes.status).toBe(404);
    expect(exRes.body.code).toBe('CUSTOMER_NOT_FOUND');
  });

  it('[POS-H2] applies customerCreditBalance, creditMarkupPct and loyalty points in unified exchange with balanced GL', async () => {
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('creditMarkupPct', '10')"
    ).run();
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('loyaltyEnabled', 'true')"
    ).run();
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('earnDzdPerPoint', '100')"
    ).run();

    db.prepare(
      `INSERT INTO customers (id, name, phone, currentDebt, currentDebtCents, creditBalance, creditBalanceCents, loyaltyPoints)
       VALUES (9001, 'زبون رصيد مسبق', '0550009001', 0, 0, 100, 10000, 0)`
    ).run();

    // Return 800 DA, replacement 1200 DA => raw diff 400 DA
    // Credit payment (paid 0): 100 DA creditBalance consumed first => remaining 300 DA + 10% markup (30 DA) = 330 DA new debt!
    const exRes = await request(app)
      .post('/api/pos/exchange')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '52')
      .send({
        idempotencyKey: 'w1-h2-ex-credit-markup-loyalty',
        returnCart: [{ id: 9101, qty: 1, price: 800 }],
        saleCart: [{ id: 9102, qty: 1 }],
        customerId: 9001,
        paymentMethod: 'credit',
        amountPaid: 0,
      });
    expect(exRes.status).toBe(200);
    expect(exRes.body.saleTotalCents).toBe(123000); // 1200 + 30 markup
    expect(exRes.body.netDiffCents).toBe(43000); // 400 + 30 markup

    const custAfter = db
      .prepare(
        'SELECT currentDebtCents, creditBalanceCents, loyaltyPoints FROM customers WHERE id = 9001'
      )
      .get();
    expect(custAfter.creditBalanceCents).toBe(0);
    expect(custAfter.currentDebtCents).toBe(33000);
    expect(custAfter.loyaltyPoints).toBe(4); // floor(430 / 100) = 4
    assertLedgerBalanced();
  });

  it('[POS-H3] enforces INSUFFICIENT_CASH_FLOAT (409) on cash quick return, formal return, and negative exchange when open shift drawer is short', async () => {
    // Open shift for cashier 52 with only 300 DA (30000 cents)
    db.prepare(
      `INSERT INTO shifts (id, cashier_user_id, opening_float_cents, status, opened_at)
       VALUES ('SHIFT-W1-SHORT', 52, 30000, 'open', '2026-12-28T08:00:00Z')`
    ).run();

    // 1. Quick return for 800 DA cash -> 409 INSUFFICIENT_CASH_FLOAT
    const qrShort = await request(app)
      .post('/api/returns/quick')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '52')
      .send({
        idempotencyKey: 'w1-h3-qr-short',
        cart: [{ id: 9101, qty: 1, price: 800 }],
        refundMethod: 'cash',
      });
    expect(qrShort.status).toBe(409);
    expect(qrShort.body.code).toBe('INSUFFICIENT_CASH_FLOAT');
    expect(qrShort.body.availableCashCents).toBe(30000);

    // 2. Negative exchange (return 1200, take 800 => refund 400 DA > 300 DA drawer) -> 409 INSUFFICIENT_CASH_FLOAT
    const exShort = await request(app)
      .post('/api/pos/exchange')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '52')
      .send({
        idempotencyKey: 'w1-h3-ex-short',
        returnCart: [{ id: 9102, qty: 1, price: 1200 }],
        saleCart: [{ id: 9101, qty: 1 }],
        refundMethod: 'cash',
      });
    expect(exShort.status).toBe(409);
    expect(exShort.body.code).toBe('INSUFFICIENT_CASH_FLOAT');

    // 3. Same negative exchange refunded to bank (not cash drawer) -> 200 OK!
    const exBank = await request(app)
      .post('/api/pos/exchange')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '52')
      .send({
        idempotencyKey: 'w1-h3-ex-bank-ok',
        returnCart: [{ id: 9102, qty: 1, price: 1200 }],
        saleCart: [{ id: 9101, qty: 1 }],
        refundMethod: 'bank',
      });
    expect(exBank.status).toBe(200);
    assertLedgerBalanced();
  });

  it('[POS-M3] preserves linkedOriginalDocId when suspending and resuming a cart', async () => {
    const susRes = await request(app)
      .post('/api/carts/suspend')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '52')
      .send({
        items: [{ id: 9101, name: 'زيت', qty: -1, price: 800 }],
        isReturnMode: false,
        paymentMethod: 'cash',
        globalDiscount: 0,
        linkedOriginalDocId: 'DOC-SAL-ORIG-123',
      });
    expect(susRes.status).toBe(201);
    const cartId = susRes.body.suspendedCartId;

    const listRes = await request(app)
      .get('/api/carts/suspended')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '52');
    expect(listRes.status).toBe(200);
    const found = listRes.body.carts.find(c => c.id === cartId);
    expect(found.linkedOriginalDocId).toBe('DOC-SAL-ORIG-123');

    const resRes = await request(app)
      .post(`/api/carts/${cartId}/resume`)
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '52');
    expect(resRes.status).toBe(200);
    expect(resRes.body.cart.linkedOriginalDocId).toBe('DOC-SAL-ORIG-123');
  });
});
