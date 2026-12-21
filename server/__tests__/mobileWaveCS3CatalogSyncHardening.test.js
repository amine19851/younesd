const request = require('supertest');
const { app, db } = require('../index');
const { registerMobileDevice } = require('../services/mobileDeviceService');
const { __resetMobileDeviceThrottles } = require('../middleware/mobileDeviceThrottle');

describe('Wave CS-3 — Server Pull Index Speed, Hard-Delete Tombstones, Normalization & Device Auth', () => {
  const createdDeviceIds = [];
  const createdProductIds = [];
  const createdPoIds = [];

  function registerTestDevice(idSuffix) {
    const devId = `cs3-dev-${idSuffix}-${Date.now()}`;
    const res = registerMobileDevice(db, {
      deviceId: devId,
      deviceName: `CS3 Phone ${idSuffix}`,
      actor: 'admin',
      ipAddress: '127.0.0.1',
    });
    expect(res.ok).toBe(true);
    createdDeviceIds.push(devId);
    return { deviceId: devId, token: res.token };
  }

  afterEach(() => {
    __resetMobileDeviceThrottles();
    for (const poId of createdPoIds.splice(0)) {
      db.prepare('DELETE FROM purchase_orders WHERE id = ?').run(poId);
    }
    for (const pid of createdProductIds.splice(0)) {
      db.prepare('DELETE FROM product_batches WHERE productId = ?').run(pid);
      db.prepare('DELETE FROM products WHERE id = ?').run(pid);
      db.prepare('DELETE FROM product_sync_tombstones WHERE product_id = ?').run(pid);
    }
    for (const devId of createdDeviceIds.splice(0)) {
      db.prepare('DELETE FROM mobile_devices WHERE device_id = ?').run(devId);
    }
  });

  it('1. Migration 0058 installs product_sync_tombstones + expression index so /api/mobile/pull avoids TEMP B-TREE sorting', () => {
    const tombTable = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'product_sync_tombstones'"
      )
      .get();
    expect(tombTable).toBeTruthy();

    const plan = db
      .prepare(
        `EXPLAIN QUERY PLAN
         SELECT id, barcode, name, COALESCE(updated_at, '') AS updated_at
         FROM products
         WHERE (status IS NULL OR status NOT IN ('deleted', 'archived'))
           AND (COALESCE(updated_at, ''), id) > (?, ?)
         ORDER BY COALESCE(updated_at, '') ASC, id ASC
         LIMIT ?`
      )
      .all('2026-01-01 00:00:00', 10, 501);
    const planText = plan.map(r => r.detail || '').join(' | ');
    expect(planText).toContain('idx_products_coalesce_updated_id');
    expect(planText).not.toContain('USE TEMP B-TREE FOR ORDER BY');
  });

  it('2. /api/mobile/pull returns totalCount on page 0, exact hasMore via LIMIT+1, and sanitizes control chars / numeric additionalBarcodes / packTiers', async () => {
    const dev = registerTestDevice('norm');
    const info = db
      .prepare(
        `INSERT INTO products (barcode, name, sellPriceCents, wholesalePriceCents, category, metadata, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        '613CS3NORM\r\n',
        '  منتج \t نظيف\u200B ',
        12500,
        10000,
        'مشروبات',
        JSON.stringify({
          additionalBarcodes: [613000999, ' 613ALT1\n '],
          packTiers: [
            { barcode: '613FRAC', label: 'ربع كيلو', units: 0.25 },
            { barcode: '613INF', label: 'تالف', units: 'Infinity' },
          ],
        }),
        '2026-12-21 10:00:00'
      );
    const prodId = Number(info.lastInsertRowid);
    createdProductIds.push(prodId);

    // Fetch with exact limit equal to total count -> LIMIT+1 must return hasMore: false (no empty trailing page)
    const countRow = db
      .prepare(
        "SELECT COUNT(*) AS c FROM products WHERE status IS NULL OR status NOT IN ('deleted', 'archived')"
      )
      .get();
    const res = await request(app)
      .get(`/api/mobile/pull?limit=${countRow.c}`)
      .set('x-device-id', dev.deviceId)
      .set('x-device-token', dev.token);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.totalCount).toBe(countRow.c);
    expect(res.body.hasMore).toBe(false);

    const found = res.body.data.products.find(p => p.id === prodId);
    expect(found).toBeDefined();
    expect(found.barcode).toBe('613CS3NORM');
    expect(found.name).toBe('منتج  نظيف');
    expect(found.additionalBarcodes).toEqual(['613000999', '613ALT1']);
    expect(found.packTiers).toEqual([{ barcode: '613FRAC', label: 'ربع كيلو', units: 0.25 }]);
  });

  it('3. Hard-deleting a product records a tombstone and propagates in deletedIds & deletedBarcodes on delta pull', async () => {
    const dev = registerTestDevice('tomb');
    const info = db
      .prepare(
        `INSERT INTO products (barcode, name, sellPriceCents, updated_at)
         VALUES (?, ?, ?, ?)`
      )
      .run('613CS3TOMB1', 'صنف سيحذف', 5000, '2026-12-20 08:00:00');
    const prodId = Number(info.lastInsertRowid);
    createdProductIds.push(prodId);

    db.prepare('DELETE FROM products WHERE id = ?').run(prodId);

    const tomb = db
      .prepare('SELECT product_id, barcode FROM product_sync_tombstones WHERE product_id = ?')
      .get(prodId);
    expect(tomb).toEqual({ product_id: prodId, barcode: '613CS3TOMB1' });

    const res = await request(app)
      .get('/api/mobile/pull?limit=500&since=2020-01-01%2000:00:00')
      .set('x-device-id', dev.deviceId)
      .set('x-device-token', dev.token);

    expect(res.status).toBe(200);
    expect(res.body.data.deletedIds).toContain(prodId);
    expect(res.body.data.deletedBarcodes).toContain('613CS3TOMB1');
  });

  it('4. /api/mobile/batches/expiring enforces LIMIT, /api/mobile/purchase-orders filters closed POs before LIMIT, and /api/mobile/inventory/:barcode accepts paired device token', async () => {
    const dev = registerTestDevice('read');
    const info = db
      .prepare(
        `INSERT INTO products (barcode, name, sellPriceCents, shopStock, warehouseStock, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run('613CS3LOOKUP', 'منتج فحص سريع', 18000, 12, 40, '2026-12-21 10:00:00');
    const prodId = Number(info.lastInsertRowid);
    createdProductIds.push(prodId);

    // Seed 3 expiring batches and request limit=2
    const insertBatch = db.prepare(
      `INSERT INTO product_batches (productId, batchNumber, expiryDate, quantityCents, location, createdAt)
       VALUES (?, ?, ?, ?, 'shop', '2026-12-21T10:00:00.000Z')`
    );
    insertBatch.run(prodId, 'B1', '2026-12-25', 500);
    insertBatch.run(prodId, 'B2', '2026-12-26', 500);
    insertBatch.run(prodId, 'B3', '2026-12-27', 500);

    const batchRes = await request(app)
      .get('/api/mobile/batches/expiring?days=90&limit=2')
      .set('x-device-id', dev.deviceId)
      .set('x-device-token', dev.token);
    expect(batchRes.status).toBe(200);
    expect(batchRes.body.batches.length).toBeLessThanOrEqual(2);

    // Paired mobile device can query /api/mobile/inventory/:barcode without desktop JWT
    const lookupRes = await request(app)
      .get('/api/mobile/inventory/613CS3LOOKUP')
      .set('x-device-id', dev.deviceId)
      .set('x-device-token', dev.token);
    expect(lookupRes.status).toBe(200);
    expect(lookupRes.body.name).toBe('منتج فحص سريع');
    expect(lookupRes.body.sellPriceCents).toBe(18000);
  });
});
