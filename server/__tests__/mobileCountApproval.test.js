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
      "DELETE FROM document_items WHERE product_id IN (SELECT id FROM products WHERE barcode IN ('MOB-PROD-1', 'MOB-PROD-2'))"
    ).run();
    db.prepare(
      "DELETE FROM product_daily_sales WHERE productId IN (SELECT id FROM products WHERE barcode IN ('MOB-PROD-1', 'MOB-PROD-2'))"
    ).run();
    db.prepare(
      "DELETE FROM inventory_adjustments WHERE productId IN (SELECT id FROM products WHERE barcode IN ('MOB-PROD-1', 'MOB-PROD-2'))"
    ).run();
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

  test('[F-02] rejects approve with 409 STALE_MOBILE_COUNT when a POS sale occurred after count was recorded', async () => {
    // Ensure product has integer cents pricing for checkout validation
    db.prepare(
      'UPDATE products SET buyPriceCents = 10000, sellPriceCents = 15000 WHERE barcode = ?'
    ).run('MOB-PROD-1');
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('enforceOpenShift', 'false')"
    ).run();

    const prod = db
      .prepare('SELECT id, shopStock FROM products WHERE barcode = ?')
      .get('MOB-PROD-1');
    expect(prod.shopStock).toBe(10);

    // 1. Mobile records blind count of 10 (before intervening sale)
    const insert = seedCount('evt-stale-1', 'dev-scanner-1', 'MOB-PROD-1', 10);
    const countId = insert.lastInsertRowid;

    // 2. POS checkout sells 2 units -> shopStock becomes 8 + inserts stock_ledger row
    const checkoutRes = await request(app)
      .post('/api/checkout')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        cart: [{ id: prod.id, qty: 2 }],
        paymentMethod: 'cash',
        amountPaid: 300,
        idempotencyKey: `mob-stale-sale-${Date.now()}`,
      });
    expect(checkoutRes.status).toBe(200);

    const stockAfterSale = db
      .prepare('SELECT shopStock FROM products WHERE id = ?')
      .get(prod.id).shopStock;
    expect(stockAfterSale).toBe(8);

    // 3. Approving the older count MUST return 409 STALE_MOBILE_COUNT and preserve the sale (8 in stock)
    const staleApproveRes = await request(app)
      .post(`/api/mobile/counts/${countId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(staleApproveRes.status).toBe(409);
    expect(staleApproveRes.body.code).toBe('STALE_MOBILE_COUNT');

    const stockAfterRejectedApprove = db
      .prepare('SELECT shopStock FROM products WHERE id = ?')
      .get(prod.id).shopStock;
    expect(stockAfterRejectedApprove).toBe(8);

    const countRowAfter = db
      .prepare('SELECT status FROM pending_mobile_counts WHERE id = ?')
      .get(countId);
    expect(countRowAfter.status).toBe('pending');

    // 4. Explicit force=true overrides after manager verification
    const forceRes = await request(app)
      .post(`/api/mobile/counts/${countId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ force: true });
    expect(forceRes.status).toBe(200);
    expect(forceRes.body.approved).toBe(true);
    expect(db.prepare('SELECT shopStock FROM products WHERE id = ?').get(prod.id).shopStock).toBe(
      10
    );
  });

  test('[F-02] detects offline scan timestamp gap when sale happened between mobile scan time and push', async () => {
    const prod = db.prepare('SELECT id FROM products WHERE barcode = ?').get('MOB-PROD-1');
    db.prepare(
      `INSERT INTO stock_ledger (product_id, location, qty_change, valuation_rate, valuationRateCents, posting_date, voucher_type, voucher_ref, created_by)
       VALUES (?, 'shop', -1, 100, 10000, datetime('now', 'localtime'), 'Sales Invoice', 'DOC-OFFLINE-GAP', 'cashier')`
    ).run(prod.id);

    // Count happened 10 minutes earlier offline, pushed AFTER the sale
    const oldScanTs = Math.floor(Date.now() / 1000) - 600;
    const eventId = 'evt-offline-gap-1';
    db.prepare(
      `INSERT INTO sync_events (event_id, device_id, entity_type, entity_id, action, payload, created_at, sync_status)
       VALUES (?, 'dev-scanner-1', 'inventory_count', 'MOB-PROD-1', 'INSERT', ?, ?, 'processed')`
    ).run(eventId, JSON.stringify({ counted: 10 }), oldScanTs);

    const inserted = db
      .prepare(
        `INSERT INTO pending_mobile_counts (event_id, device_id, barcode, counted_quantity, status, created_at)
         VALUES (?, 'dev-scanner-1', 'MOB-PROD-1', 10, 'pending', ?)`
      )
      .run(eventId, oldScanTs);

    const res = await request(app)
      .post(`/api/mobile/counts/${inserted.lastInsertRowid}/approve`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('STALE_MOBILE_COUNT');
  });

  test('[F-09] approve rolls back completely if inventory_adjustments insert fails instead of swallowing error', async () => {
    const insert = seedCount('evt-f09-adj-fail', 'dev-scanner-1', 'MOB-PROD-1', 14);
    const countId = insert.lastInsertRowid;

    db.exec(`
      CREATE TRIGGER trg_test_abort_inv_adj
      BEFORE INSERT ON inventory_adjustments
      BEGIN
        SELECT RAISE(ABORT, 'SIMULATED_ADJ_INSERT_FAILURE');
      END;
    `);
    try {
      const res = await request(app)
        .post(`/api/mobile/counts/${countId}/approve`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(500);

      // Stock and count status must remain untouched by atomic rollback
      const prodAfter = db
        .prepare('SELECT shopStock FROM products WHERE barcode = ?')
        .get('MOB-PROD-1');
      expect(prodAfter.shopStock).toBe(10);
      const countAfter = db
        .prepare('SELECT status FROM pending_mobile_counts WHERE id = ?')
        .get(countId);
      expect(countAfter.status).toBe('pending');
    } finally {
      db.exec('DROP TRIGGER IF EXISTS trg_test_abort_inv_adj');
    }
  });

  test('[Phase 4] POST /api/mobile/counts/bulk-approve atomically approves multiple counts and updates product status', async () => {
    // Seed second test product
    db.prepare(
      `INSERT OR IGNORE INTO products (barcode, name, category, shopStock, warehouseStock, minStock, buyPrice, sellPrice, status)
       VALUES ('MOB-PROD-2', 'Mobile Audited Bread', 'Bakery', 5, 0, 10, 50, 80, 'low')`
    ).run();

    const insert1 = seedCount('evt-bulk-1', 'dev-scanner-1', 'MOB-PROD-1', 20);
    const insert2 = seedCount('evt-bulk-2', 'dev-scanner-1', 'MOB-PROD-2', 0);

    const res = await request(app)
      .post('/api/mobile/counts/bulk-approve')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ids: [insert1.lastInsertRowid, insert2.lastInsertRowid] });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.approvedCount).toBe(2);
    expect(res.body.approvedProducts).toHaveLength(2);

    // Verify prod 1 updated: shopStock 20, minStock 5 -> status 'good' and updated_at bumped for sync
    const prod1 = db
      .prepare('SELECT shopStock, status, updated_at FROM products WHERE barcode = ?')
      .get('MOB-PROD-1');
    expect(prod1.shopStock).toBe(20);
    expect(prod1.status).toBe('good');
    expect(prod1.updated_at).toBeTruthy();

    // Verify prod 2 updated: shopStock 0 -> status 'out'
    const prod2 = db
      .prepare('SELECT shopStock, status, updated_at FROM products WHERE barcode = ?')
      .get('MOB-PROD-2');
    expect(prod2.shopStock).toBe(0);
    expect(prod2.status).toBe('out');
    expect(prod2.updated_at).toBeTruthy();

    // Verify count records are approved
    const c1 = db
      .prepare('SELECT status FROM pending_mobile_counts WHERE id = ?')
      .get(insert1.lastInsertRowid);
    const c2 = db
      .prepare('SELECT status FROM pending_mobile_counts WHERE id = ?')
      .get(insert2.lastInsertRowid);
    expect(c1.status).toBe('approved');
    expect(c2.status).toBe('approved');
  });
});
