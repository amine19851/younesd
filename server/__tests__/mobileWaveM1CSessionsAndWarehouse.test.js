const request = require('supertest');
const crypto = require('crypto');
const { app, db } = require('../index');
const { verifyChain } = require('../services/auditLog.service');

describe('Mobile Wave M1-C: Scale/Pack Offline Resolution, Sessions, Warehouse Approval, Ghost Items & Failed Events', () => {
  const createdDeviceIds = [];
  const createdBarcodes = [];
  const createdProductIds = [];
  const createdSessionIds = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const devId of createdDeviceIds.splice(0)) {
      db.prepare('DELETE FROM pending_mobile_counts WHERE device_id = ?').run(devId);
      db.prepare('DELETE FROM sync_events WHERE device_id = ?').run(devId);
      db.prepare('DELETE FROM ghost_items WHERE device_id = ?').run(devId);
      db.prepare('DELETE FROM mobile_audit_sessions WHERE device_id = ?').run(devId);
      db.prepare('DELETE FROM mobile_devices WHERE device_id = ?').run(devId);
    }
    for (const sId of createdSessionIds.splice(0)) {
      db.prepare('DELETE FROM mobile_audit_sessions WHERE id = ?').run(sId);
    }
    for (const pid of createdProductIds.splice(0)) {
      db.prepare('DELETE FROM stock_ledger WHERE product_id = ?').run(pid);
      db.prepare('DELETE FROM inventory_adjustments WHERE productId = ?').run(pid);
      db.prepare('DELETE FROM products WHERE id = ?').run(pid);
    }
    for (const bc of createdBarcodes.splice(0)) {
      const prod = db.prepare('SELECT id FROM products WHERE barcode = ?').get(bc);
      if (prod) {
        db.prepare('DELETE FROM stock_ledger WHERE product_id = ?').run(prod.id);
        db.prepare('DELETE FROM inventory_adjustments WHERE productId = ?').run(prod.id);
        db.prepare('DELETE FROM products WHERE id = ?').run(prod.id);
      }
    }
    db.prepare("DELETE FROM settings WHERE key = 'mobileAllowExpectedStock'").run();
  });

  async function registerDev(devId, name = 'هاتف M1-C') {
    createdDeviceIds.push(devId);
    const res = await request(app)
      .post('/api/mobile/register')
      .set('x-test-role', 'admin')
      .send({ device_id: devId, device_name: name });
    expect(res.status).toBe(200);
    return res.body.token;
  }

  it('1. Resolves scale weight and wholesale pack barcodes server-side when unitResolved=false without double-multiplying when unitResolved=true', async () => {
    const devId = 'm1c-scale-pack-dev';
    const token = await registerDev(devId);

    const scalePlu = '00088';
    const packBc = '613M1CPACK01';
    const basePackBc = '613M1CBASE01';
    createdBarcodes.push(scalePlu, basePackBc);

    db.prepare(
      `INSERT INTO products (name, barcode, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock, unitType)
       VALUES ('جبن وزن', ?, 800, 80000, 1200, 120000, 10, 5, 'weight')`
    ).run(scalePlu);

    db.prepare(
      `INSERT INTO products (name, barcode, wholesaleBarcode, unitsPerPack, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock)
       VALUES ('حليب كرتون', ?, ?, 12, 100, 10000, 130, 13000, 24, 48)`
    ).run(basePackBc, packBc);

    // 21 + 00088 + 02500 -> 2.500 kg weight scale barcode, scanned offline with raw counted=1, unitResolved=false
    // packBc -> 2 cartons * 12 = 24 units, unitResolved=false
    // unitResolved=true with basePackBc -> stays 7 (no double multiply!)
    const pushRes = await request(app)
      .post('/api/mobile/push')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({
        device_id: devId,
        events: [
          {
            event_id: `ev-scale-${crypto.randomUUID()}`,
            entity_type: 'inventory_count',
            entity_id: '2100088025000',
            action: 'INSERT',
            payload: { counted: 1, unitResolved: false },
          },
          {
            event_id: `ev-pack-${crypto.randomUUID()}`,
            entity_type: 'inventory_count',
            entity_id: packBc,
            action: 'INSERT',
            payload: { counted: 2, unitResolved: false },
          },
          {
            event_id: `ev-resolved-${crypto.randomUUID()}`,
            entity_type: 'inventory_count',
            entity_id: basePackBc,
            action: 'INSERT',
            payload: { counted: 7, rawBarcode: packBc, unitResolved: true },
          },
        ],
      });
    expect(pushRes.status).toBe(200);

    const pendingRes = await request(app)
      .get('/api/mobile/counts/pending')
      .set('x-test-role', 'manager');
    expect(pendingRes.status).toBe(200);

    const scaleRow = pendingRes.body.counts.find(
      c => c.device_id === devId && c.barcode === scalePlu
    );
    expect(scaleRow).toBeTruthy();
    expect(scaleRow.counted_quantity).toBeCloseTo(2.5, 3);

    const packRow = pendingRes.body.counts.find(
      c => c.device_id === devId && c.raw_barcode === packBc && c.counted_quantity === 24
    );
    expect(packRow).toBeTruthy();

    const preResolvedRow = pendingRes.body.counts.find(
      c => c.device_id === devId && c.barcode === basePackBc && c.counted_quantity === 7
    );
    expect(preResolvedRow).toBeTruthy();
  });

  it('2. Flushes >50 pending sync_events, upserts repeated (session_id, barcode), and updates warehouseStock + real sessionId on approve & bulk-approve', async () => {
    const devId = 'm1c-warehouse-dev';
    const token = await registerDev(devId, 'ماسح المستودع');

    const whBc1 = '613M1CWH001';
    const whBc2 = '613M1CWH002';
    const shopBc = '613M1CSH001';
    createdBarcodes.push(whBc1, whBc2, shopBc);

    const whProd1 = Number(
      db
        .prepare(
          `INSERT INTO products (name, barcode, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock)
           VALUES ('سكر مستودع 1', ?, 90, 9000, 120, 12000, 5, 10)`
        )
        .run(whBc1).lastInsertRowid
    );
    const whProd2 = Number(
      db
        .prepare(
          `INSERT INTO products (name, barcode, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock)
           VALUES ('أرز مستودع 2', ?, 150, 15000, 200, 20000, 3, 20)`
        )
        .run(whBc2).lastInsertRowid
    );
    const shopProd = Number(
      db
        .prepare(
          `INSERT INTO products (name, barcode, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock)
           VALUES ('زيت محل', ?, 500, 50000, 650, 65000, 8, 40)`
        )
        .run(shopBc).lastInsertRowid
    );

    const sessWhId = 'MOBSESS-WH-99';
    const sessShopId = 'MOBSESS-SH-99';
    createdSessionIds.push(sessWhId, sessShopId);

    // Push 65 events in one call (> old hardcoded limit of 50!) including two updates for same (sessWhId, whBc1)
    const events = [
      {
        event_id: 'ev-sess-wh-open',
        entity_type: 'audit_session',
        entity_id: sessWhId,
        action: 'OPEN',
        payload: {
          name: 'جرد المستودع أ',
          zone: 'الممر A',
          location: 'warehouse',
          countMode: 'blind',
        },
      },
      {
        event_id: 'ev-wh1-initial',
        entity_type: 'inventory_count',
        entity_id: whBc1,
        action: 'INSERT',
        payload: { counted: 12, sessionId: sessWhId, location: 'warehouse' },
      },
      {
        event_id: 'ev-wh1-updated',
        entity_type: 'inventory_count',
        entity_id: whBc1,
        action: 'UPDATE',
        payload: { counted: 18, sessionId: sessWhId, location: 'warehouse' },
      },
      {
        event_id: 'ev-wh2',
        entity_type: 'inventory_count',
        entity_id: whBc2,
        action: 'INSERT',
        payload: { counted: 25, sessionId: sessWhId, location: 'warehouse' },
      },
      {
        event_id: 'ev-shop1',
        entity_type: 'inventory_count',
        entity_id: shopBc,
        action: 'INSERT',
        payload: { counted: 11, sessionId: sessShopId, location: 'shop' },
      },
    ];
    for (let i = 0; i < 60; i++) {
      events.push({
        event_id: `ev-flood-${i}-${crypto.randomUUID()}`,
        entity_type: 'inventory_count',
        entity_id: `613FLOOD${String(i).padStart(4, '0')}`,
        action: 'INSERT',
        payload: { counted: 1, sessionId: sessWhId, location: 'warehouse' },
      });
    }

    await request(app)
      .post('/api/mobile/push')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({ device_id: devId, events })
      .expect(200);

    const pendingRes = await request(app)
      .get('/api/mobile/counts/pending')
      .set('x-test-role', 'manager')
      .expect(200);

    // All 65 events flushed cleanly; repeated (sessWhId, whBc1) collapsed to ONE row with counted=18
    const wh1Rows = pendingRes.body.counts.filter(
      c => c.session_id === sessWhId && c.barcode === whBc1
    );
    expect(wh1Rows).toHaveLength(1);
    expect(wh1Rows[0].counted_quantity).toBe(18);
    expect(wh1Rows[0].location).toBe('warehouse');
    expect(wh1Rows[0].current_stock).toBe(10); // warehouse stock shown as current_stock!
    expect(pendingRes.body.counts.filter(c => c.device_id === devId).length).toBeGreaterThanOrEqual(
      63
    );

    // Single approve on warehouse count (with adjusted quantity 16) updates warehouseStock ONLY and logs real sessionId
    const singleApprove = await request(app)
      .post(`/api/mobile/counts/${wh1Rows[0].id}/approve`)
      .set('x-test-role', 'manager')
      .send({ countedQuantity: 16 });
    expect(singleApprove.status).toBe(200);
    const updatedWh1 = db
      .prepare('SELECT shopStock, warehouseStock FROM products WHERE id = ?')
      .get(whProd1);
    expect(updatedWh1.shopStock).toBe(5);
    expect(updatedWh1.warehouseStock).toBe(16);

    const adj1 = db
      .prepare(
        'SELECT sessionId, oldWarehouse, countedWarehouse, diffWarehouse, diffShop FROM inventory_adjustments WHERE idempotencyKey = ?'
      )
      .get(`MOB-COUNT-${wh1Rows[0].id}`);
    expect(adj1.sessionId).toBe(sessWhId);
    expect(adj1.oldWarehouse).toBe(10);
    expect(adj1.countedWarehouse).toBe(16);
    expect(adj1.diffWarehouse).toBe(6);
    expect(adj1.diffShop).toBe(0);

    const sl1 = db
      .prepare('SELECT location, qty_change FROM stock_ledger WHERE voucher_ref = ?')
      .get(`MOB-COUNT-${wh1Rows[0].id}`);
    expect(sl1.location).toBe('warehouse');
    expect(sl1.qty_change).toBe(6);

    // Bulk-approve mixes warehouse (wh2 -> 25) and shop (shop1 -> 11) in ONE atomic call
    const wh2Row = pendingRes.body.counts.find(
      c => c.session_id === sessWhId && c.barcode === whBc2
    );
    const shopRow = pendingRes.body.counts.find(
      c => c.session_id === sessShopId && c.barcode === shopBc
    );
    const bulkRes = await request(app)
      .post('/api/mobile/counts/bulk-approve')
      .set('x-test-role', 'manager')
      .send({ ids: [wh2Row.id, shopRow.id] });
    expect(bulkRes.status).toBe(200);
    expect(bulkRes.body.approvedCount).toBe(2);

    const afterWh2 = db
      .prepare('SELECT shopStock, warehouseStock FROM products WHERE id = ?')
      .get(whProd2);
    expect(afterWh2.shopStock).toBe(3);
    expect(afterWh2.warehouseStock).toBe(25);
    const afterShop = db
      .prepare('SELECT shopStock, warehouseStock FROM products WHERE id = ?')
      .get(shopProd);
    expect(afterShop.shopStock).toBe(11);
    expect(afterShop.warehouseStock).toBe(40);
  });

  it('3. Respects optional mobileAllowExpectedStock (blind by default, stock returned only when explicitly enabled), surfaces failedEvents, and supports bulk-reject', async () => {
    const devId = 'm1c-blind-guided-dev';
    const token = await registerDev(devId);
    const prodBc = '613M1CBLIND01';
    createdBarcodes.push(prodBc);

    db.prepare(
      `INSERT INTO products (name, barcode, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock)
       VALUES ('قهوة سرية', ?, 300, 30000, 450, 45000, 19, 31)`
    ).run(prodBc);

    // Default = Blind Count -> config.allowExpectedStock === false, pull omits stock even with include_stock=1
    const cfgOff = await request(app)
      .get('/api/mobile/config')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .expect(200);
    expect(cfgOff.body.config.allowExpectedStock).toBe(false);

    const pullOff = await request(app)
      .get('/api/mobile/pull?include_stock=1')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .expect(200);
    const pOff = pullOff.body.data.products.find(p => p.barcode === prodBc);
    expect(pOff.shopStock).toBeUndefined();
    expect(pOff.warehouseStock).toBeUndefined();

    // Admin enables Guided Count (mobileAllowExpectedStock=true) -> sealed + stock exposed on pull?include_stock=1
    await request(app)
      .post('/api/settings')
      .set('x-test-role', 'admin')
      .send({ mobileAllowExpectedStock: true })
      .expect(200);

    const cfgOn = await request(app)
      .get('/api/mobile/config')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .expect(200);
    expect(cfgOn.body.config.allowExpectedStock).toBe(true);

    const pullOn = await request(app)
      .get('/api/mobile/pull?include_stock=1')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .expect(200);
    const pOn = pullOn.body.data.products.find(p => p.barcode === prodBc);
    expect(pOn.shopStock).toBe(19);
    expect(pOn.warehouseStock).toBe(31);

    // Insert a failed sync event & two pending counts for bulk-reject
    const nowSec = Math.floor(Date.now() / 1000);
    db.prepare(
      `INSERT INTO sync_events (event_id, device_id, entity_type, entity_id, action, payload, created_at, sync_status, error_message)
       VALUES ('ev-m1c-failed-1', ?, 'inventory_count', '613FAIL', 'INSERT', '{"counted":-1}', ?, 'failed', 'INVALID_QTY')`
    ).run(devId, nowSec);

    db.prepare(
      `INSERT INTO sync_events (event_id, device_id, entity_type, entity_id, action, payload, created_at, sync_status)
       VALUES ('ev-m1c-rej-1', ?, 'inventory_count', '613REJ1', 'INSERT', '{"counted":2}', ?, 'processed'),
              ('ev-m1c-rej-2', ?, 'inventory_count', '613REJ2', 'INSERT', '{"counted":3}', ?, 'processed')`
    ).run(devId, nowSec, devId, nowSec);

    const c1 = Number(
      db
        .prepare(
          "INSERT INTO pending_mobile_counts (event_id, device_id, barcode, counted_quantity, status, created_at) VALUES ('ev-m1c-rej-1', ?, '613REJ1', 2, 'pending', ?)"
        )
        .run(devId, nowSec).lastInsertRowid
    );
    const c2 = Number(
      db
        .prepare(
          "INSERT INTO pending_mobile_counts (event_id, device_id, barcode, counted_quantity, status, created_at) VALUES ('ev-m1c-rej-2', ?, '613REJ2', 3, 'pending', ?)"
        )
        .run(devId, nowSec).lastInsertRowid
    );

    const pendingWithFailures = await request(app)
      .get('/api/mobile/counts/pending')
      .set('x-test-role', 'manager')
      .expect(200);
    expect(Array.isArray(pendingWithFailures.body.failedEvents)).toBe(true);
    expect(pendingWithFailures.body.failedEvents.some(f => f.event_id === 'ev-m1c-failed-1')).toBe(
      true
    );

    // Dismiss failed event
    await request(app)
      .post('/api/mobile/sync-events/ev-m1c-failed-1/dismiss')
      .set('x-test-role', 'manager')
      .expect(200);

    // Bulk reject c1 & c2 atomically
    const bulkRejectRes = await request(app)
      .post('/api/mobile/counts/bulk-reject')
      .set('x-test-role', 'manager')
      .send({ ids: [c1, c2] });
    expect(bulkRejectRes.status).toBe(200);
    expect(bulkRejectRes.body.rejectedCount).toBe(2);

    const statuses = db
      .prepare('SELECT status FROM pending_mobile_counts WHERE id IN (?, ?)')
      .all(c1, c2)
      .map(r => r.status);
    expect(statuses).toEqual(['rejected', 'rejected']);
  });

  it('4. Captures offline ghost_items via sync push and resolves them as alternate barcode link or new product', async () => {
    const devId = 'm1c-ghost-dev';
    const token = await registerDev(devId);

    const targetBc = '613M1CMAIN01';
    const ghostBc1 = '613M1CGHOST-ALT';
    const ghostBc2 = '613M1CGHOST-NEW';
    createdBarcodes.push(targetBc, ghostBc2);

    const targetId = Number(
      db
        .prepare(
          `INSERT INTO products (name, barcode, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock)
           VALUES ('شاي أخضر 250غ', ?, 120, 12000, 180, 18000, 15)`
        )
        .run(targetBc).lastInsertRowid
    );

    // Phone pushes two offline ghost_item events
    await request(app)
      .post('/api/mobile/push')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({
        device_id: devId,
        events: [
          {
            event_id: `ev-ghost-1-${crypto.randomUUID()}`,
            entity_type: 'ghost_item',
            entity_id: ghostBc1,
            action: 'INSERT',
            payload: {
              sessionId: 'MOBSESS-GHOST-1',
              suggestedName: 'شاي غلاف جديد',
              suggestedPriceCents: 18000,
              countedQuantity: 6,
              notes: 'الرف العلوي',
            },
          },
          {
            event_id: `ev-ghost-2-${crypto.randomUUID()}`,
            entity_type: 'ghost_item',
            entity_id: ghostBc2,
            action: 'INSERT',
            payload: {
              sessionId: 'MOBSESS-GHOST-1',
              suggestedName: 'بسكويت مستورد',
              suggestedPriceCents: 15000,
              countedQuantity: 9,
            },
          },
        ],
      })
      .expect(200);

    // Process pending events cleanly via /counts/pending
    await request(app).get('/api/mobile/counts/pending').set('x-test-role', 'manager').expect(200);

    const ghostsRes = await request(app)
      .get('/api/ghost-items')
      .set('x-test-role', 'manager')
      .expect(200);
    const g1 = ghostsRes.body.find(g => g.barcode === ghostBc1);
    const g2 = ghostsRes.body.find(g => g.barcode === ghostBc2);
    expect(g1).toBeTruthy();
    expect(g1.suggested_name).toBe('شاي غلاف جديد');
    expect(g2).toBeTruthy();

    // 1) Link ghost 1 as alternate barcode on existing product
    const linkRes = await request(app)
      .post(`/api/ghost-items/${g1.id}/resolve`)
      .set('x-test-role', 'manager')
      .send({ action: 'link', targetProductId: targetId });
    expect(linkRes.status).toBe(200);
    expect(linkRes.body.resolved).toBe(true);

    const linkedProd = db.prepare('SELECT metadata FROM products WHERE id = ?').get(targetId);
    expect(JSON.parse(linkedProd.metadata).additionalBarcodes).toContain(ghostBc1);

    // 2) Create new product from ghost 2
    const createRes = await request(app)
      .post(`/api/ghost-items/${g2.id}/resolve`)
      .set('x-test-role', 'manager')
      .send({
        action: 'create',
        name: 'بسكويت مستورد 200غ',
        sellPriceCents: 15000,
        buyPriceCents: 11000,
        category: 'حلويات',
      });
    expect(createRes.status).toBe(200);
    expect(createRes.body.productId).toBeGreaterThan(0);
    createdProductIds.push(createRes.body.productId);

    const newProd = db.prepare('SELECT * FROM products WHERE id = ?').get(createRes.body.productId);
    expect(newProd.barcode).toBe(ghostBc2);
    expect(newProd.sellPriceCents).toBe(15000);
    expect(newProd.buyPriceCents).toBe(11000);

    // Audit chain intact across all sealed M1-C actions
    expect(verifyChain(db).ok).toBe(true);
  });

  it('5. Supports direct mobile POST /ghost-items, audit_session SUBMIT, sync-events retry & validation guards', async () => {
    const devId = 'm1c-retry-direct-ghost';
    const token = await registerDev(devId, 'هاتف Retry');

    const failEvId = `ev-fail-retry-${crypto.randomUUID()}`;
    db.prepare(
      `INSERT INTO sync_events (event_id, device_id, entity_type, entity_id, action, payload, sync_status, error_message, created_at)
       VALUES (?, ?, 'inventory_count', '613X', 'INSERT', '{"counted":2}', 'failed', 'BAD_TEST', CAST(strftime('%s', 'now') AS INTEGER))`
    ).run(failEvId, devId);

    const retryRes = await request(app)
      .post(`/api/mobile/sync-events/${failEvId}/retry`)
      .set('x-test-role', 'manager');
    expect(retryRes.status).toBe(200);
    expect(retryRes.body.success).toBe(true);
    expect(
      db
        .prepare('SELECT sync_status, error_message FROM sync_events WHERE event_id = ?')
        .get(failEvId)
    ).toEqual({ sync_status: 'pending', error_message: null });

    await request(app)
      .post('/api/mobile/sync-events/nonexistent-ev/retry')
      .set('x-test-role', 'manager')
      .expect(404);

    // Submit session via push
    const sessId = 'MOBSESS-SUB-5';
    createdSessionIds.push(sessId);
    await request(app)
      .post('/api/mobile/push')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({
        device_id: devId,
        events: [
          {
            event_id: `ev-sub-${crypto.randomUUID()}`,
            entity_type: 'audit_session',
            entity_id: sessId,
            action: 'SUBMIT',
            payload: { name: 'جلسة منتهية', location: 'warehouse', countMode: 'blind' },
          },
        ],
      })
      .expect(200);

    await request(app).get('/api/mobile/counts/pending').set('x-test-role', 'manager').expect(200);
    const sessRow = db
      .prepare('SELECT status, submitted_at FROM mobile_audit_sessions WHERE id = ?')
      .get(sessId);
    expect(sessRow.status).toBe('submitted');
    expect(sessRow.submitted_at).toBeTruthy();

    // Direct mobile POST /ghost-items with imageBase64
    const directRes = await request(app)
      .post('/api/ghost-items')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({
        device_id: devId,
        barcode: '613DIRECTGHOST',
        sessionId: sessId,
        suggestedName: 'عطر مباشر',
        suggestedPriceCents: 350000,
        countedQuantity: 3,
        imageBase64: 'data:image/jpeg;base64,testimg',
        notes: 'صورة مباشرة',
      });
    expect(directRes.status).toBe(200);
    expect(directRes.body.id).toBeGreaterThan(0);

    const dismissRes = await request(app)
      .post(`/api/ghost-items/${directRes.body.id}/resolve`)
      .set('x-test-role', 'manager')
      .send({ action: 'dismiss' });
    expect(dismissRes.status).toBe(200);

    // Double resolve returns 409
    const doubleRes = await request(app)
      .post(`/api/ghost-items/${directRes.body.id}/resolve`)
      .set('x-test-role', 'manager')
      .send({ action: 'dismiss' });
    expect(doubleRes.status).toBe(409);

    // Validation errors on bulk-reject & resolve
    await request(app)
      .post('/api/mobile/counts/bulk-reject')
      .set('x-test-role', 'manager')
      .send({ ids: 'bad' })
      .expect(400);
  });
});
