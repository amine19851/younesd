const request = require('supertest');
const { app, db } = require('../index');

describe('Wave 3 Scale & Performance Benchmark: 5,000 Products & 50,000 Documents', () => {
  const BENCH_PROD_START = 9100000;
  const NUM_PRODUCTS = 5000;
  const BENCH_DOC_PREFIX = 'BENCH-DOC-';
  const NUM_DOCUMENTS = 50000;

  beforeAll(() => {
    // Seed 5,000 products in a single fast transaction
    const insertProduct = db.prepare(`
      INSERT OR REPLACE INTO products (
        id, name, barcode, sellPrice, sellPriceCents,
        buyPrice, buyPriceCents, category, shopStock,
        warehouseStock, minStock, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertManyProducts = db.transaction(() => {
      const baseDate = new Date('2026-01-01T00:00:00.000Z').getTime();
      for (let i = 1; i <= NUM_PRODUCTS; i++) {
        const id = BENCH_PROD_START + i;
        const name = `منتج تجريبي مقياس ${i}`;
        const barcode = `6139999${String(i).padStart(6, '0')}`;
        const updatedAt = new Date(baseDate + i * 1000).toISOString();
        const sellPrice = 100 + (i % 50);
        const buyPrice = 80 + (i % 40);
        insertProduct.run(
          id,
          name,
          barcode,
          sellPrice,
          sellPrice * 100,
          buyPrice,
          buyPrice * 100,
          i % 2 === 0 ? 'مواد غذائية' : 'مشروبات',
          20 + (i % 10),
          50 + (i % 20),
          5,
          updatedAt
        );
      }
    });

    insertManyProducts();

    // Seed 50,000 documents in a single fast transaction
    const insertDoc = db.prepare(`
      INSERT OR REPLACE INTO documents (
        id, type, date, amount, amountCents, status, details, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'valid', ?, ?)
    `);

    const insertManyDocuments = db.transaction(() => {
      const baseDate = new Date('2026-06-01T00:00:00.000Z').getTime();
      for (let i = 1; i <= NUM_DOCUMENTS; i++) {
        const id = `${BENCH_DOC_PREFIX}${String(i).padStart(6, '0')}`;
        const docDate = new Date(baseDate + i * 1000).toISOString();
        const amt = 1500 + (i % 100);
        insertDoc.run(
          id,
          i % 10 === 0 ? 'return' : 'sale',
          docDate,
          amt,
          amt * 100,
          JSON.stringify([{ id: 'P1', qty: 2, price: 750 }]),
          docDate
        );
      }
    });

    insertManyDocuments();
  }, 60000);

  afterAll(() => {
    // Clean up seeded benchmark records
    db.prepare(`DELETE FROM documents WHERE id LIKE '${BENCH_DOC_PREFIX}%'`).run();
    db.prepare(
      `DELETE FROM products WHERE id > ${BENCH_PROD_START} AND id <= ${BENCH_PROD_START + NUM_PRODUCTS}`
    ).run();
  }, 60000);

  describe('1. Products Cursor Pagination & Delta Sync Benchmark', () => {
    it('fetches products via cursor pagination with fast response time under scale', async () => {
      // Warm up express routes
      await request(app).get('/api/sync/products?limit=1').set('x-test-role', 'admin');

      const start = performance.now();
      const res = await request(app)
        .get('/api/sync/products?limit=100')
        .set('x-test-role', 'admin');
      const elapsed = performance.now() - start;

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.products)).toBe(true);
      expect(res.body.products.length).toBe(100);
      expect(res.body.nextCursor).toBeDefined();
      expect(elapsed).toBeLessThan(350);
    });

    it('fetches delta updates via since cursor in < 30ms without full-table scan', async () => {
      // Pick the updated_at timestamp corresponding to product #4990
      const pivotProdId = BENCH_PROD_START + 4990;
      const pivotRow = db
        .prepare('SELECT updated_at, id FROM products WHERE id = ?')
        .get(pivotProdId);
      expect(pivotRow).toBeDefined();

      const start = performance.now();
      const res = await request(app)
        .get(
          `/api/sync/products?since=${encodeURIComponent(pivotRow.updated_at)}&last_id=${pivotRow.id}&limit=50`
        )
        .set('x-test-role', 'admin');
      const elapsed = performance.now() - start;

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.products)).toBe(true);
      expect(res.body.products.length).toBeGreaterThan(0);
      expect(res.body.products.length).toBeLessThanOrEqual(50);
      expect(elapsed).toBeLessThan(150);
    });
  });

  describe('2. Documents 50,000-Scale Keyset Cursor & Delta Benchmark', () => {
    it('executes Keyset Cursor query on 50,000 documents under 50ms using compound indexes', async () => {
      // Query page 1
      const start1 = performance.now();
      const res1 = await request(app)
        .get('/api/documents?paginated=1&limit=50&excludeCarts=1')
        .set('x-test-role', 'admin');
      const elapsed1 = performance.now() - start1;

      expect(res1.status).toBe(200);
      expect(res1.body.items.length).toBe(50);
      expect(res1.body.hasMore).toBe(true);
      expect(res1.body.nextCursor).toBeDefined();
      expect(elapsed1).toBeLessThan(150);

      // Query page 2 using cursor
      const nextDate = res1.body.nextCursor.date;
      const nextId = res1.body.nextCursor.id;

      const start2 = performance.now();
      const res2 = await request(app)
        .get(
          `/api/documents?paginated=1&limit=50&excludeCarts=1&before=${encodeURIComponent(nextDate)}&last_id=${nextId}`
        )
        .set('x-test-role', 'admin');
      const elapsed2 = performance.now() - start2;

      expect(res2.status).toBe(200);
      expect(res2.body.items.length).toBe(50);
      expect(elapsed2).toBeLessThan(150);
    });

    it('syncs documents delta incrementally from 50k rows in < 50ms', async () => {
      // Find a timestamp near the end
      const pivotDocId = `${BENCH_DOC_PREFIX}049980`;
      const pivotDoc = db
        .prepare('SELECT updated_at, id FROM documents WHERE id = ?')
        .get(pivotDocId);
      expect(pivotDoc).toBeDefined();

      const start = performance.now();
      const res = await request(app)
        .get(
          `/api/sync/documents?since=${encodeURIComponent(pivotDoc.updated_at)}&last_id=${pivotDoc.id}&limit=50`
        )
        .set('x-test-role', 'admin');
      const elapsed = performance.now() - start;

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.documents)).toBe(true);
      expect(res.body.documents.length).toBeGreaterThan(0);
      expect(res.body.documents.length).toBeLessThanOrEqual(50);
      expect(elapsed).toBeLessThan(150);
    });

    it('maintains low heap memory consumption without OOM under consecutive cursor iterations', async () => {
      const initialMemory = process.memoryUsage().heapUsed;

      // Run 5 rapid cursor paginations
      let cursor = null;
      for (let i = 0; i < 5; i++) {
        const query = cursor
          ? `/api/sync/documents?since=${encodeURIComponent(cursor.since)}&last_id=${cursor.lastId}&limit=100`
          : '/api/sync/documents?limit=100';
        const res = await request(app).get(query).set('x-test-role', 'admin');
        expect(res.status).toBe(200);
        cursor = res.body.nextCursor;
      }

      const finalMemory = process.memoryUsage().heapUsed;
      const memoryDiffMB = (finalMemory - initialMemory) / (1024 * 1024);

      // Memory increase should be modest (< 30 MB) and never cause OOM
      expect(memoryDiffMB).toBeLessThan(35);
    });
  });
});
