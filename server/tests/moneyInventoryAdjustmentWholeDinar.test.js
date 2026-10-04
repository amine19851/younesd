import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-d2plus-fix-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

describe('D2PLUS-FIX-01 inventory adjustment whole-dinar rounding', () => {
  let testServer;
  let port;
  let baseUrl;
  let db;

  beforeAll(async () => {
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

  async function createProduct(overrides) {
    const body = {
      name: `D2PLUS-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      buyPrice: 10,
      sellPrice: 20,
      shopStock: 0,
      warehouseStock: 0,
      ...overrides,
    };
    const res = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(body),
    });
    const data = await res.json();
    return data.product;
  }

  async function adjustInventory(body) {
    const res = await fetch(`${baseUrl}/api/inventory/adjust`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(body),
    });
    return { status: res.status, data: await res.json() };
  }

  function getLedgerRowsForDoc(docRef) {
    return db.prepare('SELECT * FROM ledger WHERE documentRef = ?').all(docRef);
  }

  function getProduct(id) {
    return db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  }

  // T1 — Positive fractional scale gain
  it('T1: positive fractional scale gain rounds +333c to +400c (4 DZD)', async () => {
    const product = await createProduct({ shopStock: 0, warehouseStock: 0 });
    const idemKey = `d2plus-t1-${Date.now()}`;

    const { status, data } = await adjustInventory({
      productId: product.id,
      countedShop: 0.333,
      countedWarehouse: 0,
      isScale: true,
      reason: 'T1 positive fractional scale gain',
      sessionId: 'D2PLUS-T1',
      idempotencyKey: idemKey,
    });

    expect([200, 201]).toContain(status);
    expect(data.adjustment.valueDiff).toBe(4);
    expect(data.adjustment.valueDiffCents).toBe(400);

    const updated = getProduct(product.id);
    expect(updated.shopStock).toBe(0.333);

    const docRef = `ADJ-${idemKey}`;
    const ledgerRows = getLedgerRowsForDoc(docRef);
    expect(ledgerRows).toHaveLength(2);

    for (const row of ledgerRows) {
      expect(Number.isInteger(row.debit)).toBe(true);
      expect(Number.isInteger(row.credit)).toBe(true);
    }

    const totalDebit = ledgerRows.reduce((s, r) => s + r.debit, 0);
    const totalCredit = ledgerRows.reduce((s, r) => s + r.credit, 0);
    expect(totalDebit).toBe(4);
    expect(totalCredit).toBe(4);
  });

  // T2 — Negative fractional scale shrinkage
  it('T2: negative fractional scale shrinkage rounds -333c to -400c (-4 DZD)', async () => {
    const product = await createProduct({ shopStock: 1, warehouseStock: 0 });
    const idemKey = `d2plus-t2-${Date.now()}`;

    const { status, data } = await adjustInventory({
      productId: product.id,
      countedShop: 0.667,
      countedWarehouse: 0,
      isScale: true,
      reason: 'T2 negative fractional scale shrinkage',
      sessionId: 'D2PLUS-T2',
      idempotencyKey: idemKey,
    });

    expect([200, 201]).toContain(status);
    expect(data.adjustment.valueDiff).toBe(-4);
    expect(data.adjustment.valueDiffCents).toBe(-400);

    const updated = getProduct(product.id);
    expect(updated.shopStock).toBe(0.667);

    const docRef = `ADJ-${idemKey}`;
    const ledgerRows = getLedgerRowsForDoc(docRef);
    expect(ledgerRows).toHaveLength(2);

    for (const row of ledgerRows) {
      expect(Number.isInteger(row.debit)).toBe(true);
      expect(Number.isInteger(row.credit)).toBe(true);
    }

    const totalDebit = ledgerRows.reduce((s, r) => s + r.debit, 0);
    const totalCredit = ledgerRows.reduce((s, r) => s + r.credit, 0);
    expect(totalDebit).toBe(4);
    expect(totalCredit).toBe(4);

    // Shrinkage account direction: debit Inventory Shrinkage, credit Inventory
    const shrinkageRow = ledgerRows.find(r => r.account === 'Inventory Shrinkage');
    expect(shrinkageRow).toBeDefined();
    expect(shrinkageRow.debit).toBe(4);
    expect(shrinkageRow.credit).toBe(0);

    const inventoryRow = ledgerRows.find(r => r.account === 'Inventory');
    expect(inventoryRow).toBeDefined();
    expect(inventoryRow.debit).toBe(0);
    expect(inventoryRow.credit).toBe(4);
  });

  // T3 — Whole-quantity control
  it('T3: whole-quantity adjustment is unchanged (10 DZD)', async () => {
    const product = await createProduct({ shopStock: 0, warehouseStock: 0 });
    const idemKey = `d2plus-t3-${Date.now()}`;

    const { status, data } = await adjustInventory({
      productId: product.id,
      countedShop: 1,
      countedWarehouse: 0,
      isScale: false,
      reason: 'T3 whole-quantity control',
      sessionId: 'D2PLUS-T3',
      idempotencyKey: idemKey,
    });

    expect([200, 201]).toContain(status);
    expect(data.adjustment.valueDiff).toBe(10);
    expect(data.adjustment.valueDiffCents).toBe(1000);

    const docRef = `ADJ-${idemKey}`;
    const ledgerRows = getLedgerRowsForDoc(docRef);
    const totalDebit = ledgerRows.reduce((s, r) => s + r.debit, 0);
    const totalCredit = ledgerRows.reduce((s, r) => s + r.credit, 0);
    expect(totalDebit).toBe(10);
    expect(totalCredit).toBe(10);
  });

  // T4 — Zero-difference control
  it('T4: zero-difference adjustment creates no ledger rows', async () => {
    const product = await createProduct({ shopStock: 1, warehouseStock: 0 });
    const idemKey = `d2plus-t4-${Date.now()}`;

    const { status, data } = await adjustInventory({
      productId: product.id,
      countedShop: 1,
      countedWarehouse: 0,
      isScale: false,
      reason: 'T4 zero-difference control',
      sessionId: 'D2PLUS-T4',
      idempotencyKey: idemKey,
    });

    expect([200, 201]).toContain(status);
    expect(data.adjustment.valueDiff).toBe(0);
    expect(data.adjustment.valueDiffCents).toBe(0);

    const updated = getProduct(product.id);
    expect(updated.shopStock).toBe(1);

    const docRef = `ADJ-${idemKey}`;
    const ledgerRows = getLedgerRowsForDoc(docRef);
    expect(ledgerRows).toHaveLength(0);
  });

  // T5 — Idempotency replay
  it('T5: idempotency replay returns duplicate without re-applying', async () => {
    const product = await createProduct({ shopStock: 0, warehouseStock: 0 });
    const idemKey = `d2plus-t5-${Date.now()}`;

    const requestBody = {
      productId: product.id,
      countedShop: 0.333,
      countedWarehouse: 0,
      isScale: true,
      reason: 'T5 idempotency',
      sessionId: 'D2PLUS-T5',
      idempotencyKey: idemKey,
    };

    // First request
    const first = await adjustInventory(requestBody);
    expect([200, 201]).toContain(first.status);
    expect(first.data.duplicate).toBeFalsy();

    // Replay with same idempotency key
    const replay = await adjustInventory(requestBody);
    expect([200, 201]).toContain(replay.status);
    expect(replay.data.duplicate).toBe(true);

    // Exactly one adjustment row
    const adjRows = db
      .prepare('SELECT * FROM inventory_adjustments WHERE idempotencyKey = ?')
      .all(idemKey);
    expect(adjRows).toHaveLength(1);

    // Exactly two ledger rows
    const docRef = `ADJ-${idemKey}`;
    const ledgerRows = getLedgerRowsForDoc(docRef);
    expect(ledgerRows).toHaveLength(2);

    // Stock not applied twice
    const updated = getProduct(product.id);
    expect(updated.shopStock).toBe(0.333);
  });
});
