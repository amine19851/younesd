const request = require('supertest');
const { app, db } = require('../index');
const {
  assertValidQty,
  assertValidQuantityValue,
  isFractionalUnitType,
} = require('../checkoutGuards');

describe('Phase 2 Inventory Audit Fixes: Location, WAC, Revaluation, FEFO & Fractional Units', () => {
  it('1. GET /api/products preserves batch location and cost from product_batches', async () => {
    const createRes = await request(app)
      .post('/api/products')
      .set('x-test-role', 'admin')
      .send({
        name: 'زيت محرك 5لتر',
        barcode: '6139900001001',
        category: 'زيوت',
        unitType: 'piece',
        buyPrice: 1200,
        sellPrice: 1600,
        shopStock: 3,
        warehouseStock: 7,
        expiryBatches: [
          { batchNo: 'BATCH-SH-1', qty: 3, expiryDate: '2027-06-01', location: 'shop', cost: 1200 },
          {
            batchNo: 'BATCH-WH-1',
            qty: 7,
            expiryDate: '2027-08-01',
            location: 'warehouse',
            cost: 1150,
          },
        ],
      });

    expect(createRes.status).toBe(200);
    const prodId = createRes.body.product.id;

    const listRes = await request(app).get('/api/products').set('x-test-role', 'admin');
    expect(listRes.status).toBe(200);
    const found = listRes.body.find(p => p.id === prodId);
    expect(found).toBeTruthy();

    const batches = JSON.parse(found.expiryBatches);
    const whBatch = batches.find(b => b.batchNo === 'BATCH-WH-1');
    const shBatch = batches.find(b => b.batchNo === 'BATCH-SH-1');
    expect(whBatch).toMatchObject({
      batchNo: 'BATCH-WH-1',
      qty: 7,
      location: 'warehouse',
      cost: 1150,
    });
    expect(shBatch).toMatchObject({ batchNo: 'BATCH-SH-1', qty: 3, location: 'shop', cost: 1200 });
  });

  it('2. Barcode merge on POST /api/products sums batch qty by location & applies WAC', async () => {
    const first = await request(app)
      .post('/api/products')
      .set('x-test-role', 'admin')
      .send({
        name: 'شاي أخضر 250غ',
        barcode: '6139900001002',
        category: 'مشروبات',
        buyPrice: 200,
        sellPrice: 300,
        shopStock: 10,
        warehouseStock: 0,
        expiryBatches: [
          { batchNo: 'B-TEA-1', qty: 10, expiryDate: '2027-10-01', location: 'shop' },
        ],
      });
    expect(first.status).toBe(200);
    const prodId = first.body.product.id;

    const merged = await request(app)
      .post('/api/products')
      .set('x-test-role', 'admin')
      .send({
        name: 'شاي أخضر 250غ',
        barcode: '6139900001002',
        buyPrice: 400,
        sellPrice: 500,
        shopStock: 10,
        warehouseStock: 0,
        expiryBatches: [
          { batchNo: 'B-TEA-1', qty: 10, expiryDate: '2027-10-01', location: 'shop' },
        ],
      });
    expect(merged.status).toBe(200);
    // WAC: (10*200 + 10*400) / 20 = 300 DZD = 30000 cents
    expect(merged.body.product.buyPrice).toBe(300);
    expect(merged.body.product.buyPriceCents).toBe(30000);
    expect(merged.body.product.shopStock).toBe(20);

    const batches = JSON.parse(merged.body.product.expiryBatches);
    const teaBatch = batches.find(b => b.batchNo === 'B-TEA-1' && b.location === 'shop');
    expect(teaBatch.qty).toBe(20);

    const dbBatch = db
      .prepare('SELECT quantityCents FROM product_batches WHERE productId = ? AND batchNumber = ?')
      .get(prodId, 'B-TEA-1');
    expect(dbBatch.quantityCents).toBe(2000);
  });

  it('3. POST /api/purchase computes WAC and keeps GL Inventory aligned with valuation', async () => {
    const createRes = await request(app).post('/api/products').set('x-test-role', 'admin').send({
      name: 'قهوة محمصة',
      barcode: '6139900001003',
      buyPrice: 500,
      sellPrice: 700,
      shopStock: 10,
      warehouseStock: 0,
    });
    expect(createRes.status).toBe(200);
    const prodId = createRes.body.product.id;

    const purRes = await request(app)
      .post('/api/purchase')
      .set('x-test-role', 'manager')
      .send({
        idempotencyKey: 'idem-p2-wac-pur-1',
        location: 'warehouse',
        products: [
          {
            productId: prodId,
            qtyAdded: 10,
            buyPrice: 700,
            batchNumber: 'PUR-COF-1',
            expiryDate: '2028-01-01',
          },
        ],
      });
    expect(purRes.status).toBe(200);
    const updated = db.prepare('SELECT * FROM products WHERE id = ?').get(prodId);
    // WAC: (10*500 + 10*700) / 20 = 600 DZD = 60000 cents
    expect(updated.buyPrice).toBe(600);
    expect(updated.buyPriceCents).toBe(60000);
    expect(updated.shopStock).toBe(10);
    expect(updated.warehouseStock).toBe(10);

    const invLed = db
      .prepare(
        "SELECT SUM(debit) as deb FROM ledger WHERE account = 'Inventory' AND documentRef = ?"
      )
      .get(purRes.body.document.id);
    // Purchase GL debit = 10 * 700 = 7000
    expect(invLed.deb).toBe(7000);
  });

  it('4. PUT /api/products/:id emits DOC-REVAL when buyPrice changes and auto-updates status', async () => {
    const createRes = await request(app).post('/api/products').set('x-test-role', 'admin').send({
      name: 'سكر أبيض',
      barcode: '6139900001004',
      buyPrice: 100,
      sellPrice: 150,
      shopStock: 10,
      warehouseStock: 0,
      minStock: 5,
    });
    expect(createRes.status).toBe(200);
    const prodId = createRes.body.product.id;

    const putRes = await request(app)
      .put(`/api/products/${prodId}`)
      .set('x-test-role', 'admin')
      .send({
        buyPrice: 120,
        sellPrice: 150,
      });
    expect(putRes.status).toBe(200);
    expect(putRes.body.product.buyPriceCents).toBe(12000);

    const revalDoc = db
      .prepare(
        "SELECT * FROM documents WHERE id LIKE 'DOC-REVAL-%' AND json_extract(metadata, '$.productId') = ?"
      )
      .get(prodId);
    expect(revalDoc).toBeTruthy();
    // 10 * (120 - 100) = 200 DZD
    expect(revalDoc.amountCents).toBe(20000);

    const putOutRes = await request(app)
      .put(`/api/products/${prodId}`)
      .set('x-test-role', 'admin')
      .send({ shopStock: 0, warehouseStock: 0 });
    expect(putOutRes.status).toBe(200);
    expect(putOutRes.body.product.status).toBe('out');
  });

  it('5. POST /api/inventory/pack-unpack transfers FEFO batches warehouse <-> shop and supports 2-SKU conversion', async () => {
    const prodRes = await request(app)
      .post('/api/products')
      .set('x-test-role', 'admin')
      .send({
        name: 'عصير طبيعي',
        barcode: '6139900001005',
        buyPrice: 100,
        sellPrice: 140,
        shopStock: 2,
        warehouseStock: 10,
        expiryBatches: [
          { batchNo: 'JUICE-SH', qty: 2, expiryDate: '2027-09-01', location: 'shop', cost: 100 },
          {
            batchNo: 'JUICE-WH',
            qty: 10,
            expiryDate: '2027-04-01',
            location: 'warehouse',
            cost: 100,
          },
        ],
      });
    expect(prodRes.status).toBe(200);
    const prodId = prodRes.body.product.id;

    const trfRes = await request(app)
      .post('/api/inventory/pack-unpack')
      .set('x-test-role', 'manager')
      .send({
        productId: prodId,
        shopStock: 7,
        warehouseStock: 5,
        idempotencyKey: 'idem-p2-batch-trf-1',
      });
    expect(trfRes.status).toBe(200);
    expect(trfRes.body.product.shopStock).toBe(7);
    expect(trfRes.body.product.warehouseStock).toBe(5);

    const whBatchAfter = db
      .prepare(
        "SELECT quantityCents FROM product_batches WHERE productId = ? AND batchNumber = 'JUICE-WH' AND location = 'warehouse'"
      )
      .get(prodId);
    const movedShopBatch = db
      .prepare(
        "SELECT quantityCents FROM product_batches WHERE productId = ? AND batchNumber = 'JUICE-WH' AND location = 'shop'"
      )
      .get(prodId);
    expect(whBatchAfter.quantityCents).toBe(500);
    expect(movedShopBatch.quantityCents).toBe(500);

    // Two-SKU pack -> piece conversion
    const unitRes = await request(app).post('/api/products').set('x-test-role', 'admin').send({
      name: 'عصير طبيعي حبة',
      barcode: '6139900001006',
      buyPrice: 20,
      sellPrice: 30,
      shopStock: 0,
      warehouseStock: 0,
    });
    const cartonRes = await request(app).post('/api/products').set('x-test-role', 'admin').send({
      name: 'عصير طبيعي كرتونة 6',
      barcode: '6139900001007',
      buyPrice: 120,
      sellPrice: 170,
      shopStock: 4,
      warehouseStock: 0,
    });
    const convRes = await request(app)
      .post('/api/inventory/pack-unpack')
      .set('x-test-role', 'manager')
      .send({
        productId: cartonRes.body.product.id,
        targetProductId: unitRes.body.product.id,
        sourceQty: 2,
        targetQty: 12,
        sourceLocation: 'shop',
        targetLocation: 'shop',
        idempotencyKey: 'idem-p2-2sku-conv-1',
      });
    expect(convRes.status).toBe(200);
    expect(convRes.body.product.shopStock).toBe(2);
    expect(convRes.body.targetProduct.shopStock).toBe(12);
    const ledRow = db
      .prepare(
        'SELECT voucher_type FROM stock_ledger WHERE product_id = ? ORDER BY id DESC LIMIT 1'
      )
      .get(unitRes.body.product.id);
    expect(ledRow.voucher_type).toBe('Stock Transfer');
  });

  it('6. Accepts fractional quantities for kilo & liter unitTypes across guards and routes', async () => {
    expect(isFractionalUnitType('kilo')).toBe(true);
    expect(isFractionalUnitType('liter')).toBe(true);
    expect(isFractionalUnitType('weight')).toBe(true);
    expect(assertValidQty({ qty: 1.25, unitType: 'kilo', id: 'k1' })).toBe(1.25);
    expect(assertValidQuantityValue(0.75, { unitType: 'liter', productId: 'l1' })).toBe(0.75);

    const kiloProd = await request(app).post('/api/products').set('x-test-role', 'admin').send({
      name: 'لوز مقشر وزن',
      barcode: '6139900001008',
      unitType: 'kilo',
      buyPrice: 1800,
      sellPrice: 2200,
      shopStock: 5,
      warehouseStock: 0,
    });
    expect(kiloProd.status).toBe(200);

    const adjRes = await request(app)
      .post('/api/inventory/adjust')
      .set('x-test-role', 'manager')
      .send({
        productId: kiloProd.body.product.id,
        countedShop: 4.35,
        countedWarehouse: 0,
        reason: 'جرد بالميزان',
        idempotencyKey: 'idem-p2-kilo-adj-1',
      });
    expect(adjRes.status).toBe(200);
    expect(adjRes.body.product.shopStock).toBeCloseTo(4.35, 3);
  });

  it('7. System doctor negativeStock fix clears negative stock and stale negative batches', async () => {
    const prodRes = await request(app).post('/api/products').set('x-test-role', 'admin').send({
      name: 'منتج سالب التجربة',
      barcode: '6139900001009',
      buyPrice: 100,
      sellPrice: 150,
      shopStock: 5,
      warehouseStock: 0,
    });
    const prodId = prodRes.body.product.id;

    db.prepare('UPDATE products SET shopStock = -3 WHERE id = ?').run(prodId);
    db.prepare(
      'INSERT INTO product_batches (id, productId, batchNumber, location, expiryDate, quantityCents, costCents, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      'BATCH-NEG-TEST',
      prodId,
      'NEG-1',
      'shop',
      '2027-01-01',
      -300,
      10000,
      new Date().toISOString()
    );

    const fixRes = await request(app)
      .post('/api/system/doctor/fix')
      .set('x-test-role', 'admin')
      .send({ type: 'negativeStock', idempotencyKey: 'idem-p2-neg-fix-1' });
    expect(fixRes.status).toBe(200);

    const afterProd = db
      .prepare('SELECT shopStock, expiryBatches FROM products WHERE id = ?')
      .get(prodId);
    expect(afterProd.shopStock).toBe(0);
    const negBatchRemaining = db
      .prepare(
        'SELECT COUNT(*) as c FROM product_batches WHERE productId = ? AND quantityCents < 0'
      )
      .get(prodId);
    expect(negBatchRemaining.c).toBe(0);
  });
});
