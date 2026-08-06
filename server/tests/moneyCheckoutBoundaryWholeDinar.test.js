import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-money-checkout-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

import serverModule from '../index.js';
const { app } = serverModule;

describe('B1-BOUNDARY-01 checkout cart dinar guard', () => {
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

  let productId;

  beforeAll(async () => {
    const seedRes = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'Cart Guard Product', buyPrice: 10, shopStock: 100 }),
    });
    const seedData = await seedRes.json();
    productId = seedData.product?.id || seedData.id;
  });

  function makeCartPayload(overrides = {}) {
    return {
      idempotencyKey: nextKey('idem'),
      cart: [{ id: productId, qty: 1, price: 10, effectiveLineTotalCents: 1000 }],
      paymentMethod: 'cash',
      ...overrides,
    };
  }

  function makeCashflowPayload(overrides = {}) {
    const id = nextKey('doc');
    const base = {
      cart: [],
      idempotencyKey: nextKey('idem'),
      newDoc: {
        id,
        type: 'cashflow',
        date: new Date().toISOString(),
        amount: 100,
        status: 'confirmed',
        details: 'test cashflow',
      },
      entries: [
        {
          id: nextKey('entry'),
          account: 'cash',
          debit: 100,
          credit: 0,
          description: 'test debit',
          documentRef: id,
        },
        {
          id: nextKey('entry'),
          account: 'revenue',
          debit: 0,
          credit: 100,
          description: 'test credit',
          documentRef: id,
        },
      ],
      ...overrides,
    };
    return base;
  }

  it('T1: amountPaid=20 whole on a minimal valid cart -> accept', async () => {
    const payload = makeCartPayload({ amountPaid: 20 });
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect([200, 201]).toContain(res.status);
  });

  it('T2: amountPaid=19.67 -> 400 code NON_WHOLE_DINARS field amountPaid', async () => {
    const payload = makeCartPayload({ amountPaid: 19.67 });
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('NON_WHOLE_DINARS');
    expect(body.field).toBe('amountPaid');
  });

  it('T3: globalDiscount=19.67 -> 400 code NON_WHOLE_DINARS field globalDiscount', async () => {
    const payload = makeCartPayload({ amountPaid: 10, globalDiscount: 19.67 });
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('NON_WHOLE_DINARS');
    expect(body.field).toBe('globalDiscount');
  });

  it('T4: amountPaid undefined -> not rejected by THIS guard (assert absence of NON_WHOLE_DINARS)', async () => {
    const payload = makeCartPayload();
    delete payload.amountPaid;
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    const body = await res.json();
    if (res.status === 400) {
      expect(body.code).not.toBe('NON_WHOLE_DINARS');
    } else {
      expect([200, 201]).toContain(res.status);
    }
  });

  it('T5: globalDiscount=0 whole -> not rejected by dinar guard', async () => {
    const payload = makeCartPayload({ amountPaid: 10, globalDiscount: 0 });
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect([200, 201]).toContain(res.status);
  });

  it('T6: amountPaid="19.67" string -> 400 NON_WHOLE_DINARS', async () => {
    const payload = makeCartPayload({ amountPaid: '19.67' });
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('NON_WHOLE_DINARS');
    expect(body.field).toBe('amountPaid');
  });

  it('T7 Regression: cashflow intercept path (empty cart + newDoc + entries) still hits existing guard', async () => {
    const payload = makeCashflowPayload();
    payload.newDoc.amount = 19.67;
    payload.entries[0].debit = 19.67;
    payload.entries[1].credit = 19.67;
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('NON_WHOLE_DINARS');
    expect(body.field).toBe('newDoc.amount');
  });
});
