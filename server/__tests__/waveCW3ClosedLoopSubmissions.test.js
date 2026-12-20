import { describe, it, expect, beforeEach } from 'vitest';
import { createRequire } from 'module';
import request from 'supertest';

const require = createRequire(import.meta.url);
const { app, db } = require('../index');
const { syncProductExpiryBatchesMirror } = require('../services/fefoService');

describe('Wave CW-3 — Closed-Loop Mobile Submissions & FEFO Delta Visibility', () => {
  let tokenA = '';
  let tokenB = '';
  const deviceA = 'dev-cw3-alpha';
  const deviceB = 'dev-cw3-beta';

  beforeEach(async () => {
    const regA = await request(app)
      .post('/api/mobile/register')
      .set('x-test-role', 'admin')
      .send({ device_id: deviceA, device_name: 'هاتف CW3 ألفا' });
    tokenA = regA.body.token;

    const regB = await request(app)
      .post('/api/mobile/register')
      .set('x-test-role', 'admin')
      .send({ device_id: deviceB, device_name: 'هاتف CW3 بيتا' });
    tokenB = regB.body.token;

    db.prepare(
      `INSERT OR REPLACE INTO products (id, name, barcode, category, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock, status, updated_at)
       VALUES (99301, 'منتج اختبار CW3', '613000993010', 'عام', 100, 150, 10000, 15000, 15, 25, 'active', '2020-01-01 00:00:00')`
    ).run();
  });

  it('requires valid device auth and returns only the authenticated device submissions with live office status', async () => {
    // 1) Missing device credentials must be rejected (400 missing device_id, 401 invalid token)
    const missingDev = await request(app).get('/api/mobile/my-submissions');
    expect(missingDev.status).toBe(400);

    const badToken = await request(app)
      .get('/api/mobile/my-submissions')
      .set('x-device-id', deviceA)
      .set('x-device-token', 'wrong-token');
    expect(badToken.status).toBe(401);

    const nowSec = Math.floor(Date.now() / 1000);
    const seedSyncEvent = (eventId, devId, entityType) => {
      db.prepare(
        `INSERT OR IGNORE INTO sync_events (event_id, device_id, entity_type, entity_id, action, payload, created_at, sync_status, processed_at)
         VALUES (?, ?, ?, '99301', 'create', '{}', ?, 'processed', ?)`
      ).run(eventId, devId, entityType, nowSec, nowSec);
    };

    seedSyncEvent('ev-cw3-cnt-a', deviceA, 'inventory_count');
    seedSyncEvent('ev-cw3-cnt-b', deviceB, 'inventory_count');
    seedSyncEvent('ev-cw3-rec-1', deviceA, 'po_receipt');
    seedSyncEvent('ev-cw3-tr-1', deviceA, 'stock_transfer');
    seedSyncEvent('ev-cw3-edit-1', deviceA, 'product_edit');

    // Seed approved count & rejected receipt & approved transfer & OCR draft for deviceA
    db.prepare(
      `INSERT INTO pending_mobile_counts (event_id, device_id, barcode, counted_quantity, location, status, created_at, processed_at)
       VALUES ('ev-cw3-cnt-a', ?, '613000993010', 12, 'shop', 'approved', ?, ?)`
    ).run(deviceA, nowSec, nowSec);

    db.prepare(
      `INSERT INTO ghost_items (barcode, device_id, notes, status)
       VALUES ('613999000111', ?, 'صنف جديد CW3', 'resolved')`
    ).run(deviceA);

    db.prepare(
      `INSERT INTO pending_mobile_receipts (event_id, device_id, po_id, location, items_json, notes, status, created_at, processed_at, processed_by, resulting_document_id)
       VALUES ('ev-cw3-rec-1', ?, 'PO-CW3-1', 'warehouse', '[]', 'تم الاستلام كاملاً', 'approved', ?, ?, 'admin', 'DOC-9931')`
    ).run(deviceA, nowSec, nowSec);

    db.prepare(
      `INSERT INTO pending_mobile_transfers (event_id, device_id, product_id, barcode, from_location, to_location, requested_quantity, notes, status, created_at, processed_at, processed_by, resulting_ledger_ref)
       VALUES ('ev-cw3-tr-1', ?, 99301, '613000993010', 'warehouse', 'shop', 5, 'تم التحويل', 'approved', ?, ?, 'admin', 'LEDGER-9931')`
    ).run(deviceA, nowSec, nowSec);

    db.prepare(
      `INSERT INTO pending_mobile_product_edits (event_id, device_id, product_id, barcode, proposed_sell_price_cents, notes, status, created_at, processed_at, processed_by)
       VALUES ('ev-cw3-edit-1', ?, 99301, '613000993010', 16500, 'السعر مرفوض', 'rejected', ?, ?, 'admin')`
    ).run(deviceA, nowSec, nowSec);

    db.prepare(
      `INSERT INTO pending_ocr_drafts (device_id, supplier_name, product_count, payload_json, status, created_at, processed_at)
       VALUES (?, 'مورد الاختبار CW3', 3, '{"products":[]}', 'imported', ?, ?)`
    ).run(deviceA, nowSec, nowSec);

    // Seed an isolated submission for deviceB (must NOT leak to deviceA)
    db.prepare(
      `INSERT INTO pending_mobile_counts (event_id, device_id, barcode, counted_quantity, location, status, created_at)
       VALUES ('ev-cw3-cnt-b', ?, '613000993999', 99, 'warehouse', 'pending', ?)`
    ).run(deviceB, nowSec);

    const resA = await request(app)
      .get('/api/mobile/my-submissions?limit=20')
      .set('x-device-id', deviceA)
      .set('x-device-token', tokenA);

    expect(resA.status).toBe(200);
    expect(resA.body.success).toBe(true);
    expect(resA.body.deviceId).toBe(deviceA);
    expect(
      resA.body.counts.some(c => c.barcode === '613000993010' && c.status === 'approved')
    ).toBe(true);
    expect(resA.body.counts.some(c => c.barcode === '613000993999')).toBe(false);
    expect(
      resA.body.ghosts.some(g => g.barcode === '613999000111' && g.status === 'resolved')
    ).toBe(true);
    expect(
      resA.body.receipts.some(
        r =>
          r.event_id === 'ev-cw3-rec-1' &&
          r.status === 'approved' &&
          r.resulting_document_id === 'DOC-9931'
      )
    ).toBe(true);
    expect(
      resA.body.transfers.some(
        t =>
          t.event_id === 'ev-cw3-tr-1' &&
          t.status === 'approved' &&
          t.resulting_ledger_ref === 'LEDGER-9931'
      )
    ).toBe(true);
    expect(
      resA.body.productEdits.some(
        e => e.event_id === 'ev-cw3-edit-1' && e.status === 'rejected' && e.notes === 'السعر مرفوض'
      )
    ).toBe(true);
    expect(
      resA.body.ocrDrafts.some(
        o => o.supplier_name === 'مورد الاختبار CW3' && o.status === 'imported'
      )
    ).toBe(true);

    // Ensure deviceB cannot see deviceA's receipts
    const resB = await request(app)
      .get('/api/mobile/my-submissions')
      .set('x-device-id', deviceB)
      .set('x-device-token', tokenB);
    expect(resB.status).toBe(200);
    expect(resB.body.receipts.some(r => r.event_id === 'ev-cw3-rec-1')).toBe(false);
    expect(resB.body.counts.some(c => c.barcode === '613000993999')).toBe(true);
  });

  it('touches products.updated_at when FEFO batch mirror syncs so mobile delta catalog receives updates', () => {
    const before = db.prepare('SELECT updated_at FROM products WHERE id = 99301').get();
    expect(before.updated_at).toBe('2020-01-01 00:00:00');

    syncProductExpiryBatchesMirror(db, 99301);

    const after = db.prepare('SELECT updated_at FROM products WHERE id = 99301').get();
    expect(after.updated_at).not.toBe('2020-01-01 00:00:00');
  });
});
