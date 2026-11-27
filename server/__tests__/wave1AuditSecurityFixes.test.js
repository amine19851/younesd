const request = require('supertest');
const http = require('http');
const { io: Client } = require('socket.io-client');
const { app, db } = require('../index');
const { corsOptions } = require('../config/cors');
const { PUBLIC_PATHS } = require('../services/routeGuardAudit');
const { computeDisplayPairToken, initRealtime } = require('../services/socketService');
const { resetAttempts } = require('../services/loginThrottle');

describe('Wave 1 Remediation Security Verification', () => {
  beforeEach(() => {
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('requirePinForVoid', 'false')"
    ).run();
    db.prepare(
      `INSERT OR REPLACE INTO products (id, barcode, name, category, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, status)
       VALUES (9101, 'BAR-W1-9101', 'Test QuickReturn Item', 'Snacks', 100, 10000, 200, 20000, 20, 'active')`
    ).run();
  });

  afterEach(() => {
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('requirePinForVoid', 'false')"
    ).run();
    db.prepare('DELETE FROM documents WHERE idempotencyKey LIKE ?').run('w1-sec-%');
  });

  it('removes /ip from PUBLIC_PATHS and rejects unauthenticated requests in production mode', async () => {
    expect(PUBLIC_PATHS).not.toContain('/ip');
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const ipRes = await request(app).get('/api/ip');
      expect(ipRes.status).toBe(401);

      const netRes = await request(app).get('/api/system/network');
      expect(netRes.status).toBe(401);
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
  });

  it('includes x-device-token, x-device-id, and x-idempotency-key in CORS allowedHeaders', () => {
    const normalized = corsOptions.allowedHeaders.map(h => h.toLowerCase());
    expect(normalized).toContain('x-device-token');
    expect(normalized).toContain('x-device-id');
    expect(normalized).toContain('x-idempotency-key');
  });

  it('enforces role/IP guards on hardwareRoutes (/test-connection rejects cashier and blocks metadata IPs)', async () => {
    const cashierTest = await request(app)
      .post('/api/hardware/test-connection')
      .set('x-test-role', 'cashier')
      .send({ ip: '127.0.0.1', port: 9100 });
    expect(cashierTest.status).toBe(403);

    const metadataPrint = await request(app)
      .post('/api/hardware/print')
      .set('x-test-role', 'cashier')
      .send({ ip: '169.254.169.254', port: 9100, data: 'dGVzdA==' });
    expect(metadataPrint.status).toBe(400);
  });

  it('blocks cashier price inflation, non-whole dinars, and enforces requirePinForVoid on POST /api/returns/quick', async () => {
    const inflated = await request(app)
      .post('/api/returns/quick')
      .set('x-test-role', 'cashier')
      .send({
        cart: [{ id: 9101, qty: 1, price: 9000, priceCents: 900000 }],
        paymentMethod: 'cash',
        idempotencyKey: 'w1-sec-inflated-1',
      });
    expect(inflated.status).toBe(403);
    expect(inflated.body.code).toBe('RETURN_PRICE_EXCEEDS_CATALOG');

    const fractional = await request(app)
      .post('/api/returns/quick')
      .set('x-test-role', 'cashier')
      .send({
        cart: [{ id: 9101, qty: 1, priceCents: 15050 }],
        paymentMethod: 'cash',
        idempotencyKey: 'w1-sec-frac-1',
      });
    expect(fractional.status).toBe(400);
    expect(fractional.body.code).toBe('NON_WHOLE_DINAR_NOT_ALLOWED');

    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('requirePinForVoid', 'true')"
    ).run();
    const missingPin = await request(app)
      .post('/api/returns/quick')
      .set('x-test-role', 'cashier')
      .send({
        cart: [{ id: 9101, qty: 1 }],
        paymentMethod: 'cash',
        idempotencyKey: 'w1-sec-nopin-1',
      });
    expect(missingPin.status).toBe(403);
    expect(missingPin.body.code).toBe('VOID_PIN_REQUIRED');
  });

  it('requires valid pairToken or session for customer_display socket in production mode', async () => {
    const srv = http.createServer();
    const rt = initRealtime(srv);
    await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
    const port = srv.address().port;
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const noTokenClient = Client(`http://127.0.0.1:${port}`, {
        auth: { isCustomerDisplay: true, terminalId: 'term_w1' },
        transports: ['websocket'],
        reconnection: false,
      });
      await new Promise(resolve => {
        noTokenClient.on('connect_error', err => {
          expect(err.message).toMatch(/pairing token/i);
          noTokenClient.disconnect();
          resolve();
        });
      });

      const validToken = computeDisplayPairToken('term_w1');
      const okClient = Client(`http://127.0.0.1:${port}`, {
        auth: { isCustomerDisplay: true, terminalId: 'term_w1', pairToken: validToken },
        transports: ['websocket'],
        reconnection: false,
      });
      await new Promise((resolve, reject) => {
        okClient.on('connect', () => {
          expect(okClient.connected).toBe(true);
          okClient.disconnect();
          resolve();
        });
        okClient.on('connect_error', reject);
      });
    } finally {
      process.env.NODE_ENV = prevEnv;
      resetAttempts?.();
      await new Promise(resolve => rt.io.close(resolve));
      await new Promise(resolve => srv.close(resolve));
    }
  });
});
