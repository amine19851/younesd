const request = require('supertest');
const { app } = require('../index');
const { db } = require('../db');
const jwt = require('jsonwebtoken');

describe('Product Batches & FEFO', () => {
  let token;

  beforeAll(() => {
    token = jwt.sign({ id: 'admin', role: 'admin' }, process.env.JWT_SECRET || 'testsecret');
  });

  beforeEach(() => {
    db.prepare('DELETE FROM document_items').run();
    db.prepare('DELETE FROM product_batches').run();
    db.prepare('DELETE FROM stock_ledger').run();
    db.prepare('DELETE FROM documents').run();
    db.prepare('DELETE FROM ledger').run();
    db.prepare('DELETE FROM products').run();
    db.prepare(
      `INSERT INTO products (id, name, buyPrice, sellPrice, shopStock) VALUES (1, 'Test', 10, 15, 0)`
    ).run();
  });

  it('records a batch when purchasing with batchNumber and expiryDate', async () => {
    const res = await request(app)
      .post('/api/purchase')
      .set('Authorization', `Bearer ${token}`)
      .send({
        idempotencyKey: 'batch-test-001',
        products: [
          {
            id: 1,
            qtyAdded: 10,
            buyPrice: 10,
            batchNumber: 'LOT-A',
            expiryDate: '2027-01-01',
          },
        ],
      });
    expect(res.status).toBe(200);

    const batch = db.prepare(`SELECT * FROM product_batches WHERE productId = 1`).get();
    expect(batch).toBeDefined();
    expect(batch.batchNumber).toBe('LOT-A');
    expect(batch.expiryDate).toBe('2027-01-01');
    expect(batch.quantityCents).toBe(1000); // 10 * 100
  });

  it('returns expiring batches via /api/batches/expiring', async () => {
    db.prepare(
      `INSERT INTO product_batches (id, productId, batchNumber, expiryDate, quantityCents, costCents, createdAt)
                VALUES ('B1', 1, 'LOT-X', '2026-09-15', 500, 1000, datetime('now'))`
    ).run();

    const res = await request(app)
      .get('/api/batches/expiring?days=60')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.batches.length).toBeGreaterThan(0);
    expect(res.body.batches[0].batchNumber).toBe('LOT-X');
  });

  it('synchronizes product_batches when updating product with expiryBatches via PUT /api/products/:id', async () => {
    const res = await request(app)
      .put('/api/products/1')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Test Product',
        buyPrice: 10,
        sellPrice: 15,
        expiryBatches: [
          { batchNo: 'LOT-PUT-1', expiryDate: '2027-05-01', qty: 15 },
          { batchNo: 'LOT-PUT-2', expiryDate: '2027-08-01', qty: 25 },
        ],
      });
    expect(res.status).toBe(200);

    const batches = db
      .prepare('SELECT * FROM product_batches WHERE productId = 1 ORDER BY expiryDate ASC')
      .all();
    expect(batches.length).toBe(2);
    expect(batches[0].batchNumber).toBe('LOT-PUT-1');
    expect(batches[0].quantityCents).toBe(1500);
    expect(batches[1].batchNumber).toBe('LOT-PUT-2');
    expect(batches[1].quantityCents).toBe(2500);

    // GET /api/products verifies batches are loaded properly
    const getRes = await request(app).get('/api/products').set('Authorization', `Bearer ${token}`);
    expect(getRes.status).toBe(200);
    const prod = getRes.body.find(p => p.id === 1);
    expect(prod).toBeDefined();
    const parsedBatches = JSON.parse(prod.expiryBatches);
    expect(parsedBatches.length).toBe(2);
    expect(parsedBatches[0].batchNo).toBe('LOT-PUT-1');
  });

  it('removes batch from product_batches when omitted from expiryBatches in PUT /api/products/:id', async () => {
    // Setup initial batch
    db.prepare(
      `INSERT INTO product_batches (id, productId, batchNumber, expiryDate, quantityCents, costCents, createdAt)
       VALUES ('B-INIT', 1, 'LOT-OLD', '2027-01-01', 1000, 1000, datetime('now'))`
    ).run();

    const res = await request(app)
      .put('/api/products/1')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Test Product',
        buyPrice: 10,
        sellPrice: 15,
        expiryBatches: [{ batchNo: 'LOT-NEW', expiryDate: '2027-09-01', qty: 8 }],
      });
    expect(res.status).toBe(200);

    const batches = db.prepare('SELECT * FROM product_batches WHERE productId = 1').all();
    expect(batches.length).toBe(1);
    expect(batches[0].batchNumber).toBe('LOT-NEW');
    expect(batches[0].quantityCents).toBe(800);
  });

  it('supports direct batch addition and deletion endpoints', async () => {
    const postRes = await request(app)
      .post('/api/products/1/batches')
      .set('Authorization', `Bearer ${token}`)
      .send({
        batchNo: 'LOT-API-1',
        expiryDate: '2028-01-01',
        qty: 12,
        cost: 10,
      });
    expect(postRes.status).toBe(200);
    expect(postRes.body.success).toBe(true);
    expect(postRes.body.batches.length).toBe(1);
    expect(postRes.body.batches[0].batchNo).toBe('LOT-API-1');
    expect(postRes.body.batches[0].qty).toBe(12);

    // Verify DB
    const dbBatch = db
      .prepare('SELECT * FROM product_batches WHERE productId = 1 AND batchNumber = ?')
      .get('LOT-API-1');
    expect(dbBatch).toBeDefined();
    expect(dbBatch.quantityCents).toBe(1200);

    // Delete batch
    const delRes = await request(app)
      .delete('/api/products/1/batches/LOT-API-1')
      .set('Authorization', `Bearer ${token}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.batches.length).toBe(0);

    const checkBatch = db
      .prepare('SELECT * FROM product_batches WHERE productId = 1 AND batchNumber = ?')
      .get('LOT-API-1');
    expect(checkBatch).toBeUndefined();
  });

  it('updates products.expiryBatches when fefoService.deductBatchFEFO runs', () => {
    const { deductBatchFEFO } = require('../services/fefoService');
    db.prepare(
      `INSERT INTO product_batches (id, productId, batchNumber, expiryDate, quantityCents, costCents, createdAt)
       VALUES ('B-FEFO-1', 1, 'LOT-FEFO-1', '2027-02-01', 1000, 1000, datetime('now'))`
    ).run();

    deductBatchFEFO(db, 1, 4); // Deduct 4 items = 400 cents

    const batch = db.prepare('SELECT * FROM product_batches WHERE id = ?').get('B-FEFO-1');
    expect(batch.quantityCents).toBe(600); // 1000 - 400 = 600

    const prod = db.prepare('SELECT expiryBatches FROM products WHERE id = 1').get();
    const parsed = JSON.parse(prod.expiryBatches);
    expect(parsed.length).toBe(1);
    expect(parsed[0].batchNo).toBe('LOT-FEFO-1');
    expect(parsed[0].qty).toBe(6);
  });

  it('deductBatchFEFO prioritizes unexpired batches over past-expired batches', () => {
    const { deductBatchFEFO } = require('../services/fefoService');
    // B-EXP is expired (year 2020), B-VALID is valid (year 2028)
    db.prepare(
      `INSERT INTO product_batches (id, productId, batchNumber, expiryDate, quantityCents, costCents, createdAt)
       VALUES ('B-EXP', 1, 'LOT-EXPIRED', '2020-01-01', 500, 1000, datetime('now'))`
    ).run();
    db.prepare(
      `INSERT INTO product_batches (id, productId, batchNumber, expiryDate, quantityCents, costCents, createdAt)
       VALUES ('B-VALID', 1, 'LOT-VALID', '2028-06-01', 500, 1000, datetime('now'))`
    ).run();

    // Deduct 3 units (300 cents) - MUST deduct from B-VALID first!
    deductBatchFEFO(db, 1, 3);

    const validBatch = db
      .prepare('SELECT quantityCents FROM product_batches WHERE id = ?')
      .get('B-VALID');
    const expiredBatch = db
      .prepare('SELECT quantityCents FROM product_batches WHERE id = ?')
      .get('B-EXP');

    expect(validBatch.quantityCents).toBe(200); // 500 - 300 = 200 deducted from valid batch
    expect(expiredBatch.quantityCents).toBe(500); // Expired batch was NOT deducted!
  });

  it('[F-03] restoreBatchFEFO tracks priorRestoredQty across consecutive partial returns without over-restoring Batch 1', () => {
    const { deductBatchFEFO, restoreBatchFEFO } = require('../services/fefoService');
    db.prepare(
      `INSERT INTO product_batches (id, productId, batchNumber, expiryDate, quantityCents, costCents, location, createdAt)
       VALUES ('B-EARLY', 1, 'LOT-EARLY', '2027-01-01', 400, 1000, 'shop', datetime('now'))`
    ).run();
    db.prepare(
      `INSERT INTO product_batches (id, productId, batchNumber, expiryDate, quantityCents, costCents, location, createdAt)
       VALUES ('B-LATE', 1, 'LOT-LATE', '2027-06-01', 300, 1200, 'shop', datetime('now'))`
    ).run();

    // Deduct 5 units -> takes 4 from B-EARLY (400c) and 1 from B-LATE (100c)
    const allocs = deductBatchFEFO(db, 1, 5, { location: 'shop' });
    expect(allocs.map(a => ({ id: a.batchId, qtyCents: a.qtyCents }))).toEqual([
      { id: 'B-EARLY', qtyCents: 400 },
      { id: 'B-LATE', qtyCents: 100 },
    ]);
    expect(
      db.prepare('SELECT quantityCents FROM product_batches WHERE id = ?').get('B-EARLY')
        .quantityCents
    ).toBe(0);
    expect(
      db.prepare('SELECT quantityCents FROM product_batches WHERE id = ?').get('B-LATE')
        .quantityCents
    ).toBe(200);

    // Partial return #1: 2 units (priorRestoredQty = 0) -> B-EARLY: +2 (200c), B-LATE: 200c
    restoreBatchFEFO(db, 1, 2, allocs, { location: 'shop', priorRestoredQty: 0 });
    expect(
      db.prepare('SELECT quantityCents FROM product_batches WHERE id = ?').get('B-EARLY')
        .quantityCents
    ).toBe(200);
    expect(
      db.prepare('SELECT quantityCents FROM product_batches WHERE id = ?').get('B-LATE')
        .quantityCents
    ).toBe(200);

    // Partial return #2: 2 units (priorRestoredQty = 2) -> B-EARLY reaches cap 4 (400c), NEVER 5
    restoreBatchFEFO(db, 1, 2, allocs, { location: 'shop', priorRestoredQty: 2 });
    expect(
      db.prepare('SELECT quantityCents FROM product_batches WHERE id = ?').get('B-EARLY')
        .quantityCents
    ).toBe(400);
    expect(
      db.prepare('SELECT quantityCents FROM product_batches WHERE id = ?').get('B-LATE')
        .quantityCents
    ).toBe(200);

    // Partial return #3: 1 unit (priorRestoredQty = 4) -> skips filled B-EARLY, restores 1 to B-LATE (300c)
    restoreBatchFEFO(db, 1, 1, allocs, { location: 'shop', priorRestoredQty: 4 });
    expect(
      db.prepare('SELECT quantityCents FROM product_batches WHERE id = ?').get('B-EARLY')
        .quantityCents
    ).toBe(400);
    expect(
      db.prepare('SELECT quantityCents FROM product_batches WHERE id = ?').get('B-LATE')
        .quantityCents
    ).toBe(300);
  });

  it('[F-09] restoreBatchFEFO does not swallow real SQL constraint errors when product_batches exists', () => {
    const { restoreBatchFEFO } = require('../services/fefoService');
    db.exec(`
      CREATE TRIGGER trg_test_abort_batch_update
      BEFORE UPDATE ON product_batches
      BEGIN
        SELECT RAISE(ABORT, 'SIMULATED_BATCH_WRITE_ERROR');
      END;
    `);
    try {
      db.prepare(
        `INSERT INTO product_batches (id, productId, batchNumber, expiryDate, quantityCents, costCents, location, createdAt)
         VALUES ('B-ERR', 1, 'LOT-ERR', '2028-01-01', 200, 1000, 'shop', datetime('now'))`
      ).run();

      expect(() =>
        restoreBatchFEFO(
          db,
          1,
          1,
          [
            {
              batchId: 'B-ERR',
              batchNumber: 'LOT-ERR',
              expiryDate: '2028-01-01',
              location: 'shop',
              qtyCents: 200,
            },
          ],
          { location: 'shop' }
        )
      ).toThrow(/SIMULATED_BATCH_WRITE_ERROR/);
    } finally {
      db.exec('DROP TRIGGER IF EXISTS trg_test_abort_batch_update');
    }
  });

  it('[F-08] direct batch POST and DELETE reconcile products stock, stock_ledger, and Inventory GL', async () => {
    const addRes = await request(app)
      .post('/api/products/1/batches')
      .set('Authorization', `Bearer ${token}`)
      .send({
        batchNo: 'LOT-SYNC-01',
        expiryDate: '2028-05-01',
        qty: 7,
        cost: 10,
        location: 'shop',
      });
    expect(addRes.status).toBe(200);
    expect(addRes.body.product.shopStock).toBe(7);

    const addSl = db
      .prepare(
        'SELECT qty_change, voucher_type FROM stock_ledger WHERE product_id = 1 AND voucher_ref = ?'
      )
      .get('LOT-SYNC-01');
    expect(addSl).toMatchObject({ qty_change: 7, voucher_type: 'Manual Adjustment' });

    const batchDocs = db
      .prepare("SELECT id, amountCents FROM documents WHERE id LIKE 'DOC-BATCH-%'")
      .all();
    expect(batchDocs.length).toBeGreaterThanOrEqual(1);
    const ledgerAdd = db
      .prepare('SELECT account, debitCents, creditCents FROM ledger WHERE documentRef = ?')
      .all(batchDocs[0].id);
    expect(ledgerAdd.find(r => r.account === 'Inventory')?.debitCents).toBe(7000);

    // Update quantity up from 7 -> 10 (+3)
    const updRes = await request(app)
      .post('/api/products/1/batches')
      .set('Authorization', `Bearer ${token}`)
      .send({
        batchNo: 'LOT-SYNC-01',
        expiryDate: '2028-05-01',
        qty: 10,
        cost: 10,
        location: 'shop',
      });
    expect(updRes.status).toBe(200);
    expect(updRes.body.product.shopStock).toBe(10);

    // Delete batch -> deducts remaining 10 from shopStock, stock_ledger, and Inventory GL
    const delRes = await request(app)
      .delete('/api/products/1/batches/LOT-SYNC-01')
      .set('Authorization', `Bearer ${token}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.product.shopStock).toBe(0);

    const netStockLedger = db
      .prepare(
        'SELECT SUM(qty_change) as net FROM stock_ledger WHERE product_id = 1 AND voucher_ref = ?'
      )
      .get('LOT-SYNC-01').net;
    expect(netStockLedger).toBe(0);
  });

  it('[R-03] deleting or reducing a batch larger than current shopStock clamps deduction to 0 and keeps stock_ledger & GL aligned', async () => {
    const addRes = await request(app)
      .post('/api/products/1/batches')
      .set('Authorization', `Bearer ${token}`)
      .send({
        batchNo: 'LOT-OVER',
        expiryDate: '2028-06-01',
        qty: 10,
        cost: 10,
        location: 'shop',
      });
    expect(addRes.status).toBe(200);
    expect(addRes.body.product.shopStock).toBe(10);

    // Simulate unbatched prior reduction leaving only 4 units in shopStock
    db.prepare('UPDATE products SET shopStock = 4 WHERE id = 1').run();

    const delRes = await request(app)
      .delete('/api/products/1/batches/LOT-OVER')
      .set('Authorization', `Bearer ${token}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.product.shopStock).toBe(0);

    const remainingBatch = db
      .prepare('SELECT * FROM product_batches WHERE productId = 1 AND batchNumber = ?')
      .get('LOT-OVER');
    expect(remainingBatch).toBeUndefined();

    const latestStockLedger = db
      .prepare(
        'SELECT qty_change, voucher_type FROM stock_ledger WHERE product_id = 1 AND voucher_ref = ? ORDER BY id DESC LIMIT 1'
      )
      .get('LOT-OVER');
    expect(latestStockLedger).toMatchObject({
      qty_change: -4,
      voucher_type: 'Manual Adjustment',
    });

    const latestVarianceDoc = db
      .prepare("SELECT id FROM documents WHERE id LIKE 'DOC-BATCH-%' ORDER BY rowid DESC LIMIT 1")
      .get();
    expect(latestVarianceDoc).toBeDefined();
    const invCreditRow = db
      .prepare(
        "SELECT creditCents FROM ledger WHERE documentRef = ? AND account = 'Inventory' AND creditCents > 0"
      )
      .get(latestVarianceDoc.id);
    expect(invCreditRow?.creditCents).toBe(4000);
  });
});
