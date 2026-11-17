import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';

// Set up environment for in-memory / temp DB
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-inventory-idem-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

// Import server
import serverModule from '../index.js';
const { app, db } = serverModule;

describe('Inventory Idempotency Regression', () => {
  let testServer;
  let port;
  let baseUrl;
  let token;

  beforeAll(async () => {
    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;

        // Admin token
        const jwt = require('jsonwebtoken');
        token = jwt.sign({ id: 99, username: 'admin', role: 'admin' }, process.env.JWT_SECRET);

        // Seed a product for testing
        db.prepare(
          `
          INSERT OR IGNORE INTO products (id, name, buyPrice, sellPrice, shopStock, warehouseStock)
          VALUES (9999, 'Test Prod', 10, 20, 5, 5)
        `
        ).run();

        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise(resolve => testServer.close(resolve));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('recovers from SQLITE_CONSTRAINT duplicate without throwing 500 (race simulated via db.prepare mock)', async () => {
    const originalPrepare = db.prepare;
    let selectCalls = 0;
    let constraintReached = false;

    // NOTE: libsql is synchronous, so a genuine in-process race is
    // structurally impossible. The UNIQUE violation is simulated by bypassing
    // the pre-transaction SELECT for the first two requests. This test proves
    // the SQLITE_CONSTRAINT recovery branch works; it does NOT prove real
    // multi-process concurrency safety.
    // `constraintReached` is proxy evidence based on call ordering.
    vi.spyOn(db, 'prepare').mockImplementation(sql => {
      if (sql.includes('SELECT * FROM inventory_adjustments WHERE idempotencyKey = ?')) {
        return {
          get: (...args) => {
            selectCalls++;
            // Bypass the pre-tx checks for the first two requests to simulate a perfect race condition.
            // Request 1 pre-tx: selectCalls=1
            // Request 2 pre-tx: selectCalls=2
            // Request 2 catch block: selectCalls=3
            if (selectCalls <= 2) return undefined;
            constraintReached = true;
            return originalPrepare.call(db, sql).get(...args);
          },
        };
      }
      return originalPrepare.call(db, sql);
    });

    const idempotencyKey = 'TEST-RACE-' + Date.now();
    const payload = {
      productId: 9999,
      countedShop: 10,
      countedWarehouse: 10,
      reason: 'Concurrent Test',
      idempotencyKey,
    };

    // Fire 3 requests concurrently
    const promises = [
      fetch(`${baseUrl}/api/inventory/adjust`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload),
      }),
      fetch(`${baseUrl}/api/inventory/adjust`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload),
      }),
      fetch(`${baseUrl}/api/inventory/adjust`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload),
      }),
    ];

    const responses = await Promise.all(promises);

    let okCount = 0;
    let duplicateCount = 0;

    for (const res of responses) {
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.ok).toBe(true);
      if (data.duplicate) {
        duplicateCount++;
      } else {
        okCount++;
      }
    }

    // Exactly one should succeed normally, the others should be marked duplicate
    expect(okCount).toBe(1);
    expect(duplicateCount).toBe(2);
    expect(constraintReached).toBe(true);

    // Verify stock only changed once
    const prod = db.prepare('SELECT shopStock, warehouseStock FROM products WHERE id = 9999').get();
    expect(prod.shopStock).toBe(10);
    expect(prod.warehouseStock).toBe(10);
  });

  it('supports idempotent atomic pack-unpack deltas, reconcile, and GET /api/inventory/adjustments', async () => {
    const packKey = 'PACK-IDEM-' + Date.now();
    const pack1 = await fetch(`${baseUrl}/api/inventory/pack-unpack`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        productId: 9999,
        shopDelta: 4,
        warehouseDelta: -4,
        idempotencyKey: packKey,
      }),
    });
    expect(pack1.status).toBe(200);
    const pack1Body = await pack1.json();
    expect(pack1Body.success).toBe(true);
    expect(pack1Body.product.shopStock).toBe(14);
    expect(pack1Body.product.warehouseStock).toBe(6);

    // Replay same pack-unpack idempotencyKey must not apply again
    const pack2 = await fetch(`${baseUrl}/api/inventory/pack-unpack`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        productId: 9999,
        shopDelta: 4,
        warehouseDelta: -4,
        idempotencyKey: packKey,
      }),
    });
    expect(pack2.status).toBe(200);
    const pack2Body = await pack2.json();
    expect(pack2Body.duplicate).toBe(true);

    const recKey = 'REC-IDEM-' + Date.now();
    const rec1 = await fetch(`${baseUrl}/api/inventory/reconcile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: recKey,
        reconciliationItems: [{ productId: 9999, shopStock: 12, warehouseStock: 8 }],
      }),
    });
    expect(rec1.status).toBe(200);
    const rec1Body = await rec1.json();
    expect(rec1Body.success).toBe(true);

    const recReplay = await fetch(`${baseUrl}/api/inventory/reconcile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: recKey,
        reconciliationItems: [{ productId: 9999, shopStock: 12, warehouseStock: 8 }],
      }),
    });
    expect(recReplay.status).toBe(200);
    const recReplayBody = await recReplay.json();
    expect(recReplayBody.duplicate).toBe(true);

    const adjRes = await fetch(`${baseUrl}/api/inventory/adjustments`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(adjRes.status).toBe(200);
    const adjBody = await adjRes.json();
    expect(adjBody.count).toBeGreaterThan(0);
    expect(Array.isArray(adjBody.adjustments)).toBe(true);
  });
});
