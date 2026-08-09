import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-money-idempotency-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

import serverModule from '../index.js';
const { app, db } = serverModule;

describe('Financial Idempotency', () => {
  let testServer;
  let port;
  let baseUrl;

  beforeAll(async () => {
    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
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
      // ignored
    }
  });

  const adminHeaders = {
    'Content-Type': 'application/json',
    'x-test-role': 'admin',
  };

  let keyCounter = 0;
  function nextKey(prefix) {
    keyCounter += 1;
    return `${prefix}-${Date.now()}-${keyCounter}`;
  }

  it('should not process the same checkout twice if idempotencyKey is reused', async () => {
    // 1. Create a product using the API
    const seedRes = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: 'Idempotent Product',
        buyPrice: 50,
        sellPrice: 100,
        shopStock: 10,
      }),
    });
    expect([200, 201]).toContain(seedRes.status);
    const seedData = await seedRes.json();
    const productId = seedData.product?.id || seedData.id;

    const idempotencyKey = nextKey('idem-checkout');

    const checkoutPayload = {
      cart: [{ id: productId, qty: 1 }],
      amountPaid: 100,
      paymentMethod: 'cash',
      idempotencyKey,
    };

    // 2. Read initial counts
    const initialDocs = db.prepare('SELECT count(*) as c FROM documents').get().c;
    const initialLedgers = db.prepare('SELECT count(*) as c FROM ledger').get().c;

    // 3. First checkout request
    const res1 = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(checkoutPayload),
    });
    expect(res1.status).toBe(200);
    const body1 = await res1.json();
    expect(body1.success).toBe(true);
    expect(body1.duplicate).toBeUndefined();

    const midDocs = db.prepare('SELECT count(*) as c FROM documents').get().c;
    const midLedgers = db.prepare('SELECT count(*) as c FROM ledger').get().c;
    expect(midDocs).toBe(initialDocs + 1); // One new document
    expect(midLedgers).toBeGreaterThan(initialLedgers); // New ledgers were inserted

    // 4. Second checkout request with the SAME idempotencyKey
    const res2 = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(checkoutPayload),
    });
    expect(res2.status).toBe(200);
    const body2 = await res2.json();
    expect(body2.success).toBe(true);
    expect(body2.duplicate).toBe(true); // Should be flagged as duplicate

    const finalDocs = db.prepare('SELECT count(*) as c FROM documents').get().c;
    const finalLedgers = db.prepare('SELECT count(*) as c FROM ledger').get().c;

    expect(finalDocs).toBe(midDocs); // Still only one new document
    expect(finalLedgers).toBe(midLedgers); // No new ledger entries created
  });
});
