const request = require('supertest');
const { app, db } = require('../index');
const jwt = require('jsonwebtoken');

describe('Mobile Count Desktop Approval Workflow', () => {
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
    db.prepare(
      "DELETE FROM stock_ledger WHERE product_id IN (SELECT id FROM products WHERE barcode IN ('MOB-PROD-1', 'MOB-PROD-2'))"
    ).run();
    db.prepare("DELETE FROM products WHERE barcode IN ('MOB-PROD-1', 'MOB-PROD-2')").run();

    // Seed test product
    db.prepare(
      `
      INSERT INTO products (barcode, name, sellPrice, buyPrice, shopStock, warehouseStock)
      VALUES (?, ?, ?, ?, ?, ?)
    `
    ).run('MOB-PROD-1', 'Mobile Audited Milk', 150, 100, 10, 0);

    // Seed device
    db.prepare(
      `
      INSERT INTO mobile_devices (device_id, device_name, is_active, created_at)
      VALUES (?, ?, 1, ?)
    `
    ).run('dev-scanner-1', 'Handheld Terminal A', Math.floor(Date.now() / 1000));
  });

  function seedCount(eventId, deviceId, barcode, qty) {
    db.prepare(
      `
      INSERT INTO sync_events (event_id, device_id, entity_type, entity_id, action, payload, created_at, sync_status)
      VALUES (?, ?, 'inventory_count', ?, 'INSERT', ?, ?, 'processed')
    `
    ).run(
      eventId,
      deviceId,
      barcode,
      JSON.stringify({ counted: qty }),
      Math.floor(Date.now() / 1000)
    );

    return db
      .prepare(
        `
      INSERT INTO pending_mobile_counts (event_id, device_id, barcode, counted_quantity, status, created_at)
      VALUES (?, ?, ?, ?, 'pending', ?)
    `
      )
      .run(eventId, deviceId, barcode, qty, Math.floor(Date.now() / 1000));
  }

  test('GET /api/mobile/counts/pending returns list of pending blind counts', async () => {
    seedCount('evt-100', 'dev-scanner-1', 'MOB-PROD-1', 12);

    const res = await request(app)
      .get('/api/mobile/counts/pending')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.counts).toHaveLength(1);
    expect(res.body.counts[0].barcode).toBe('MOB-PROD-1');
    expect(res.body.counts[0].product_name).toBe('Mobile Audited Milk');
    expect(res.body.counts[0].current_stock).toBe(10);
    expect(res.body.counts[0].counted_quantity).toBe(12);
  });

  test('POST /api/mobile/counts/:id/approve adjusts shopStock and marks status approved', async () => {
    const insert = seedCount('evt-101', 'dev-scanner-1', 'MOB-PROD-1', 15);
    const countId = insert.lastInsertRowid;

    const res = await request(app)
      .post(`/api/mobile/counts/${countId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.approved).toBe(true);
    expect(res.body.newStock).toBe(15);

    // Verify product stock updated
    const product = db
      .prepare('SELECT shopStock FROM products WHERE barcode = ?')
      .get('MOB-PROD-1');
    expect(product.shopStock).toBe(15);

    // Verify count record status updated
    const count = db.prepare('SELECT status FROM pending_mobile_counts WHERE id = ?').get(countId);
    expect(count.status).toBe('approved');
  });

  test('POST /api/mobile/counts/:id/reject does not adjust stock and marks status rejected', async () => {
    const insert = seedCount('evt-102', 'dev-scanner-1', 'MOB-PROD-1', 25);
    const countId = insert.lastInsertRowid;

    const res = await request(app)
      .post(`/api/mobile/counts/${countId}/reject`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.rejected).toBe(true);

    // Verify product stock unchanged (still 10)
    const product = db
      .prepare('SELECT shopStock FROM products WHERE barcode = ?')
      .get('MOB-PROD-1');
    expect(product.shopStock).toBe(10);

    // Verify count record status rejected
    const count = db.prepare('SELECT status FROM pending_mobile_counts WHERE id = ?').get(countId);
    expect(count.status).toBe('rejected');
  });
});
