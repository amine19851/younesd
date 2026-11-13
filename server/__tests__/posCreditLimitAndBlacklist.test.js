import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-creditlimit-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

import serverModule from '../index.js';
const { app, db } = serverModule;

describe('POS Customer Blacklist and Credit Limit Enforcement', () => {
  let testServer;
  let port;
  let baseUrl;
  let testProduct;
  let blacklistedCustomer;
  let limitedCustomer;

  beforeAll(async () => {
    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    // Create a product with stock and prices
    const pInfo = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock)
         VALUES ('Test Juice', '111222333', 100, 10000, 150, 15000, 100, 50)`
      )
      .run();
    testProduct = { id: pInfo.lastInsertRowid, price: 150, priceCents: 15000 };

    // Create a blacklisted customer
    const bInfo = db
      .prepare(
        `INSERT INTO customers (name, phone, currentDebt, currentDebtCents, creditLimit, creditLimitCents, blacklist)
         VALUES ('Bad Payer', '0555000001', 0, 0, 10000, 1000000, 1)`
      )
      .run();
    blacklistedCustomer = { id: bInfo.lastInsertRowid };

    // Create a customer with strict credit limit (e.g. 200 DZD = 20000 cents, current debt 100 DZD = 10000 cents)
    const lInfo = db
      .prepare(
        `INSERT INTO customers (name, phone, currentDebt, currentDebtCents, creditLimit, creditLimitCents, blacklist)
         VALUES ('Limited Payer', '0555000002', 100, 10000, 200, 20000, 0)`
      )
      .run();
    limitedCustomer = { id: lInfo.lastInsertRowid };
  });

  afterAll(async () => {
    await new Promise(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });
    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch {
      /* ignored */
    }
  });

  it('1. Rejects debt sale for blacklisted customer with CUSTOMER_BLACKLISTED', async () => {
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-role': 'cashier',
      },
      body: JSON.stringify({
        customerId: blacklistedCustomer.id,
        paymentMethod: 'debt',
        cart: [{ id: testProduct.id, qty: 1 }],
        amountPaid: 0,
        amountPaidCents: 0,
        idempotencyKey: 'test-bl-debt-' + Date.now(),
      }),
    });

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('CUSTOMER_BLACKLISTED');
    expect(body.success).toBe(false);
  });

  it('2. Allows cash sale in full for blacklisted customer', async () => {
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-role': 'cashier',
      },
      body: JSON.stringify({
        customerId: blacklistedCustomer.id,
        paymentMethod: 'cash',
        cart: [{ id: testProduct.id, qty: 1 }],
        amountPaid: 150,
        amountPaidCents: 15000,
        idempotencyKey: 'test-bl-cash-' + Date.now(),
      }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
  });

  it('3. Rejects debt sale when final debt exceeds credit limit with CREDIT_LIMIT_EXCEEDED', async () => {
    // Current debt = 100 DZD, Limit = 200 DZD. Item is 150 DZD.
    // Projected debt = 100 + 150 = 250 DZD > 200 DZD -> MUST FAIL
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-role': 'cashier',
      },
      body: JSON.stringify({
        customerId: limitedCustomer.id,
        paymentMethod: 'debt',
        cart: [{ id: testProduct.id, qty: 1 }],
        amountPaid: 0,
        amountPaidCents: 0,
        idempotencyKey: 'test-lim-exceed-' + Date.now(),
      }),
    });

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('CREDIT_LIMIT_EXCEEDED');
    expect(body.success).toBe(false);
    expect(body.creditLimit).toBe(200);
    expect(body.projectedDebt).toBe(250);
  });

  it('4. Allows over-limit sale if admin explicitly sets allowOverCreditLimit: true', async () => {
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-role': 'admin',
      },
      body: JSON.stringify({
        customerId: limitedCustomer.id,
        paymentMethod: 'debt',
        cart: [{ id: testProduct.id, qty: 1 }],
        amountPaid: 0,
        amountPaidCents: 0,
        allowOverCreditLimit: true,
        idempotencyKey: 'test-lim-override-' + Date.now(),
      }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
  });

  it('5. Allows sale within credit limit', async () => {
    // Create customer with limit 500 DZD, current debt 0
    const custRes = db
      .prepare(
        `INSERT INTO customers (name, phone, currentDebt, currentDebtCents, creditLimit, creditLimitCents, blacklist)
         VALUES ('Good Payer', '0555000003', 0, 0, 500, 50000, 0)`
      )
      .run();
    const goodCustId = custRes.lastInsertRowid;

    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-role': 'cashier',
      },
      body: JSON.stringify({
        customerId: goodCustId,
        paymentMethod: 'debt',
        cart: [{ id: testProduct.id, qty: 1 }],
        amountPaid: 0,
        amountPaidCents: 0,
        idempotencyKey: 'test-within-limit-' + Date.now(),
      }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
  });
});
