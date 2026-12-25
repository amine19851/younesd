const request = require('supertest');
const { app, db } = require('../index');
const { registerMobileDevice, createPairingCode } = require('../services/mobileDeviceService');
const { getOrCreateDbEpoch } = require('../services/goLiveResetService');
const {
  fetchAndLockPendingEvents,
  processSyncEvent,
} = require('../services/mobileSyncProcessorService');
const { __resetMobileDeviceThrottles } = require('../middleware/mobileDeviceThrottle');

describe('Wave MOB-W1 — Server dbEpoch Propagation, Barcode-ProductId Guard & Free-Count Dedup', () => {
  const createdDeviceIds = [];
  const createdProductIds = [];
  const createdEventIds = [];

  function registerTestDevice(idSuffix) {
    const devId = `mobw1-dev-${idSuffix}-${Date.now()}`;
    const res = registerMobileDevice(db, {
      deviceId: devId,
      deviceName: `MOB-W1 Phone ${idSuffix}`,
      actor: 'admin',
      ipAddress: '127.0.0.1',
    });
    expect(res.ok).toBe(true);
    createdDeviceIds.push(devId);
    return { deviceId: devId, token: res.token };
  }

  afterEach(() => {
    __resetMobileDeviceThrottles();
    for (const evId of createdEventIds.splice(0)) {
      db.prepare('DELETE FROM pending_mobile_counts WHERE event_id = ?').run(evId);
      db.prepare('DELETE FROM sync_events WHERE event_id = ?').run(evId);
    }
    for (const pid of createdProductIds.splice(0)) {
      db.prepare('DELETE FROM product_batches WHERE productId = ?').run(pid);
      db.prepare('DELETE FROM products WHERE id = ?').run(pid);
      db.prepare('DELETE FROM product_sync_tombstones WHERE product_id = ?').run(pid);
    }
    for (const devId of createdDeviceIds.splice(0)) {
      db.prepare('DELETE FROM pending_mobile_counts WHERE device_id = ?').run(devId);
      db.prepare('DELETE FROM sync_events WHERE device_id = ?').run(devId);
      db.prepare('DELETE FROM mobile_devices WHERE device_id = ?').run(devId);
    }
  });

  it('1. Propagates dbEpoch consistently on /verify, /config, /pair/exchange, /pull, and /push', async () => {
    const expectedEpoch = getOrCreateDbEpoch(db);
    expect(typeof expectedEpoch).toBe('string');
    expect(expectedEpoch.length).toBeGreaterThanOrEqual(8);

    const dev = registerTestDevice('epoch');
    const authHeaders = {
      Authorization: `Bearer ${dev.token}`,
      'x-device-id': dev.deviceId,
    };

    const verifyRes = await request(app).get('/api/mobile/verify').set(authHeaders);
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.dbEpoch).toBe(expectedEpoch);

    const configRes = await request(app).get('/api/mobile/config').set(authHeaders);
    expect(configRes.status).toBe(200);
    expect(configRes.body.dbEpoch).toBe(expectedEpoch);
    expect(configRes.body.config?.dbEpoch).toBe(expectedEpoch);

    const pullRes = await request(app).get('/api/mobile/pull?limit=5').set(authHeaders);
    expect(pullRes.status).toBe(200);
    expect(pullRes.body.dbEpoch).toBe(expectedEpoch);

    const evId = `mobw1-push-${Date.now()}`;
    createdEventIds.push(evId);
    const pushRes = await request(app)
      .post('/api/mobile/push')
      .set(authHeaders)
      .send({
        device_id: dev.deviceId,
        events: [
          {
            event_id: evId,
            entity_type: 'inventory_count',
            entity_id: '613999000111',
            action: 'INSERT',
            payload: { counted: 2 },
            created_at: Math.floor(Date.now() / 1000),
          },
        ],
      });
    expect(pushRes.status).toBe(200);
    expect(pushRes.body.dbEpoch).toBe(expectedEpoch);

    const pairedDevId = `mobw1-paired-${Date.now()}`;
    createdDeviceIds.push(pairedDevId);
    const pairing = createPairingCode(db, {
      deviceId: pairedDevId,
      deviceName: 'MOB-W1 Pair Check',
      actor: 'admin',
      ipAddress: '127.0.0.1',
    });
    expect(pairing.ok).toBe(true);
    const pairRes = await request(app).post('/api/mobile/pair/exchange').send({
      code: pairing.pairingCode,
      device_id: pairedDevId,
      device_name: 'MOB-W1 Pair Phone',
    });
    expect(pairRes.status).toBe(200);
    expect(pairRes.body.dbEpoch).toBe(expectedEpoch);
  });

  it('2. Rejects stale post-reset productId mismatch and resolves product by barcode', () => {
    const dev = registerTestDevice('mismatch');
    const prodA = db
      .prepare(
        `INSERT INTO products (name, barcode, sellPriceCents, updated_at)
         VALUES (?, ?, ?, ?)`
      )
      .run('MOB-W1 Product A', '613111000001', 10000, '2026-12-25 10:00:00');
    const prodB = db
      .prepare(
        `INSERT INTO products (name, barcode, sellPriceCents, updated_at)
         VALUES (?, ?, ?, ?)`
      )
      .run('MOB-W1 Product B', '613111000002', 20000, '2026-12-25 10:00:00');
    const idA = Number(prodA.lastInsertRowid);
    const idB = Number(prodB.lastInsertRowid);
    createdProductIds.push(idA, idB);

    const evId = `mobw1-prod-mismatch-${Date.now()}`;
    createdEventIds.push(evId);
    db.prepare(
      `INSERT INTO sync_events (event_id, device_id, entity_type, entity_id, action, payload, created_at, sync_status)
       VALUES (?, ?, 'product_edit', '613111000002', 'UPDATE', ?, CAST(strftime('%s', 'now') AS INTEGER), 'pending')`
    ).run(
      evId,
      dev.deviceId,
      JSON.stringify({
        productId: idA, // stale ID from before reset pointing to Product A
        barcode: '613111000002', // actual barcode of Product B
        proposedSellPriceCents: 22000,
      })
    );

    const locked = fetchAndLockPendingEvents(20).filter(e => e.event_id === evId);
    expect(locked.length).toBe(1);
    processSyncEvent(locked[0]);

    const editRow = db
      .prepare('SELECT product_id, barcode FROM pending_mobile_product_edits WHERE event_id = ?')
      .get(evId);
    expect(editRow).toBeTruthy();
    expect(editRow.product_id).toBe(idB);
    expect(editRow.barcode).toBe('613111000002');
    db.prepare('DELETE FROM pending_mobile_product_edits WHERE event_id = ?').run(evId);
  });

  it('3. Deduplicates rotated free-count replacements (supersedesEventId) while preserving distinct locations', () => {
    const dev = registerTestDevice('dedup');
    const ev1 = `mobw1-free-1-${Date.now()}`;
    const ev2 = `mobw1-free-2-${Date.now()}`;
    const evWh = `mobw1-free-wh-${Date.now()}`;
    createdEventIds.push(ev1, ev2, evWh);

    const insertEv = (id, qty, location, supersedesEventId) =>
      db
        .prepare(
          `INSERT INTO sync_events (event_id, device_id, entity_type, entity_id, action, payload, created_at, sync_status)
           VALUES (?, ?, 'inventory_count', '613777888999', 'INSERT', ?, CAST(strftime('%s', 'now') AS INTEGER), 'pending')`
        )
        .run(
          id,
          dev.deviceId,
          JSON.stringify({
            counted: qty,
            location,
            ...(supersedesEventId ? { supersedesEventId } : {}),
          })
        );

    insertEv(ev1, 5, 'shop');
    let locked = fetchAndLockPendingEvents(20).filter(e => e.event_id === ev1);
    processSyncEvent(locked[0]);

    insertEv(ev2, 9, 'shop', ev1);
    insertEv(evWh, 14, 'warehouse');
    locked = fetchAndLockPendingEvents(20).filter(e => e.event_id === ev2 || e.event_id === evWh);
    for (const ev of locked) {
      processSyncEvent(ev);
    }

    const shopRows = db
      .prepare(
        `SELECT event_id, counted_quantity, location
         FROM pending_mobile_counts
         WHERE device_id = ? AND barcode = '613777888999' AND session_id IS NULL AND location = 'shop' AND status = 'pending'`
      )
      .all(dev.deviceId);
    expect(shopRows.length).toBe(1);
    expect(shopRows[0].counted_quantity).toBe(9);
    expect(shopRows[0].event_id).toBe(ev2);

    const whRows = db
      .prepare(
        `SELECT event_id, counted_quantity, location
         FROM pending_mobile_counts
         WHERE device_id = ? AND barcode = '613777888999' AND session_id IS NULL AND location = 'warehouse' AND status = 'pending'`
      )
      .all(dev.deviceId);
    expect(whRows.length).toBe(1);
    expect(whRows[0].counted_quantity).toBe(14);
  });
});
