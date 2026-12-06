import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { app, db } = require('../index');
const { processSyncEvent } = require('../services/mobileSyncProcessorService');

describe('Bundle 1 Regression Fixes: STOCK-01, MOB-01, MOB-02', () => {
  let adminToken;
  const nowSec = () => Math.floor(Date.now() / 1000);

  beforeAll(() => {
    adminToken = jwt.sign(
      { id: 1, role: 'admin', tokenVersion: 1 },
      process.env.JWT_SECRET || 'test-secret-at-least-24-chars-long',
      { expiresIn: '1h' }
    );
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('enforceOpenShift', 'false')"
    ).run();
  });

  beforeEach(() => {
    db.prepare('DELETE FROM pending_mobile_counts').run();
    db.prepare('DELETE FROM sync_events').run();
    db.prepare('DELETE FROM mobile_devices').run();

    const targetBarcodes = ['B1-SRC-A', 'B1-TGT-B', 'B1-BC-ONLY', 'B1-MOB-01'];
    const ph = targetBarcodes.map(() => '?').join(',');
    const prodIds = db
      .prepare(`SELECT id FROM products WHERE barcode IN (${ph})`)
      .all(...targetBarcodes)
      .map(r => r.id);

    if (prodIds.length > 0) {
      const iph = prodIds.map(() => '?').join(',');
      db.prepare(`DELETE FROM document_items WHERE product_id IN (${iph})`).run(...prodIds);
      db.prepare(`DELETE FROM product_daily_sales WHERE productId IN (${iph})`).run(...prodIds);
      db.prepare(`DELETE FROM stock_ledger WHERE product_id IN (${iph})`).run(...prodIds);
      db.prepare(`DELETE FROM product_batches WHERE productId IN (${iph})`).run(...prodIds);
      db.prepare(
        `DELETE FROM product_merge_redirects WHERE source_id IN (${iph}) OR target_id IN (${iph})`
      ).run(...prodIds, ...prodIds);
      db.prepare(`DELETE FROM products WHERE id IN (${iph})`).run(...prodIds);
    }

    db.prepare(
      `INSERT INTO mobile_devices (device_id, device_name, is_active, created_at)
       VALUES (?, ?, 1, ?)`
    ).run('dev-b1-1', 'Bundle1 Scanner', nowSec());
  });

  it('[STOCK-01] resolves merged source product ID to target ID across stock, FEFO batches, daily sales, ledger, and document_items', async () => {
    const prodA = db
      .prepare(
        `INSERT INTO products (barcode, name, category, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock, minStock)
         VALUES (?, ?, 'test', 100, 150, 10000, 15000, 5, 0, 0)`
      )
      .run('B1-SRC-A', 'Source Merge Product A');
    const idA = Number(prodA.lastInsertRowid);

    const prodB = db
      .prepare(
        `INSERT INTO products (barcode, name, category, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock, minStock)
         VALUES (?, ?, 'test', 100, 150, 10000, 15000, 10, 0, 0)`
      )
      .run('B1-TGT-B', 'Target Merge Product B');
    const idB = Number(prodB.lastInsertRowid);

    db.prepare(
      `INSERT INTO product_batches (id, productId, batchNumber, expiryDate, quantityCents, costCents, createdAt, location)
       VALUES (?, ?, 'LOT-B1', '2099-12-31', 1500, 10000, ?, 'shop')`
    ).run(`BATCH-B1-${idB}`, idB, new Date().toISOString());

    const mergeRes = await request(app)
      .post('/api/system/doctor/merge')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ targetProductId: idB, sourceProductIds: [idA] });
    expect(mergeRes.status).toBe(200);
    expect(mergeRes.body.success).toBe(true);

    // Product B now has 10 + 5 = 15 units in shopStock; A is redirected to B
    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(idB).shopStock).toBe(15);
    const redirectRow = db
      .prepare('SELECT target_id FROM product_merge_redirects WHERE source_id = ?')
      .get(idA);
    expect(redirectRow.target_id).toBe(idB);

    const idemKey = `b1-merge-sale-${Date.now()}`;
    const checkoutRes = await request(app)
      .post('/api/checkout')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        cart: [{ id: idA, qty: 2 }],
        paymentMethod: 'cash',
        amountPaid: 300,
        idempotencyKey: idemKey,
      });

    expect(checkoutRes.status).toBe(200);
    expect(checkoutRes.body.success).toBe(true);
    const docId = checkoutRes.body.document.id;

    // Stock deducted from target product B (15 -> 13)
    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(idB).shopStock).toBe(13);

    // Daily sales recorded under target product B (not orphaned/failing FK on A)
    const dailyB = db
      .prepare('SELECT SUM(qty) AS totalQty FROM product_daily_sales WHERE productId = ?')
      .get(idB);
    expect(dailyB.totalQty).toBe(2);

    // FEFO batch deducted from target product B (1500 -> 1300 cents = 13 units)
    const batchAfter = db
      .prepare('SELECT quantityCents FROM product_batches WHERE productId = ?')
      .get(idB);
    expect(batchAfter.quantityCents).toBe(1300);

    // document_items & stock_ledger reference target product B
    const docItem = db
      .prepare('SELECT product_id, quantity FROM document_items WHERE document_id = ?')
      .get(docId);
    expect(docItem.product_id).toBe(idB);
    expect(docItem.quantity).toBe(2);

    const ledgerRow = db
      .prepare('SELECT product_id, qty_change FROM stock_ledger WHERE voucher_ref = ?')
      .get(docId);
    expect(ledgerRow.product_id).toBe(idB);
    expect(ledgerRow.qty_change).toBe(-2);

    // Idempotent replay with same idempotencyKey must not deduct twice
    const replayRes = await request(app)
      .post('/api/checkout')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        cart: [{ id: idA, qty: 2 }],
        paymentMethod: 'cash',
        amountPaid: 300,
        idempotencyKey: idemKey,
      });
    expect(replayRes.status).toBe(200);
    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(idB).shopStock).toBe(13);
  });

  it('[STOCK-01] resolves barcode-only cart line (without item.id) cleanly and records target product ID', async () => {
    const prod = db
      .prepare(
        `INSERT INTO products (barcode, name, category, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock, minStock)
         VALUES (?, ?, 'test', 80, 120, 8000, 12000, 9, 0, 0)`
      )
      .run('B1-BC-ONLY', 'Barcode Only Product');
    const prodId = Number(prod.lastInsertRowid);

    const res = await request(app)
      .post('/api/checkout')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        cart: [{ barcode: 'B1-BC-ONLY', qty: 3 }],
        paymentMethod: 'cash',
        amountPaid: 360,
        idempotencyKey: `b1-barcode-sale-${Date.now()}`,
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    const docId = res.body.document.id;

    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(prodId).shopStock).toBe(6);

    const daily = db
      .prepare('SELECT SUM(qty) AS totalQty FROM product_daily_sales WHERE productId = ?')
      .get(prodId);
    expect(daily.totalQty).toBe(3);

    const docItem = db
      .prepare('SELECT product_id, quantity FROM document_items WHERE document_id = ?')
      .get(docId);
    expect(docItem.product_id).toBe(prodId);
    expect(docItem.quantity).toBe(3);

    const ledgerRow = db
      .prepare('SELECT product_id, qty_change FROM stock_ledger WHERE voucher_ref = ?')
      .get(docId);
    expect(ledgerRow.product_id).toBe(prodId);
    expect(ledgerRow.qty_change).toBe(-3);
  });

  it('[MOB-01] rejects null, empty, whitespace, boolean, array, NaN, negative, and missing counted while allowing explicit 0 and positive counts', () => {
    db.prepare(
      `INSERT INTO products (barcode, name, category, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock, minStock)
       VALUES ('B1-MOB-01', 'Mobile Validation Item', 'test', 50, 80, 5000, 8000, 22, 0, 0)`
    ).run();

    const invalidPayloads = [
      { label: 'null-counted', payload: { counted: null } },
      { label: 'empty-string', payload: { counted: '' } },
      { label: 'whitespace', payload: { counted: '   ' } },
      { label: 'bool-false', payload: { counted: false } },
      { label: 'bool-true', payload: { counted: true } },
      { label: 'array-counted', payload: { counted: [] } },
      { label: 'non-numeric', payload: { counted: 'abc' } },
      { label: 'negative', payload: { counted: -1 } },
      { label: 'missing-field', payload: {} },
      { label: 'null-payload', payload: null },
    ];

    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      for (const tc of invalidPayloads) {
        const eventId = `ev-b1-bad-${tc.label}`;
        const rawPayload = JSON.stringify(tc.payload);
        db.prepare(
          `INSERT INTO sync_events (event_id, device_id, entity_type, entity_id, action, payload, created_at, sync_status)
           VALUES (?, 'dev-b1-1', 'inventory_count', 'B1-MOB-01', 'INSERT', ?, ?, 'pending')`
        ).run(eventId, rawPayload, nowSec());

        processSyncEvent({
          event_id: eventId,
          device_id: 'dev-b1-1',
          entity_type: 'inventory_count',
          entity_id: 'B1-MOB-01',
          payload: rawPayload,
          created_at: nowSec(),
        });

        const ev = db
          .prepare('SELECT sync_status, error_message FROM sync_events WHERE event_id = ?')
          .get(eventId);
        expect(ev.sync_status, tc.label).toBe('failed');
        expect(ev.error_message, tc.label).toBeTruthy();

        const pending = db
          .prepare('SELECT id FROM pending_mobile_counts WHERE event_id = ?')
          .all(eventId);
        expect(pending, tc.label).toHaveLength(0);
      }
    } finally {
      consoleErrorSpy.mockRestore();
    }

    expect(
      db.prepare("SELECT shopStock FROM products WHERE barcode = 'B1-MOB-01'").get().shopStock
    ).toBe(22);

    const validCases = [
      { label: 'num-zero', raw: 0, expected: 0 },
      { label: 'str-zero', raw: '0', expected: 0 },
      { label: 'num-five', raw: 5, expected: 5 },
      { label: 'str-five', raw: '5', expected: 5 },
    ];

    for (const vc of validCases) {
      const eventId = `ev-b1-ok-${vc.label}`;
      const rawPayload = JSON.stringify({ counted: vc.raw });
      db.prepare(
        `INSERT INTO sync_events (event_id, device_id, entity_type, entity_id, action, payload, created_at, sync_status)
         VALUES (?, 'dev-b1-1', 'inventory_count', 'B1-MOB-01', 'INSERT', ?, ?, 'pending')`
      ).run(eventId, rawPayload, nowSec());

      processSyncEvent({
        event_id: eventId,
        device_id: 'dev-b1-1',
        entity_type: 'inventory_count',
        entity_id: 'B1-MOB-01',
        payload: rawPayload,
        created_at: nowSec(),
      });

      const ev = db.prepare('SELECT sync_status FROM sync_events WHERE event_id = ?').get(eventId);
      expect(ev.sync_status, vc.label).toBe('processed');

      const pending = db
        .prepare('SELECT counted_quantity, status FROM pending_mobile_counts WHERE event_id = ?')
        .get(eventId);
      expect(pending, vc.label).toBeDefined();
      expect(pending.counted_quantity, vc.label).toBe(vc.expected);
      expect(pending.status, vc.label).toBe('pending');
    }
  });

  it('[MOB-02] rejects out-of-bounds created_at timestamps (year 2000 & year 2100) while accepting current timestamps', () => {
    const outOfBoundsCases = [
      { label: 'year-2000', ts: 946684800 },
      { label: 'year-2100', ts: 4102444800 },
    ];

    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      for (const tc of outOfBoundsCases) {
        const eventId = `ev-b1-ts-${tc.label}`;
        const rawPayload = JSON.stringify({ counted: 4 });
        db.prepare(
          `INSERT INTO sync_events (event_id, device_id, entity_type, entity_id, action, payload, created_at, sync_status)
           VALUES (?, 'dev-b1-1', 'inventory_count', 'B1-MOB-01', 'INSERT', ?, ?, 'pending')`
        ).run(eventId, rawPayload, tc.ts);

        processSyncEvent({
          event_id: eventId,
          device_id: 'dev-b1-1',
          entity_type: 'inventory_count',
          entity_id: 'B1-MOB-01',
          payload: rawPayload,
          created_at: tc.ts,
        });

        const ev = db
          .prepare('SELECT sync_status, error_message FROM sync_events WHERE event_id = ?')
          .get(eventId);
        expect(ev.sync_status, tc.label).toBe('failed');
        expect(ev.error_message, tc.label).toContain('created_at');

        const pending = db
          .prepare('SELECT id FROM pending_mobile_counts WHERE event_id = ?')
          .all(eventId);
        expect(pending, tc.label).toHaveLength(0);
      }
    } finally {
      consoleErrorSpy.mockRestore();
    }

    const okEventId = 'ev-b1-ts-now';
    const currentTs = nowSec();
    const okPayload = JSON.stringify({ counted: 4 });
    db.prepare(
      `INSERT INTO sync_events (event_id, device_id, entity_type, entity_id, action, payload, created_at, sync_status)
       VALUES (?, 'dev-b1-1', 'inventory_count', 'B1-MOB-01', 'INSERT', ?, ?, 'pending')`
    ).run(okEventId, okPayload, currentTs);

    processSyncEvent({
      event_id: okEventId,
      device_id: 'dev-b1-1',
      entity_type: 'inventory_count',
      entity_id: 'B1-MOB-01',
      payload: okPayload,
      created_at: currentTs,
    });

    const okEv = db
      .prepare('SELECT sync_status FROM sync_events WHERE event_id = ?')
      .get(okEventId);
    expect(okEv.sync_status).toBe('processed');
  });
});
