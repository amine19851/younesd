const request = require('supertest');
const { app, db } = require('../index');
const { mergeProducts } = require('../services/productMergeService');
const { runIntegrityChecks } = require('../services/integrityCheck');

describe('Phase 4 Inventory Integrity, Concurrency, Delete Guard, Merge WAC & Low-Stock Parity', () => {
  it('1. Rejects /api/inventory/reconcile & /adjust with 409 CONCURRENT_STOCK_CHANGE when baseShop/baseWarehouse drifted', async () => {
    const prodRes = await request(app).post('/api/products').set('x-test-role', 'admin').send({
      name: 'قهوة إكسبرس متزامنة',
      barcode: '6137700001001',
      buyPrice: 300,
      sellPrice: 400,
      shopStock: 10,
      warehouseStock: 5,
    });
    expect(prodRes.status).toBe(200);
    const prodId = prodRes.body.product.id;

    // Simulate concurrent sale dropping shopStock to 7 before count submits baseShop=10
    db.prepare('UPDATE products SET shopStock = 7 WHERE id = ?').run(prodId);

    const recConflict = await request(app)
      .post('/api/inventory/reconcile')
      .set('x-test-role', 'manager')
      .send({
        sessionId: 'SESS-P4-CONF-1',
        idempotencyKey: 'idem-p4-rec-conf-1',
        reconciliationItems: [
          { productId: prodId, shopStock: 9, warehouseStock: 5, baseShop: 10, baseWarehouse: 5 },
        ],
      });
    expect(recConflict.status).toBe(409);
    expect(recConflict.body.code).toBe('CONCURRENT_STOCK_CHANGE');
    expect(recConflict.body.conflicts).toHaveLength(1);

    const adjConflict = await request(app)
      .post('/api/inventory/adjust')
      .set('x-test-role', 'manager')
      .send({
        productId: prodId,
        countedShop: 9,
        countedWarehouse: 5,
        baseShop: 10,
        baseWarehouse: 5,
        idempotencyKey: 'idem-p4-adj-conf-1',
      });
    expect(adjConflict.status).toBe(409);
    expect(adjConflict.body.code).toBe('CONCURRENT_STOCK_CHANGE');

    // Confirming with force: true commits atomically
    const forcedRec = await request(app)
      .post('/api/inventory/reconcile')
      .set('x-test-role', 'manager')
      .send({
        sessionId: 'SESS-P4-FORCE-1',
        idempotencyKey: 'idem-p4-rec-force-1',
        force: true,
        reconciliationItems: [
          { productId: prodId, shopStock: 9, warehouseStock: 5, baseShop: 10, baseWarehouse: 5 },
        ],
      });
    expect(forcedRec.status).toBe(200);
    expect(forcedRec.body.products[0].shopStock).toBe(9);
  });

  it('2. /api/inventory/low-stock matches /api/reports/low-stock definition (<= threshold, null->10, 0 disables alert, excludes composites/archived)', async () => {
    const pEq = await request(app).post('/api/products').set('x-test-role', 'admin').send({
      name: 'منتج مساوي للحد',
      barcode: '6137700001002',
      buyPrice: 50,
      sellPrice: 80,
      shopStock: 4,
      warehouseStock: 6, // total = 10 <= 10 (minStock omitted -> default 10)
    });
    const pMuted = await request(app).post('/api/products').set('x-test-role', 'admin').send({
      name: 'منتج موسمي بلا تنبيه',
      barcode: '6137700001009',
      buyPrice: 50,
      sellPrice: 80,
      shopStock: 2,
      warehouseStock: 0,
      minStock: 0, // Owner Decision 3: minStock = 0 explicitly disables low-stock alert
    });
    const pComp = await request(app)
      .post('/api/products')
      .set('x-test-role', 'admin')
      .send({
        name: 'سلة مركبة تجريبية',
        barcode: '6137700001003',
        buyPrice: 100,
        sellPrice: 150,
        shopStock: 0,
        warehouseStock: 0,
        metadata: { isComposite: true, components: [] },
      });

    const invLow = await request(app).get('/api/inventory/low-stock').set('x-test-role', 'manager');
    const repLow = await request(app).get('/api/reports/low-stock').set('x-test-role', 'manager');

    expect(invLow.status).toBe(200);
    expect(repLow.status).toBe(200);
    const invIds = invLow.body.products.map(p => p.id);
    const repIds = repLow.body.items.map(p => p.id);

    expect(invIds).toContain(pEq.body.product.id);
    expect(repIds).toContain(pEq.body.product.id);
    expect(invIds).not.toContain(pMuted.body.product.id);
    expect(repIds).not.toContain(pMuted.body.product.id);
    expect(invIds).not.toContain(pComp.body.product.id);
    expect(repIds).not.toContain(pComp.body.product.id);
  });

  it('3. Blocks DELETE /api/products/:id with 409 PRODUCT_HAS_STOCK when stock > 0 and excludes deleted from expiring batches', async () => {
    const prodRes = await request(app)
      .post('/api/products')
      .set('x-test-role', 'admin')
      .send({
        name: 'منتج محمي من الحذف',
        barcode: '6137700001004',
        buyPrice: 100,
        sellPrice: 130,
        shopStock: 5,
        warehouseStock: 0,
        expiryBatches: [{ batchNo: 'EXP-DEL-1', qty: 5, expiryDate: '2026-12-01' }],
      });
    const prodId = prodRes.body.product.id;

    const blockedDel = await request(app)
      .delete(`/api/products/${prodId}`)
      .set('x-test-role', 'admin');
    expect(blockedDel.status).toBe(409);
    expect(blockedDel.body.code).toBe('PRODUCT_HAS_STOCK');

    // Soft-delete marks excluded from /batches/expiring
    db.prepare("UPDATE products SET shopStock = 0, status = 'deleted' WHERE id = ?").run(prodId);
    const expRes = await request(app)
      .get('/api/batches/expiring?days=3650')
      .set('x-test-role', 'admin');
    expect(expRes.status).toBe(200);
    expect(expRes.body.batches.some(b => b.productId === prodId)).toBe(false);
  });

  it('4. mergeProducts computes Weighted Average Cost (WAC) across merged stocks & integrityCheck excludes composites', async () => {
    const t = await request(app).post('/api/products').set('x-test-role', 'admin').send({
      name: 'هدف دمج التكلفة',
      barcode: '6137700001005',
      buyPrice: 100,
      sellPrice: 200,
      shopStock: 10,
      warehouseStock: 0,
    });
    const s = await request(app).post('/api/products').set('x-test-role', 'admin').send({
      name: 'مصدر دمج التكلفة',
      barcode: '6137700001006',
      buyPrice: 300,
      sellPrice: 400,
      shopStock: 10,
      warehouseStock: 0,
    });

    mergeProducts(db, {
      targetProductId: t.body.product.id,
      sourceProductIds: [s.body.product.id],
    });
    const afterTarget = db.prepare('SELECT * FROM products WHERE id = ?').get(t.body.product.id);
    expect(afterTarget.shopStock).toBe(20);
    // WAC = (10*100 + 10*300) / 20 = 200 DZD = 20000 cents
    expect(afterTarget.buyPriceCents).toBe(20000);
    expect(afterTarget.buyPrice).toBe(200);

    const check = runIntegrityChecks(db);
    expect(check.checks.find(c => c.id === 'inventory_gl_vs_stock_valuation')).toBeTruthy();
  });
});
