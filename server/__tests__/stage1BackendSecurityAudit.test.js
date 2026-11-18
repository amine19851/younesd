const request = require('supertest');
const http = require('http');
const { io: Client } = require('socket.io-client');
const { app, db } = require('../index');
const { isSafeExternalUrl, downloadFile } = require('../routes/aiRoutes');
const {
  initRealtime,
  updateCustomerDisplay,
  getLatestCustomerDisplayState,
} = require('../services/socketService');

describe('Stage 1 Audit Fixes: Backend Security, RBAC, SSRF & Data Integrity', () => {
  beforeEach(() => {
    // Ensure remote lock is reset before each test
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('posRemoteLocked', 'false')"
    ).run();
  });

  describe('1. Customer RBAC for Cashiers & Algerian Tax Fields (NIF, NIS, RC, ART)', () => {
    it('allows cashier to GET /api/customers, POST payment, and GET ledger', async () => {
      // Create customer as manager
      const createRes = await request(app)
        .post('/api/customers')
        .set('x-test-role', 'manager')
        .send({
          name: 'مؤسسة الهضاب للجملة',
          phone: '0550123456',
          category: 'تاجر جملة',
          creditLimit: 50000,
          debt: 10000,
          nif: '000116012345678',
          nis: '000216012345678',
          rc: '16/00-1234567B20',
          art: '16012345678',
        });

      expect(createRes.status).toBe(200);
      expect(createRes.body.success).toBe(true);
      const cust = createRes.body.customer;
      expect(cust.nif).toBe('000116012345678');
      expect(cust.nis).toBe('000216012345678');
      expect(cust.rc).toBe('16/00-1234567B20');
      expect(cust.art).toBe('16012345678');

      // Update tax fields via PUT
      const updateRes = await request(app)
        .put(`/api/customers/${cust.id}`)
        .set('x-test-role', 'manager')
        .send({
          nif: '999888777666555',
          art: '16999999999',
        });
      expect(updateRes.status).toBe(200);
      expect(updateRes.body.customer.nif).toBe('999888777666555');
      expect(updateRes.body.customer.art).toBe('16999999999');
      expect(updateRes.body.customer.rc).toBe('16/00-1234567B20'); // preserved

      // Cashier can GET /api/customers
      const listRes = await request(app).get('/api/customers').set('x-test-role', 'cashier');
      expect(listRes.status).toBe(200);
      expect(Array.isArray(listRes.body)).toBe(true);

      // Cashier can POST /api/customers/:id/payment
      const payRes = await request(app)
        .post(`/api/customers/${cust.id}/payment`)
        .set('x-test-role', 'cashier')
        .send({
          amount: 2000,
          amountCents: 200000,
          idempotencyKey: `idem-stage1-pay-${Date.now()}`,
        });
      expect(payRes.status).toBe(200);
      expect(payRes.body.success).toBe(true);

      // Cashier can GET /api/customers/:id/ledger
      const ledgerRes = await request(app)
        .get(`/api/customers/${cust.id}/ledger`)
        .set('x-test-role', 'cashier');
      expect(ledgerRes.status).toBe(200);
      expect(Array.isArray(ledgerRes.body)).toBe(true);
    });
  });

  describe('2. Socket.IO Customer Display Spoofing Prevention', () => {
    let sockServer;
    let sockPort;
    let ioInstance;

    beforeAll(async () => {
      sockServer = http.createServer();
      const rt = initRealtime(sockServer);
      ioInstance = rt.io;
      await new Promise(resolve => {
        sockServer.listen(0, () => {
          sockPort = sockServer.address().port;
          resolve();
        });
      });
    });

    afterAll(async () => {
      if (ioInstance) await new Promise(resolve => ioInstance.close(resolve));
      if (sockServer) await new Promise(resolve => sockServer.close(resolve));
    });

    it('prevents unauthenticated customer_display socket from spoofing customer_display:update', async () => {
      updateCustomerDisplay({
        cart: [{ cartItemId: 'legit-1', name: 'خبز', price: 15, qty: 2 }],
        total: 30,
        isReturnMode: false,
        discount: 0,
      });

      const spoofClient = Client(`http://localhost:${sockPort}`, {
        auth: { isCustomerDisplay: true, role: 'customer_display' },
        transports: ['websocket'],
      });

      await new Promise(resolve => spoofClient.on('connect', resolve));

      // Attempt to overwrite state from a customer_display role socket
      spoofClient.emit('customer_display:update', {
        cart: [{ cartItemId: 'hacked', name: 'مزيف', price: 99999, qty: 1 }],
        total: 99999,
      });

      await new Promise(r => setTimeout(r, 150));

      const current = getLatestCustomerDisplayState();
      expect(current.total).toBe(30);
      expect(current.cart[0].name).toBe('خبز');

      spoofClient.disconnect();
    });
  });

  describe('3. Users Routes Role & Status Validation', () => {
    it('rejects invalid roles and invalid statuses in /api/users', async () => {
      const badCreate = await request(app).post('/api/users').set('x-test-role', 'admin').send({
        username: 'hacker_user',
        password: 'password123',
        role: 'super_root_hacker',
      });
      expect(badCreate.status).toBe(400);
      expect(badCreate.body.code).toBe('INVALID_ROLE');

      const info = db
        .prepare(
          `INSERT INTO users (full_name, username, pin_hash, password_hash, role_id, is_active, created_at)
           VALUES (?, ?, '!bcrypt-only!', ?, 1, 1, datetime('now'))`
        )
        .run(`valid_u_${Date.now()}`, `valid_u_${Date.now()}`, 'hash');

      const badUpdateStatus = await request(app)
        .put(`/api/users/${info.lastInsertRowid}`)
        .set('x-test-role', 'admin')
        .send({ status: 'corrupted_status' });
      expect(badUpdateStatus.status).toBe(400);
      expect(badUpdateStatus.body.code).toBe('INVALID_STATUS');
    });
  });

  describe('4. SSRF Protection & Redirect Limits in AI Image Downloader', () => {
    it('blocks internal, loopback, link-local, and non-HTTP URLs', () => {
      expect(isSafeExternalUrl('http://127.0.0.1:8080/secret.jpg')).toBe(false);
      expect(isSafeExternalUrl('http://localhost:3000/api/settings')).toBe(false);
      expect(isSafeExternalUrl('http://169.254.169.254/latest/meta-data/')).toBe(false);
      expect(isSafeExternalUrl('http://192.168.1.1/admin.png')).toBe(false);
      expect(isSafeExternalUrl('http://10.0.0.5/internal.png')).toBe(false);
      expect(isSafeExternalUrl('http://172.16.0.1/router.png')).toBe(false);
      expect(isSafeExternalUrl('file:///etc/passwd')).toBe(false);
      expect(isSafeExternalUrl('https://images.example.com/product.jpg')).toBe(true);
    });

    it('rejects downloadFile immediately on internal SSRF URL or excessive redirects', async () => {
      await expect(downloadFile('http://127.0.0.1/test.jpg', 'out.jpg')).rejects.toThrow(
        /SSRF protection/
      );
      await expect(downloadFile('https://images.example.com/a.jpg', 'out.jpg', 4)).rejects.toThrow(
        /Too many redirects/
      );
    });
  });

  describe('5. Mobile Sync Production Auth & Safe timingSafeEqual', () => {
    it('allows registered mobile device to push and pull in production mode using x-device-token and handles malformed token lengths safely', async () => {
      const regRes = await request(app)
        .post('/api/mobile/register')
        .set('x-test-role', 'admin')
        .send({
          device_id: 'prod-scanner-1',
          device_name: 'Prod Scanner 1',
        });
      expect(regRes.status).toBe(200);
      const deviceToken = regRes.body.token;

      const prevEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      try {
        // Unauthenticated pull without device credentials in production -> 401
        const unauthPull = await request(app).get('/api/mobile/pull');
        expect(unauthPull.status).toBe(401);

        // Authenticated pull with registered device_id and x-device-token -> 200
        const authPull = await request(app)
          .get('/api/mobile/pull?device_id=prod-scanner-1')
          .set('x-device-token', deviceToken);
        expect(authPull.status).toBe(200);
        expect(authPull.body.success).toBe(true);

        // Tamper auth_token_hash in DB to short string to verify no RangeError crash in timingSafeEqual
        db.prepare('UPDATE mobile_devices SET auth_token_hash = ? WHERE device_id = ?').run(
          'short_corrupted_hash',
          'prod-scanner-1'
        );
        const corruptedRes = await request(app)
          .post('/api/mobile/push')
          .set('x-device-token', deviceToken)
          .send({
            device_id: 'prod-scanner-1',
            events: [],
          });
        expect(corruptedRes.status).toBe(401);
      } finally {
        process.env.NODE_ENV = prevEnv;
      }
    });
  });

  describe('6. Bulk Customer & Product Import Fixes', () => {
    it('imports customers without maxCreditLimit SQLite error and populates cents columns', async () => {
      const uniquePhone = `0770${Math.floor(100000 + Math.random() * 900000)}`;
      const res = await request(app)
        .post('/api/import/customers')
        .set('x-test-role', 'admin')
        .send({
          customers: [
            {
              name: 'زبون مستورد تجريبي',
              phone: uniquePhone,
              address: 'وهران',
              creditLimit: 25000,
              debt: 4000,
            },
          ],
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.imported).toBe(1);

      const importedCust = db.prepare('SELECT * FROM customers WHERE phone = ?').get(uniquePhone);
      expect(importedCust).toBeDefined();
      expect(importedCust.name).toBe('زبون مستورد تجريبي');
      expect(importedCust.creditLimit).toBe(25000);
      expect(importedCust.creditLimitCents).toBe(2500000);
      expect(importedCust.currentDebt).toBe(4000);
      expect(importedCust.currentDebtCents).toBe(400000);
    });
  });

  describe('7. Persistent & Enforced Remote POS Lock', () => {
    it('persists remote lock state in settings and blocks /api/checkout with 423 when locked', async () => {
      // Lock POS remotely
      const lockRes = await request(app)
        .post('/api/phone/remote-lock')
        .set('x-test-role', 'admin')
        .send({ locked: true });
      expect(lockRes.status).toBe(200);
      expect(lockRes.body.locked).toBe(true);

      // Verify status endpoint reflects lock
      const statusRes = await request(app)
        .get('/api/phone/remote-status')
        .set('x-test-role', 'cashier');
      expect(statusRes.status).toBe(200);
      expect(statusRes.body.locked).toBe(true);

      // Attempt checkout while locked -> 423 POS_REMOTE_LOCKED
      const prodInfo = db
        .prepare(
          `INSERT INTO products (barcode, name, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock)
           VALUES (?, 'Locked Test Item', 100, 150, 10000, 15000, 50, 0)`
        )
        .run(`LOCK-BAR-${Date.now()}`);

      const checkoutRes = await request(app)
        .post('/api/checkout')
        .set('x-test-role', 'cashier')
        .send({
          idempotencyKey: `idem-lock-checkout-${Date.now()}`,
          items: [{ id: prodInfo.lastInsertRowid, name: 'Locked Test Item', qty: 1, price: 150 }],
          total: 150,
          paidAmount: 150,
          paymentMethod: 'cash',
        });

      expect(checkoutRes.status).toBe(423);
      expect(checkoutRes.body.code).toBe('POS_REMOTE_LOCKED');

      // Unlock POS
      const unlockRes = await request(app)
        .post('/api/phone/remote-lock')
        .set('x-test-role', 'admin')
        .send({ locked: false });
      expect(unlockRes.status).toBe(200);
      expect(unlockRes.body.locked).toBe(false);
    });
  });
});
