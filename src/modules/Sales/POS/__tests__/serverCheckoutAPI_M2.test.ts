import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import 'fake-indexeddb/auto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { createTestApp } from '../../../../../server/testUtils/createTestApp.js';

describe('M2 Checkout Discounts Behavioral Expectations', () => {
  let app: unknown, db: unknown, cleanup: (() => void) | undefined;
  let testServer: Server;
  let port: number;
  let baseUrl: string;

  beforeAll(async () => {
    const testApp = createTestApp();
    app = testApp.app;
    db = testApp.db;
    cleanup = testApp.cleanup;
    await new Promise<void>(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = (testServer.address() as AddressInfo).port;
        baseUrl = `http://127.0.0.1:${port}`;

        // Ensure test product and customer exist
        db.prepare(
          `INSERT OR IGNORE INTO products (id, barcode, name, sellPrice, buyPrice, shopStock, status) VALUES (100, 'TEST-M2-1', 'Product M2', 100, 50, 50, 'good')`
        ).run();

        resolve();
      });
    });
  });

  afterAll(async () => {
    if (cleanup) cleanup();
    await new Promise<void>(resolve => {
      if (typeof testServer !== 'undefined' && testServer) testServer.close(() => resolve());
      else resolve();
    });
  });

  it('1. Discounted anonymous sale should succeed', async () => {
    // subtotal=100.00, globalDiscount=10.00, amountPaid=90.00, no customer
    const payload = {
      cart: [{ id: 100, qty: 1, isWholesale: false, unitType: 'pcs' }],
      paymentMethod: 'cash',
      customerId: null,
      amountPaid: 90.0,
      globalDiscount: 10.0,
      idempotencyKey: 'TEST-M2-1-' + Date.now(),
    };

    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    expect(res.ok).toBe(true);
    expect(data.success).toBe(true);
    expect(data.document.amount).toBe(90.0);

    const details =
      typeof data.document.details === 'string'
        ? JSON.parse(data.document.details)
        : data.document.details;
    expect(details.discountCents).toBe(1000);
    expect(details.subtotalCents).toBe(10000);
    expect(details.effectiveTotalCents).toBe(9000);

    // Sum of effectiveLineTotalCents === effectiveTotalCents
    const linesSum = details.cart.reduce(
      (sum: number, l: { effectiveLineTotalCents: number }) => sum + l.effectiveLineTotalCents,
      0
    );
    expect(linesSum).toBe(9000);
  });

  it('2. Anonymous still underpaid should reject', async () => {
    // subtotal=100.00, globalDiscount=10.00, amountPaid=80.00
    const payload = {
      cart: [{ id: 100, qty: 1, isWholesale: false, unitType: 'pcs' }],
      paymentMethod: 'cash',
      customerId: null,
      amountPaid: 80.0,
      globalDiscount: 10.0,
      idempotencyKey: 'TEST-M2-2-' + Date.now(),
    };

    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    expect(res.status).toBe(409);
    const data = await res.json();
    expect(data.code).toBe('UNDERPAID_ANONYMOUS');
    expect(data.shortfall).toBe(10.0); // 90 - 80
  });

  it('3. globalDiscount > subtotal should reject', async () => {
    const payload = {
      cart: [{ id: 100, qty: 1, isWholesale: false, unitType: 'pcs' }],
      paymentMethod: 'cash',
      customerId: null,
      amountPaid: 100.0,
      globalDiscount: 200.0,
      idempotencyKey: 'TEST-M2-3-' + Date.now(),
    };

    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain('discount cannot exceed subtotal');
  });

  it('4. negative discount should reject', async () => {
    const payload = {
      cart: [{ id: 100, qty: 1, isWholesale: false, unitType: 'pcs' }],
      paymentMethod: 'cash',
      customerId: null,
      amountPaid: 100.0,
      globalDiscount: -10.0,
      idempotencyKey: 'TEST-M2-4-' + Date.now(),
    };

    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain('discount cannot be negative');
  });

  it('5. Below-COGS discounted sale should succeed and log', async () => {
    // product 100: sellPrice=100, buyPrice=50.
    // subtotal=100, globalDiscount=60 => final=40, which is < 50
    const payload = {
      cart: [{ id: 100, qty: 1, isWholesale: false, unitType: 'pcs' }],
      paymentMethod: 'cash',
      customerId: null,
      amountPaid: 40.0,
      globalDiscount: 60.0,
      idempotencyKey: 'TEST-M2-5-' + Date.now(),
    };

    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    expect(res.ok).toBe(true);
    expect(data.success).toBe(true);

    const details =
      typeof data.document.details === 'string'
        ? JSON.parse(data.document.details)
        : data.document.details;
    expect(details.belowCogs).toBe(true);
    expect(details.auditNote).toContain('BELOW_COGS');
  });

  it('6. No discount (regression) should behave identical to today', async () => {
    // subtotal=100, amountPaid=100, no customer
    const payload = {
      cart: [{ id: 100, qty: 1, isWholesale: false, unitType: 'pcs' }],
      paymentMethod: 'cash',
      customerId: null,
      amountPaid: 100.0,
      idempotencyKey: 'TEST-M2-6-' + Date.now(),
    };

    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    expect(res.ok).toBe(true);
    expect(data.success).toBe(true);
    expect(data.document.amount).toBe(100.0);

    const details =
      typeof data.document.details === 'string'
        ? JSON.parse(data.document.details)
        : data.document.details;
    expect(details.discountCents).toBe(0);
    expect(details.subtotalCents).toBe(10000);
    expect(details.effectiveTotalCents).toBe(10000);
    expect(details.belowCogs).toBe(false);
  });
});
