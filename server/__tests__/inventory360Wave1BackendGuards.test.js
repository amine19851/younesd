const request = require('supertest');
const { app } = require('../index');
const { db } = require('../db');
const { computePurchaseCostingAndVariance } = require('../services/costingService');
const { runIntegrityChecks } = require('../services/integrityCheck');

describe('Wave INV-360-W1 — Backend Inventory, Costing/WAC, GL Balance, Batches, Barcodes & Guards', () => {
  beforeAll(() => {
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (1, 'admin', '["*"]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (2, 'manager', '["*"]')`
    ).run();
    db.prepare(
      `INSERT OR REPLACE INTO users (id, username, full_name, pin_hash, role_id, is_active, created_at)
       VALUES (71, 'admin_inv1', 'Admin INV1', 'hash', 1, 1, '2026-01-01T00:00:00Z')`
    ).run();
    db.prepare(
      `INSERT OR REPLACE INTO users (id, username, full_name, pin_hash, role_id, is_active, created_at)
       VALUES (72, 'mgr_inv1', 'Manager INV1', 'hash', 2, 1, '2026-01-01T00:00:00Z')`
    ).run();
  });

  beforeEach(() => {
    db.prepare('DELETE FROM idempotency_keys').run();
    db.prepare('DELETE FROM invoice_cancellations').run();
    db.prepare('DELETE FROM document_items').run();
    db.prepare('DELETE FROM stock_ledger').run();
    db.prepare('DELETE FROM inventory_adjustments').run();
    db.prepare('DELETE FROM ledger').run();
    db.prepare('DELETE FROM documents').run();
    db.prepare('DELETE FROM shift_cash_events').run();
    db.prepare('DELETE FROM shifts').run();
    db.prepare('DELETE FROM supplier_invoices').run();
    db.prepare('DELETE FROM purchase_orders').run();
    db.prepare('DELETE FROM suppliers WHERE id LIKE ?').run('SUP-INVW1-%');
    db.prepare('DELETE FROM product_batches').run();
    db.prepare('DELETE FROM products WHERE id >= 9300 OR barcode LIKE ?').run('613930%');
    db.prepare("DELETE FROM settings WHERE key IN ('accountingLockDate', 'lockDate')").run();
  });

  const assertLedgerBalanced = () => {
    const sums = db
      .prepare(
        'SELECT COALESCE(SUM(debitCents), 0) AS d, COALESCE(SUM(creditCents), 0) AS c FROM ledger'
      )
      .get();
    expect(sums.d).toBe(sums.c);
  };

  it('[INV-C2] pack-unpack transfers carton cost into single-unit WAC & FEFO batches without bogus shrinkage loss', async () => {
    // Carton SKU: 5 cartons @ 1200 DA with expiry batch 2028-06-01
    db.prepare(
      `INSERT INTO products (id, name, barcode, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock)
       VALUES (9301, 'كرتون حليب 12', '6139301', 1200, 120000, 1500, 150000, 5, 0)`
    ).run();
    db.prepare(
      `INSERT INTO product_batches (id, productId, batchNumber, location, expiryDate, quantityCents, costCents, createdAt)
       VALUES ('BAT-9301', 9301, 'LOT-MILK-1', 'shop', '2028-06-01', 500, 120000, '2026-01-01T00:00:00Z')`
    ).run();
    // Single SKU: 0 stock, 0 buyPrice
    db.prepare(
      `INSERT INTO products (id, name, barcode, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock)
       VALUES (9302, 'علبة حليب 1ل', '6139302', 0, 0, 130, 13000, 0, 0)`
    ).run();

    const res = await request(app)
      .post('/api/inventory/pack-unpack')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '71')
      .send({
        productId: 9301,
        targetProductId: 9302,
        sourceQty: 1,
        targetQty: 12,
        sourceLocation: 'shop',
        targetLocation: 'shop',
        idempotencyKey: 'invw1-unpack-1',
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    const dst = db.prepare('SELECT * FROM products WHERE id = 9302').get();
    expect(dst.shopStock).toBe(12);
    expect(dst.buyPriceCents).toBe(10000); // 1200 / 12 = 100 DA!
    // Must NOT record 1200 DA Inventory Shrinkage loss!
    const shrinkage = db
      .prepare(
        "SELECT COALESCE(SUM(debitCents), 0) AS s FROM ledger WHERE account = 'Inventory Shrinkage'"
      )
      .get();
    expect(shrinkage.s).toBe(0);
    // FEFO batch must be transferred to single-unit product with 12 units (1200 cents)
    const dstBatch = db
      .prepare('SELECT expiryDate, quantityCents FROM product_batches WHERE productId = 9302')
      .get();
    expect(dstBatch).toBeTruthy();
    expect(dstBatch.expiryDate).toBe('2028-06-01');
    expect(dstBatch.quantityCents).toBe(1200);
    assertLedgerBalanced();
  });

  it('[INV-C3] cross-location negative stock WAC calculation preserves zero GL drift across shop & warehouse', () => {
    // Warehouse = +10, Shop = -5 (net = +5 @ 100 DA => GL = 500 DA)
    // Incoming +20 @ 200 DA into warehouse => GL = 500 + 4000 = 4500 DA across 25 net units => WAC = 180 DA
    const res1 = computePurchaseCostingAndVariance({
      existingShopStock: -5,
      existingWarehouseStock: 10,
      targetLocation: 'warehouse',
      existingCostCents: 10000,
      addedQty: 20,
      addedCostCents: 20000,
    });
    expect(res1.coveredNegativeQty).toBe(0);
    expect(res1.wacCostCents).toBe(18000); // 25 * 180 = 4500 DA == exact GL!

    // Warehouse = +5, Shop = -10 (net = -5 @ 100 DA => GL = -500 DA)
    // Incoming +20 @ 200 DA into warehouse => covers 5 net negative, COGS var = 500 DA, WAC = 200 DA across 15 net units
    const res2 = computePurchaseCostingAndVariance({
      existingShopStock: -10,
      existingWarehouseStock: 5,
      targetLocation: 'warehouse',
      existingCostCents: 10000,
      addedQty: 20,
      addedCostCents: 20000,
    });
    expect(res2.coveredNegativeQty).toBe(5);
    expect(res2.cogsVarianceCents).toBe(50000);
    expect(res2.wacCostCents).toBe(20000);
  });

  it('[INV-H1] same-SKU pack-unpack respects batchNumber and returns HTTP 409 (not 500) on expired batch without allowExpired', async () => {
    db.prepare(
      `INSERT INTO products (id, name, barcode, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock)
       VALUES (9303, 'ياغورت دفعات', '6139303', 100, 10000, 150, 15000, 0, 10)`
    ).run();
    db.prepare(
      `INSERT INTO product_batches (id, productId, batchNumber, location, expiryDate, quantityCents, costCents, createdAt)
       VALUES ('BAT-EXP', 9303, 'LOT-OLD', 'warehouse', '2020-01-01', 1000, 10000, '2020-01-01T00:00:00Z')`
    ).run();

    const blocked = await request(app)
      .post('/api/inventory/pack-unpack')
      .set('x-test-role', 'manager')
      .set('x-test-uid', '72')
      .send({
        productId: 9303,
        shopDelta: 4,
        warehouseDelta: -4,
        voucherType: 'Stock Transfer',
        idempotencyKey: 'invw1-trf-exp-block',
      });
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('EXPIRED_BATCH_TRANSFER_BLOCKED');

    const allowed = await request(app)
      .post('/api/inventory/pack-unpack')
      .set('x-test-role', 'manager')
      .set('x-test-uid', '72')
      .send({
        productId: 9303,
        shopDelta: 4,
        warehouseDelta: -4,
        allowExpired: true,
        voucherType: 'Stock Transfer',
        idempotencyKey: 'invw1-trf-exp-ok',
      });
    expect(allowed.status).toBe(200);
    expect(allowed.body.product.shopStock).toBe(4);
    expect(allowed.body.product.warehouseStock).toBe(6);
  });

  it('[INV-C4 + INV-H2 + INV-H3] enforces within-product barcode uniqueness, composite guards, force-delete GL writeoff & soft-delete barcode release', async () => {
    // 1. Within-product duplicate barcode (same barcode in primary & wholesaleBarcode) -> 409
    const selfDup = await request(app)
      .post('/api/products')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '71')
      .send({
        name: 'صنف تكرار ذاتي',
        barcode: '61393099',
        wholesaleBarcode: '61393099',
        buyPrice: 100,
        sellPrice: 150,
      });
    expect(selfDup.status).toBe(409);
    expect(selfDup.body.code).toBe('DUPLICATE_BARCODE_WITHIN_PRODUCT');

    // 2. Create real component product with 5 shopStock @ 200 DA
    const compRes = await request(app)
      .post('/api/products')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '71')
      .send({
        name: 'مكوّن أصلي',
        barcode: '61393010',
        buyPrice: 200,
        sellPrice: 300,
        shopStock: 5,
        minStock: 0,
      });
    expect(compRes.status).toBe(200);
    const compId = compRes.body.product.id;
    expect(compRes.body.product.minStock).toBe(0);
    expect(compRes.body.product.sellPriceCents).toBe(30000);

    // 3. Create composite bundle referencing compId -> stock forced to 0
    const compBundleRes = await request(app)
      .post('/api/products')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '71')
      .send({
        name: 'باقة مركبة',
        barcode: '61393011',
        buyPrice: 400,
        sellPrice: 550,
        shopStock: 99,
        metadata: { isComposite: true, components: [{ productId: compId, quantity: 2 }] },
      });
    expect(compBundleRes.status).toBe(200);
    const bundleId = compBundleRes.body.product.id;
    expect(compBundleRes.body.product.shopStock).toBe(0);

    // 4. Deleting component while used in active composite -> 409 COMPONENT_IN_USE_BY_COMPOSITE
    const delInUse = await request(app)
      .delete(`/api/products/${compId}?force=true`)
      .set('x-test-role', 'admin')
      .set('x-test-uid', '71');
    expect(delInUse.status).toBe(409);
    expect(delInUse.body.code).toBe('COMPONENT_IN_USE_BY_COMPOSITE');

    // 5. Composite adjustment rejected
    const adjComposite = await request(app)
      .post('/api/inventory/adjust')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '71')
      .send({
        productId: bundleId,
        countedShop: 5,
        idempotencyKey: 'invw1-adj-comp',
      });
    expect(adjComposite.status).toBe(400);
    expect(adjComposite.body.code).toBe('COMPOSITE_PRODUCT_NOT_ALLOWED');

    // 6. Delete composite first, then force-delete compId -> must post balanced write-off GL & zero Inventory GL!
    const delBundle = await request(app)
      .delete(`/api/products/${bundleId}`)
      .set('x-test-role', 'admin')
      .set('x-test-uid', '71');
    expect(delBundle.status).toBe(200);

    const forceDel = await request(app)
      .delete(`/api/products/${compId}?force=true`)
      .set('x-test-role', 'admin')
      .set('x-test-uid', '71');
    expect(forceDel.status).toBe(200);
    assertLedgerBalanced();

    // Inventory GL must net back to 0 after initial stock (+1000) and force-delete write-off (-1000)
    const invGl = db
      .prepare(
        "SELECT COALESCE(SUM(debitCents - creditCents), 0) AS bal FROM ledger WHERE account = 'Inventory'"
      )
      .get();
    expect(invGl.bal).toBe(0);
  });

  it('[INV-H3 + INV-H5 + INV-M3] manager can read /inventory/ledger, valuation separates negative liability, and supplier invoice payment checks open shift float', async () => {
    db.prepare(
      `INSERT INTO products (id, name, barcode, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock)
       VALUES (9305, 'منتج متعدد المواقع', '6139305', 100, 10000, 150, 15000, -5, 20)`
    ).run();

    // Manager allowed on GET /api/inventory/ledger
    const ledgerRes = await request(app)
      .get('/api/inventory/ledger?limit=50')
      .set('x-test-role', 'manager')
      .set('x-test-uid', '72');
    expect(ledgerRes.status).toBe(200);
    expect(Array.isArray(ledgerRes.body)).toBe(true);

    // Valuation reflects positive physical warehouse assets (20 * 100 = 2000 DA) + separates negative liability (5 * 100 = 500 DA)
    const valRes = await request(app)
      .get('/api/inventory/valuation')
      .set('x-test-role', 'manager')
      .set('x-test-uid', '72');
    expect(valRes.status).toBe(200);
    expect(valRes.body.totalValue).toBe(2000);
    expect(valRes.body.negativeLiability).toBe(500);

    // Supplier invoice cash payment enforces open shift float guard (409 INSUFFICIENT_CASH_FLOAT)
    db.prepare(
      `INSERT INTO suppliers (id, name, balanceCents) VALUES ('SUP-INVW1-1', 'مورد اختبار', 100000)`
    ).run();
    db.prepare(
      `INSERT INTO supplier_invoices (id, supplierId, date, status, totalAmountCents, paidAmountCents, dueAmountCents)
       VALUES ('FAC-INVW1-1', 'SUP-INVW1-1', '2026-12-28', 'unpaid', 100000, 0, 100000)`
    ).run();
    db.prepare(
      `INSERT INTO shifts (id, cashier_user_id, opening_float_cents, status, opened_at)
       VALUES ('SHIFT-INVW1-SHORT', 72, 20000, 'open', '2026-12-28T08:00:00Z')`
    ).run();

    const shortPay = await request(app)
      .post('/api/supplier-invoices/FAC-INVW1-1/payment')
      .set('x-test-role', 'manager')
      .set('x-test-uid', '72')
      .send({
        allocatedAmount: 500,
        paymentMethod: 'cash',
        idempotencyKey: 'invw1-spay-short',
      });
    expect(shortPay.status).toBe(409);
    expect(shortPay.body.code).toBe('INSUFFICIENT_CASH_FLOAT');

    // Integrity check includes product_batches_exceed_stock
    const integrity = runIntegrityChecks(db, {
      backupStatus: { lastBackupAt: new Date().toISOString() },
    });
    expect(integrity.checks.some(c => c.id === 'product_batches_exceed_stock')).toBe(true);
  });
});
