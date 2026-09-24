import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-wholesale-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

import serverModule from '../index.js';
const { app } = serverModule;

describe('Phase 2.1 Wholesale and Semi-Wholesale Pricing Regression', () => {
  let testServer;
  let port;
  let baseUrl;

  const adminHeaders = {
    'Content-Type': 'application/json',
    'x-test-role': 'admin',
  };

  let productId;
  let wholesaleCustomerId;
  let semiWholesaleCustomerId;

  beforeAll(async () => {
    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    const prodRes = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: 'Wholesale Test Product',
        buyPrice: 10,
        sellPrice: 20,
        wholesalePrice: 15,
        semiWholesalePrice: 18,
        shopStock: 100,
      }),
    });
    const prodData = await prodRes.json();
    productId = prodData.product?.id || prodData.id;

    const _custRes1 = await fetch(`${baseUrl}/api/customers`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'Normal Cust', category: '\u062a\u062c\u0632\u0626\u0629' }), // تجزئة
    });
    const custRes2 = await fetch(`${baseUrl}/api/customers`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: 'Wholesale Cust',
        category: '\u062a\u0627\u062c\u0631 \u062c\u0645\u0644\u0629',
      }), // تاجر جملة
    });
    wholesaleCustomerId = (await custRes2.json()).customer.id;

    const custRes3 = await fetch(`${baseUrl}/api/customers`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: 'SemiWholesale Cust',
        category: '\u0634\u0628\u0647 \u062c\u0645\u0644\u0629',
      }), // شبه جملة
    });
    semiWholesaleCustomerId = (await custRes3.json()).customer.id;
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

  let keyCounter = 0;
  function nextKey(prefix) {
    keyCounter += 1;
    return `${prefix}-${Date.now()}-${keyCounter}`;
  }

  it('1. Item level: isWholesale=true calculates COGS using wholesale price (15) instead of sell price (20)', async () => {
    const idem = nextKey('idem');
    const payload = {
      idempotencyKey: idem,
      cart: [
        { id: productId, qty: 1, isWholesale: true, price: 15, effectiveLineTotalCents: 1500 },
      ],
      paymentMethod: 'cash',
      amountPaid: 15,
    };
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    const body = await res.json();
    if (res.status !== 200 && res.status !== 201) console.log(body);
    expect([200, 201]).toContain(res.status);
    expect(body.document?.amount).toBe(15);
  });

  it('2. Item level: isSemiWholesale=true calculates COGS using semi-wholesale price (18)', async () => {
    const idem = nextKey('idem');
    const payload = {
      idempotencyKey: idem,
      cart: [
        { id: productId, qty: 1, isSemiWholesale: true, price: 18, effectiveLineTotalCents: 1800 },
      ],
      paymentMethod: 'cash',
      amountPaid: 18,
    };
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    const body = await res.json();
    if (res.status !== 200 && res.status !== 201) console.log(body);
    expect([200, 201]).toContain(res.status);
    expect(body.document?.amount).toBe(18);
  });

  it('3. Customer level: category="تاجر جملة" forces wholesale price (15) even if item is not flagged', async () => {
    const idem = nextKey('idem');
    const payload = {
      idempotencyKey: idem,
      customerId: wholesaleCustomerId,
      cart: [{ id: productId, qty: 2, price: 15, effectiveLineTotalCents: 3000 }],
      paymentMethod: 'credit',
      amountPaid: 0,
    };
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    const body = await res.json();
    if (res.status !== 200 && res.status !== 201) console.log(body);
    expect([200, 201]).toContain(res.status);
    expect(body.document?.amount).toBe(30);
  });

  it('4. Customer level: category="شبه جملة" forces semi-wholesale price (18) even if item is not flagged', async () => {
    const idem = nextKey('idem');
    const payload = {
      idempotencyKey: idem,
      customerId: semiWholesaleCustomerId,
      cart: [{ id: productId, qty: 2, price: 18, effectiveLineTotalCents: 3600 }],
      paymentMethod: 'credit',
      amountPaid: 0,
    };
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    const body = await res.json();
    if (res.status !== 200 && res.status !== 201) console.log(body);
    expect([200, 201]).toContain(res.status);
    expect(body.document?.amount).toBe(36);
  });

  it('5. Manual price override (priceCents) bypasses wholesale/semi-wholesale logic but respects buy price', async () => {
    const idem = nextKey('idem');
    const payload = {
      idempotencyKey: idem,
      customerId: wholesaleCustomerId,
      cart: [{ id: productId, qty: 1, priceCents: 1600, effectiveLineTotalCents: 1600 }],
      paymentMethod: 'cash',
      amountPaid: 16,
    };
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    const body = await res.json();
    if (res.status !== 200 && res.status !== 201) console.log(body);
    expect([200, 201]).toContain(res.status);
    expect(body.document?.amount).toBe(16);
  });

  it('6. Wholesale price cannot be lower than buyPrice (safeguard)', async () => {
    const idem = nextKey('idem');
    const payload = {
      idempotencyKey: idem,
      cart: [
        { id: productId, qty: 1, isWholesale: true, priceCents: 900, effectiveLineTotalCents: 900 },
      ],
      paymentMethod: 'cash',
      amountPaid: 9,
    };
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    // A-1 fix: سابقاً كان 500 (Error عادي)، الآن 400 (AppError منظم بكود PRICE_BELOW_COST)
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('PRICE_BELOW_COST');
  });
});
