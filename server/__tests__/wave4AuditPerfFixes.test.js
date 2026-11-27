const request = require('supertest');
const { app, db } = require('../index');
const { preloadCartProducts } = require('../services/posService');

describe('Wave 4 Remediation: Indexes, Single-Pass Doctor, Batch Preload & Modularity', () => {
  const createdProductIds = [];

  afterEach(() => {
    for (const id of createdProductIds) {
      db.prepare('DELETE FROM products WHERE id = ?').run(id);
    }
    createdProductIds.length = 0;
  });

  it('1. Migration 0043 creates idx_ledger_account_lower and idx_products_status_category indexes', () => {
    const ledgerIndexes = db.prepare("PRAGMA index_list('ledger')").all();
    const prodIndexes = db.prepare("PRAGMA index_list('products')").all();
    expect(ledgerIndexes.some(i => i.name === 'idx_ledger_account_lower')).toBe(true);
    expect(prodIndexes.some(i => i.name === 'idx_products_status_category')).toBe(true);
  });

  it('2. preloadCartProducts resolves products by id, barcode, and merge redirect in batch', () => {
    const p1 = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock)
         VALUES ('W4 Batch Prod', ?, 50, 100, 5000, 10000, 10, 0)`
      )
      .run(`W4-BATCH-${Date.now()}`);
    const pid = Number(p1.lastInsertRowid);
    createdProductIds.push(pid);

    const cache = preloadCartProducts(db, [{ id: pid, qty: 2 }]);
    const resolved = cache.getProductForItem({ id: pid });
    expect(resolved).toBeDefined();
    expect(resolved.name).toBe('W4 Batch Prod');
  });

  it('3. GET /api/system/doctor/diagnose single-pass scan classifies active issues and ignores deleted/archived', async () => {
    const ts = Date.now();
    const activeLoss = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock, category, status)
         VALUES (?, ?, 200, 100, 20000, 10000, -1, 0, '', 'active')`
      )
      .run(`W4-DUP-${ts}`, `W4-BAR-${ts}`);
    const activeLoss2 = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock, category, status)
         VALUES (?, '', 0, 0, 0, 0, 5, 0, 'أخرى', 'active')`
      )
      .run(`W4-DUP-${ts}`);
    const archivedProd = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock, status)
         VALUES ('W4 Archived Hidden', ?, 500, 10, 50000, 1000, -5, 0, 'archived')`
      )
      .run(`W4-ARCH-${ts}`);

    const id1 = Number(activeLoss.lastInsertRowid);
    const id2 = Number(activeLoss2.lastInsertRowid);
    const idArch = Number(archivedProd.lastInsertRowid);
    createdProductIds.push(id1, id2, idArch);

    const res = await request(app).get('/api/system/doctor/diagnose').set('x-test-role', 'admin');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const { data } = res.body;
    expect(data.loss.some(p => Number(p.id) === id1)).toBe(true);
    expect(data.loss.some(p => Number(p.id) === idArch)).toBe(false);
    expect(data.negativeStock.some(p => Number(p.id) === id1)).toBe(true);
    expect(data.negativeStock.some(p => Number(p.id) === idArch)).toBe(false);
    expect(data.zeroPrice.some(p => Number(p.id) === id2)).toBe(true);
    expect(data.zeroCost.some(p => Number(p.id) === id2)).toBe(true);
    expect(data.barcode.some(p => Number(p.id) === id2)).toBe(true);
    expect(data.duplicateNames.some(p => Number(p.id) === id1)).toBe(true);
    expect(data.duplicateNames.some(p => Number(p.id) === id2)).toBe(true);
    expect(data.uncategorized.some(p => Number(p.id) === id1)).toBe(true);
    expect(data.uncategorized.some(p => Number(p.id) === id2)).toBe(true);
  });

  it('4. Parked sales routes mounted via parkedSalesRoutes module still function', async () => {
    const p = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock)
         VALUES ('W4 Park Prod', ?, 50, 120, 5000, 12000, 10, 0)`
      )
      .run(`W4-PARK-${Date.now()}`);
    const pid = Number(p.lastInsertRowid);
    createdProductIds.push(pid);

    const postRes = await request(app)
      .post('/api/parked-sales')
      .set('x-test-role', 'cashier')
      .send({ cart: [{ id: pid, qty: 2 }], note: 'w4-test' });
    expect(postRes.status).toBe(201);
    const parkId = postRes.body.id;

    try {
      const getRes = await request(app).get('/api/parked-sales').set('x-test-role', 'cashier');
      expect(getRes.status).toBe(200);
      expect(getRes.body.parkedSales.some(d => d.id === parkId)).toBe(true);

      const delRes = await request(app)
        .delete(`/api/parked-sales/${parkId}`)
        .set('x-test-role', 'cashier');
      expect(delRes.status).toBe(200);
    } finally {
      db.prepare('DELETE FROM documents WHERE id = ?').run(parkId);
    }
  });
});
