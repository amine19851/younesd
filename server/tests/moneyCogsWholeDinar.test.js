import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-cogs-dinar-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

import Database from 'better-sqlite3';

describe('PR-D1 COGS Whole Dinar', () => {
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

  it('checkout weighed cart correctly rounds COGS', async () => {
    const resProd = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'D1 Weighed', buyPrice: 100, shopStock: 10 }),
    });
    const prodData = await resProd.json();
    const productId = prodData.product?.id || prodData.id;

    const idem = `cogs-test-${Date.now()}`;
    const payload = {
      idempotencyKey: idem,
      cart: [
        { id: productId, qty: 0.333, price: 1000, isScale: true, effectiveLineTotalCents: 33300 },
      ],
      paymentMethod: 'cash',
      amountPaid: 333,
    };

    const resCheck = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });

    if (![200, 201].includes(resCheck.status)) {
      const text = await resCheck.text();
      console.log('body:', text);
    }
    expect([200, 201]).toContain(resCheck.status);

    const rows = db.prepare('SELECT * FROM ledger').all();

    expect(rows.length).toBeGreaterThan(0);

    let sumDebit = 0;
    let sumCredit = 0;
    for (const row of rows) {
      expect(Number.isInteger(row.debit)).toBe(true);
      expect(Number.isInteger(row.credit)).toBe(true);
      sumDebit += row.debit;
      sumCredit += row.credit;
    }

    expect(rows.some(r => r.debit === 34)).toBe(true);
    expect(sumDebit).toBe(sumCredit);
  });
});
