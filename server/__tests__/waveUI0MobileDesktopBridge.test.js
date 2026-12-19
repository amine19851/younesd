// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { createRequire } from 'node:module';
import request from 'supertest';

const require = createRequire(import.meta.url);
const { app, db } = require('../index');
const { hashDeviceToken } = require('../services/mobileDeviceService');
const phoneRoutes = require('../routes/phoneRoutes');

describe('Wave UI-0 Mobile-Desktop LAN, Multi-NIC & Immediate Socket Bridge', () => {
  const DEVICE_ID = 'dev-ui0-bridge-001';
  const DEVICE_TOKEN = 'tok-ui0-bridge-secret-1234567890';
  const PROD_ID = 98901;

  beforeAll(() => {
    db.prepare('DELETE FROM mobile_devices WHERE device_id = ?').run(DEVICE_ID);
    db.prepare(
      `INSERT INTO mobile_devices (device_id, device_name, auth_token_hash, is_active, created_at)
       VALUES (?, 'Scanner UI-0', ?, 1, ?)`
    ).run(DEVICE_ID, hashDeviceToken(DEVICE_TOKEN), Math.floor(Date.now() / 1000));

    db.prepare('DELETE FROM products WHERE id = ?').run(PROD_ID);
    db.prepare(
      `INSERT INTO products (id, name, barcode, buyPrice, sellPrice, shopStock, warehouseStock)
       VALUES (?, 'UI0 Product', 'BAR-UI0-001', 100, 150, 10, 25)`
    ).run(PROD_ID);
  });

  afterAll(() => {
    vi.restoreAllMocks();
    db.prepare('DELETE FROM pending_mobile_transfers WHERE device_id = ?').run(DEVICE_ID);
    db.prepare('DELETE FROM ghost_items WHERE device_id = ?').run(DEVICE_ID);
    db.prepare('DELETE FROM sync_events WHERE device_id = ?').run(DEVICE_ID);
    db.prepare('DELETE FROM mobile_devices WHERE device_id = ?').run(DEVICE_ID);
    db.prepare('DELETE FROM products WHERE id = ?').run(PROD_ID);
  });

  it('GET /api/system/network returns candidates array alongside ip and port', async () => {
    const res = await request(app).get('/api/system/network').expect(200);
    expect(typeof res.body.ip).toBe('string');
    expect(Array.isArray(res.body.candidates)).toBe(true);
    expect(typeof res.body.port).toBe('number');
    expect(typeof res.body.boundHost).toBe('string');
    if (res.body.candidates.length > 0) {
      expect(res.body.ip).toBe(res.body.candidates[0]);
    }
  });

  it('POST /api/ghost-items emits mobile_counts_updated socket event immediately', async () => {
    const emitted = [];
    const fakeIo = {
      emit: (event, payload) => emitted.push({ event, payload }),
    };
    phoneRoutes.setIo(fakeIo);

    const eventId = `ghost-ui0-${Date.now()}`;
    const res = await request(app)
      .post('/api/ghost-items')
      .set('x-device-id', DEVICE_ID)
      .set('x-device-token', DEVICE_TOKEN)
      .set('x-idempotency-key', eventId)
      .send({
        barcode: '9988776655443',
        suggestedName: 'صنف تجريبي فوري',
        countedQuantity: 4,
      })
      .expect(200);

    expect(res.body.status).toBe('pending');
    expect(
      emitted.some(
        e =>
          e.event === 'mobile_counts_updated' &&
          e.payload?.action === 'ghost_created' &&
          e.payload?.barcode === '9988776655443'
      )
    ).toBe(true);
  });

  it('POST /api/mobile/push immediately processes transfer events into pending_mobile_transfers', async () => {
    const eventId = `trf-ui0-${Date.now()}`;
    const res = await request(app)
      .post('/api/mobile/push')
      .set('x-device-id', DEVICE_ID)
      .set('x-device-token', DEVICE_TOKEN)
      .send({
        device_id: DEVICE_ID,
        events: [
          {
            event_id: eventId,
            entity_type: 'transfer',
            entity_id: 'BAR-UI0-001',
            action: 'INSERT',
            payload: {
              productId: PROD_ID,
              fromLocation: 'warehouse',
              toLocation: 'shop',
              requestedQty: 5,
              notes: 'UI-0 immediate flush test',
            },
          },
        ],
      })
      .expect(200);

    expect(res.body.success).toBe(true);
    expect(res.body.inserted).toBe(1);

    // Without waiting for the 5-second background worker or calling /counts/pending,
    // the transfer must already be ingested into pending_mobile_transfers.
    const row = db
      .prepare('SELECT * FROM pending_mobile_transfers WHERE event_id = ?')
      .get(eventId);
    expect(row).toBeTruthy();
    expect(row.requested_quantity).toBe(5);
    expect(row.from_location).toBe('warehouse');
    expect(row.to_location).toBe('shop');
  });
});
