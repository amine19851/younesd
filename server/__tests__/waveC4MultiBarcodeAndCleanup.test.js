const request = require('supertest');
const { app, db } = require('../index');
const { findProductByBarcode } = require('../services/mobileCountService');

function cleanupWaveC4Fixtures() {
  db.prepare(
    "DELETE FROM document_items WHERE product_id IN (SELECT id FROM products WHERE barcode LIKE 'WC4-%')"
  ).run();
  db.prepare(
    "DELETE FROM product_daily_sales WHERE productId IN (SELECT id FROM products WHERE barcode LIKE 'WC4-%')"
  ).run();
  db.prepare(
    "DELETE FROM inventory_adjustments WHERE productId IN (SELECT id FROM products WHERE barcode LIKE 'WC4-%')"
  ).run();
  db.prepare(
    "DELETE FROM stock_ledger WHERE product_id IN (SELECT id FROM products WHERE barcode LIKE 'WC4-%')"
  ).run();
  db.prepare("DELETE FROM products WHERE barcode LIKE 'WC4-%'").run();
  db.prepare("DELETE FROM customers WHERE phone LIKE '05549%' OR name LIKE 'WC4-%'").run();
  db.prepare("DELETE FROM audit_logs WHERE details LIKE '%WC4-%' OR details LIKE '%wc4_%'").run();
  db.prepare("DELETE FROM idempotency_keys WHERE key LIKE 'WC4-%'").run();
}

describe('Wave C4: Multi-Barcode Persistence, Soft-Delete Mobile Lookup & Control Char Cleanup', () => {
  beforeEach(() => {
    cleanupWaveC4Fixtures();
  });

  afterEach(() => {
    cleanupWaveC4Fixtures();
  });

  it('findProductByBarcode skips deleted products, escapes LIKE wildcards, searches past 20 rows, and matches additionalBarcodes & packTiers', () => {
    const insertStmt = db.prepare(`
      INSERT INTO products (barcode, name, sellPrice, buyPrice, shopStock, warehouseStock, status, metadata)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    // 1. Deleted product must never resolve via primary barcode or additionalBarcodes
    insertStmt.run(
      'WC4-DEL-001',
      'Deleted Multi Product',
      200,
      150,
      5,
      0,
      'deleted',
      JSON.stringify({ additionalBarcodes: ['WC4-DEL-ALT'] })
    );
    expect(findProductByBarcode(db, 'WC4-DEL-001')).toBeNull();
    expect(findProductByBarcode(db, 'WC4-DEL-ALT')).toBeNull();

    // 2. Seed 25 active products whose metadata matches `%WC4-TARGET%` as a substring
    // so an un-scoped LIMIT 20 query would starve out the 26th matching row.
    for (let i = 1; i <= 25; i++) {
      insertStmt.run(
        `WC4-NOISE-${String(i).padStart(2, '0')}`,
        `Noise Item ${i}`,
        100,
        70,
        10,
        0,
        'active',
        JSON.stringify({ additionalBarcodes: [`WC4-TARGET-SUFFIX-${i}`] })
      );
    }

    // 3. Row 26+ contains exact target alias, trimmed whitespace alias, packTier barcode, and SQL wildcards `%` / `_`
    insertStmt.run(
      'WC4-TARGET-MAIN',
      'Target Multi Barcode Item',
      500,
      380,
      12,
      4,
      'active',
      JSON.stringify({
        additionalBarcodes: ['  WC4-TARGET  ', 'WC4_LITERAL_123'],
        packTiers: [{ name: 'علبة 6', barcode: 'WC4-TARGET-PACK', units: 6, price: 2900 }],
      })
    );

    const byTrimmedAlt = findProductByBarcode(db, 'WC4-TARGET');
    expect(byTrimmedAlt).not.toBeNull();
    expect(byTrimmedAlt.barcode).toBe('WC4-TARGET-MAIN');

    const byPackTier = findProductByBarcode(db, 'WC4-TARGET-PACK');
    expect(byPackTier).not.toBeNull();
    expect(byPackTier.barcode).toBe('WC4-TARGET-MAIN');

    const byLiteralUnderscore = findProductByBarcode(db, 'WC4_LITERAL_123');
    expect(byLiteralUnderscore).not.toBeNull();
    expect(byLiteralUnderscore.barcode).toBe('WC4-TARGET-MAIN');

    // Wildcard query string must NOT act as SQL wildcard `%` or `_`
    expect(findProductByBarcode(db, 'WC4%LITERAL%')).toBeNull();
    expect(findProductByBarcode(db, 'WC4_LITERAL_12_')).toBeNull();
  });

  it('imports hybrid additionalBarcodes (array & delimited string), scrubs control characters, persists metadata JSON, and logs C4 audit fields', async () => {
    const batchId = 'WC4-IMPORT-001';
    const res = await request(app)
      .post('/api/import/products')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .set('Idempotency-Key', `${batchId}:chunk:0`)
      .send({
        importBatchId: batchId,
        roundTo5: false,
        importMeta: {
          fileName: 'wc4_products.xlsx',
          totalRows: 2,
          negativeZeroedCount: 3,
          mergedMultiBarcodeGroups: 1,
        },
        products: [
          {
            row: 2,
            name: '  \u0000بيمو\u001a شوكولا\u0007  ',
            barcode: ' WC4-P1-MAIN\u0001 ',
            additionalBarcodes: ['WC4-P1-ALT1', 'WC4-P1-ALT2', 'WC4-P1-MAIN'],
            price: 100,
            cost: 70,
            stock: 5,
            warehouseStock: 2,
            category: 'حلويات\u0002',
          },
          {
            row: 3,
            name: 'عصير البرتقال',
            barcode: 'WC4-P2-MAIN',
            additionalBarcodes: 'WC4-P2-ALT1 | WC4-P2-ALT2; WC4-P2-ALT3\nWC4-P2-ALT4',
            price: 120,
            cost: 90,
            stock: 10,
          },
        ],
      });

    expect(res.status).toBe(200);
    expect(res.body.imported).toBe(2);
    expect(res.body.skipped).toBe(0);

    const p1 = db.prepare('SELECT * FROM products WHERE barcode = ?').get('WC4-P1-MAIN');
    const p2 = db.prepare('SELECT * FROM products WHERE barcode = ?').get('WC4-P2-MAIN');
    expect(p1).toBeDefined();
    expect(p2).toBeDefined();
    expect(p1.name).toBe('بيمو شوكولا');
    expect(p1.category).toBe('حلويات');
    expect(JSON.parse(p1.metadata)).toEqual({
      additionalBarcodes: ['WC4-P1-ALT1', 'WC4-P1-ALT2'],
    });
    expect(JSON.parse(p2.metadata)).toEqual({
      additionalBarcodes: ['WC4-P2-ALT1', 'WC4-P2-ALT2', 'WC4-P2-ALT3', 'WC4-P2-ALT4'],
    });

    // Newly imported secondary barcodes are immediately resolvable by mobile scanner lookup
    expect(findProductByBarcode(db, 'WC4-P1-ALT2')?.barcode).toBe('WC4-P1-MAIN');
    expect(findProductByBarcode(db, 'WC4-P2-ALT4')?.barcode).toBe('WC4-P2-MAIN');

    const auditRow = db
      .prepare(
        "SELECT details FROM audit_logs WHERE action = 'IMPORT_PRODUCTS' AND details LIKE ? ORDER BY id DESC LIMIT 1"
      )
      .get(`%${batchId}%`);
    expect(auditRow).toBeDefined();
    const auditDetails = JSON.parse(auditRow.details);
    expect(auditDetails.additionalBarcodeCount).toBe(6);
    expect(auditDetails.negativeZeroedCount).toBe(3);
    expect(auditDetails.mergedMultiBarcodeGroups).toBe(1);
  });

  it('rejects colliding additionalBarcodes inside file or against existing DB additional/packTier barcodes, and rejects negative stock server-side', async () => {
    db.prepare(
      `
      INSERT INTO products (barcode, name, sellPrice, buyPrice, shopStock, warehouseStock, status, metadata)
      VALUES (?, ?, ?, ?, ?, ?, 'active', ?)
    `
    ).run(
      'WC4-EXISTING-1',
      'Existing Pack Product',
      150,
      100,
      10,
      0,
      JSON.stringify({
        additionalBarcodes: ['WC4-DB-ALT'],
        packTiers: [{ name: 'كرتون 12', barcode: 'WC4-DB-PACK', units: 12, price: 1700 }],
      })
    );

    const batchId = 'WC4-COLLIDE-001';
    const res = await request(app)
      .post('/api/import/products')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .set('Idempotency-Key', `${batchId}:chunk:0`)
      .send({
        importBatchId: batchId,
        roundTo5: false,
        products: [
          {
            row: 2,
            name: 'Valid Base Row',
            barcode: 'WC4-BASE-1',
            additionalBarcodes: ['WC4-SHARED-ALT'],
            price: 100,
            cost: 60,
            stock: 4,
          },
          {
            row: 3,
            name: 'In-File Additional Collision',
            barcode: 'WC4-BASE-2',
            additionalBarcodes: ['WC4-SHARED-ALT'],
            price: 100,
            cost: 60,
            stock: 4,
          },
          {
            row: 4,
            name: 'DB PackTier Collision',
            barcode: 'WC4-BASE-3',
            additionalBarcodes: ['WC4-DB-PACK'],
            price: 100,
            cost: 60,
            stock: 4,
          },
          {
            row: 5,
            name: 'DB Additional Primary Collision',
            barcode: 'WC4-DB-ALT',
            price: 100,
            cost: 60,
            stock: 4,
          },
          {
            row: 6,
            name: 'Negative Stock Must Reject',
            barcode: 'WC4-NEG-SERVER',
            price: 100,
            cost: 60,
            stock: -3,
          },
        ],
      });

    expect(res.status).toBe(200);
    expect(res.body.imported).toBe(1);
    expect(res.body.skipped).toBe(4);
    expect(res.body.errorDetails).toEqual([
      expect.objectContaining({ row: 3, code: 'DUPLICATE_BARCODE_IN_FILE' }),
      expect.objectContaining({ row: 4, code: 'DUPLICATE_BARCODE_IN_STORE' }),
      expect.objectContaining({ row: 5, code: 'DUPLICATE_BARCODE_IN_STORE' }),
      expect.objectContaining({ row: 6, code: 'NEGATIVE_STOCK' }),
    ]);
  });

  it('scrubs ASCII control characters from imported customer names and addresses', async () => {
    const batchId = 'WC4-CUST-001';
    const res = await request(app)
      .post('/api/import/customers')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .set('Idempotency-Key', `${batchId}:chunk:0`)
      .send({
        importBatchId: batchId,
        customers: [
          {
            row: 2,
            name: '  WC4-Cust\u0000 One\u001a  ',
            phone: '0554900001\u0007',
            address: 'شارع\u000b الحرية 12\u007f',
          },
        ],
      });

    expect(res.status).toBe(200);
    expect(res.body.imported).toBe(1);
    const saved = db
      .prepare('SELECT name, phone, address FROM customers WHERE phone = ?')
      .get('0554900001');
    expect(saved).toEqual({
      name: 'WC4-Cust One',
      phone: '0554900001',
      address: 'شارع الحرية 12',
    });
  });
});
