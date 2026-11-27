const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { app, db } = require('../index');
const { backupsDir, uploadsDir } = require('../config/paths');
const { runBackup } = require('../services/backupService');

describe('Wave 3 Remediation: Sync, Mobile Pull, Auth Backup & Uploads Verification', () => {
  const createdProductIds = [];
  const createdDocIds = [];

  afterEach(() => {
    for (const id of createdDocIds) {
      db.prepare('DELETE FROM documents WHERE id = ?').run(id);
    }
    createdDocIds.length = 0;

    for (const id of createdProductIds) {
      db.prepare('DELETE FROM products WHERE id = ?').run(id);
    }
    createdProductIds.length = 0;
  });

  it('1. GET /api/sync/documents paginates consistently even when updated_at is NULL or only cancelledAt moved', async () => {
    const d1 = `W3-SYNC-DOC-1-${Date.now()}`;
    const d2 = `W3-SYNC-DOC-2-${Date.now()}`;
    createdDocIds.push(d1, d2);

    db.prepare(
      `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata, updated_at, cancelledAt)
       VALUES (?, 'sale', '2026-11-27T01:00:00Z', 100, 10000, 'posted', '{}', '{}', NULL, NULL)`
    ).run(d1);
    db.prepare(
      `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata, updated_at, cancelledAt)
       VALUES (?, 'sale', '2026-11-27T01:00:00Z', 200, 20000, 'cancelled', '{}', '{}', NULL, '2026-11-27T02:00:00Z')`
    ).run(d2);

    const p1 = await request(app)
      .get('/api/sync/documents?since=2026-11-27T00:00:00Z&limit=1')
      .set('x-test-role', 'admin');
    expect(p1.status).toBe(200);
    expect(p1.body.count).toBe(1);
    expect(p1.body.hasMore).toBe(true);
    expect(p1.body.nextCursor.since).toBeTruthy();

    const p2 = await request(app)
      .get(
        `/api/sync/documents?since=${encodeURIComponent(p1.body.nextCursor.since)}&last_id=${encodeURIComponent(p1.body.nextCursor.lastId)}&limit=10`
      )
      .set('x-test-role', 'admin');
    expect(p2.status).toBe(200);
    const ids = [...p1.body.documents, ...p2.body.documents].map(d => d.id);
    expect(ids).toContain(d1);
    expect(ids).toContain(d2);
  });

  it('2. GET /api/mobile/pull excludes archived products, avoids null nextCursor.since, and returns deletedIds', async () => {
    const ts = '2099-01-01 00:00:00';
    const act = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock, status, updated_at)
         VALUES ('W3 Mobile Active', ?, 50, 100, 5000, 10000, 5, 0, 'active', '')`
      )
      .run(`W3M-ACT-${Date.now()}`);
    createdProductIds.push(act.lastInsertRowid);

    const arch = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock, status, updated_at)
         VALUES ('W3 Mobile Archived', ?, 50, 100, 5000, 10000, 5, 0, 'archived', ?)`
      )
      .run(`W3M-ARCH-${Date.now()}`, ts);
    createdProductIds.push(arch.lastInsertRowid);

    const fullPull = await request(app)
      .get('/api/mobile/pull?limit=500')
      .set('x-test-role', 'admin');
    expect(fullPull.status).toBe(200);
    const fullIds = fullPull.body.data.products.map(p => Number(p.id));
    expect(fullIds).toContain(Number(act.lastInsertRowid));
    expect(fullIds).not.toContain(Number(arch.lastInsertRowid));
    expect(typeof fullPull.body.nextCursor.since).toBe('string');

    const deltaPull = await request(app)
      .get('/api/mobile/pull?since=2098-12-31%2000:00:00&limit=500')
      .set('x-test-role', 'admin');
    expect(deltaPull.status).toBe(200);
    expect(deltaPull.body.deletedIds).toContain(Number(arch.lastInsertRowid));
  });

  it('3. backupService backs up product images in uploads/ outside attachments/ alongside .manifest.json', async () => {
    fs.mkdirSync(uploadsDir, { recursive: true });
    const sampleFile = `w3-prod-img-${Date.now()}.txt`;
    const samplePath = path.join(uploadsDir, sampleFile);
    fs.writeFileSync(samplePath, 'fake-image-bytes');

    const backupDest = path.join(backupsDir, `superpos-test-w3-${Date.now()}.db`);
    try {
      await runBackup(true, backupDest, { minBytes: 1024 });
      const uploadsCopy = path.join(backupDest + '.uploads', sampleFile);
      expect(fs.existsSync(uploadsCopy)).toBe(true);
      const manifest = JSON.parse(fs.readFileSync(backupDest + '.manifest.json', 'utf8'));
      expect(manifest.uploads).toBeTruthy();
      expect(manifest.uploads.fileCount).toBeGreaterThanOrEqual(1);
    } finally {
      for (const target of [
        samplePath,
        backupDest,
        backupDest + '.manifest.json',
        backupDest + '.attachments',
        backupDest + '.uploads',
      ]) {
        try {
          if (fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true });
        } catch {
          /* ignore */
        }
      }
    }
  });
});
