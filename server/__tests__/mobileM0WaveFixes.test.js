const request = require('supertest');
const crypto = require('crypto');
const { app, db } = require('../index');
const ocrService = require('../services/ocrService');

describe('Mobile Wave M0 Server Fixes & Device Lifecycle', () => {
  const registeredIds = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const id of registeredIds.splice(0)) {
      db.prepare('DELETE FROM pending_mobile_counts WHERE device_id = ?').run(id);
      db.prepare('DELETE FROM sync_events WHERE device_id = ?').run(id);
      db.prepare('DELETE FROM pending_ocr_drafts WHERE device_id = ?').run(id);
      db.prepare('DELETE FROM mobile_devices WHERE device_id = ?').run(id);
    }
    db.prepare("DELETE FROM ghost_items WHERE barcode LIKE 'GHOST-M0-%'").run();
    db.prepare("DELETE FROM products WHERE barcode LIKE 'DEL-M0-%'").run();
  });

  it('GET /api/mobile/verify strictly verifies device_id + token instead of public health bypass', async () => {
    const reg = await request(app)
      .post('/api/mobile/register')
      .set('x-test-role', 'admin')
      .send({ device_id: 'm0-verify-dev', device_name: 'هاتف الفحص' });
    expect(reg.status).toBe(200);
    const token = reg.body.token;
    registeredIds.push('m0-verify-dev');

    const auditRow = db
      .prepare(
        "SELECT action, entity_id FROM audit_logs WHERE action = 'MOBILE_DEVICE_REGISTERED' AND entity_id = ?"
      )
      .get('m0-verify-dev');
    expect(auditRow).toBeTruthy();

    const wrongTok = await request(app)
      .get('/api/mobile/verify')
      .set('x-device-id', 'm0-verify-dev')
      .set('x-device-token', 'bad-token');
    expect(wrongTok.status).toBe(401);
    expect(wrongTok.body.verified).toBe(false);

    const unknownDev = await request(app)
      .get('/api/mobile/verify')
      .set('x-device-id', 'm0-does-not-exist')
      .set('x-device-token', 'some-token');
    expect(unknownDev.status).toBe(403);

    const okRes = await request(app)
      .get('/api/mobile/verify')
      .set('x-device-id', 'm0-verify-dev')
      .set('x-device-token', token);
    expect(okRes.status).toBe(200);
    expect(okRes.body.verified).toBe(true);
    expect(okRes.body.device?.device_id).toBe('m0-verify-dev');
  });

  it('manages mobile device lifecycle: list (no hash leak), block, and revoke', async () => {
    const devId = 'm0-lifecycle-dev';
    const reg = await request(app)
      .post('/api/mobile/register')
      .set('x-test-role', 'admin')
      .send({ device_id: devId, device_name: 'جهاز المخزن' });
    const token = reg.body.token;
    registeredIds.push(devId);

    const listRes = await request(app).get('/api/mobile/devices').set('x-test-role', 'manager');
    expect(listRes.status).toBe(200);
    const listed = listRes.body.devices.find(d => d.device_id === devId);
    expect(listed).toBeTruthy();
    expect(listed.is_active).toBe(true);
    expect(listed.auth_token_hash).toBeUndefined();

    // Non-admin cannot block
    const cashierBlock = await request(app)
      .patch(`/api/mobile/devices/${devId}`)
      .set('x-test-role', 'cashier')
      .send({ is_active: false });
    expect(cashierBlock.status).toBe(403);

    // Admin blocks device
    const blockRes = await request(app)
      .patch(`/api/mobile/devices/${devId}`)
      .set('x-test-role', 'admin')
      .send({ is_active: false });
    expect(blockRes.status).toBe(200);
    expect(blockRes.body.device.is_active).toBe(false);

    const blockedVerify = await request(app)
      .get('/api/mobile/verify')
      .set('x-device-id', devId)
      .set('x-device-token', token);
    expect(blockedVerify.status).toBe(403);

    // Re-enable then revoke
    const enableRes = await request(app)
      .patch(`/api/mobile/devices/${devId}`)
      .set('x-test-role', 'admin')
      .send({ is_active: true });
    expect(enableRes.status).toBe(200);

    const revokeRes = await request(app)
      .delete(`/api/mobile/devices/${devId}`)
      .set('x-test-role', 'admin');
    expect(revokeRes.status).toBe(200);
    expect(revokeRes.body.revoked).toBe(true);

    const row = db
      .prepare('SELECT is_active, auth_token_hash FROM mobile_devices WHERE device_id = ?')
      .get(devId);
    expect(row.is_active).toBe(0);
    expect(row.auth_token_hash).toBeNull();
  });

  it('GET /api/mobile/config returns store scale settings and whole-dinar rule', async () => {
    const devId = 'm0-config-dev';
    const reg = await request(app)
      .post('/api/mobile/register')
      .set('x-test-role', 'admin')
      .send({ device_id: devId, device_name: 'جهاز الإعدادات' });
    registeredIds.push(devId);

    const res = await request(app)
      .get('/api/mobile/config')
      .set('x-device-id', devId)
      .set('x-device-token', reg.body.token);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.config.weightPrefixes)).toBe(true);
    expect(Array.isArray(res.body.config.pricePrefixes)).toBe(true);
    expect(res.body.config.wholeDinarsOnly).toBe(true);
  });

  it('POST /api/mobile/push rejects malformed events with 400 INVALID_EVENT_PAYLOAD', async () => {
    const devId = 'm0-push-val-dev';
    const reg = await request(app)
      .post('/api/mobile/register')
      .set('x-test-role', 'admin')
      .send({ device_id: devId, device_name: 'جهاز التحقق' });
    const token = reg.body.token;
    registeredIds.push(devId);

    const badPayloads = [
      [{ entity_id: '123', action: 'INSERT', payload: { counted: 2 } }], // missing entity_type
      [
        {
          entity_type: 'inventory_count',
          entity_id: '123',
          action: 'INSERT',
          payload: { counted: -5 },
        },
      ],
      [
        {
          entity_type: 'inventory_count',
          entity_id: '123',
          action: 'INSERT',
          payload: { counted: 'abc' },
        },
      ],
      [
        {
          entity_type: 'inventory_count',
          entity_id: '123',
          action: 'INSERT',
          payload: { counted: 2 },
          created_at: 99999999999,
        },
      ],
    ];

    for (const events of badPayloads) {
      const res = await request(app)
        .post('/api/mobile/push')
        .set('x-device-token', token)
        .send({ device_id: devId, events });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('INVALID_EVENT_PAYLOAD');
    }
  });

  it('accepts >5MB JSON on POST /api/phone/ocr, persists draft, returns 422 on OCR failure, and exposes draft lifecycle', async () => {
    const devId = 'm0-ocr-dev';
    const reg = await request(app)
      .post('/api/mobile/register')
      .set('x-test-role', 'admin')
      .send({ device_id: devId, device_name: 'هاتف OCR' });
    const token = reg.body.token;
    registeredIds.push(devId);

    vi.spyOn(ocrService, 'scanSupplierInvoice').mockResolvedValueOnce({
      success: true,
      meta: { supplierName: 'مورد تجريبي' },
      products: [{ name: 'زيت 5 لتر', quantity: 4, buyPrice: 600 }],
      usedModel: 'mock-model',
    });

    // ~6MB base64 payload (exceeds old 5MB global JSON cap)
    const sixMbImage = 'A'.repeat(6 * 1024 * 1024);
    const res = await request(app)
      .post('/api/phone/ocr')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({ imageBase64: sixMbImage, mimeType: 'image/jpeg' });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.draftId).toBeGreaterThan(0);

    const listRes = await request(app).get('/api/phone/ocr-drafts').set('x-test-role', 'manager');
    expect(listRes.status).toBe(200);
    const draft = listRes.body.drafts.find(d => d.id === res.body.draftId);
    expect(draft).toBeTruthy();
    expect(draft.supplier_name).toBe('مورد تجريبي');
    expect(draft.product_count).toBe(1);

    const markRes = await request(app)
      .post(`/api/phone/ocr-drafts/${res.body.draftId}/status`)
      .set('x-test-role', 'manager')
      .send({ status: 'imported' });
    expect(markRes.status).toBe(200);
    expect(markRes.body.status).toBe('imported');

    // Failed OCR returns 422 with top-level error
    vi.spyOn(ocrService, 'scanSupplierInvoiceText').mockResolvedValueOnce({
      success: false,
      error: 'تعذرت قراءة النص',
    });
    const failRes = await request(app)
      .post('/api/phone/ocr')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({ text: 'غير واضح' });
    expect(failRes.status).toBe(422);
    expect(failRes.body.success).toBe(false);
    expect(failRes.body.error).toBe('تعذرت قراءة النص');
  });

  it('persists and reads /api/ghost-items after migration 0051', async () => {
    const postRes = await request(app)
      .post('/api/ghost-items')
      .set('x-test-role', 'manager')
      .send({ barcode: 'GHOST-M0-001', imageBase64: 'AAA=' });
    expect(postRes.status).toBe(200);
    expect(postRes.body.id).toBeGreaterThan(0);

    const getRes = await request(app).get('/api/ghost-items').set('x-test-role', 'manager');
    expect(getRes.status).toBe(200);
    expect(getRes.body.some(r => r.barcode === 'GHOST-M0-001')).toBe(true);
  });

  it('GET /api/mobile/counts/pending excludes deleted products from LEFT JOIN', async () => {
    const devId = 'm0-pending-del-dev';
    await request(app)
      .post('/api/mobile/register')
      .set('x-test-role', 'admin')
      .send({ device_id: devId, device_name: 'جهاز الجرد' });
    registeredIds.push(devId);

    db.prepare(
      `INSERT INTO products (name, barcode, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock, status)
       VALUES ('محذوف قديم', 'DEL-M0-999', 100, 150, 10000, 15000, 5, 0, 'deleted')`
    ).run();

    const eventId = `ev-del-${crypto.randomUUID()}`;
    db.prepare(
      `INSERT INTO sync_events (event_id, device_id, entity_type, entity_id, action, payload, created_at, sync_status)
       VALUES (?, ?, 'inventory_count', 'DEL-M0-999', 'INSERT', '{"counted":4}', ?, 'processed')`
    ).run(eventId, devId, Math.floor(Date.now() / 1000));
    db.prepare(
      `INSERT INTO pending_mobile_counts (event_id, device_id, barcode, counted_quantity, status, created_at)
       VALUES (?, ?, 'DEL-M0-999', 4, 'pending', ?)`
    ).run(eventId, devId, Math.floor(Date.now() / 1000));

    const res = await request(app).get('/api/mobile/counts/pending').set('x-test-role', 'manager');
    expect(res.status).toBe(200);
    const row = res.body.counts.find(c => c.event_id === eventId);
    expect(row).toBeTruthy();
    expect(row.product_id).toBeNull();
  });

  it('blocks mustChangeCredentials users from bypassing auth via fake device headers', async () => {
    const { authMiddleware } = require('../middleware/auth');
    const runMiddleware = (reqPath, headers = {}, query = {}, user = null) =>
      new Promise(resolve => {
        const req = { path: reqPath, headers, query, user };
        let statusCode = 200;
        let body = null;
        const res = {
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

    const restrictedUser = { id: 42, mustChangeCredentials: true, role: { name: 'admin' } };
    for (const [p, headers, query] of [
      ['/mobile/pull', { 'x-device-id': 'fake' }, { device_id: 'fake' }],
      ['/phone/ocr', { 'x-device-id': 'fake', 'x-device-token': 'fake' }, {}],
      ['/mobile/verify', { 'x-device-id': 'fake', 'x-device-token': 'fake' }, {}],
      ['/mobile/config', { 'x-device-id': 'fake', 'x-device-token': 'fake' }, {}],
    ]) {
      const outcome = await runMiddleware(p, headers, query, restrictedUser);
      expect(outcome.calledNext, `${p} must not bypass mustChangeCredentials`).toBe(false);
      expect(outcome.statusCode).toBe(403);
      expect(outcome.body.error).toBe('MUST_CHANGE_CREDENTIALS');
    }
  });
});
