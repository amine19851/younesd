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

// Read posRoutes source for T16 regression guard
const posRoutesPath = path.join(__dirname, '..', 'routes', 'posRoutes.js');
const posSource = fs.readFileSync(posRoutesPath, 'utf8');

describe('PR-C2 checkout ledger dinar guard', () => {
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

  // Uniqueness: each test uses a monotonically increasing counter so no two
  // requests share an idempotencyKey. This prevents the duplicate-return at
  // posRoutes.js:445 from masking the guard.
  let keyCounter = 0;
  function nextKey(prefix) {
    keyCounter += 1;
    return `${prefix}-${Date.now()}-${keyCounter}`;
  }

  // Helper: build a valid cashflow-intercept payload.
  // cart=[] + newDoc + entries triggers the ledger door (posRoutes.js:450).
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

  // T1: whole dinar amounts accepted
  it('T1: accepts whole dinar newDoc.amount and balanced whole entries', async () => {
    const payload = makePayload();
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect([200, 201]).toContain(res.status);
  });

  // T2: fractional newDoc.amount = 19.67
  it('T2: rejects newDoc.amount = 19.67', async () => {
    const payload = makePayload();
    payload.newDoc.amount = 19.67;
    payload.idempotencyKey = nextKey('idem');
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

  // T3: newDoc.amount = 0.5
  it('T3: rejects newDoc.amount = 0.5', async () => {
    const payload = makePayload();
    payload.newDoc.amount = 0.5;
    payload.idempotencyKey = nextKey('idem');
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

  // T4: newDoc.amount = 0
  // Derivation: toCents(0) = roundHalfAwayFromZero(0) = 0 (money.js:23)
  // isWholeDinars(0) = Number.isInteger(0) && 0 % 100 === 0 → true (money.js:98)
  // → accepted
  it('T4: accepts newDoc.amount = 0', async () => {
    const payload = makePayload();
    payload.newDoc.amount = 0;
    payload.entries[0].debit = 0;
    payload.entries[1].credit = 0;
    payload.idempotencyKey = nextKey('idem');
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect([200, 201]).toContain(res.status);
  });

  // T5: newDoc.amount = -20
  // Derivation: toCents(-20) = -Math.round(20 * 100) = -2000 (money.js:23,8-9)
  // isWholeDinars(-2000) = Number.isInteger(-2000) && -2000 % 100 === 0 → true (money.js:98)
  // → accepted
  it('T5: accepts newDoc.amount = -20', async () => {
    const payload = makePayload();
    payload.newDoc.amount = -20;
    // Ledger now must balance
    payload.entries[0].debit = -20;
    payload.entries[1].credit = -20;
    payload.idempotencyKey = nextKey('idem');
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect([200, 201]).toContain(res.status);
  });

  // T6: newDoc.amount = "20" (string)
  // Derivation: findNonWholeDinarField calls Number("20") = 20 (treasuryRoutes.js:24)
  // Number.isFinite(20) → true (treasuryRoutes.js:25)
  // toCents(20) = roundHalfAwayFromZero(2000) = 2000 (money.js:23)
  // isWholeDinars(2000) → true (money.js:98)
  // → accepted
  it('T6: accepts newDoc.amount = "20"', async () => {
    const payload = makePayload();
    payload.newDoc.amount = '20';
    payload.entries[0].debit = 20;
    payload.entries[1].credit = 20;
    payload.idempotencyKey = nextKey('idem');
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect([200, 201]).toContain(res.status);
  });

  // T7: newDoc.amount = "19.67"
  it('T7: rejects newDoc.amount = "19.67"', async () => {
    const payload = makePayload();
    payload.newDoc.amount = '19.67';
    payload.idempotencyKey = nextKey('idem');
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

  // T8: newDoc.amount = undefined → skipped by findNonWholeDinarField:23
  it('T8: accepts newDoc.amount = undefined (ignored, not rejected)', async () => {
    const payload = makePayload();
    delete payload.newDoc.amount;
    // Ledger now must balance
    payload.entries[0].debit = 0;
    payload.entries[1].credit = 0;
    payload.idempotencyKey = nextKey('idem');
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    // undefined serialises to absent in JSON, so newDoc.amount is undefined
    // ledgerAmountFields sets fields['newDoc.amount'] = undefined
    // findNonWholeDinarField skips undefined at treasuryRoutes.js:23
    expect([200, 201]).toContain(res.status);
  });

  // T9: newDoc.amount = null → skipped by findNonWholeDinarField:23
  it('T9: accepts newDoc.amount = null (ignored, not rejected)', async () => {
    const payload = makePayload();
    payload.newDoc.amount = null;
    // Ledger now must balance
    payload.entries[0].debit = 0;
    payload.entries[1].credit = 0;
    payload.idempotencyKey = nextKey('idem');
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect([200, 201]).toContain(res.status);
  });

  // T10: newDoc.amount = '' → rejected by findNonWholeDinarField
  it('T10: rejects newDoc.amount = ""', async () => {
    const payload = makePayload();
    payload.newDoc.amount = '';
    // Ledger now must balance
    payload.entries[0].debit = 0;
    payload.entries[1].credit = 0;
    payload.idempotencyKey = nextKey('idem');
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('NON_WHOLE_DINARS');
  });

  // T11: newDoc.amount = "abc"
  // Derivation: findNonWholeDinarField calls Number("abc") = NaN (treasuryRoutes.js:24)
  // !Number.isFinite(NaN) → true (treasuryRoutes.js:25)
  // returns { field, value: null } (treasuryRoutes.js:26)
  // → rejected with 400, NON_WHOLE_DINARS
  it('T11: rejects newDoc.amount = "abc"', async () => {
    const payload = makePayload();
    payload.newDoc.amount = 'abc';
    payload.idempotencyKey = nextKey('idem');
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('NON_WHOLE_DINARS');
    expect(body.field).toBe('newDoc.amount');
    expect(body.value).toBeNull();
  });

  // T12: entries[0].debit fractional
  it('T12: rejects entries[0].debit fractional', async () => {
    const payload = makePayload();
    payload.entries[0].debit = 19.67;
    payload.idempotencyKey = nextKey('idem');
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('NON_WHOLE_DINARS');
    expect(body.field).toBe('entries[0].debit');
  });

  // T13: entries[0].credit fractional
  it('T13: rejects entries[0].credit fractional', async () => {
    const payload = makePayload();
    payload.entries[0].credit = 19.67;
    payload.idempotencyKey = nextKey('idem');
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('NON_WHOLE_DINARS');
    expect(body.field).toBe('entries[0].credit');
  });

  // T14: entries[0] whole, entries[1].debit fractional
  // Field must be exactly the string "entries[1].debit" per ledgerAmountFields
  // at treasuryRoutes.js:55
  it('T14: rejects entries[1].debit fractional and reports field as entries[1].debit', async () => {
    const payload = makePayload();
    // entries[0] stays whole
    payload.entries[1].debit = 19.67;
    payload.idempotencyKey = nextKey('idem');
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('NON_WHOLE_DINARS');
    expect(body.field).toBe('entries[1].debit');
  });

  // T15: ordinary cart checkout with no newDoc and no entries
  // ledgerAmountFields(undefined, undefined) returns {} (treasuryRoutes.js:49,50,53,59)
  // findNonWholeDinarField({}) returns null → guard is no-op
  it('T15: ordinary cart checkout with no newDoc and no entries is completely unaffected', async () => {
    // Seed a product so the cart checkout can reference it
    const seedRes = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'T15 Product', buyPrice: 10, shopStock: 10 }),
    });
    expect([200, 201]).toContain(seedRes.status);
    const seedData = await seedRes.json();
    const productId = seedData.product?.id || seedData.id;

    const payload = {
      idempotencyKey: nextKey('idem'),
      cart: [{ id: productId, qty: 1, price: 10, effectiveLineTotalCents: 1000 }],
      paymentMethod: 'cash',
      amountPaid: 10,
      // no newDoc, no entries
    };
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect([200, 201]).toContain(res.status);
  });

  // T16: regression guard on source text
  it('T16: posRoutes.js contains no Math.round(req.body occurrence', () => {
    expect(posSource).not.toContain('Math.round(req.body');
  });
});
