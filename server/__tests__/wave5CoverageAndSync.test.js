const request = require('supertest');
const crypto = require('crypto');
const { app } = require('../index');
const { db } = require('../db');

describe('Wave 5 Backend Sync, Mobile Routes & Suspended Carts Coverage', () => {
  let prodId;

  beforeAll(() => {
    const prodRes = db
      .prepare(
        `INSERT INTO products (name, barcode, wholesaleBarcode, buyPriceCents, sellPriceCents, wholesalePriceCents, shopStock, warehouseStock, metadata, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'good')`
      )
      .run(
        'SyncTestProduct',
        'SYNC-BAR-001',
        'SYNC-WHL-001',
        10000,
        15000,
        13000,
        20,
        5,
        JSON.stringify({ additionalBarcodes: ['SYNC-ALT-001'] })
      );
    prodId = Number(prodRes.lastInsertRowid);

    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT OR IGNORE INTO suppliers (id, name, status, balanceCents) VALUES (?, ?, ?, ?)`
    ).run('sup-sync-1', 'مورد المزامنة', 'active', 0);

    db.prepare(
      `INSERT OR IGNORE INTO purchase_orders (id, supplierId, date, status, totalAmountCents)
       VALUES (?, ?, ?, 'pending', ?)`
    ).run('po-sync-1', 'sup-sync-1', nowIso, 10000);

    db.prepare(
      `INSERT OR IGNORE INTO supplier_invoices (id, supplierId, purchaseOrderId, date, status, totalAmountCents, paidAmountCents, dueAmountCents)
       VALUES (?, ?, ?, ?, 'unpaid', ?, 0, ?)`
    ).run('sinv-sync-1', 'sup-sync-1', 'po-sync-1', nowIso, 10000, 10000);
  });

  afterAll(() => {
    try {
      db.prepare("DELETE FROM ledger WHERE id LIKE 'w5-%' OR documentRef LIKE 'w5-%'").run();
      db.prepare('DELETE FROM products WHERE id = ?').run(prodId);
      db.prepare('DELETE FROM supplier_invoices WHERE id = ?').run('sinv-sync-1');
      db.prepare('DELETE FROM purchase_orders WHERE id = ?').run('po-sync-1');
      db.prepare('DELETE FROM suppliers WHERE id = ?').run('sup-sync-1');
      db.prepare(
        "DELETE FROM documents WHERE id LIKE 'w5-%' OR type IN ('dine_in_order', 'mobile_order')"
      ).run();
    } catch {
      // ignore cleanup failures
    }
  });

  describe('1. Cursor-based Sync Routes (/api/sync/*)', () => {
    it('syncs products with full scan, since cursor, and since+last_id cursor', async () => {
      const fullRes = await request(app)
        .get('/api/sync/products?limit=10')
        .set('x-test-role', 'cashier');
      expect(fullRes.status).toBe(200);
      expect(Array.isArray(fullRes.body.products)).toBe(true);
      expect(fullRes.body.nextCursor).toBeDefined();

      const sinceRes = await request(app)
        .get('/api/sync/products?since=2020-01-01T00:00:00.000Z&limit=10')
        .set('x-test-role', 'cashier');
      expect(sinceRes.status).toBe(200);

      const cursorRes = await request(app)
        .get('/api/sync/products?since=2020-01-01T00:00:00.000Z&last_id=0&limit=5')
        .set('x-test-role', 'cashier');
      expect(cursorRes.status).toBe(200);
    });

    it('syncs suppliers and customers with cursor parameters', async () => {
      const supFull = await request(app)
        .get('/api/sync/suppliers?limit=10')
        .set('x-test-role', 'cashier');
      expect(supFull.status).toBe(200);
      expect(supFull.body.suppliers.some(s => s.id === 'sup-sync-1')).toBe(true);

      const supCursor = await request(app)
        .get('/api/sync/suppliers?since=2020-01-01&last_id=a')
        .set('x-test-role', 'cashier');
      expect(supCursor.status).toBe(200);

      const custFull = await request(app)
        .get('/api/sync/customers?limit=10')
        .set('x-test-role', 'cashier');
      expect(custFull.status).toBe(200);
      expect(Array.isArray(custFull.body.customers)).toBe(true);

      const custCursor = await request(app)
        .get('/api/sync/customers?since=2020-01-01&last_id=1')
        .set('x-test-role', 'cashier');
      expect(custCursor.status).toBe(200);
    });

    it('enforces role checks and supports cursor sync on documents, ledger, POs, and supplier invoices', async () => {
      const docDenied = await request(app).get('/api/sync/documents').set('x-test-role', 'cashier');
      expect(docDenied.status).toBe(403);

      const docOk = await request(app)
        .get('/api/sync/documents?limit=20')
        .set('x-test-role', 'manager');
      expect(docOk.status).toBe(200);
      expect(Array.isArray(docOk.body.documents)).toBe(true);

      const docCursor = await request(app)
        .get('/api/sync/documents?since=2020-01-01&last_id=0')
        .set('x-test-role', 'admin');
      expect(docCursor.status).toBe(200);

      const ledgerDenied = await request(app).get('/api/sync/ledger').set('x-test-role', 'manager');
      expect(ledgerDenied.status).toBe(403);

      const ledgerOk = await request(app)
        .get('/api/sync/ledger?since=2020-01-01&last_id=0')
        .set('x-test-role', 'admin');
      expect(ledgerOk.status).toBe(200);

      const poRes = await request(app)
        .get('/api/sync/purchase-orders?since=2020-01-01&last_id=a')
        .set('x-test-role', 'manager');
      expect(poRes.status).toBe(200);

      const siRes = await request(app)
        .get('/api/sync/supplier-invoices?since=2020-01-01&last_id=a')
        .set('x-test-role', 'manager');
      expect(siRes.status).toBe(200);
    });
  });

  describe('2. Mobile Gateway & Inventory Barcode Lookup (/api/mobile/*)', () => {
    it('returns mobile health status and looks up primary, wholesale, and additional barcodes', async () => {
      const health = await request(app).get('/api/mobile/health').set('x-test-role', 'cashier');
      expect(health.status).toBe(200);
      expect(health.body.success).toBe(true);

      const byPrimary = await request(app)
        .get('/api/mobile/inventory/SYNC-BAR-001')
        .set('x-test-role', 'cashier');
      expect(byPrimary.status).toBe(200);
      expect(byPrimary.body.name).toBe('SyncTestProduct');

      const byWholesale = await request(app)
        .get('/api/mobile/inventory/SYNC-WHL-001')
        .set('x-test-role', 'cashier');
      expect(byWholesale.status).toBe(200);

      const byAdditional = await request(app)
        .get('/api/mobile/inventory/SYNC-ALT-001')
        .set('x-test-role', 'cashier');
      expect(byAdditional.status).toBe(200);
      expect(byAdditional.body.id).toBe(prodId);

      const notFound = await request(app)
        .get('/api/mobile/inventory/NO-SUCH-BARCODE')
        .set('x-test-role', 'cashier');
      expect(notFound.status).toBe(404);
    });

    it('creates dine-in mobile orders idempotently with server pricing and lists active tables', async () => {
      const badBody = await request(app)
        .post('/api/mobile/orders')
        .set('x-test-role', 'cashier')
        .send({ items: [] });
      expect(badBody.status).toBe(400);

      const badProd = await request(app)
        .post('/api/mobile/orders')
        .set('x-test-role', 'cashier')
        .send({ items: [{ productId: 99999999, quantity: 1 }] });
      expect(badProd.status).toBe(400);

      const idempKey = `mob-order-${crypto.randomUUID()}`;
      const createRes = await request(app)
        .post('/api/mobile/orders')
        .set('x-test-role', 'cashier')
        .set('x-idempotency-key', idempKey)
        .send({
          tableId: 'T-12',
          orderType: 'dine_in',
          items: [{ productId: prodId, quantity: 2 }],
        });
      expect(createRes.status).toBe(201);
      expect(createRes.body.amountCents).toBe(30000);

      // Idempotent retry returns 200 with same id
      const retryRes = await request(app)
        .post('/api/mobile/orders')
        .set('x-test-role', 'cashier')
        .set('x-idempotency-key', idempKey)
        .send({
          tableId: 'T-12',
          orderType: 'dine_in',
          items: [{ productId: prodId, quantity: 2 }],
        });
      expect(retryRes.status).toBe(200);
      expect(retryRes.body.id).toBe(createRes.body.id);

      const activeRes = await request(app)
        .get('/api/mobile/tables/active')
        .set('x-test-role', 'cashier');
      expect(activeRes.status).toBe(200);
      expect(activeRes.body.some(t => t.id === createRes.body.id)).toBe(true);
    });

    it('handles authenticated mobile live-scan and rejects unverified device tokens', async () => {
      const regRes = await request(app)
        .post('/api/mobile/register')
        .set('x-test-role', 'admin')
        .send({ device_id: 'w5-live-scanner', device_name: 'Wave5 Scanner' });
      expect(regRes.status).toBe(200);
      const token = regRes.body.token;

      const failScan = await request(app)
        .post('/api/mobile/live-scan')
        .set('x-test-role', 'admin')
        .send({ device_id: 'w5-live-scanner', barcode: 'SYNC-BAR-001', token: 'bad-token' });
      expect(failScan.status).toBe(401);

      const okScan = await request(app)
        .post('/api/mobile/live-scan')
        .set('x-test-role', 'admin')
        .set('x-device-token', token)
        .send({ device_id: 'w5-live-scanner', barcode: 'SYNC-BAR-001' });
      expect(okScan.status).toBe(200);
      expect(okScan.body.success).toBe(true);
    });
  });

  describe('3. Suspended Carts Routes & APK Download Guard', () => {
    it('suspends, lists, resumes, and handles cancellation for carts', async () => {
      const suspendRes = await request(app)
        .post('/api/carts/suspend')
        .set('x-test-role', 'admin')
        .set('x-test-uid', '1')
        .send({
          items: [{ productId: prodId, name: 'SyncTestProduct', qty: 1, sellPriceCents: 15000 }],
          note: 'انتظار زبون',
          paymentMethod: 'cash',
        });
      expect(suspendRes.status).toBe(201);
      const cartId = suspendRes.body.suspendedCartId;

      const listRes = await request(app)
        .get('/api/carts/suspended')
        .set('x-test-role', 'admin')
        .set('x-test-uid', '1');
      expect(listRes.status).toBe(200);
      expect(Array.isArray(listRes.body.carts)).toBe(true);

      const resumeRes = await request(app)
        .post(`/api/carts/${cartId}/resume`)
        .set('x-test-role', 'admin')
        .set('x-test-uid', '1');
      expect(resumeRes.status).toBe(200);

      // Missing cart on cancel returns 409
      const missingCancel = await request(app)
        .post(`/api/carts/nonexistent-cart/cancel`)
        .set('x-test-role', 'admin')
        .set('x-test-uid', '1');
      expect(missingCancel.status).toBe(409);
    });

    it('returns clean 404 JSON on GET /download-app when public/app.apk is missing', async () => {
      const res = await request(app).get('/download-app');
      expect([200, 404]).toContain(res.status);
      if (res.status === 404) {
        expect(res.body.error).toBeDefined();
      }
    });
  });

  describe('4. General Routes: Ledger, Documents, Transactions & Balanced Deposit', () => {
    it('validates deposit invariants, creates balanced deposit idempotently, and queries paginated general routes', async () => {
      const noKey = await request(app)
        .post('/api/documents/deposit')
        .set('x-test-role', 'admin')
        .send({ newDoc: {}, entries: [] });
      expect(noKey.status).toBe(400);

      const badBody = await request(app)
        .post('/api/documents/deposit')
        .set('x-test-role', 'admin')
        .set('x-idempotency-key', `dep-bad-${crypto.randomUUID()}`)
        .send({ newDoc: { id: 'w5-dep-bad' }, entries: [] });
      expect(badBody.status).toBe(400);

      const fractional = await request(app)
        .post('/api/documents/deposit')
        .set('x-test-role', 'admin')
        .set('x-idempotency-key', `dep-frac-${crypto.randomUUID()}`)
        .send({
          newDoc: { id: 'w5-dep-frac', type: 'deposit', date: '2026-11-18', amount: 10.5 },
          entries: [{ id: 'w5-e0', date: '2026-11-18', account: 'cash', debit: 10.5, credit: 0 }],
        });
      expect(fractional.status).toBe(400);

      const unbalanced = await request(app)
        .post('/api/documents/deposit')
        .set('x-test-role', 'admin')
        .set('x-idempotency-key', `dep-unb-${crypto.randomUUID()}`)
        .send({
          newDoc: { id: 'w5-dep-unb', type: 'deposit', date: '2026-11-18', amount: 500 },
          entries: [
            { id: 'w5-e1', date: '2026-11-18', account: 'cash', debit: 500, credit: 0 },
            { id: 'w5-e2', date: '2026-11-18', account: 'capital', debit: 0, credit: 100 },
          ],
        });
      expect(unbalanced.status).toBe(400);

      const depKey = `dep-ok-${crypto.randomUUID()}`;
      const depDocId = `w5-dep-${crypto.randomUUID().slice(0, 8)}`;
      const payload = {
        newDoc: {
          id: depDocId,
          type: 'deposit',
          date: '2026-11-18 12:00:00',
          amount: 1000,
          details: { note: 'تغذية الصندوق' },
          metadata: { source: 'owner' },
        },
        entries: [
          {
            id: `w5-l1-${depDocId}`,
            date: '2026-11-18 12:00:00',
            account: 'cash',
            debit: 1000,
            credit: 0,
            description: 'إيداع نقدي',
          },
          {
            id: `w5-l2-${depDocId}`,
            date: '2026-11-18 12:00:00',
            account: 'capital',
            debit: 0,
            credit: 1000,
            description: 'رأس مال',
          },
        ],
      };

      const depRes = await request(app)
        .post('/api/documents/deposit')
        .set('x-test-role', 'admin')
        .set('x-idempotency-key', depKey)
        .send(payload);
      expect(depRes.status).toBe(200);
      expect(depRes.body.success).toBe(true);

      const depDup = await request(app)
        .post('/api/documents/deposit')
        .set('x-test-role', 'admin')
        .set('x-idempotency-key', depKey)
        .send(payload);
      expect(depDup.status).toBe(200);
      expect(depDup.body.duplicate).toBe(true);

      // Query ledger (paginated + filters + non-paginated)
      const ledPag = await request(app)
        .get(
          '/api/ledger?paginated=1&account=cash&from=2020-01-01&to=2030-01-01&before=2030-01-01&lastId=z&limit=1'
        )
        .set('x-test-role', 'admin');
      expect(ledPag.status).toBe(200);
      expect(Array.isArray(ledPag.body.items)).toBe(true);

      const ledFlat = await request(app)
        .get('/api/ledger?before=2030-01-01')
        .set('x-test-role', 'admin');
      expect(ledFlat.status).toBe(200);
      expect(Array.isArray(ledFlat.body)).toBe(true);

      // Query documents (by id, 404, paginated + filters, flat)
      const docFound = await request(app)
        .get(`/api/documents/${depDocId}`)
        .set('x-test-role', 'manager');
      expect(docFound.status).toBe(200);
      expect(docFound.body.id).toBe(depDocId);

      const docMissing = await request(app)
        .get('/api/documents/does-not-exist-w5')
        .set('x-test-role', 'manager');
      expect(docMissing.status).toBe(404);

      const docsPag = await request(app)
        .get(
          `/api/documents?paginated=1&excludeCarts=1&type=deposit&status=مكتملة&from=2020-01-01&to=2030-01-01&search=${depDocId}&before=2030-01-01&lastId=z&limit=5`
        )
        .set('x-test-role', 'manager');
      expect(docsPag.status).toBe(200);
      expect(docsPag.body.items.some(d => d.id === depDocId)).toBe(true);

      const docsFlat = await request(app)
        .get('/api/documents?before=2030-01-01')
        .set('x-test-role', 'manager');
      expect(docsFlat.status).toBe(200);

      // Query transactions (paginated + flat)
      const txPag = await request(app)
        .get('/api/transactions?paginated=1&before=2030-01-01&limit=5')
        .set('x-test-role', 'manager');
      expect(txPag.status).toBe(200);

      const txFlat = await request(app).get('/api/transactions').set('x-test-role', 'manager');
      expect(txFlat.status).toBe(200);
    });

    it('[F-10] separates soft-deleted/archived products, customers, and suppliers into deletedIds on /api/sync/*', async () => {
      const uniqueTs = Date.now();
      const delProdId = db
        .prepare(
          `INSERT INTO products (name, barcode, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, status, updated_at)
           VALUES (?, ?, 10, 20, 1000, 2000, 0, 'deleted', datetime('now'))`
        )
        .run(`Deleted Sync Item ${uniqueTs}`, `BAR-DEL-${uniqueTs}`).lastInsertRowid;

      const archCustId = db
        .prepare(
          `INSERT INTO customers (name, phone, status, updated_at)
           VALUES (?, ?, 'archived', datetime('now'))`
        )
        .run(`Archived Client ${uniqueTs}`, `0555${String(uniqueTs).slice(-6)}`).lastInsertRowid;

      const archSupId = `sup-arch-${uniqueTs}`;
      db.prepare(
        `INSERT INTO suppliers (id, name, isArchived, updated_at)
         VALUES (?, ?, 1, datetime('now'))`
      ).run(archSupId, `Archived Supplier ${uniqueTs}`);

      const prodRes = await request(app)
        .get('/api/sync/products?since=2020-01-01&limit=500')
        .set('x-test-role', 'cashier');
      expect(prodRes.status).toBe(200);
      expect(prodRes.body.deletedIds).toContain(Number(delProdId));
      expect(prodRes.body.products.some(p => Number(p.id) === Number(delProdId))).toBe(false);

      const custRes = await request(app)
        .get('/api/sync/customers?since=2020-01-01&limit=500')
        .set('x-test-role', 'cashier');
      expect(custRes.status).toBe(200);
      expect(custRes.body.deletedIds).toContain(Number(archCustId));
      expect(custRes.body.customers.some(c => Number(c.id) === Number(archCustId))).toBe(false);

      const supRes = await request(app)
        .get('/api/sync/suppliers?since=2020-01-01&limit=500')
        .set('x-test-role', 'cashier');
      expect(supRes.status).toBe(200);
      expect(supRes.body.deletedIds).toContain(archSupId);
      expect(supRes.body.suppliers.some(s => s.id === archSupId)).toBe(false);
    });
  });
});
