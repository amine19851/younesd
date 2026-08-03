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

describe('PR-C3 ledger balance guard at cashflow door', () => {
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

  function makePayload(overrides = {}) {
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

  // U1 balanced: amount 100, entries debit 100 / credit 100 -> accepted, 200 or 201
  it('U1: balanced amount 100, entries debit 100 / credit 100', async () => {
    const payload = makePayload();
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect([200, 201]).toContain(res.status);
  });

  // U2 debits do not equal credits: amount 100, entries debit 100 / credit 50 -> 400
  it('U2: debits do not equal credits: amount 100, entries debit 100 / credit 50', async () => {
    const payload = makePayload();
    payload.entries[1].credit = 50;
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe('Unbalanced ledger entries: debits do not equal credits');
  });

  // U3 balanced but wrong total: amount 100, entries debit 50 / credit 50 -> 400
  it('U3: balanced but wrong total: amount 100, entries debit 50 / credit 50', async () => {
    const payload = makePayload();
    payload.entries[0].debit = 50;
    payload.entries[1].credit = 50;
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe('Ledger entries sum does not match the record amount');
  });

  // U4 entries is an EMPTY ARRAY, amount 100 -> accepted.
  // Derive this from :67 (if (entries && Array.isArray(entries) && entries.length > 0)) in treasuryRoutes.js
  it('U4: entries is an EMPTY ARRAY, amount 100 -> accepted', async () => {
    const payload = makePayload();
    payload.entries = [];
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect([200, 201]).toContain(res.status);
  });

  // U5 ordinary cart checkout, no newDoc and no entries at all -> accepted, provably unaffected
  it('U5: ordinary cart checkout, no newDoc and no entries at all', async () => {
    // Need to seed a product just like in T15 to make sure cart check works
    const seedRes = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'U5 Product', buyPrice: 10, shopStock: 10 }),
    });
    expect([200, 201]).toContain(seedRes.status);
    const seedData = await seedRes.json();
    const productId = seedData.product?.id || seedData.id;

    const payload = {
      idempotencyKey: nextKey('idem'),
      cart: [{ id: productId, qty: 1, price: 10, effectiveLineTotalCents: 1000 }],
      paymentMethod: 'cash',
      amountPaid: 10,
    };
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect([200, 201]).toContain(res.status);
  });

  // U6 ORDERING PROOF: amount 19.67 with a balanced fractional ledger
  // -> 400 with body.code === 'NON_WHOLE_DINARS', NOT a balance error.
  it('U6: amount 19.67 with a balanced fractional ledger -> 400 NON_WHOLE_DINARS', async () => {
    const payload = makePayload();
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
  });

  // U7 four entries, balanced, summing exactly to the amount -> accepted
  it('U7: four entries, balanced, summing exactly to the amount', async () => {
    const payload = makePayload();
    const id = payload.newDoc.id;
    payload.entries = [
      {
        id: nextKey('entry'),
        account: 'cash',
        debit: 60,
        credit: 0,
        description: '1',
        documentRef: id,
      },
      {
        id: nextKey('entry'),
        account: 'bank',
        debit: 40,
        credit: 0,
        description: '2',
        documentRef: id,
      },
      {
        id: nextKey('entry'),
        account: 'revenue',
        debit: 0,
        credit: 80,
        description: '3',
        documentRef: id,
      },
      {
        id: nextKey('entry'),
        account: 'tax',
        debit: 0,
        credit: 20,
        description: '4',
        documentRef: id,
      },
    ];
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect([200, 201]).toContain(res.status);
  });

  // U8 RESPONSE SHAPE: reuse the U2 payload and assert that body.error is the exact string AND that body.code is undefined.
  it('U8: RESPONSE SHAPE: body.error is exact string AND body.code is undefined', async () => {
    const payload = makePayload();
    payload.entries[1].credit = 50;
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe('Unbalanced ledger entries: debits do not equal credits');
    expect(body.code).toBeUndefined();
  });
});
