const request = require('supertest');
const crypto = require('crypto');
const { app } = require('../index');
const { db } = require('../db');

function hashToken(raw) {
  return crypto.createHash('sha256').update(String(raw)).digest('hex');
}

describe('Mobile Sync API (Hub-and-Spoke)', () => {
  beforeEach(() => {
    db.prepare('DELETE FROM sync_events').run();
    db.prepare('DELETE FROM mobile_devices').run();
    db.prepare('DELETE FROM users WHERE username = ?').run('admin_test');

    // Create admin user for testing in unified users table
    db.prepare(
      `INSERT INTO users (full_name, username, pin_hash, password_hash, role_id, is_active, created_at)
       VALUES ('Admin Test', 'admin_test', '!bcrypt-only!', 'hashed', 3, 1, datetime('now'))`
    ).run();
  });

  it('registers a mobile device', async () => {
    const tokenHash = hashToken('device-123-token');
    db.prepare(
      'INSERT INTO mobile_devices (device_id, device_name, auth_token_hash, is_active, created_at) VALUES (?, ?, ?, 1, ?)'
    ).run('device-123', 'Samsung S23', tokenHash, Math.floor(Date.now() / 1000));

    const device = db.prepare('SELECT * FROM mobile_devices WHERE device_id = ?').get('device-123');
    expect(device).toBeDefined();
    expect(device.device_name).toBe('Samsung S23');
  });

  it('receives a push batch of events successfully with valid device token', async () => {
    const rawToken = 'push-device-secret-token';
    db.prepare(
      'INSERT INTO mobile_devices (device_id, device_name, auth_token_hash, is_active, created_at) VALUES (?, ?, ?, 1, ?)'
    ).run('device-push', 'Tablet 1', hashToken(rawToken), Math.floor(Date.now() / 1000));

    const payload = {
      device_id: 'device-push',
      events: [
        {
          event_id: 'evt-1',
          entity_type: 'inventory_count',
          entity_id: '12345678',
          action: 'INSERT',
          payload: { counted: 15 },
          created_at: 1234567890,
        },
        {
          event_id: 'evt-2',
          entity_type: 'inventory_count',
          entity_id: '87654321',
          action: 'INSERT',
          payload: { counted: 5 },
          created_at: 1234567891,
        },
      ],
    };

    const res = await request(app)
      .post('/api/mobile/push')
      .set('x-device-token', rawToken)
      .send(payload);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.inserted).toBe(2);

    const events = db.prepare('SELECT * FROM sync_events WHERE device_id = ?').all('device-push');
    expect(events.length).toBe(2);
    expect(events[0].sync_status).toBe('pending');
  });

  it('rejects devices without auth_token_hash on push and pull across all environments', async () => {
    db.prepare(
      'INSERT INTO mobile_devices (device_id, device_name, is_active, created_at) VALUES (?, ?, 1, ?)'
    ).run('legacy-no-token', 'Legacy Phone', Math.floor(Date.now() / 1000));

    const pushRes = await request(app)
      .post('/api/mobile/push')
      .send({ device_id: 'legacy-no-token', events: [] });
    expect(pushRes.status).toBe(401);

    const pullRes = await request(app).get('/api/mobile/pull?device_id=legacy-no-token');
    expect(pullRes.status).toBe(401);
  });

  it('pulls products for blind count when device token is valid', async () => {
    db.prepare(
      'INSERT INTO products (barcode, name, sellPrice, buyPrice, shopStock, warehouseStock) VALUES (?, ?, ?, ?, ?, ?)'
    ).run('P111', 'Test Product', 1000, 800, 10, 0);

    const pullToken = 'pull-device-secret-token';
    db.prepare(
      'INSERT INTO mobile_devices (device_id, device_name, auth_token_hash, is_active, created_at) VALUES (?, ?, ?, 1, ?)'
    ).run('device-pull', 'Scanner 1', hashToken(pullToken), Math.floor(Date.now() / 1000));

    const res = await request(app)
      .get('/api/mobile/pull?device_id=device-pull')
      .set('x-device-token', pullToken);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.products.length).toBeGreaterThan(0);
    const p = res.body.data.products.find(x => x.barcode === 'P111');
    expect(p).toBeDefined();
    // It should NOT expose the current stock! (Blind count)
    expect(p.shopStock).toBeUndefined();
  });

  it('rejects oversized push batches (> 500 events) and non-object event entries', async () => {
    const rawToken = 'batch-limit-token';
    db.prepare(
      'INSERT INTO mobile_devices (device_id, device_name, auth_token_hash, is_active, created_at) VALUES (?, ?, ?, 1, ?)'
    ).run('device-batch', 'Batch Scanner', hashToken(rawToken), Math.floor(Date.now() / 1000));

    const oversized = Array.from({ length: 501 }, (_, idx) => ({
      event_id: `evt-over-${idx}`,
      entity_type: 'inventory_count',
      entity_id: '123456',
      action: 'INSERT',
      payload: { counted: 1 },
    }));

    const overRes = await request(app)
      .post('/api/mobile/push')
      .set('x-device-token', rawToken)
      .send({ device_id: 'device-batch', events: oversized });
    expect(overRes.status).toBe(400);
    expect(overRes.body.code).toBe('BATCH_LIMIT_EXCEEDED');
    expect(overRes.body.maxBatchSize).toBe(500);

    const invalidEntryRes = await request(app)
      .post('/api/mobile/push')
      .set('x-device-token', rawToken)
      .send({ device_id: 'device-batch', events: [null] });
    expect(invalidEntryRes.status).toBe(400);
    expect(invalidEntryRes.body.code).toBe('INVALID_EVENT_PAYLOAD');
  });
});
