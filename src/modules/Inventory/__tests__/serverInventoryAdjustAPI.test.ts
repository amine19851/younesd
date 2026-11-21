import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import 'fake-indexeddb/auto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// @ts-expect-error // node types
import serverModule from '../../../../server/index.js';
const { app, db } = serverModule;

describe('Inventory Adjust API (Phase 7)', () => {
  let testServer: Server;
  let port: number;
  let baseUrl: string;

  beforeAll(async () => {
    await new Promise<void>(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = (testServer.address() as AddressInfo).port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    // Insert a test product
    db.prepare(
      `INSERT OR REPLACE INTO products (id, barcode, name, buyPrice, shopStock, warehouseStock, status) 
                VALUES (8080, 'ADJ-123', 'Adjust Test Prod', 100, 10, 5, 'good')`
    ).run();
  });

  afterAll(async () => {
    await new Promise<void>(resolve => {
      testServer.close(() => resolve());
    });
  });

  it('1. should process valid inventory adjustment, update stock, and write to inventory_adjustments with sessionId', async () => {
    const payload = {
      productId: 8080,
      countedShop: 8, // 10 -> 8 (diff: -2)
      countedWarehouse: 6, // 5 -> 6 (diff: +1)
      reason: 'TEST_ADJUST',
      created_by: 'test_admin',
      sessionId: 'sess-test-123',
      idempotencyKey: 'TEST-ADJ-KEY-1-' + Date.now(),
    };

    const res = await fetch(`${baseUrl}/api/inventory/adjust`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    expect(res.ok).toBe(true);
    expect(data.ok).toBe(true);
    expect(data.duplicate).toBe(false);

    // Verify products table updated
    const prod = db.prepare('SELECT shopStock, warehouseStock FROM products WHERE id = 8080').get();
    expect(prod.shopStock).toBe(8);
    expect(prod.warehouseStock).toBe(6);

    // Verify inventory_adjustments created
    const adj = db.prepare('SELECT * FROM inventory_adjustments WHERE productId = 8080').get();
    expect(adj).toBeTruthy();
    expect(adj.sessionId).toBe('sess-test-123');
    expect(adj.oldShop).toBe(10);
    expect(adj.diffShop).toBe(-2);
    expect(adj.valueDiff).toBe(-100); // (-2 + 1) * 100 = -100
  });

  it('2. Idempotency: submitting the same key should return duplicate=true without modifying stock', async () => {
    // We will run the first request, then manually change the stock, then run the second request
    const key = 'TEST-ADJ-KEY-2-' + Date.now();

    const payload = {
      productId: 8080,
      countedShop: 8,
      countedWarehouse: 6,
      reason: 'TEST_ADJUST',
      created_by: 'test_admin',
      sessionId: 'sess-test-123',
      idempotencyKey: key,
    };

    // First request
    const r1 = await fetch(`${baseUrl}/api/inventory/adjust`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const d1 = await r1.json();
    if (!r1.ok) console.error('First request failed:', d1);
    expect(d1.ok).toBe(true);

    // Manually change stock to prove it doesn't get overwritten by the duplicate request
    db.prepare('UPDATE products SET shopStock = 999 WHERE id = 8080').run();

    // Second request with same key
    const res = await fetch(`${baseUrl}/api/inventory/adjust`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    expect(res.ok).toBe(true);
    expect(data.ok).toBe(true);
    expect(data.duplicate).toBe(true); // Must flag as duplicate

    // Verify stock is STILL 999 (did not re-apply!)
    const prod = db.prepare('SELECT shopStock FROM products WHERE id = 8080').get();
    expect(prod.shopStock).toBe(999);
  });

  it('3. GET /api/inventory/sessions/:id should calculate totalValueDiff correctly without throwing 500', async () => {
    db.prepare(
      `INSERT INTO inventory_adjustments (
        idempotencyKey, productId, oldShop, oldWarehouse, countedShop, countedWarehouse, diffShop, diffWarehouse,
        reason, created_by, created_at, sessionId, valueDiff, valueDiffCents
      ) VALUES (
        'LEGACY-KEY-1', 8080, 10, 5, 12, 5, 2, 0,
        'Legacy Adjustment', 'admin', datetime('now'), 'sess-legacy-detail', 200, 20000
      )`
    ).run();

    const res = await fetch(`${baseUrl}/api/inventory/sessions/sess-legacy-detail`);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.sessionId).toBe('sess-legacy-detail');
    expect(data.count).toBe(1);
    expect(data.totalValueDiff).toBe(200);
  });
});
