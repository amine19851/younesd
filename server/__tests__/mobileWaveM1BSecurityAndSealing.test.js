const request = require('supertest');
const crypto = require('crypto');
const { app, db } = require('../index');
const { authMiddleware } = require('../middleware/auth');
const ioShim = require('../routes/ioShim');
const { verifyChain } = require('../services/auditLog.service');
const {
  createWindowLimiter,
  __resetMobileDeviceThrottles,
} = require('../middleware/mobileDeviceThrottle');

describe('Mobile Wave M1-B: Server Security, Temporary Pairing, Live-Scan Redaction & Sealing', () => {
  const createdDeviceIds = [];
  const createdBarcodes = [];
  const createdOrderIds = [];
  const createdIdempotencyKeys = [];

  afterEach(() => {
    vi.restoreAllMocks();
    __resetMobileDeviceThrottles();
    for (const key of createdIdempotencyKeys.splice(0)) {
      db.prepare('DELETE FROM idempotency_keys WHERE key = ?').run(key);
    }
    for (const docId of createdOrderIds.splice(0)) {
      db.prepare('DELETE FROM documents WHERE id = ?').run(docId);
    }
    for (const devId of createdDeviceIds.splice(0)) {
      db.prepare('DELETE FROM pending_mobile_counts WHERE device_id = ?').run(devId);
      db.prepare('DELETE FROM sync_events WHERE device_id = ?').run(devId);
      db.prepare('DELETE FROM mobile_devices WHERE device_id = ?').run(devId);
      try {
        db.prepare('DELETE FROM mobile_pairing_codes WHERE device_id = ?').run(devId);
        db.prepare('DELETE FROM mobile_audit_sessions WHERE device_id = ?').run(devId);
      } catch {
        // tables might not exist before 0055 lands (expected in Red phase)
      }
    }
    for (const bc of createdBarcodes.splice(0)) {
      db.prepare('DELETE FROM products WHERE barcode = ?').run(bc);
    }
    db.prepare("DELETE FROM settings WHERE key = 'posRemoteLocked'").run();
  });

  it('1. Migration 0055 creates mobile_pairing_codes, mobile_audit_sessions, extends devices/counts/ghosts, and enforces pending session+barcode uniqueness', () => {
    const devCols = db.pragma('table_info(mobile_devices)').map(c => c.name);
    expect(devCols).toEqual(expect.arrayContaining(['revoked_at', 'token_rotated_at', 'last_ip']));

    const pairingTable = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'mobile_pairing_codes'"
      )
      .get();
    expect(pairingTable).toBeTruthy();

    const sessionTable = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'mobile_audit_sessions'"
      )
      .get();
    expect(sessionTable).toBeTruthy();

    const countCols = db.pragma('table_info(pending_mobile_counts)').map(c => c.name);
    expect(countCols).toEqual(
      expect.arrayContaining([
        'session_id',
        'location',
        'scan_mode',
        'raw_barcode',
        'note',
        'updated_at',
      ])
    );

    const ghostCols = db.pragma('table_info(ghost_items)').map(c => c.name);
    expect(ghostCols).toEqual(
      expect.arrayContaining([
        'session_id',
        'suggested_name',
        'suggested_price_cents',
        'counted_quantity',
        'resolved_product_id',
        'resolved_at',
        'resolved_by',
      ])
    );

    // Partial unique index prevents two pending rows for the same (session_id, barcode)
    const devId = 'm1b-uniq-dev';
    createdDeviceIds.push(devId);
    const nowSec = Math.floor(Date.now() / 1000);
    db.prepare(
      'INSERT INTO mobile_devices (device_id, device_name, is_active, created_at) VALUES (?, ?, 1, ?)'
    ).run(devId, 'Scanner Uniq', nowSec);

    db.prepare(
      `INSERT INTO sync_events (event_id, device_id, entity_type, entity_id, action, payload, created_at, sync_status)
       VALUES ('ev-u-1', ?, 'inventory_count', 'U-100', 'INSERT', '{"counted":1}', ?, 'processed'),
              ('ev-u-2', ?, 'inventory_count', 'U-100', 'INSERT', '{"counted":2}', ?, 'processed')`
    ).run(devId, nowSec, devId, nowSec);

    db.prepare(
      `INSERT INTO pending_mobile_counts (event_id, device_id, barcode, counted_quantity, status, created_at, session_id)
       VALUES ('ev-u-1', ?, 'U-100', 1, 'pending', ?, 'MOBSESS-UNIQ-1')`
    ).run(devId, nowSec);

    expect(() => {
      db.prepare(
        `INSERT INTO pending_mobile_counts (event_id, device_id, barcode, counted_quantity, status, created_at, session_id)
         VALUES ('ev-u-2', ?, 'U-100', 2, 'pending', ?, 'MOBSESS-UNIQ-1')`
      ).run(devId, nowSec);
    }).toThrow();
  });

  it('2. Removes /mobile/push, /mobile/sync/push, /mobile/live-scan from PUBLIC_PATHS and closes anonymous & mustChangeCredentials bypasses', async () => {
    const runMiddleware = (reqPath, headers = {}, query = {}, user = null, extra = {}) =>
      new Promise(resolve => {
        const req = { path: reqPath, headers, query, user, ...extra };
        let statusCode = 200;
        let body = null;
        const res = {
          clearCookie: () => {},
          status(code) {
            statusCode = code;
            return this;
          },
          json(b) {
            body = b;
            resolve({ calledNext: false, statusCode, body });
            return this;
          },
        };
        authMiddleware(req, res, () => resolve({ calledNext: true, statusCode, body }));
      });

    const savedVitest = process.env.VITEST;
    delete process.env.VITEST;
    try {
      // Anonymous request with no session and no device headers must NEVER bypass authMiddleware
      for (const writePath of ['/mobile/push', '/mobile/sync/push', '/mobile/live-scan']) {
        const anonRes = await runMiddleware(writePath, {}, {}, null);
        expect(anonRes.calledNext, `${writePath} must reject anonymous requests`).toBe(false);
        expect(anonRes.statusCode).toBe(401);
      }

      // Disabled user cannot bypass via mobile device paths
      for (const p of [
        '/mobile/push',
        '/mobile/sync/push',
        '/mobile/live-scan',
        '/mobile/pair/exchange',
      ]) {
        const disabledRes = await runMiddleware(
          p,
          { 'x-device-id': 'dev-1', 'x-device-token': 'tok-1' },
          {},
          null,
          { sessionExpiredReason: 'disabled' }
        );
        expect(disabledRes.calledNext, `${p} must reject disabled sessions`).toBe(false);
        expect(disabledRes.statusCode).toBe(401);
      }

      // mustChangeCredentials user cannot bypass via device headers
      const restrictedUser = { id: 9, mustChangeCredentials: true, role: { name: 'admin' } };
      for (const p of [
        '/mobile/push',
        '/mobile/sync/push',
        '/mobile/live-scan',
        '/mobile/pair/exchange',
      ]) {
        const lockedRes = await runMiddleware(
          p,
          { 'x-device-id': 'dev-1', 'x-device-token': 'tok-1' },
          {},
          restrictedUser
        );
        expect(lockedRes.calledNext, `${p} must block mustChangeCredentials`).toBe(false);
        expect(lockedRes.statusCode).toBe(403);
        expect(lockedRes.body.error).toBe('MUST_CHANGE_CREDENTIALS');
      }

      // Legitimate device headers without restricted user pass to route-level device auth
      const devRes = await runMiddleware(
        '/mobile/push',
        { 'x-device-id': 'dev-1', 'x-device-token': 'tok-1' },
        {},
        null
      );
      expect(devRes.calledNext).toBe(true);
    } finally {
      if (savedVitest !== undefined) process.env.VITEST = savedVitest;
    }
  });

  it('3. Redacts sensitive stock and cost fields from POST /api/mobile/live-scan HTTP response while keeping desktop Socket.IO payload intact', async () => {
    const devId = 'm1b-livescan-dev';
    const barcode = '613M1BLIVE001';
    createdDeviceIds.push(devId);
    createdBarcodes.push(barcode);

    const reg = await request(app)
      .post('/api/mobile/register')
      .set('x-test-role', 'admin')
      .send({ device_id: devId, device_name: 'هاتف المسح الآمن' });
    expect(reg.status).toBe(200);
    const token = reg.body.token;

    db.prepare(
      `INSERT INTO products (name, barcode, buyPrice, buyPriceCents, sellPrice, sellPriceCents, wholesalePrice, wholesalePriceCents, shopStock, warehouseStock, metadata)
       VALUES ('قهوة حساسة', ?, 450, 45000, 620, 62000, 580, 58000, 42, 18, '{"secret":"note"}')`
    ).run(barcode);

    const emitSpy = vi.spyOn(ioShim.io, 'emit');

    const scanRes = await request(app)
      .post('/api/mobile/live-scan')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({ device_id: devId, barcode });

    expect(scanRes.status).toBe(200);
    expect(scanRes.body.success).toBe(true);
    expect(scanRes.body.product).toMatchObject({
      name: 'قهوة حساسة',
      barcode,
      sellPriceCents: 62000,
      wholesalePriceCents: 58000,
    });
    expect(scanRes.body.product.id).toBeTypeOf('number');
    // Sensitive fields MUST NOT leak to the phone HTTP response
    expect(scanRes.body.product.buyPrice).toBeUndefined();
    expect(scanRes.body.product.buyPriceCents).toBeUndefined();
    expect(scanRes.body.product.shopStock).toBeUndefined();
    expect(scanRes.body.product.warehouseStock).toBeUndefined();
    expect(scanRes.body.product.expiryBatches).toBeUndefined();
    expect(scanRes.body.product.salesHistory).toBeUndefined();
    expect(scanRes.body.product.metadata).toBeUndefined();

    // Desktop POS via Socket.IO still receives the complete product payload
    const desktopEmit = emitSpy.mock.calls.find(c => c[0] === 'phone_scan_barcode');
    expect(desktopEmit).toBeTruthy();
    expect(desktopEmit[1].shopStock).toBe(42);
    expect(desktopEmit[1].sellPriceCents).toBe(62000);
  });

  it('4. Stores hmac1: keyed device token hashes, enforces header/body device_id match, returns specific error codes, and blocks reactivating revoked devices', async () => {
    const devId = 'm1b-hmac-dev';
    createdDeviceIds.push(devId);

    const reg = await request(app)
      .post('/api/mobile/register')
      .set('x-test-role', 'admin')
      .send({ device_id: devId, device_name: 'جهاز HMAC' });
    expect(reg.status).toBe(200);
    expect(reg.headers['cache-control']).toContain('no-store');
    const token = reg.body.token;

    const dbRow = db
      .prepare('SELECT auth_token_hash, token_rotated_at FROM mobile_devices WHERE device_id = ?')
      .get(devId);
    expect(dbRow.auth_token_hash.startsWith('hmac1:')).toBe(true);
    expect(dbRow.token_rotated_at).toBeGreaterThan(0);

    // Mismatched x-device-id vs body.device_id -> 403 DEVICE_ID_MISMATCH
    const mismatchPush = await request(app)
      .post('/api/mobile/push')
      .set('x-device-id', 'other-device')
      .set('x-device-token', token)
      .send({ device_id: devId, events: [] });
    expect(mismatchPush.status).toBe(403);
    expect(mismatchPush.body.code).toBe('DEVICE_ID_MISMATCH');

    const mismatchLive = await request(app)
      .post('/api/mobile/live-scan')
      .set('x-device-id', 'other-device')
      .set('x-device-token', token)
      .send({ device_id: devId, barcode: '123' });
    expect(mismatchLive.status).toBe(403);
    expect(mismatchLive.body.code).toBe('DEVICE_ID_MISMATCH');

    // Unknown device -> 403 DEVICE_NOT_REGISTERED
    const unknownRes = await request(app)
      .get('/api/mobile/verify')
      .set('x-device-id', 'non-existent-m1b')
      .set('x-device-token', 'any-tok');
    expect(unknownRes.status).toBe(403);
    expect(unknownRes.body.code).toBe('DEVICE_NOT_REGISTERED');

    // Block -> 403 DEVICE_BLOCKED, then allow re-activating blocked device (not revoked!)
    await request(app)
      .patch(`/api/mobile/devices/${devId}`)
      .set('x-test-role', 'admin')
      .send({ is_active: false })
      .expect(200);

    const blockedRes = await request(app)
      .get('/api/mobile/verify')
      .set('x-device-id', devId)
      .set('x-device-token', token);
    expect(blockedRes.status).toBe(403);
    expect(blockedRes.body.code).toBe('DEVICE_BLOCKED');

    await request(app)
      .patch(`/api/mobile/devices/${devId}`)
      .set('x-test-role', 'admin')
      .send({ is_active: true })
      .expect(200);

    // Revoke -> 403 DEVICE_REVOKED and reactivation via PATCH MUST return 409 DEVICE_REVOKED_REPAIR_REQUIRED
    await request(app)
      .delete(`/api/mobile/devices/${devId}`)
      .set('x-test-role', 'admin')
      .expect(200);

    const revokedVerify = await request(app)
      .get('/api/mobile/verify')
      .set('x-device-id', devId)
      .set('x-device-token', token);
    expect(revokedVerify.status).toBe(403);
    expect(revokedVerify.body.code).toBe('DEVICE_REVOKED');

    const reactivateRevoked = await request(app)
      .patch(`/api/mobile/devices/${devId}`)
      .set('x-test-role', 'admin')
      .send({ is_active: true });
    expect(reactivateRevoked.status).toBe(409);
    expect(reactivateRevoked.body.code).toBe('DEVICE_REVOKED_REPAIR_REQUIRED');

    const listRes = await request(app).get('/api/mobile/devices').set('x-test-role', 'manager');
    const listed = listRes.body.devices.find(d => d.device_id === devId);
    expect(listed.is_revoked).toBe(true);
    expect(listed.revoked_at).toBeGreaterThan(0);

    // Legacy sha256 token backwards compatibility still verifies cleanly
    const legacyDev = 'm1b-legacy-sha256-dev';
    const legacyRaw = 'legacy-secret-token-value';
    const legacyHash = crypto.createHash('sha256').update(legacyRaw).digest('hex');
    createdDeviceIds.push(legacyDev);
    db.prepare(
      'INSERT INTO mobile_devices (device_id, device_name, auth_token_hash, is_active, created_at) VALUES (?, ?, ?, 1, ?)'
    ).run(legacyDev, 'Legacy Phone', legacyHash, Math.floor(Date.now() / 1000));

    const legacyVerify = await request(app)
      .get('/api/mobile/verify')
      .set('x-device-id', legacyDev)
      .set('x-device-token', legacyRaw);
    expect(legacyVerify.status).toBe(200);
    expect(legacyVerify.body.verified).toBe(true);
  });

  it('5. Supports 5-minute single-use temporary pairing codes (/pair/code + /pair/exchange) and rejects replay/expiry', async () => {
    const codeRes = await request(app)
      .post('/api/mobile/pair/code')
      .set('x-test-role', 'admin')
      .send({ device_name: 'هاتف المستودع المؤقت' });

    expect(codeRes.status).toBe(200);
    expect(codeRes.headers['cache-control']).toContain('no-store');
    expect(codeRes.body.success).toBe(true);
    expect(codeRes.body.pairingCode).toBeTruthy();
    expect(codeRes.body.device_id).toMatch(/^device-expo-/);
    expect(codeRes.body.ttlSeconds).toBe(300);

    const devId = codeRes.body.device_id;
    const pairingCode = codeRes.body.pairingCode;
    createdDeviceIds.push(devId);

    const storedCode = db
      .prepare('SELECT code_hash, used_at FROM mobile_pairing_codes WHERE device_id = ?')
      .get(devId);
    expect(storedCode).toBeTruthy();
    expect(storedCode.code_hash.startsWith('hmac1:')).toBe(true);
    expect(storedCode.code_hash).not.toContain(pairingCode);
    expect(storedCode.used_at).toBeNull();

    const exchangeRes = await request(app)
      .post('/api/mobile/pair/exchange')
      .send({ code: pairingCode, device_id: devId });
    expect(exchangeRes.status).toBe(200);
    expect(exchangeRes.headers['cache-control']).toContain('no-store');
    expect(exchangeRes.body.success).toBe(true);
    expect(exchangeRes.body.device_id).toBe(devId);
    expect(exchangeRes.body.token).toBeTruthy();

    // Replay of the exact same code must return 409 PAIRING_CODE_ALREADY_USED
    const replayRes = await request(app)
      .post('/api/mobile/pair/exchange')
      .send({ code: pairingCode, device_id: devId });
    expect(replayRes.status).toBe(409);
    expect(replayRes.body.code).toBe('PAIRING_CODE_ALREADY_USED');

    // Exchanged token works immediately on /verify
    const verifyExchanged = await request(app)
      .get('/api/mobile/verify')
      .set('x-device-id', devId)
      .set('x-device-token', exchangeRes.body.token);
    expect(verifyExchanged.status).toBe(200);

    // Expired pairing code returns 410 PAIRING_CODE_EXPIRED
    const expiredCodeRes = await request(app)
      .post('/api/mobile/pair/code')
      .set('x-test-role', 'admin')
      .send({ device_id: 'm1b-expired-dev', device_name: 'منتهي' });
    createdDeviceIds.push('m1b-expired-dev');
    db.prepare('UPDATE mobile_pairing_codes SET expires_at = ? WHERE device_id = ?').run(
      Math.floor(Date.now() / 1000) - 60,
      'm1b-expired-dev'
    );
    const expiredAttempt = await request(app)
      .post('/api/mobile/pair/exchange')
      .send({ code: expiredCodeRes.body.pairingCode });
    expect(expiredAttempt.status).toBe(410);
    expect(expiredAttempt.body.code).toBe('PAIRING_CODE_EXPIRED');
  });

  it('6. Seals all remaining mobile security/review actions atomically into audit_log and preserves intact hash chain', async () => {
    const devId = 'm1b-audit-seal-dev';
    createdDeviceIds.push(devId);

    await request(app)
      .post('/api/mobile/register')
      .set('x-test-role', 'admin')
      .send({ device_id: devId, device_name: 'هاتف الختم' })
      .expect(200);

    await request(app)
      .patch(`/api/mobile/devices/${devId}`)
      .set('x-test-role', 'admin')
      .send({ is_active: false })
      .expect(200);

    await request(app)
      .patch(`/api/mobile/devices/${devId}`)
      .set('x-test-role', 'admin')
      .send({ is_active: true })
      .expect(200);

    const nowSec = Math.floor(Date.now() / 1000);
    const evId = `ev-seal-rej-${crypto.randomUUID()}`;
    db.prepare(
      `INSERT INTO sync_events (event_id, device_id, entity_type, entity_id, action, payload, created_at, sync_status)
       VALUES (?, ?, 'inventory_count', '613SEALREJ', 'INSERT', '{"counted":3}', ?, 'processed')`
    ).run(evId, devId, nowSec);
    const countInsert = db
      .prepare(
        `INSERT INTO pending_mobile_counts (event_id, device_id, barcode, counted_quantity, status, created_at)
         VALUES (?, ?, '613SEALREJ', 3, 'pending', ?)`
      )
      .run(evId, devId, nowSec);
    const countId = Number(countInsert.lastInsertRowid);

    await request(app)
      .post(`/api/mobile/counts/${countId}/reject`)
      .set('x-test-role', 'manager')
      .expect(200);

    await request(app)
      .post('/api/phone/remote-lock')
      .set('x-test-role', 'admin')
      .send({ locked: true })
      .expect(200);

    await request(app)
      .delete(`/api/mobile/devices/${devId}`)
      .set('x-test-role', 'admin')
      .expect(200);

    const sealedActions = db
      .prepare(
        `SELECT action, entity, entity_id FROM audit_log
         WHERE entity_id IN (?, ?, 'primary')`
      )
      .all(devId, String(countId));
    const actionNames = sealedActions.map(r => r.action);

    expect(actionNames).toEqual(
      expect.arrayContaining([
        'MOBILE_DEVICE_REGISTERED',
        'MOBILE_DEVICE_BLOCKED',
        'MOBILE_DEVICE_UPDATED',
        'MOBILE_COUNT_REJECTED',
        'REMOTE_LOCK',
        'MOBILE_DEVICE_REVOKED',
      ])
    );

    expect(verifyChain(db).ok).toBe(true);
  });

  it('7. Hardens validatePushEvent, POST /api/mobile/orders atomic idempotency, and /counts/bulk-approve ids validation', async () => {
    const devId = 'm1b-val-hardening-dev';
    createdDeviceIds.push(devId);
    const reg = await request(app)
      .post('/api/mobile/register')
      .set('x-test-role', 'admin')
      .send({ device_id: devId, device_name: 'جهاز التحقق المشدد' })
      .expect(200);
    const token = reg.body.token;

    // Unsupported entity_type -> 400 INVALID_EVENT_PAYLOAD
    const badEntity = await request(app)
      .post('/api/mobile/push')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({
        device_id: devId,
        events: [
          {
            event_id: 'ev-bad-entity',
            entity_type: 'unsupported_entity_m1b',
            entity_id: '123',
            action: 'INSERT',
            payload: { counted: 1 },
          },
        ],
      });
    expect(badEntity.status).toBe(400);
    expect(badEntity.body.code).toBe('INVALID_EVENT_PAYLOAD');

    // Oversized payload > 8KB -> 400 INVALID_EVENT_PAYLOAD
    const bigPayload = await request(app)
      .post('/api/mobile/push')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({
        device_id: devId,
        events: [
          {
            event_id: 'ev-huge-payload',
            entity_type: 'inventory_count',
            entity_id: '123',
            action: 'INSERT',
            payload: { counted: 1, junk: 'X'.repeat(9000) },
          },
        ],
      });
    expect(bigPayload.status).toBe(400);
    expect(bigPayload.body.code).toBe('INVALID_EVENT_PAYLOAD');

    // bulk-approve with empty array [] must approve 0 (NOT all pending counts!)
    const nowSec = Math.floor(Date.now() / 1000);
    db.prepare(
      `INSERT INTO sync_events (event_id, device_id, entity_type, entity_id, action, payload, created_at, sync_status)
       VALUES ('ev-bulk-empty-guard', ?, 'inventory_count', '613BULKGUARD', 'INSERT', '{"counted":9}', ?, 'processed')`
    ).run(devId, nowSec);
    db.prepare(
      `INSERT INTO pending_mobile_counts (event_id, device_id, barcode, counted_quantity, status, created_at)
       VALUES ('ev-bulk-empty-guard', ?, '613BULKGUARD', 9, 'pending', ?)`
    ).run(devId, nowSec);

    const emptyBulk = await request(app)
      .post('/api/mobile/counts/bulk-approve')
      .set('x-test-role', 'manager')
      .send({ ids: [] });
    expect(emptyBulk.status).toBe(200);
    expect(emptyBulk.body.approvedCount).toBe(0);
    const stillPending = db
      .prepare("SELECT status FROM pending_mobile_counts WHERE event_id = 'ev-bulk-empty-guard'")
      .get();
    expect(stillPending.status).toBe('pending');

    const badIdsBulk = await request(app)
      .post('/api/mobile/counts/bulk-approve')
      .set('x-test-role', 'manager')
      .send({ ids: ['not-a-number', -5] });
    expect(badIdsBulk.status).toBe(400);
    expect(badIdsBulk.body.code).toBe('INVALID_COUNT_IDS');

    // Atomic transactional idempotency on POST /api/mobile/orders even under concurrent bursts
    const prodBc = '613M1BORDER01';
    createdBarcodes.push(prodBc);
    const prodIns = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock)
         VALUES ('سندويتش اختبار', ?, 100, 10000, 250, 25000, 10)`
      )
      .run(prodBc);
    const prodId = Number(prodIns.lastInsertRowid);
    const idemKey = `m1b-order-idem-${crypto.randomUUID()}`;
    createdIdempotencyKeys.push(idemKey);

    const [r1, r2] = await Promise.all([
      request(app)
        .post('/api/mobile/orders')
        .set('x-test-role', 'cashier')
        .set('x-idempotency-key', idemKey)
        .send({ orderType: 'takeaway', items: [{ productId: prodId, quantity: 2 }] }),
      request(app)
        .post('/api/mobile/orders')
        .set('x-test-role', 'cashier')
        .set('x-idempotency-key', idemKey)
        .send({ orderType: 'takeaway', items: [{ productId: prodId, quantity: 2 }] }),
    ]);

    expect([200, 201]).toContain(r1.status);
    expect([200, 201]).toContain(r2.status);
    expect(r1.body.id).toBe(r2.body.id);
    createdOrderIds.push(r1.body.id);

    const docCount = db
      .prepare('SELECT COUNT(*) AS cnt FROM documents WHERE id = ?')
      .get(r1.body.id).cnt;
    expect(docCount).toBe(1);
    const keyRow = db
      .prepare('SELECT document_id FROM idempotency_keys WHERE key = ?')
      .all(idemKey);
    expect(keyRow).toHaveLength(1);
  });

  it('8. Enforces per-device and pairing-exchange rate limits with 429 TOO_MANY_ATTEMPTS', () => {
    const limiter = createWindowLimiter({
      maxRequests: 2,
      windowMs: 60_000,
      keyFn: req => `${req.ip}:${req.headers['x-device-id'] || 'anon'}`,
    });

    const invoke = (ip, deviceId) => {
      const headers = {};
      let statusCode = 200;
      let body = null;
      let nextCalled = false;
      const req = { ip, headers: { 'x-device-id': deviceId } };
      const res = {
        setHeader(k, v) {
          headers[k] = v;
        },
        status(code) {
          statusCode = code;
          return this;
        },
        json(b) {
          body = b;
          return this;
        },
      };
      limiter(req, res, () => {
        nextCalled = true;
      });
      return { nextCalled, statusCode, body, headers };
    };

    expect(invoke('192.168.1.5', 'dev-a').nextCalled).toBe(true);
    expect(invoke('192.168.1.5', 'dev-a').nextCalled).toBe(true);
    const blockedA = invoke('192.168.1.5', 'dev-a');
    expect(blockedA.nextCalled).toBe(false);
    expect(blockedA.statusCode).toBe(429);
    expect(blockedA.body.code).toBe('TOO_MANY_ATTEMPTS');

    // Different device on same LAN IP has its own bucket
    expect(invoke('192.168.1.5', 'dev-b').nextCalled).toBe(true);
  });
});
