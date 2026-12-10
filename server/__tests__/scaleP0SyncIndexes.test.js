const request = require('supertest');
const { app, db } = require('../index');

describe('Scale P0: Indexed SQLite Cursor Queries for Mobile & Desktop Sync', () => {
  const createdIds = [];

  afterAll(() => {
    if (createdIds.length > 0) {
      const placeholders = createdIds.map(() => '?').join(',');
      db.prepare(`DELETE FROM products WHERE id IN (${placeholders})`).run(...createdIds);
    }
  });

  it('registers migration 0048 composite indexes on products(updated_at, id) and products(status, updated_at)', () => {
    const indexes = db
      .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'products'")
      .all();
    const names = indexes.map(idx => idx.name);
    expect(names).toContain('idx_products_updated_id');
    expect(names).toContain('idx_products_status_updated');
  });

  it('uses index range search/scan without COALESCE temp B-tree sorts for /api/mobile/pull queries', () => {
    const activeFilter = "(status IS NULL OR status NOT IN ('deleted', 'archived'))";

    const planDeltaFirst = db
      .prepare(
        `EXPLAIN QUERY PLAN
         SELECT id, barcode FROM products
         WHERE ${activeFilter}
           AND updated_at > ?
         ORDER BY updated_at ASC, id ASC
         LIMIT ?`
      )
      .all('2026-12-01 00:00:00', 1000)
      .map(r => r.detail)
      .join(' | ');

    expect(planDeltaFirst).toMatch(
      /SEARCH products USING (?:COVERING )?INDEX idx_products_updated/
    );
    expect(planDeltaFirst).not.toContain('TEMP B-TREE');

    const planDeltaKeyset = db
      .prepare(
        `EXPLAIN QUERY PLAN
         SELECT id, barcode FROM products
         WHERE ${activeFilter}
           AND (updated_at, id) > (?, ?)
         ORDER BY updated_at ASC, id ASC
         LIMIT ?`
      )
      .all('2026-12-01 00:00:00', 50, 1000)
      .map(r => r.detail)
      .join(' | ');

    expect(planDeltaKeyset).toMatch(
      /SEARCH products USING (?:COVERING )?INDEX idx_products_updated/
    );
    expect(planDeltaKeyset).not.toContain('TEMP B-TREE');

    const planDeletedDelta = db
      .prepare(
        `EXPLAIN QUERY PLAN
         SELECT id, barcode FROM products
         WHERE status IN ('deleted', 'archived')
           AND updated_at > ?`
      )
      .all('2026-12-01 00:00:00')
      .map(r => r.detail)
      .join(' | ');

    expect(planDeletedDelta).toMatch(
      /SEARCH products USING (?:COVERING )?INDEX idx_products_(?:status_updated|updated)/
    );
  });

  it('paginates /api/mobile/pull deterministically across same-timestamp keyset boundaries and deletions', async () => {
    const sharedTs = '2097-05-05 12:00:00';
    const nextTs = '2097-05-05 12:00:05';
    const ins = db.prepare(
      `INSERT INTO products (name, barcode, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock, status, updated_at)
       VALUES (?, ?, 100, 10000, 150, 15000, 5, 0, ?, ?)`
    );

    const p1 = ins.run('Scale Mobile 1', `SCM-1-${Date.now()}`, 'active', sharedTs).lastInsertRowid;
    const p2 = ins.run('Scale Mobile 2', `SCM-2-${Date.now()}`, 'active', sharedTs).lastInsertRowid;
    const p3 = ins.run('Scale Mobile 3', `SCM-3-${Date.now()}`, 'active', nextTs).lastInsertRowid;
    const pDel = ins.run(
      'Scale Deleted',
      `SCM-DEL-${Date.now()}`,
      'deleted',
      nextTs
    ).lastInsertRowid;
    createdIds.push(p1, p2, p3, pDel);

    const page1 = await request(app)
      .get(`/api/mobile/pull?since=${encodeURIComponent('2097-05-05 11:59:59')}&limit=2`)
      .set('x-test-role', 'admin');
    expect(page1.status).toBe(200);
    expect(page1.body.hasMore).toBe(true);
    expect(page1.body.data.products.map(p => Number(p.id))).toEqual([Number(p1), Number(p2)]);
    expect(page1.body.deletedIds).toContain(Number(pDel));

    const cursor1 = page1.body.nextCursor;
    const page2 = await request(app)
      .get(
        `/api/mobile/pull?since=${encodeURIComponent(cursor1.since)}&last_id=${cursor1.lastId}&limit=2`
      )
      .set('x-test-role', 'admin');
    expect(page2.status).toBe(200);
    expect(page2.body.hasMore).toBe(false);
    expect(page2.body.data.products.map(p => Number(p.id))).toEqual([Number(p3)]);
  });
});
