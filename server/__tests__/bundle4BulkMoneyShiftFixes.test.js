import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { app, db } = require('../index');
const { toCents } = require('../money');

describe('Bundle 4 Regression Fixes: STOCK-02, MONEY-04', () => {
  let adminToken;
  const nowSec = () => Math.floor(Date.now() / 1000);

  beforeAll(() => {
    adminToken = jwt.sign(
      { id: 1, role: 'admin', tokenVersion: 1 },
      process.env.JWT_SECRET || 'test-secret-at-least-24-chars-long',
      { expiresIn: '1h' }
    );
  });

  beforeEach(() => {
    db.prepare('DELETE FROM pending_mobile_counts').run();
    db.prepare('DELETE FROM sync_events').run();
    db.prepare('DELETE FROM mobile_devices').run();

    const prodIds = db
      .prepare("SELECT id FROM products WHERE barcode IN ('B4-EXIST-1')")
      .all()
      .map(r => r.id);
    if (prodIds.length > 0) {
      const ph = prodIds.map(() => '?').join(',');
      db.prepare(`DELETE FROM inventory_adjustments WHERE productId IN (${ph})`).run(...prodIds);
      db.prepare(`DELETE FROM stock_ledger WHERE product_id IN (${ph})`).run(...prodIds);
      db.prepare(`DELETE FROM product_batches WHERE productId IN (${ph})`).run(...prodIds);
      db.prepare(`DELETE FROM products WHERE id IN (${ph})`).run(...prodIds);
    }

    db.prepare(
      `INSERT INTO mobile_devices (device_id, device_name, is_active, created_at)
       VALUES (?, ?, 1, ?)`
    ).run('dev-b4-1', 'Bundle4 Scanner', nowSec());
  });

  it('[STOCK-02] bulk-approve reports missingIds, missingCount, and missingBarcodes instead of silent skip', async () => {
    db.prepare(
      `INSERT INTO products (barcode, name, category, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock, minStock)
       VALUES ('B4-EXIST-1', 'Existing Bulk Product', 'test', 50, 80, 5000, 8000, 5, 0, 0)`
    ).run();

    const ts = nowSec();
    const seedPending = (eventId, barcode, counted) => {
      db.prepare(
        `INSERT INTO sync_events (event_id, device_id, entity_type, entity_id, action, payload, created_at, sync_status)
         VALUES (?, 'dev-b4-1', 'inventory_count', ?, 'INSERT', ?, ?, 'processed')`
      ).run(eventId, barcode, JSON.stringify({ counted }), ts);
      return db
        .prepare(
          `INSERT INTO pending_mobile_counts (event_id, device_id, barcode, counted_quantity, status, created_at)
           VALUES (?, 'dev-b4-1', ?, ?, 'pending', ?)`
        )
        .run(eventId, barcode, counted, ts);
    };

    const existingCount = seedPending('ev-b4-ok', 'B4-EXIST-1', 12);
    const missingCount = seedPending('ev-b4-miss', 'B4-MISSING-999', 7);

    const res = await request(app)
      .post('/api/mobile/counts/bulk-approve')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ids: [existingCount.lastInsertRowid, missingCount.lastInsertRowid] });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.approvedCount).toBe(1);
    expect(res.body.missingCount).toBe(1);
    expect(res.body.missingIds).toEqual([Number(missingCount.lastInsertRowid)]);
    expect(res.body.missingBarcodes).toEqual(['B4-MISSING-999']);

    // Existing product updated; missing row stays pending cleanly
    expect(
      db.prepare("SELECT shopStock FROM products WHERE barcode = 'B4-EXIST-1'").get().shopStock
    ).toBe(12);
    expect(
      db
        .prepare('SELECT status FROM pending_mobile_counts WHERE id = ?')
        .get(missingCount.lastInsertRowid).status
    ).toBe('pending');

    // Empty pending request also includes zeroed missing fields cleanly
    const emptyRes = await request(app)
      .post('/api/mobile/counts/bulk-approve')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ids: [Number(existingCount.lastInsertRowid)] });
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.body.missingCount).toBe(0);
    expect(emptyRes.body.missingIds).toEqual([]);
    expect(emptyRes.body.missingBarcodes).toEqual([]);
  });

  it('[MONEY-04] toCents rounds >2 decimal strings half-away-from-zero and rejects malformed strings', () => {
    expect(toCents('100.059')).toBe(toCents(100.059));
    expect(toCents('100.059')).toBe(10006);
    expect(toCents('2.675')).toBe(268);
    expect(toCents('-2.675')).toBe(-268);
    expect(toCents('99.995')).toBe(10000);
    expect(toCents('.5')).toBe(50);
    expect(toCents('-0.004')).toBe(0);

    expect(() => toCents('')).toThrow('toCents: bad string');
    expect(() => toCents('.')).toThrow('toCents: bad string');
    expect(() => toCents('100abc')).toThrow('toCents: bad string');
    expect(() => toCents('1.2.3')).toThrow('toCents: bad string');
  });
});
