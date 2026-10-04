import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-purchase-dinar-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

import Database from 'better-sqlite3';

describe('PR-D2 Purchase Whole Dinar', () => {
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

  it('purchase correctly rounds amount to whole dinar', async () => {
    // Create product
    const resProd = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'D2 Weighed', buyPrice: 100, shopStock: 0 }),
    });
    const prodData = await resProd.json();
    const productId = prodData.product?.id || prodData.id;

    const idem = `purchase-test-${Date.now()}`;
    const payload = {
      idempotencyKey: idem,
      products: [{ productId, qtyAdded: 0.333, buyPrice: 100, isScale: true }],
    };

    const resCheck = await fetch(`${baseUrl}/api/purchase`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });

    if (![200, 201].includes(resCheck.status)) {
      const text = await resCheck.text();
      console.log('body:', text);
    }
    expect([200, 201]).toContain(resCheck.status);

    const result = await resCheck.json();
    const documentRef = result.document?.id;
    expect(documentRef).toBeDefined();

    // Read documents row for that purchase
    const docRow = db.prepare('SELECT * FROM documents WHERE id = ?').get(documentRef);
    expect(docRow.amount).toBe(34);
    expect(Number.isInteger(docRow.amount)).toBe(true);

    const rows = db.prepare('SELECT * FROM ledger WHERE documentRef = ?').all(documentRef);
    expect(rows.length).toBeGreaterThan(0);

    let sumDebit = 0;
    let sumCredit = 0;
    for (const row of rows) {
      expect(Number.isInteger(row.debit)).toBe(true);
      expect(Number.isInteger(row.credit)).toBe(true);
      sumDebit += row.debit;
      sumCredit += row.credit;
    }

    expect(rows.some(r => r.debit === 34 || r.credit === 34)).toBe(true);
    expect(sumDebit).toBe(sumCredit);
  });
});
