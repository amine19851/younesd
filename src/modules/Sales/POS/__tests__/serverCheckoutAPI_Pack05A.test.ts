import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import 'fake-indexeddb/auto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// Set NODE_ENV to test before requiring the server

import { createTestApp } from '../../../../../server/testUtils/createTestApp.js';

describe('Pack 05A: Sale Stock Authority, Atomicity, and Idempotency', () => {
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

        db.prepare(
          `INSERT OR REPLACE INTO products (id, barcode, name, sellPrice, shopStock, status) VALUES (5001, 'TS-1', 'Test Atomic 1', 1000, 10, 'good')`
        ).run();
        db.prepare(
          `INSERT OR REPLACE INTO products (id, barcode, name, sellPrice, shopStock, status) VALUES (5002, 'TS-2', 'Test Atomic 2', 500, 2, 'low')`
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

  it('1 & 8. Valid sale succeeds and decrements stock exactly once (Authoritative totals in cents)', async () => {
    const payload = {
      cart: [{ id: 5001, qty: 3, isWholesale: false, unitType: 'pcs' }],
      paymentMethod: 'cash',
      amountPaid: 3000,
      idempotencyKey: 'TEST-VALID-' + Date.now(),
    };

    const beforeStock = db
      .prepare('SELECT shopStock FROM products WHERE id = 5001')
      .get().shopStock;

    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    expect(res.ok).toBe(true);
    expect(data.success).toBe(true);

    const afterStock = db.prepare('SELECT shopStock FROM products WHERE id = 5001').get().shopStock;
    expect(afterStock).toBe(beforeStock - 3);

    // Verify document was recorded
    const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(data.document.id);
    expect(doc.amount).toBe(3000); // Amount is recorded correctly
  });

  it('2 & 3 & 6. Insufficient stock is rejected and multi-product sale rolls back fully', async () => {
    const stock1Before = db
      .prepare('SELECT shopStock FROM products WHERE id = 5001')
      .get().shopStock;
    const stock2Before = db
      .prepare('SELECT shopStock FROM products WHERE id = 5002')
      .get().shopStock;

    // Test 5002 has only 2 items in stock. Requesting 5 should fail.
    const payload = {
      cart: [
        { id: 5001, qty: 1, isWholesale: false, unitType: 'pcs' },
        { id: 5002, qty: 5, isWholesale: false, unitType: 'pcs' },
      ],
      paymentMethod: 'cash',
      amountPaid: 3500,
      idempotencyKey: 'TEST-OVERSOLD-' + Date.now(),
    };

    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    expect(res.status).toBe(409); // Conflict
    expect(data.success).toBe(false);
    expect(data.code).toBe('INSUFFICIENT_STOCK');

    // Prove rollback (no partial stock mutation)
    const stock1After = db
      .prepare('SELECT shopStock FROM products WHERE id = 5001')
      .get().shopStock;
    const stock2After = db
      .prepare('SELECT shopStock FROM products WHERE id = 5002')
      .get().shopStock;
    expect(stock1After).toBe(stock1Before);
    expect(stock2After).toBe(stock2Before);
  });

  it('4 & 5. Duplicate replay does not duplicate sale or decrement stock twice', async () => {
    const idempotencyKey = 'TEST-REPLAY-' + Date.now();
    const payload = {
      cart: [{ id: 5001, qty: 1, isWholesale: false, unitType: 'pcs' }],
      paymentMethod: 'cash',
      amountPaid: 1000,
      idempotencyKey,
    };

    const stockBefore = db
      .prepare('SELECT shopStock FROM products WHERE id = 5001')
      .get().shopStock;

    // First call
    const res1 = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data1 = await res1.json();
    expect(res1.ok).toBe(true);
    expect(data1.success).toBe(true);

    const stockAfter1 = db
      .prepare('SELECT shopStock FROM products WHERE id = 5001')
      .get().shopStock;
    expect(stockAfter1).toBe(stockBefore - 1);

    // Second call
    const res2 = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data2 = await res2.json();

    // Duplicate detected
    expect(res2.ok).toBe(true);
    expect(data2.duplicate).toBe(true);
    expect(data2.document.id).toBe(data1.document.id);

    // Stock should not change again
    const stockAfter2 = db
      .prepare('SELECT shopStock FROM products WHERE id = 5001')
      .get().shopStock;
    expect(stockAfter2).toBe(stockAfter1);
  });
});
