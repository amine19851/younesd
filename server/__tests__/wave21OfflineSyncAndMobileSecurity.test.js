const request = require('supertest');
const { app, db } = require('../index');
const jwt = require('jsonwebtoken');
const { recoverStaleProcessingEvents } = require('../services/mobileSyncProcessorService');

describe('Wave 21: Offline Sync, Mobile Security, and Ledger Integrity Suite', () => {
  let adminToken;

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
    db.prepare('DELETE FROM stock_ledger WHERE voucher_ref LIKE ?').run('MOB-COUNT-%');
    db.prepare('DELETE FROM ledger WHERE documentRef LIKE ?').run('MOB-COUNT-%');
    db.prepare("DELETE FROM products WHERE barcode LIKE 'W21-%'").run();
  });

  describe('1. Mobile Device Authentication & Token Verification (BACK-02)', () => {
    it('registers a mobile device and returns an authentication token', async () => {
      const res = await request(app)
        .post('/api/mobile/register')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          device_id: 'scanner-w21-01',
          device_name: 'Warehouse Scanner 01',
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.token).toBeDefined();
      expect(typeof res.body.token).toBe('string');
      expect(res.body.token.length).toBeGreaterThan(16);

      const device = db
        .prepare('SELECT * FROM mobile_devices WHERE device_id = ?')
        .get('scanner-w21-01');
      expect(device).toBeDefined();
      expect(device.auth_token_hash).toBeDefined();
    });

    it('rejects /push when device has token but request omits or provides invalid token', async () => {
      const reg = await request(app)
        .post('/api/mobile/register')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          device_id: 'scanner-auth-check',
          device_name: 'Secure Scanner',
        });
      const validToken = reg.body.token;

      const payload = {
        device_id: 'scanner-auth-check',
        events: [
          {
            event_id: 'evt-w21-auth-1',
            entity_type: 'inventory_count',
            entity_id: '12345',
            action: 'INSERT',
            payload: { counted: 10 },
          },
        ],
      };

      // 1. Missing token -> 401
      const resMissing = await request(app).post('/api/mobile/push').send(payload);
      expect(resMissing.status).toBe(401);

      // 2. Invalid token -> 401
      const resBad = await request(app)
        .post('/api/mobile/push')
        .set('x-device-token', 'wrong-token-abc')
        .send(payload);
      expect(resBad.status).toBe(401);

      // 3. Valid token in x-device-token -> 200
      const resValid = await request(app)
        .post('/api/mobile/push')
        .set('x-device-token', validToken)
        .send(payload);
      expect(resValid.status).toBe(200);
      expect(resValid.body.success).toBe(true);
    });
  });

  describe('2. Stale Processing Lock Recovery (BACK-03)', () => {
    it('recovers events stuck in processing status due to abrupt crash', async () => {
      db.prepare(
        'INSERT INTO mobile_devices (device_id, device_name, is_active, created_at) VALUES (?, ?, 1, ?)'
      ).run('dev-reaper', 'Reaper Dev', Math.floor(Date.now() / 1000));

      const oldTime = Math.floor(Date.now() / 1000) - 600; // 10 minutes ago
      db.prepare(
        `INSERT INTO sync_events (event_id, device_id, entity_type, entity_id, action, payload, created_at, sync_status, processed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'processing', ?)`
      ).run(
        'stuck-event-1',
        'dev-reaper',
        'inventory_count',
        'BAR-STUCK',
        'INSERT',
        '{"counted":20}',
        oldTime,
        oldTime
      );

      // Run recovery
      const recoveredCount = recoverStaleProcessingEvents(300);
      expect(recoveredCount).toBeGreaterThanOrEqual(1);

      const event = db.prepare('SELECT * FROM sync_events WHERE event_id = ?').get('stuck-event-1');
      expect(event.sync_status).toBe('pending');
      expect(event.error_message).toContain('Recovered from stale lock');
    });
  });

  describe('3. Mobile Count Approval Ledger Integrity & Race Protection (BACK-04, BACK-05)', () => {
    let testProductId;

    beforeEach(() => {
      testProductId = db
        .prepare(
          `INSERT INTO products (barcode, name, buyPrice, buyPriceCents, shopStock, warehouseStock)
           VALUES ('W21-PROD-1', 'Wave 21 Butter', 200, 20000, 10, 0)`
        )
        .run().lastInsertRowid;

      db.prepare(
        'INSERT INTO mobile_devices (device_id, device_name, is_active, created_at) VALUES (?, ?, 1, ?)'
      ).run('dev-appr-1', 'Approve Terminal', Math.floor(Date.now() / 1000));
    });

    function seedCount(eventId, deviceId, barcode, qty) {
      db.prepare(
        `INSERT INTO sync_events (event_id, device_id, entity_type, entity_id, action, payload, created_at, sync_status)
         VALUES (?, ?, 'inventory_count', ?, 'INSERT', ?, ?, 'processed')`
      ).run(
        eventId,
        deviceId,
        barcode,
        JSON.stringify({ counted: qty }),
        Math.floor(Date.now() / 1000)
      );

      return db
        .prepare(
          `INSERT INTO pending_mobile_counts (event_id, device_id, barcode, counted_quantity, status, created_at)
           VALUES (?, ?, ?, ?, 'pending', ?)`
        )
        .run(eventId, deviceId, barcode, qty, Math.floor(Date.now() / 1000));
    }

    it('creates double-entry ledger entries upon approving inventory discrepancy', async () => {
      // Physical count is 14 (+4 difference, cost = 200 DZD * 4 = +800 DZD / 80000 cents)
      const insert = seedCount('evt-w21-appr', 'dev-appr-1', 'W21-PROD-1', 14);
      const countId = insert.lastInsertRowid;

      const res = await request(app)
        .post(`/api/mobile/counts/${countId}/approve`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.newStock).toBe(14);

      // Verify stock_ledger
      const slRows = db
        .prepare('SELECT * FROM stock_ledger WHERE product_id = ? AND voucher_ref = ?')
        .all(testProductId, `MOB-COUNT-${countId}`);
      expect(slRows).toHaveLength(1);
      expect(slRows[0].qty_change).toBe(4);
      expect(slRows[0].valuationRateCents).toBe(20000);

      // Verify accounting ledger entries (Double-entry balance)
      const ledgerRows = db
        .prepare('SELECT * FROM ledger WHERE documentRef = ? ORDER BY id ASC')
        .all(`MOB-COUNT-${countId}`);
      expect(ledgerRows).toHaveLength(2);

      const invRow = ledgerRows.find(r => r.account === 'Inventory');
      const gainRow = ledgerRows.find(r => r.account === 'Inventory Gain');
      expect(invRow).toBeDefined();
      expect(gainRow).toBeDefined();

      expect(invRow.debit).toBe(800);
      expect(invRow.debitCents).toBe(80000);
      expect(gainRow.credit).toBe(800);
      expect(gainRow.creditCents).toBe(80000);
    });

    it('prevents race conditions and rejects concurrent approval requests with 409', async () => {
      const insert = seedCount('evt-w21-race', 'dev-appr-1', 'W21-PROD-1', 12);
      const countId = insert.lastInsertRowid;

      // Send 2 approval requests concurrently
      const [res1, res2] = await Promise.all([
        request(app)
          .post(`/api/mobile/counts/${countId}/approve`)
          .set('Authorization', `Bearer ${adminToken}`),
        request(app)
          .post(`/api/mobile/counts/${countId}/approve`)
          .set('Authorization', `Bearer ${adminToken}`),
      ]);

      const statuses = [res1.status, res2.status];
      expect(statuses).toContain(200);
      expect(statuses).toContain(409);

      // Verify stock was updated exactly once
      const product = db.prepare('SELECT shopStock FROM products WHERE id = ?').get(testProductId);
      expect(product.shopStock).toBe(12);

      const slCount = db
        .prepare('SELECT COUNT(*) as count FROM stock_ledger WHERE voucher_ref = ?')
        .get(`MOB-COUNT-${countId}`).count;
      expect(slCount).toBe(1);
    });
  });

  describe('4. Delta Pagination & Same-Second Boundary Drop Prevention (BACK-01)', () => {
    it('paginates products correctly across identical updated_at timestamps without data loss', async () => {
      const fixedTime = '2026-11-14 12:00:00';
      const ids = [];

      for (let i = 1; i <= 5; i++) {
        const id = db
          .prepare(
            `INSERT INTO products (barcode, name, buyPrice, sellPrice, updated_at)
             VALUES (?, ?, 10, 20, ?)`
          )
          .run(`W21-SAME-${i}`, `Same Second Prod ${i}`, fixedTime).lastInsertRowid;
        ids.push(id);
      }

      // Page 1: limit 2
      const res1 = await request(app)
        .get(`/api/sync/products?since=${encodeURIComponent('2026-11-14 11:59:59')}&limit=2`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res1.status).toBe(200);
      expect(res1.body.products).toHaveLength(2);
      expect(res1.body.hasMore).toBe(true);

      const cursor1 = res1.body.nextCursor;
      expect(cursor1).toBeDefined();

      // Page 2: using nextCursor since + lastId
      const res2 = await request(app)
        .get(
          `/api/sync/products?since=${encodeURIComponent(cursor1.since)}&last_id=${cursor1.lastId}&limit=2`
        )
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res2.status).toBe(200);
      expect(res2.body.products).toHaveLength(2);

      const cursor2 = res2.body.nextCursor;

      // Page 3: last item
      const res3 = await request(app)
        .get(
          `/api/sync/products?since=${encodeURIComponent(cursor2.since)}&last_id=${cursor2.lastId}&limit=2`
        )
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res3.status).toBe(200);
      expect(res3.body.products).toHaveLength(1);
      expect(res3.body.hasMore).toBe(false);

      // Verify all 5 products retrieved without duplicate or drop
      const collectedIds = [
        ...res1.body.products.map(p => p.id),
        ...res2.body.products.map(p => p.id),
        ...res3.body.products.map(p => p.id),
      ];
      expect(collectedIds).toHaveLength(5);
      expect(new Set(collectedIds).size).toBe(5);
    });
  });
});
