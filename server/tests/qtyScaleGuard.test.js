import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-qty-scale-guard-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

import Database from 'better-sqlite3';

describe('PR-D3 Quantity Scale Guard', () => {
  let testServer;
  let port;
  let baseUrl;
  let db;

  beforeAll(async () => {
    // Dynamic import prevents hoisting, so process.env.DATABASE_DIR is respected by db.js
    const serverModule = await import('../index.js');
    const { app } = serverModule.default;

    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
    db = new Database(path.join(tempDir, 'database.sqlite'), { readonly: true });
  });

  afterAll(async () => {
    await new Promise(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });
    if (db) db.close();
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

  it('A) checkout qty 0.333 WITHOUT isScale -> status 400, code INVALID_QTY', async () => {
    // Create product
    const resProd = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'D3 Product', buyPrice: 100, sellPrice: 200, shopStock: 10 }),
    });
    const prodData = await resProd.json();
    const productId = prodData.product?.id || prodData.id;

    const payload = {
      idempotencyKey: `checkout-test-A-${Date.now()}`,
      cart: [{ id: productId, qty: 0.333 }],
    };

    const resCheck = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });

    expect(resCheck.status).toBe(400);
    const result = await resCheck.json();
    expect(result.code).toBe('INVALID_QTY');
  });

  it('B) checkout qty 0.333 WITH isScale true + whole-dinar paid total -> 200', async () => {
    // Create product
    const resProd = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: 'D3 Weighed Product',
        buyPrice: 100,
        sellPrice: 200,
        shopStock: 10,
      }),
    });
    const prodData = await resProd.json();
    const productId = prodData.product?.id || prodData.id;

    const payload = {
      idempotencyKey: `checkout-test-B-${Date.now()}`,
      cart: [{ id: productId, qty: 0.333, isScale: true }],
    };

    const resCheck = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });

    expect(resCheck.status).toBe(200);
    const result = await resCheck.json();
    expect(result.success).toBe(true);
  });

  it('C) purchase qtyAdded 0.333 without isScale -> 400', async () => {
    // Create product
    const resProd = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'D3 Product C', buyPrice: 100, sellPrice: 200, shopStock: 10 }),
    });
    const prodData = await resProd.json();
    const productId = prodData.product?.id || prodData.id;

    const payload = {
      idempotencyKey: `purchase-test-C-${Date.now()}`,
      products: [{ productId, qtyAdded: 0.333, buyPrice: 100 }],
    };

    const resCheck = await fetch(`${baseUrl}/api/purchase`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });

    expect(resCheck.status).toBe(400);
    const result = await resCheck.json();
    expect(result.code).toBe('INVALID_QTY');
  });

  it('D) purchase qtyAdded 0.333 with isScale true, buyPrice 100 -> 200 and document amount still whole (34)', async () => {
    // Create product
    const resProd = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: 'D3 Weighed Product D',
        buyPrice: 100,
        sellPrice: 200,
        shopStock: 10,
      }),
    });
    const prodData = await resProd.json();
    const productId = prodData.product?.id || prodData.id;

    const payload = {
      idempotencyKey: `purchase-test-D-${Date.now()}`,
      products: [{ productId, qtyAdded: 0.333, buyPrice: 100, isScale: true }],
    };

    const resCheck = await fetch(`${baseUrl}/api/purchase`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });

    expect(resCheck.status).toBe(200);
    const result = await resCheck.json();
    expect(result.success).toBe(true);

    const docRow = db.prepare('SELECT * FROM documents WHERE id = ?').get(result.document.id);
    expect(docRow.amount).toBe(34);
    expect(Number.isInteger(docRow.amount)).toBe(true);
  });

  it('E) checkout integer qty 1 without isScale -> 200', async () => {
    // Create product
    const resProd = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'D3 Product E', buyPrice: 100, sellPrice: 200, shopStock: 10 }),
    });
    const prodData = await resProd.json();
    const productId = prodData.product?.id || prodData.id;

    const payload = {
      idempotencyKey: `checkout-test-E-${Date.now()}`,
      cart: [{ id: productId, qty: 1 }],
    };

    const resCheck = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });

    expect(resCheck.status).toBe(200);
    const result = await resCheck.json();
    expect(result.success).toBe(true);
  });
});
