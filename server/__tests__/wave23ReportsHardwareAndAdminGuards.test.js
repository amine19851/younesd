const request = require('supertest');
const { app, db } = require('../index');
const { calculateProfit, getTodayAlgiers } = require('../services/profitService');

describe('Wave 23 - Reports, Hardware Security & Last Admin Guards', () => {
  const today = getTodayAlgiers();

  beforeEach(() => {
    // Clean test tables
    db.prepare("DELETE FROM documents WHERE id LIKE 'W23-%'").run();
    db.prepare("DELETE FROM expenses WHERE id LIKE 'W23-%'").run();
    db.prepare('DELETE FROM products WHERE id >= 23000 AND id < 24000').run();
    db.prepare(
      "DELETE FROM audit_logs WHERE action IN ('CASH_DRAWER_OPEN', 'CASH_DRAWER_OPEN_FAILED')"
    ).run();
  });

  describe('1. profitService - Cash Flow, Purchases & Legacy Expenses', () => {
    it('accurately accounts for direct POS purchase documents in totalPurchases and cashFlow', () => {
      // Direct POS purchase (type='purchase')
      db.prepare(
        `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'W23-DOC-PUR-1',
        'purchase',
        `${today} 10:00:00`,
        5000,
        500000,
        'posted',
        JSON.stringify({ source: 'Server-Authoritative Purchase' }),
        JSON.stringify({})
      );

      // Normal sale
      db.prepare(
        `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'W23-DOC-SALE-1',
        'sale',
        `${today} 11:00:00`,
        8000,
        800000,
        'posted',
        JSON.stringify({
          cart: [
            {
              id: 'p1',
              name: 'Item 1',
              qty: 2,
              price: 4000,
              priceCents: 400000,
              cost: 2500,
              costCents: 250000,
            },
          ],
        }),
        JSON.stringify({})
      );

      const summary = calculateProfit({ from: today, to: today, db });
      expect(summary.totalPurchases).toBe(5000);
      expect(summary.revenue).toBe(8000);
      // cashFlow = netRevenue (8000) - totalPurchases (5000) - expenses (0) = 3000
      expect(summary.cashFlow).toBe(3000);
    });

    it('excludes voided returns (metadata.isVoided = 1) from profit and COGS restoration', () => {
      // Sale: 1 item for 1000 DA (cost 600 DA)
      db.prepare(
        `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'W23-DOC-SALE-V1',
        'sale',
        `${today} 10:00:00`,
        1000,
        100000,
        'posted',
        JSON.stringify({
          cart: [
            {
              id: 'p1',
              name: 'Item 1',
              qty: 1,
              price: 1000,
              priceCents: 100000,
              cost: 600,
              costCents: 60000,
            },
          ],
        }),
        JSON.stringify({})
      );

      // Return voided
      db.prepare(
        `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'W23-DOC-RET-VOID',
        'return',
        `${today} 11:00:00`,
        1000,
        100000,
        'posted',
        JSON.stringify({
          items: [{ productId: 'p1', qty: 1, lineRefundCents: 100000, lineCogsCents: 60000 }],
        }),
        JSON.stringify({ isVoided: 1 })
      );

      const summary = calculateProfit({ from: today, to: today, db });
      expect(summary.returnsTotal).toBe(0);
      expect(summary.revenue).toBe(1000);
      expect(summary.grossProfit).toBe(400); // 1000 - 600
    });

    it('reads legacy expenses with only amount populated using readMoneyCents', () => {
      db.prepare(
        `INSERT INTO expenses (id, date, category, amount, amountCents, notes)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run('W23-EXP-LEGACY', `${today} 12:00:00`, 'Utilities', 1500, 0, 'Electricity bill legacy');

      const summary = calculateProfit({ from: today, to: today, db });
      expect(summary.expenses).toBe(1500);
    });
  });

  describe('2. reportRoutes - Top Products Net of Returns, Low Stock & Valuation', () => {
    it('deducts returns from top-products to compute true net sales and rankings', async () => {
      // Product A: 10 sold, 8 returned -> net qty = 2
      db.prepare(
        `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'W23-SALE-A',
        'sale',
        `${today} 09:00:00`,
        10000,
        1000000,
        'posted',
        JSON.stringify({
          cart: [
            {
              id: 'W23-PA',
              name: 'Product A',
              qty: 10,
              price: 1000,
              priceCents: 100000,
              cost: 600,
              costCents: 60000,
            },
          ],
        }),
        JSON.stringify({})
      );

      db.prepare(
        `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'W23-RET-A',
        'return',
        `${today} 10:00:00`,
        8000,
        800000,
        'posted',
        JSON.stringify({
          items: [
            {
              productId: 'W23-PA',
              name: 'Product A',
              qty: 8,
              lineRefundCents: 800000,
              lineCogsCents: 480000,
            },
          ],
        }),
        JSON.stringify({})
      );

      // Product B: 5 sold, 0 returned -> net qty = 5
      db.prepare(
        `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'W23-SALE-B',
        'sale',
        `${today} 09:30:00`,
        5000,
        500000,
        'posted',
        JSON.stringify({
          cart: [
            {
              id: 'W23-PB',
              name: 'Product B',
              qty: 5,
              price: 1000,
              priceCents: 100000,
              cost: 500,
              costCents: 50000,
            },
          ],
        }),
        JSON.stringify({})
      );

      // Query top-products sorted by qty
      const res = await request(app)
        .get(`/api/reports/top-products?from=${today}&to=${today}&sortBy=qty`)
        .set('x-test-role', 'admin');

      expect(res.status).toBe(200);
      expect(res.body.items.length).toBe(2);
      // Product B must be #1 with 5 units
      expect(res.body.items[0].name).toBe('Product B');
      expect(res.body.items[0].qty).toBe(5);
      // Product A must be #2 with 2 units (10 - 8)
      expect(res.body.items[1].name).toBe('Product A');
      expect(res.body.items[1].qty).toBe(2);
      expect(res.body.items[1].revenue).toBe(2000); // 10000 - 8000
      expect(res.body.items[1].profit).toBe(800); // (2000 - 1200)
    });

    it('filters out archived and deleted products from low-stock radar', async () => {
      // Normal low stock product
      db.prepare(
        `INSERT INTO products (id, name, barcode, category, shopStock, warehouseStock, minStock, buyPrice, sellPrice, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(23001, 'Active Low Stock', 'BAR-W23-1', 'Snacks', 2, 0, 10, 50, 80, 'active');

      // Archived product with low stock
      db.prepare(
        `INSERT INTO products (id, name, barcode, category, shopStock, warehouseStock, minStock, buyPrice, sellPrice, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(23002, 'Archived Low Stock', 'BAR-W23-2', 'Snacks', 0, 0, 10, 50, 80, 'archived');

      // Deleted product with low stock
      db.prepare(
        `INSERT INTO products (id, name, barcode, category, shopStock, warehouseStock, minStock, buyPrice, sellPrice, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(23003, 'Deleted Low Stock', 'BAR-W23-3', 'Snacks', 0, 0, 10, 50, 80, 'deleted');

      const res = await request(app).get('/api/reports/low-stock').set('x-test-role', 'admin');

      expect(res.status).toBe(200);
      const items = res.body.items;
      expect(items.some(i => i.id === 23001)).toBe(true);
      expect(items.some(i => i.id === 23002)).toBe(false);
      expect(items.some(i => i.id === 23003)).toBe(false);
    });

    it('prevents negative valuation anomalies when products have negative stock (IAS 2)', async () => {
      // Product with negative stock
      db.prepare(
        `INSERT INTO products (id, name, barcode, category, shopStock, warehouseStock, buyPrice, buyPriceCents, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(23004, 'Negative Stock Item', 'BAR-W23-NEG', 'Anomalies', -10, 0, 100, 10000, 'active');

      // Product with normal stock
      db.prepare(
        `INSERT INTO products (id, name, barcode, category, shopStock, warehouseStock, buyPrice, buyPriceCents, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(23005, 'Positive Stock Item', 'BAR-W23-POS', 'Anomalies', 5, 0, 100, 10000, 'active');

      const res = await request(app).get('/api/reports/valuation').set('x-test-role', 'admin');

      expect(res.status).toBe(200);
      // Asset valuation on hand reflects non-negative physical stock: 5 * 100 = 500 DA (not negative!)
      const anomalies = res.body.byCategory['Anomalies'];
      expect(anomalies).toBeDefined();
      expect(anomalies.value).toBe(500);
      expect(anomalies.qty).toBe(5);
    });
  });

  describe('3. hardwareRoutes - Port Security & Cash Drawer Audit Pre-Pulse', () => {
    it('rejects disallowed ports with HTTP 400 across hardware endpoints', async () => {
      // Disallowed port: 22 (SSH)
      const resDrawer = await request(app)
        .post('/api/hardware/open-drawer')
        .set('x-test-role', 'admin')
        .send({ ip: '127.0.0.1', port: 22 });
      expect(resDrawer.status).toBe(400);
      expect(resDrawer.body.error).toContain('المنفذ المحدد (22) غير مسموح به');

      // Disallowed port: 3306 (MySQL)
      const resPrint = await request(app)
        .post('/api/hardware/print')
        .set('x-test-role', 'admin')
        .send({ ip: '127.0.0.1', port: 3306, data: 'dGVzdA==' });
      expect(resPrint.status).toBe(400);
      expect(resPrint.body.error).toContain('المنفذ المحدد (3306) غير مسموح به');

      // Disallowed port: 6379 (Redis)
      const resTest = await request(app)
        .post('/api/hardware/test-connection')
        .set('x-test-role', 'admin')
        .send({ ip: '127.0.0.1', port: 6379 });
      expect(resTest.status).toBe(400);
      expect(resTest.body.error).toContain('المنفذ المحدد (6379) غير مسموح به');
    });

    it('records initiated audit log and failure audit log when cash drawer network connection fails', async () => {
      // Port 59997 on 127.0.0.1 is not listening
      const res = await request(app)
        .post('/api/hardware/open-drawer')
        .set('x-test-role', 'admin')
        .send({ ip: '127.0.0.1', port: 59997, reason: 'Security Audit Test' });

      expect(res.status).toBe(502);

      // Verify audit logs table contains both CASH_DRAWER_OPEN and CASH_DRAWER_OPEN_FAILED
      const logs = db
        .prepare(
          "SELECT * FROM audit_logs WHERE action IN ('CASH_DRAWER_OPEN', 'CASH_DRAWER_OPEN_FAILED') ORDER BY id ASC"
        )
        .all();

      expect(logs.length).toBeGreaterThanOrEqual(2);
      const openAttempt = logs.find(l => l.action === 'CASH_DRAWER_OPEN');
      const openFailed = logs.find(l => l.action === 'CASH_DRAWER_OPEN_FAILED');

      expect(openAttempt).toBeDefined();
      expect(openAttempt.entity_type).toBe('hardware');
      expect(JSON.parse(openAttempt.details).status).toBe('initiated');

      expect(openFailed).toBeDefined();
      expect(openFailed.entity_type).toBe('hardware');
      expect(JSON.parse(openFailed.details).error).toBeDefined();
    });
  });

  describe('4. usersRoutes - Last Admin Protection', () => {
    beforeEach(() => {
      // Ensure clean state: delete extra test admins/users and keep main admin active
      db.prepare("DELETE FROM users WHERE username LIKE 'w23_%'").run();
      db.prepare('UPDATE users SET is_active = 1, role_id = 3 WHERE id = 1').run();
    });

    it('blocks downgrading the role or disabling the status of the only remaining active admin', async () => {
      // Query current active admin
      const admin = db
        .prepare(
          `SELECT u.id, u.username, r.name AS role, u.is_active
           FROM users u
           JOIN roles r ON r.id = u.role_id
           WHERE r.name = 'admin' AND u.is_active = 1 LIMIT 1`
        )
        .get();
      expect(admin).toBeDefined();

      // Ensure no other active admins exist
      const adminRoleId = db.prepare("SELECT id FROM roles WHERE name = 'admin'").get().id;
      const otherAdmins = db
        .prepare('SELECT id FROM users WHERE role_id = ? AND is_active = 1 AND id != ?')
        .all(adminRoleId, admin.id);
      for (const a of otherAdmins) {
        db.prepare('UPDATE users SET is_active = 0 WHERE id = ?').run(a.id);
      }

      // Attempt to downgrade to cashier
      const resDowngrade = await request(app)
        .put(`/api/users/${admin.id}`)
        .set('x-test-role', 'admin')
        .send({ role: 'cashier' });

      expect(resDowngrade.status).toBe(400);

      // Attempt to disable
      const resDisable = await request(app)
        .put(`/api/users/${admin.id}`)
        .set('x-test-role', 'admin')
        .send({ status: 'inactive' });

      expect(resDisable.status).toBe(400);

      for (const a of otherAdmins) {
        db.prepare('UPDATE users SET is_active = 1 WHERE id = ?').run(a.id);
      }
    });

    it('blocks deleting the last remaining active admin account', async () => {
      // Create a second non-admin user
      const cashier = db
        .prepare(
          `INSERT INTO users (full_name, username, pin_hash, password_hash, role_id, is_active, created_at)
           VALUES ('Cashier', 'w23_cashier', '!bcrypt-only!', 'hash', 1, 1, datetime('now'))`
        )
        .run();

      // Create an admin named w23_sole_admin
      const soleAdmin = db
        .prepare(
          `INSERT INTO users (full_name, username, pin_hash, password_hash, role_id, is_active, created_at)
           VALUES ('Sole Admin', 'w23_sole_admin', '!bcrypt-only!', 'hash', 3, 1, datetime('now'))`
        )
        .run();

      // Temporarily deactivate other admins
      const adminRoleId = db.prepare("SELECT id FROM roles WHERE name = 'admin'").get().id;
      const otherAdmins = db
        .prepare('SELECT id FROM users WHERE role_id = ? AND id != ?')
        .all(adminRoleId, soleAdmin.lastInsertRowid);
      for (const a of otherAdmins) {
        db.prepare('UPDATE users SET is_active = 0 WHERE id = ?').run(a.id);
      }

      // Attempt to delete sole admin
      const resDelete = await request(app)
        .delete(`/api/users/${soleAdmin.lastInsertRowid}`)
        .set('x-test-role', 'admin')
        .set('x-test-uid', String(cashier.lastInsertRowid)); // calling as another user so not self-delete

      expect(resDelete.status).toBe(400);
      expect(resDelete.body.code).toBe('LAST_ADMIN_PROTECTION');

      // Restore other admins
      for (const a of otherAdmins) {
        db.prepare('UPDATE users SET is_active = 1 WHERE id = ?').run(a.id);
      }
    });

    it('allows downgrading an admin when another active admin exists in the system', async () => {
      // Create admin 1 and admin 2
      const admin1 = db
        .prepare(
          `INSERT INTO users (full_name, username, pin_hash, password_hash, role_id, is_active, created_at)
           VALUES ('Admin One', 'w23_admin1', '!bcrypt-only!', 'hash', 3, 1, datetime('now'))`
        )
        .run();

      db.prepare(
        `INSERT INTO users (full_name, username, pin_hash, password_hash, role_id, is_active, created_at)
         VALUES ('Admin Two', 'w23_admin2', '!bcrypt-only!', 'hash', 3, 1, datetime('now'))`
      ).run();

      // Downgrade admin 1 to cashier
      const res = await request(app)
        .put(`/api/users/${admin1.lastInsertRowid}`)
        .set('x-test-role', 'admin')
        .send({ role: 'cashier' });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    });
  });
});
