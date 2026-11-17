const request = require('supertest');
const { app, db } = require('../index');
const { processSyncEvent } = require('../services/mobileSyncProcessorService');

describe('Stage 4 Audit Fixes: Sync Engine, Offline ID Reconciliation & Mobile Companion', () => {
  beforeEach(() => {
    db.prepare('DELETE FROM pending_mobile_counts').run();
    db.prepare('DELETE FROM sync_events').run();
    db.prepare('DELETE FROM mobile_devices').run();
  });

  describe('1. Customer Offline ID Mapping (TMP-CUST-... -> server ID)', () => {
    it('returns idMap when POST /api/customers receives a TMP-CUST- temporary ID', async () => {
      const tmpId = 'TMP-CUST-998877';
      const res = await request(app).post('/api/customers').set('x-test-role', 'manager').send({
        id: tmpId,
        name: 'زبون مضاف دون اتصال',
        phone: '0550112299',
        debt: 0,
        creditLimit: 20000,
        idempotencyKey: 'idem-stage4-cust-tmp-1',
      });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.idMap).toBeDefined();
      expect(res.body.idMap[tmpId]).toBe(res.body.customer.id);
    });
  });

  describe('2. Mobile Blind Count Immediate Flush, Idempotent Re-processing & Inventory Adjustments Recording', () => {
    it('flushes pending sync_events on GET /api/mobile/counts/pending, handles duplicate processing idempotently, and records inventory_adjustments on approve', async () => {
      // Register device
      const regRes = await request(app)
        .post('/api/mobile/register')
        .set('x-test-role', 'admin')
        .send({
          device_id: 'DEV-STAGE4-1',
          device_name: 'جهاز جرد المستودع',
        });
      expect(regRes.status).toBe(200);
      const token = regRes.body.token;

      // Create product with barcode and additionalBarcodes in metadata
      const prodRes = await request(app)
        .post('/api/products')
        .set('x-test-role', 'admin')
        .send({
          name: 'شامبو 400 مل',
          barcode: '6130008881112',
          category: 'مواد تنظيف',
          buyPrice: 250,
          sellPrice: 350,
          shopStock: 10,
          warehouseStock: 5,
          metadata: { additionalBarcodes: ['6130008881119'] },
        });
      expect(prodRes.status).toBe(200);
      const productId = prodRes.body.product.id;

      // Push blind count event
      const pushRes = await request(app)
        .post('/api/mobile/push')
        .set('x-device-token', token)
        .send({
          device_id: 'DEV-STAGE4-1',
          events: [
            {
              event_id: 'EVT-STAGE4-COUNT-1',
              entity_type: 'inventory_count',
              entity_id: '6130008881112',
              action: 'INSERT',
              payload: { counted: 14 },
            },
          ],
        });
      expect(pushRes.status).toBe(200);

      // Calling GET /api/mobile/counts/pending immediately flushes pending sync_events
      const pendingRes = await request(app)
        .get('/api/mobile/counts/pending')
        .set('x-test-role', 'manager');
      expect(pendingRes.status).toBe(200);
      expect(pendingRes.body.counts.length).toBe(1);
      const countRow = pendingRes.body.counts[0];
      expect(countRow.barcode).toBe('6130008881112');
      expect(countRow.counted_quantity).toBe(14);

      // Re-processing the same event (e.g. after stale lock recovery) does NOT fail on unique constraint
      const rawEvent = db
        .prepare('SELECT * FROM sync_events WHERE event_id = ?')
        .get('EVT-STAGE4-COUNT-1');
      processSyncEvent(rawEvent);
      const refreshedEvent = db
        .prepare('SELECT * FROM sync_events WHERE event_id = ?')
        .get('EVT-STAGE4-COUNT-1');
      expect(refreshedEvent.sync_status).toBe('processed');

      // Approve the mobile count -> must update stock AND insert into inventory_adjustments
      const approveRes = await request(app)
        .post(`/api/mobile/counts/${countRow.id}/approve`)
        .set('x-test-role', 'manager');
      expect(approveRes.status).toBe(200);
      expect(approveRes.body.approved).toBe(true);
      expect(approveRes.body.newStock).toBe(14);

      const adjRow = db
        .prepare('SELECT * FROM inventory_adjustments WHERE idempotencyKey = ?')
        .get(`MOB-COUNT-${countRow.id}`);
      expect(adjRow).toBeDefined();
      expect(adjRow.productId).toBe(productId);
      expect(adjRow.diffShop).toBe(4);
      expect(adjRow.valueDiff).toBe(1000); // 4 * 250 DA
    });

    it('excludes soft-deleted products from GET /api/mobile/pull', async () => {
      const prodRes = await request(app).post('/api/products').set('x-test-role', 'admin').send({
        name: 'منتج محذوف للاختبار',
        barcode: '6130000009998',
        category: 'عام',
        buyPrice: 100,
        sellPrice: 150,
        shopStock: 0,
      });
      const deletedId = prodRes.body.product.id;
      db.prepare("UPDATE products SET status = 'deleted' WHERE id = ?").run(deletedId);

      const pullRes = await request(app).get('/api/mobile/pull').set('x-test-role', 'admin');
      expect(pullRes.status).toBe(200);
      const found = pullRes.body.data.products.find(p => p.barcode === '6130000009998');
      expect(found).toBeUndefined();
    });
  });

  describe('3. Phone Barcode Lookup (additionalBarcodes + Safe JSON) & AI Guard', () => {
    it('resolves product by additionalBarcodes and handles corrupted JSON fields gracefully', async () => {
      const info = db
        .prepare(
          `INSERT INTO products (name, barcode, category, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, expiryBatches, salesHistory, metadata)
           VALUES ('عصير تفاح 1 لتر', '6130005551110', 'مشروبات', 90, 9000, 120, 12000, 15, 'INVALID_JSON', 'INVALID_JSON', ?)`
        )
        .run(JSON.stringify({ additionalBarcodes: ['6130005551119'] }));

      const scanRes = await request(app)
        .post('/api/phone/barcode')
        .set('x-test-role', 'cashier')
        .send({ barcode: '6130005551119' });

      expect(scanRes.status).toBe(200);
      expect(scanRes.body.success).toBe(true);
      expect(scanRes.body.product.id).toBe(info.lastInsertRowid);
      expect(Array.isArray(scanRes.body.product.expiryBatches)).toBe(true);
      expect(Array.isArray(scanRes.body.product.salesHistory)).toBe(true);
    });
  });

  describe('4. Mobile Sync Health & Live Barcode Scan Device Auth', () => {
    it('supports /api/mobile/sync/health and enforces device token on /api/mobile/live-scan', async () => {
      const healthRes = await request(app).get('/api/mobile/sync/health');
      expect(healthRes.status).toBe(200);
      expect(healthRes.body.success).toBe(true);

      const regRes = await request(app)
        .post('/api/mobile/register')
        .set('x-test-role', 'admin')
        .send({ device_id: 'DEV-LIVE-1', device_name: 'جهاز الكاشير' });
      expect(regRes.status).toBe(200);
      const devToken = regRes.body.token;

      const info = db
        .prepare(
          `INSERT INTO products (name, barcode, category, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, metadata)
           VALUES ('ماء معدني 1.5ل', '6130009990001', 'مشروبات', 25, 2500, 40, 4000, 30, ?)`
        )
        .run(JSON.stringify({ additionalBarcodes: ['6130009990009'] }));

      // Missing fields -> 400
      const badReq = await request(app).post('/api/mobile/live-scan').send({});
      expect(badReq.status).toBe(400);

      // Unknown device -> 403
      const unknownDev = await request(app)
        .post('/api/mobile/live-scan')
        .send({ device_id: 'NO-SUCH-DEV', barcode: '6130009990001' });
      expect(unknownDev.status).toBe(403);

      // Invalid token -> 401
      const wrongTok = await request(app)
        .post('/api/mobile/live-scan')
        .set('x-device-token', 'wrong-token')
        .send({ device_id: 'DEV-LIVE-1', barcode: '6130009990001' });
      expect(wrongTok.status).toBe(401);

      // Valid device + secondary barcode -> 200 found
      const okRes = await request(app)
        .post('/api/mobile/live-scan')
        .set('x-device-token', devToken)
        .send({ device_id: 'DEV-LIVE-1', barcode: '6130009990009' });
      expect(okRes.status).toBe(200);
      expect(okRes.body.success).toBe(true);
      expect(okRes.body.product.id).toBe(info.lastInsertRowid);

      // Unknown product -> 200 notFound
      const missRes = await request(app)
        .post('/api/mobile/live-scan')
        .set('Authorization', `Bearer ${devToken}`)
        .send({ device_id: 'DEV-LIVE-1', barcode: '0000000000000' });
      expect(missRes.status).toBe(200);
      expect(missRes.body.success).toBe(false);
      expect(missRes.body.notFound).toBe(true);
    });
  });
});
