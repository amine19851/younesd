const request = require('supertest');
const { app } = require('../index');
const { db } = require('../db');
const {
  MAX_IMPORT_ROWS_PER_REQUEST,
  emitCustomersImportRealtime,
  emitProductsImportRealtime,
} = require('../services/importService');

describe('Wave A: Import Batch Idempotency, Batch ID Provenance, Row Limits & Realtime Backpressure', () => {
  beforeAll(() => {
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (1, 'admin', '["*"]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO users (id, username, full_name, pin_hash, role_id, is_active, created_at)
       VALUES (1, 'import_admin', 'مدير الاستيراد', 'hash', 1, 1, '2026-01-01T00:00:00Z')`
    ).run();
  });

  beforeEach(() => {
    db.prepare("DELETE FROM import_batches WHERE batch_id LIKE 'WA-%'").run();
    db.prepare(
      "DELETE FROM stock_ledger WHERE created_by IN ('import_admin', 'test_user', 'system')"
    ).run();
    db.prepare(
      "DELETE FROM ledger WHERE documentRef LIKE 'DOC-OPN-%' OR documentRef LIKE 'DOC-INV-CSV-%'"
    ).run();
    db.prepare("DELETE FROM documents WHERE id LIKE 'DOC-OPN-%' OR id LIKE 'DOC-INV-CSV-%'").run();
    db.prepare("DELETE FROM customers WHERE import_batch_id LIKE 'WA-%'").run();
    db.prepare("DELETE FROM products WHERE import_batch_id LIKE 'WA-%'").run();
  });

  it('prevents duplicate phoneless customers & double opening debt GL entries when re-sending same batch / idempotency key', async () => {
    const batchId = 'WA-CUST-PHONELESS-1';
    const idemKey = `${batchId}:chunk:0`;
    const payload = {
      importBatchId: batchId,
      customers: [
        { row: 2, name: 'زبون بدون هاتف 1', phone: '', debt: 500, creditLimit: 2000 },
        { row: 3, name: 'زبون بدون هاتف 2', phone: '', debt: 250 },
      ],
    };

    const res1 = await request(app)
      .post('/api/import/customers')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .set('Idempotency-Key', idemKey)
      .send(payload);

    expect(res1.status).toBe(200);
    expect(res1.body.success).toBe(true);
    expect(res1.body.duplicate).toBeUndefined();
    expect(res1.body.imported).toBe(2);
    expect(res1.body.importBatchId).toBe(batchId);

    const custCountAfter1 = db
      .prepare('SELECT COUNT(*) AS c FROM customers WHERE import_batch_id = ?')
      .get(batchId).c;
    const docsCountAfter1 = db
      .prepare("SELECT COUNT(*) AS c FROM documents WHERE type = 'opening_balance'")
      .get().c;
    const ledgerCountAfter1 = db
      .prepare("SELECT COUNT(*) AS c FROM ledger WHERE documentRef LIKE 'DOC-OPN-%'")
      .get().c;

    expect(custCountAfter1).toBe(2);
    expect(docsCountAfter1).toBe(2);
    expect(ledgerCountAfter1).toBe(4);

    // Re-send the exact same request with the same Idempotency-Key
    const res2 = await request(app)
      .post('/api/import/customers')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .set('Idempotency-Key', idemKey)
      .send(payload);

    expect(res2.status).toBe(200);
    expect(res2.body.success).toBe(true);
    expect(res2.body.duplicate).toBe(true);
    expect(res2.body.imported).toBe(0);
    expect(res2.body.previousImported).toBe(2);

    const custCountAfter2 = db
      .prepare('SELECT COUNT(*) AS c FROM customers WHERE import_batch_id = ?')
      .get(batchId).c;
    const docsCountAfter2 = db
      .prepare("SELECT COUNT(*) AS c FROM documents WHERE type = 'opening_balance'")
      .get().c;
    const ledgerCountAfter2 = db
      .prepare("SELECT COUNT(*) AS c FROM ledger WHERE documentRef LIKE 'DOC-OPN-%'")
      .get().c;

    expect(custCountAfter2).toBe(2);
    expect(docsCountAfter2).toBe(2);
    expect(ledgerCountAfter2).toBe(4);

    // Also re-sending without Idempotency-Key header but with explicit importBatchId hits batch idempotency
    const batchOnlyPayload = {
      importBatchId: 'WA-CUST-BATCHONLY-1',
      customers: [{ row: 2, name: 'زبون بمفتاح دفعة فقط', phone: '', debt: 100 }],
    };
    const rBatch1 = await request(app)
      .post('/api/import/customers')
      .set('x-test-role', 'admin')
      .send(batchOnlyPayload);
    const rBatch2 = await request(app)
      .post('/api/import/customers')
      .set('x-test-role', 'admin')
      .send(batchOnlyPayload);

    expect(rBatch1.body.imported).toBe(1);
    expect(rBatch2.body.duplicate).toBe(true);
    expect(rBatch2.body.imported).toBe(0);
    expect(
      db
        .prepare('SELECT COUNT(*) AS c FROM customers WHERE import_batch_id = ?')
        .get('WA-CUST-BATCHONLY-1').c
    ).toBe(1);
  });

  it('records import_batch_id on products and replays product imports atomically without duplicate stock_ledger or documents', async () => {
    const batchId = 'WA-PROD-BATCH-1';
    const idemKey = `${batchId}:chunk:0`;
    const payload = {
      importBatchId: batchId,
      roundTo5: true,
      products: [
        { row: 2, name: 'منتج استيراد A', barcode: 'WA-BAR-001', price: 147, cost: 100, stock: 10 },
        { row: 3, name: 'منتج استيراد B', barcode: 'WA-BAR-002', price: 200, cost: 150, stock: 5 },
      ],
    };

    const res1 = await request(app)
      .post('/api/import/products')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .set('Idempotency-Key', idemKey)
      .send(payload);

    expect(res1.status).toBe(200);
    expect(res1.body.imported).toBe(2);
    expect(res1.body.importBatchId).toBe(batchId);
    expect(res1.body.adjustmentDocId).toMatch(/^DOC-INV-CSV-/);

    const savedProducts = db
      .prepare(
        'SELECT id, sellPrice, import_batch_id, updated_at FROM products WHERE import_batch_id = ? ORDER BY id'
      )
      .all(batchId);
    expect(savedProducts).toHaveLength(2);
    expect(savedProducts[0].sellPrice).toBe(150);
    expect(savedProducts[0].updated_at).toBeTruthy();

    const doc = db
      .prepare('SELECT metadata FROM documents WHERE id = ?')
      .get(res1.body.adjustmentDocId);
    expect(JSON.parse(doc.metadata).importBatchId).toBe(batchId);

    const docsBeforeReplay = db
      .prepare("SELECT COUNT(*) AS c FROM documents WHERE id LIKE 'DOC-INV-CSV-%'")
      .get().c;
    const stockLedgerBeforeReplay = db
      .prepare("SELECT COUNT(*) AS c FROM stock_ledger WHERE voucher_ref = 'CSV_IMPORT'")
      .get().c;

    const res2 = await request(app)
      .post('/api/import/products')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .set('Idempotency-Key', idemKey)
      .send(payload);

    expect(res2.status).toBe(200);
    expect(res2.body.duplicate).toBe(true);
    expect(res2.body.imported).toBe(0);
    expect(res2.body.previousImported).toBe(2);

    expect(
      db.prepare('SELECT COUNT(*) AS c FROM products WHERE import_batch_id = ?').get(batchId).c
    ).toBe(2);
    expect(
      db.prepare("SELECT COUNT(*) AS c FROM documents WHERE id LIKE 'DOC-INV-CSV-%'").get().c
    ).toBe(docsBeforeReplay);
    expect(
      db.prepare("SELECT COUNT(*) AS c FROM stock_ledger WHERE voucher_ref = 'CSV_IMPORT'").get().c
    ).toBe(stockLedgerBeforeReplay);
  });

  it('rejects requests exceeding MAX_IMPORT_ROWS_PER_REQUEST (limit + 1) with HTTP 400 IMPORT_ROW_LIMIT_EXCEEDED', async () => {
    const oversizedProducts = Array.from({ length: MAX_IMPORT_ROWS_PER_REQUEST + 1 }, (_, idx) => ({
      row: idx + 2,
      name: `P-${idx}`,
      barcode: `LIMIT-BAR-${idx}`,
      price: 100,
    }));

    const prodRes = await request(app)
      .post('/api/import/products')
      .set('x-test-role', 'admin')
      .send({ importBatchId: 'WA-LIMIT-PROD', products: oversizedProducts });

    expect(prodRes.status).toBe(400);
    expect(prodRes.body.code).toBe('IMPORT_ROW_LIMIT_EXCEEDED');
    expect(prodRes.body.maxRows).toBe(MAX_IMPORT_ROWS_PER_REQUEST);

    const oversizedCustomers = Array.from(
      { length: MAX_IMPORT_ROWS_PER_REQUEST + 1 },
      (_, idx) => ({
        row: idx + 2,
        name: `C-${idx}`,
        phone: '',
      })
    );

    const custRes = await request(app)
      .post('/api/import/customers')
      .set('x-test-role', 'admin')
      .send({ importBatchId: 'WA-LIMIT-CUST', customers: oversizedCustomers });

    expect(custRes.status).toBe(400);
    expect(custRes.body.code).toBe('IMPORT_ROW_LIMIT_EXCEEDED');
  });

  it('handles concurrent Promise.all retries safely and switches >200 opening docs realtime updates to bulk invalidation', async () => {
    const batchId = 'WA-CONCUR-1';
    const idemKey = `${batchId}:chunk:0`;
    const body = {
      importBatchId: batchId,
      customers: [{ row: 2, name: 'عميل متزامن', phone: '', debt: 300 }],
    };

    const [r1, r2] = await Promise.all([
      request(app)
        .post('/api/import/customers')
        .set('x-test-role', 'admin')
        .set('Idempotency-Key', idemKey)
        .send(body),
      request(app)
        .post('/api/import/customers')
        .set('x-test-role', 'admin')
        .set('Idempotency-Key', idemKey)
        .send(body),
    ]);

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    const totalReportedNew = Number(r1.body.imported) + Number(r2.body.imported);
    expect(totalReportedNew).toBe(1);
    expect(
      db.prepare('SELECT COUNT(*) AS c FROM customers WHERE import_batch_id = ?').get(batchId).c
    ).toBe(1);

    // Realtime backpressure check
    const mockIo = { emit: vi.fn() };
    emitCustomersImportRealtime(mockIo, db, {
      replay: false,
      body: { imported: 205 },
      openingDocIds: Array.from({ length: 205 }, (_, i) => `DOC-OPN-BULK-${i}`),
    });

    expect(mockIo.emit).toHaveBeenCalledWith('documents_updated', { refresh: true });
    expect(mockIo.emit).toHaveBeenCalledWith('ledger_updated', { refresh: true });
    expect(mockIo.emit).toHaveBeenCalledWith('customers_updated', { refresh: true });
    expect(mockIo.emit).not.toHaveBeenCalledWith('ledger_delta', expect.anything());

    // Replay should emit zero realtime events
    mockIo.emit.mockClear();
    emitProductsImportRealtime(mockIo, db, {
      replay: true,
      body: { imported: 0, createdProducts: [{ id: 1 }], adjustmentDocId: 'DOC-1' },
    });
    expect(mockIo.emit).not.toHaveBeenCalled();
  });
});
