const request = require('supertest');
const { app } = require('../index');
const { db } = require('../db');

describe('Wave C1: Structured errorDetails, Idempotent Replay Snapshot & Audit Metadata Provenance', () => {
  beforeAll(() => {
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (1, 'admin', '["*"]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO users (id, username, full_name, pin_hash, role_id, is_active, created_at)
       VALUES (1, 'wc1_admin', 'مدير الاختبار C1', 'hash', 1, 1, '2026-01-01T00:00:00Z')`
    ).run();
  });

  beforeEach(() => {
    db.prepare("DELETE FROM import_batches WHERE batch_id LIKE 'WC1-%'").run();
    db.prepare(
      "DELETE FROM audit_logs WHERE action IN ('IMPORT_PRODUCTS', 'IMPORT_CUSTOMERS') AND details LIKE '%WC1-%'"
    ).run();
    db.prepare("DELETE FROM stock_ledger WHERE created_by IN ('wc1_admin', 'test_user')").run();
    db.prepare("DELETE FROM products WHERE import_batch_id LIKE 'WC1-%'").run();
    db.prepare("DELETE FROM customers WHERE import_batch_id LIKE 'WC1-%'").run();
  });

  it('returns structured errorDetails alongside errors[], persists them on replay, and records sanitized importMeta in audit_logs for products', async () => {
    const batchId = 'WC1-PROD-001';
    const idemKey = `${batchId}:chunk:0`;
    const validSha = 'a'.repeat(64);

    const payload = {
      importBatchId: batchId,
      importMeta: {
        fileName: 'C:\\fakepath\\..\\../secret_dir/products_march_2026.csv',
        fileSha256: validSha.toUpperCase(),
        totalRows: 3,
      },
      products: [
        { row: 2, name: 'منتج C1 صالح', barcode: 'WC1-BAR-001', price: 120, cost: 90, stock: 5 },
        {
          row: 3,
          name: 'باركود مكرر بالملف',
          barcode: 'WC1-BAR-001',
          price: 150,
          cost: 100,
          stock: 2,
        },
        {
          row: 4,
          name: 'بيع أقل من التكلفة',
          barcode: 'WC1-BAR-002',
          price: 80,
          cost: 120,
          stock: 3,
        },
      ],
    };

    const res1 = await request(app)
      .post('/api/import/products')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .set('Idempotency-Key', idemKey)
      .send(payload);

    expect(res1.status).toBe(200);
    expect(res1.body.imported).toBe(1);
    expect(res1.body.skipped).toBe(2);
    expect(res1.body.errors).toEqual([
      'السطر 3: الباركود WC1-BAR-001 موجود مسبقاً',
      'السطر 4: سعر البيع أقل من سعر التكلفة',
    ]);
    expect(res1.body.errorDetails).toEqual([
      {
        row: 3,
        code: 'DUPLICATE_BARCODE_IN_FILE',
        message: 'الباركود WC1-BAR-001 موجود مسبقاً',
        name: 'باركود مكرر بالملف',
        barcode: 'WC1-BAR-001',
      },
      {
        row: 4,
        code: 'PRICE_BELOW_COST',
        message: 'سعر البيع أقل من سعر التكلفة',
        name: 'بيع أقل من التكلفة',
        barcode: 'WC1-BAR-002',
      },
    ]);

    const auditRow = db
      .prepare(
        "SELECT details FROM audit_logs WHERE action = 'IMPORT_PRODUCTS' AND details LIKE ? ORDER BY id DESC LIMIT 1"
      )
      .get(`%${batchId}%`);
    expect(auditRow).toBeDefined();
    const auditDetails = JSON.parse(auditRow.details);
    expect(auditDetails.fileName).toBe('products_march_2026.csv');
    expect(auditDetails.fileSha256).toBe(validSha);
    expect(auditDetails.totalRows).toBe(3);

    // Replay returns persisted errorDetails without duplicating imported products
    const res2 = await request(app)
      .post('/api/import/products')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .set('Idempotency-Key', idemKey)
      .send(payload);

    expect(res2.status).toBe(200);
    expect(res2.body.duplicate).toBe(true);
    expect(res2.body.errorDetails).toEqual(res1.body.errorDetails);
  });

  it('returns structured errorDetails for customers and drops malformed fileSha256 in audit_logs', async () => {
    const batchId = 'WC1-CUST-001';
    const res = await request(app)
      .post('/api/import/customers')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .set('Idempotency-Key', `${batchId}:chunk:0`)
      .send({
        importBatchId: batchId,
        importMeta: {
          fileName: 'clients.csv',
          fileSha256: 'not-a-valid-sha',
          totalRows: 2,
        },
        customers: [
          { row: 2, name: 'زبون C1 سليم', phone: '0551000099' },
          { row: 3, name: 'زبون بسقف سالب', phone: '0551000088', creditLimit: -50 },
        ],
      });

    expect(res.status).toBe(200);
    expect(res.body.imported).toBe(1);
    expect(res.body.skipped).toBe(1);
    expect(res.body.errorDetails).toEqual([
      {
        row: 3,
        code: 'INVALID_CREDIT_LIMIT',
        message: 'سقف الائتمان غير صالح',
        name: 'زبون بسقف سالب',
        phone: '0551000088',
      },
    ]);

    const auditRow = db
      .prepare(
        "SELECT details FROM audit_logs WHERE action = 'IMPORT_CUSTOMERS' AND details LIKE ? ORDER BY id DESC LIMIT 1"
      )
      .get(`%${batchId}%`);
    expect(auditRow).toBeDefined();
    const auditDetails = JSON.parse(auditRow.details);
    expect(auditDetails.fileName).toBe('clients.csv');
    expect(auditDetails.fileSha256).toBeUndefined();
    expect(auditDetails.totalRows).toBe(2);
  });

  it('normalizes legacy -0.00 float residue, DZD currency strings, and placeholder "0" phones without duplicate errors while rejecting true negative debt', async () => {
    const batchId = 'WC1-CUST-LEGACY-DZ';
    const res = await request(app)
      .post('/api/import/customers')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .set('Idempotency-Key', `${batchId}:chunk:0`)
      .send({
        importBatchId: batchId,
        importMeta: {
          fileName: 'shop_customers.xlsx',
          totalRows: 4,
          subDinarZeroedCount: 2,
          excludedPlaceholderCount: 1,
        },
        customers: [
          { row: 2, name: 'زبون صفر سالب عائم', phone: '0', debt: -0.0001 },
          { row: 3, name: 'زبون عملة نصية وهاتف وهمي ثان', phone: '0', debt: '6,920.00 دج' },
          { row: 4, name: 'زبون نص صفر سالب', phone: '-', debt: 'دج -0.00' },
          { row: 5, name: 'زبون دين سالب حقيقي', phone: '', debt: 'دج -150.00' },
        ],
      });

    expect(res.status).toBe(200);
    expect(res.body.imported).toBe(3);
    expect(res.body.skipped).toBe(1);
    expect(res.body.errorDetails).toEqual([
      {
        row: 5,
        code: 'NEGATIVE_DEBT',
        message: 'مبلغ الدين لا يمكن أن يكون سالباً',
        name: 'زبون دين سالب حقيقي',
      },
    ]);

    const importedRows = db
      .prepare(
        'SELECT name, phone, currentDebtCents FROM customers WHERE import_batch_id = ? ORDER BY id ASC'
      )
      .all(batchId);
    expect(importedRows).toEqual([
      { name: 'زبون صفر سالب عائم', phone: '', currentDebtCents: 0 },
      { name: 'زبون عملة نصية وهاتف وهمي ثان', phone: '', currentDebtCents: 692000 },
      { name: 'زبون نص صفر سالب', phone: '', currentDebtCents: 0 },
    ]);

    const auditRow = db
      .prepare(
        "SELECT details FROM audit_logs WHERE action = 'IMPORT_CUSTOMERS' AND details LIKE ? ORDER BY id DESC LIMIT 1"
      )
      .get(`%${batchId}%`);
    const auditDetails = JSON.parse(auditRow.details);
    expect(auditDetails.subDinarZeroedCount).toBe(2);
    expect(auditDetails.excludedPlaceholderCount).toBe(1);
  });
});
