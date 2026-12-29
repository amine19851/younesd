import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
const fs = require('fs');
const path = require('path');
const os = require('os');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const express = require('express');
const request = require('supertest');

// Set env vars BEFORE requiring any application code (same pattern as
// server/__tests__/settingsSecrets.test.js)
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-merge-test-'));
process.env.DATABASE_DIR = tempDir;
process.env.NODE_ENV = 'merge-test';
process.env.E2E_TEST = '1';
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

const { authMiddleware } = require('../middleware/auth');
const systemRoutes = require('../routes/systemRoutes');
const { MAX_SOURCES } = require('../services/productMergeService');

const MERGE_URL = '/api/system/doctor/merge';

describe('POST /api/system/doctor/merge (F-10)', () => {
  let db;
  let app;

  const tokenFor = (uid, username, role) =>
    jwt.sign({ uid, username, role, tokenVersion: 1 }, process.env.JWT_SECRET, {
      expiresIn: '1d',
    });

  let adminToken;
  let managerToken;

  const addProduct = (name, shopStock, warehouseStock) => {
    const info = db
      .prepare(
        `
        INSERT INTO products (name, barcode, category, buyPrice, sellPrice, shopStock, warehouseStock, minStock)
        VALUES (?, ?, 'test', 100, 150, ?, ?, 0)
      `
      )
      .run(name, `bc-${name}`, shopStock, warehouseStock);
    return info.lastInsertRowid;
  };

  const productRow = id => db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  const exists = id => Boolean(productRow(id));
  const stock = id => {
    const row = productRow(id);
    return row ? { shop: row.shopStock, warehouse: row.warehouseStock } : null;
  };

  beforeAll(() => {
    const dbModule = require('../db');
    db = dbModule.db;

    const adminHash = bcrypt.hashSync('CorrectHorseBattery123!', 10);
    db.prepare(
      `
      INSERT INTO users (full_name, username, pin_hash, password_hash, role_id, is_active, created_at, must_change_credentials, token_version)
      VALUES ('Admin Merge', 'admin_merge', '!bcrypt-only!', ?, 3, 1, datetime('now'), 0, 1)
    `
    ).run(adminHash);
    const managerHash = bcrypt.hashSync('CorrectHorseBattery123!', 10);
    db.prepare(
      `
      INSERT INTO users (full_name, username, pin_hash, password_hash, role_id, is_active, created_at, must_change_credentials, token_version)
      VALUES ('Manager Merge', 'manager_merge', '!bcrypt-only!', ?, 2, 1, datetime('now'), 0, 1)
    `
    ).run(managerHash);

    const adminId = db.prepare("SELECT id FROM users WHERE username = 'admin_merge'").get().id;
    const managerId = db.prepare("SELECT id FROM users WHERE username = 'manager_merge'").get().id;
    adminToken = tokenFor(adminId, 'admin_merge', 'admin');
    managerToken = tokenFor(managerId, 'manager_merge', 'manager');

    app = express();
    app.use(express.json());
    app.use('/api', (req, res, next) => {
      if (req.headers.authorization) {
        authMiddleware(req, res, next);
      } else {
        next();
      }
    });
    app.use('/api', systemRoutes.router);
  });

  afterAll(() => {
    try {
      db.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  beforeEach(() => {
    try {
      db.prepare('DELETE FROM product_batches').run();
    } catch {
      /* ignore */
    }
    db.prepare('DELETE FROM products').run();
  });

  it('happy path: source stock is summed into the target and sources are deleted', async () => {
    const target = addProduct('keep', 10, 5);
    const a = addProduct('dupA', 3, 4);
    const b = addProduct('dupB', 1, 2);

    const res = await request(app)
      .post(MERGE_URL)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ targetProductId: target, sourceProductIds: [a, b] });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.merged).toBe(2);
    expect(stock(target)).toEqual({ shop: 14, warehouse: 11 });
    expect(exists(a)).toBe(false);
    expect(exists(b)).toBe(false);
  });

  it('target listed as a source survives with unchanged stock', async () => {
    const target = addProduct('keep', 10, 5);
    const a = addProduct('dupA', 3, 4);

    const res = await request(app)
      .post(MERGE_URL)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ targetProductId: target, sourceProductIds: [target, a] });

    expect(res.status).toBe(200);
    expect(res.body.merged).toBe(1);
    expect(exists(target)).toBe(true);
    expect(stock(target)).toEqual({ shop: 13, warehouse: 9 });
    expect(exists(a)).toBe(false);
  });

  it('missing target: 404 and every source is untouched', async () => {
    const a = addProduct('dupA', 3, 4);
    const b = addProduct('dupB', 1, 2);

    const res = await request(app)
      .post(MERGE_URL)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ targetProductId: 999999, sourceProductIds: [a, b] });

    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
    expect(stock(a)).toEqual({ shop: 3, warehouse: 4 });
    expect(stock(b)).toEqual({ shop: 1, warehouse: 2 });
  });

  it('one missing source: 404 and nothing is deleted', async () => {
    const target = addProduct('keep', 10, 5);
    const a = addProduct('dupA', 3, 4);

    const res = await request(app)
      .post(MERGE_URL)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ targetProductId: target, sourceProductIds: [a, 999998] });

    expect(res.status).toBe(404);
    expect(exists(a)).toBe(true);
    expect(stock(a)).toEqual({ shop: 3, warehouse: 4 });
    expect(stock(target)).toEqual({ shop: 10, warehouse: 5 });
  });

  it('duplicate source ids are counted once', async () => {
    const target = addProduct('keep', 10, 5);
    const a = addProduct('dupA', 3, 4);

    const res = await request(app)
      .post(MERGE_URL)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ targetProductId: target, sourceProductIds: [a, a, a] });

    expect(res.status).toBe(200);
    expect(res.body.merged).toBe(1);
    expect(stock(target)).toEqual({ shop: 13, warehouse: 9 });
  });

  it('string ids are accepted', async () => {
    const target = addProduct('keep', 10, 5);
    const a = addProduct('dupA', 3, 4);

    const res = await request(app)
      .post(MERGE_URL)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ targetProductId: String(target), sourceProductIds: [String(a)] });

    expect(res.status).toBe(200);
    expect(res.body.merged).toBe(1);
    expect(stock(target)).toEqual({ shop: 13, warehouse: 9 });
    expect(exists(a)).toBe(false);
  });

  it('non-integer id: 400 and nothing changes', async () => {
    const target = addProduct('keep', 10, 5);

    const res = await request(app)
      .post(MERGE_URL)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ targetProductId: target, sourceProductIds: [1.5] });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(stock(target)).toEqual({ shop: 10, warehouse: 5 });
  });

  it('empty source list: 400', async () => {
    const target = addProduct('keep', 10, 5);

    const res = await request(app)
      .post(MERGE_URL)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ targetProductId: target, sourceProductIds: [] });

    expect(res.status).toBe(400);
    expect(stock(target)).toEqual({ shop: 10, warehouse: 5 });
  });

  it('over 200 sources: 400 and nothing is deleted', async () => {
    const target = addProduct('keep', 1, 1);
    const sources = Array.from({ length: MAX_SOURCES + 1 }, (_, i) => addProduct(`bulk${i}`, 1, 1));

    const res = await request(app)
      .post(MERGE_URL)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ targetProductId: target, sourceProductIds: sources });

    expect(res.status).toBe(400);
    expect(sources.every(exists)).toBe(true);
  });

  it('manager is rejected with 403', async () => {
    const target = addProduct('keep', 10, 5);
    const a = addProduct('dupA', 3, 4);

    const res = await request(app)
      .post(MERGE_URL)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ targetProductId: target, sourceProductIds: [a] });

    expect(res.status).toBe(403);
    expect(exists(a)).toBe(true);
    expect(stock(target)).toEqual({ shop: 10, warehouse: 5 });
  });

  it('accepts masterId and duplicateIds aliases from frontend payload', async () => {
    const target = addProduct('keep_alias', 10, 5);
    const a = addProduct('dup_alias', 4, 6);

    const res = await request(app)
      .post(MERGE_URL)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ masterId: target, duplicateIds: [a] });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.merged).toBe(1);
    expect(stock(target)).toEqual({ shop: 14, warehouse: 11 });
    expect(exists(a)).toBe(false);
  });

  it('preserves source barcodes into target metadata.additionalBarcodes and reassigns product_batches', async () => {
    const target = addProduct('keep_barcodes', 5, 5);
    const a = addProduct('dup_barcodes', 2, 2);

    // Add a batch for product 'a'
    db.prepare(
      `INSERT INTO product_batches (productId, batchNumber, expiryDate, quantityCents, costCents, createdAt)
       VALUES (?, 'BATCH-DUP-1', '2028-12-31', 200, 10000, datetime('now'))`
    ).run(a);

    const res = await request(app)
      .post(MERGE_URL)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ targetProductId: target, sourceProductIds: [a] });

    expect(res.status).toBe(200);

    // Verify metadata has additionalBarcodes including source's barcode
    const targetUpdated = productRow(target);
    const meta = JSON.parse(targetUpdated.metadata || '{}');
    expect(meta.additionalBarcodes).toContain('bc-dup_barcodes');

    // Verify batch was reassigned to target
    const reassignedBatches = db
      .prepare('SELECT * FROM product_batches WHERE productId = ?')
      .all(target);
    expect(reassignedBatches.length).toBe(1);
    expect(reassignedBatches[0].batchNumber).toBe('BATCH-DUP-1');
  });

  it('consolidates conflicting batches sharing the same batchNumber and location without foreign key error', async () => {
    const target = addProduct('target_conflict', 5, 5);
    const a = addProduct('dup_conflict', 2, 2);

    // Target batch with BATCH-SHARED in shop
    db.prepare(
      `INSERT INTO product_batches (productId, batchNumber, expiryDate, location, quantityCents, costCents, createdAt)
       VALUES (?, 'BATCH-SHARED', '2028-12-31', 'shop', 500, 10000, datetime('now'))`
    ).run(target);

    // Source batch with SAME BATCH-SHARED in shop
    db.prepare(
      `INSERT INTO product_batches (productId, batchNumber, expiryDate, location, quantityCents, costCents, createdAt)
       VALUES (?, 'BATCH-SHARED', '2028-12-31', 'shop', 300, 10000, datetime('now'))`
    ).run(a);

    const res = await request(app)
      .post(MERGE_URL)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ targetProductId: target, sourceProductIds: [a] });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    // Batch quantity should be consolidated: 500 + 300 = 800
    const targetBatches = db
      .prepare('SELECT * FROM product_batches WHERE productId = ?')
      .all(target);
    expect(targetBatches.length).toBe(1);
    expect(targetBatches[0].batchNumber).toBe('BATCH-SHARED');
    expect(targetBatches[0].quantityCents).toBe(800);

    // Source product deleted without foreign key failure
    expect(exists(a)).toBe(false);
  });

  it('creates product_merge_redirects entry and logs audit entry on merge', async () => {
    const target = addProduct('target_redirect', 10, 5);
    const a = addProduct('src_redirect', 4, 2);

    const res = await request(app)
      .post(MERGE_URL)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ targetProductId: target, sourceProductIds: [a] });

    expect(res.status).toBe(200);

    // Verify redirect entry
    const redirect = db.prepare('SELECT * FROM product_merge_redirects WHERE source_id = ?').get(a);
    expect(redirect).toBeDefined();
    expect(redirect.target_id).toBe(target);

    // Verify audit log
    const audit = db
      .prepare("SELECT * FROM audit_logs WHERE action = 'PRODUCT_MERGE' AND entity_id = ?")
      .get(String(target));
    expect(audit).toBeDefined();
  });

  it('POST /api/system/doctor/fix barcode generates unique barcodes for missing and duplicate barcodes and logs audit', async () => {
    // Drop the partial unique index to simulate legacy or corrupt duplicate barcode state
    db.prepare('DROP INDEX IF EXISTS idx_products_unique_barcode').run();

    const pMissing = addProduct('no_barcode', 1, 1);
    db.prepare("UPDATE products SET barcode = '' WHERE id = ?").run(pMissing);

    const pDup1 = addProduct('dup_barcode_1', 1, 1);
    const pDup2 = addProduct('dup_barcode_2', 1, 1);
    db.prepare("UPDATE products SET barcode = 'SHARED-BC-99' WHERE id = ?").run(pDup1);
    db.prepare("UPDATE products SET barcode = 'SHARED-BC-99' WHERE id = ?").run(pDup2);

    const res = await request(app)
      .post('/api/system/doctor/fix')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', 'fix-barcode-test-1')
      .send({ type: 'barcode' });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const { validateEan13Checksum } = require('../utils/scaleBarcode');
    const fixedMissing = productRow(pMissing);
    expect(fixedMissing.barcode).toMatch(/^299\d{10}$/);
    expect(validateEan13Checksum(fixedMissing.barcode)).toBe(true);

    const fixedDup1 = productRow(pDup1);
    const fixedDup2 = productRow(pDup2);
    expect(fixedDup1.barcode).toBe('SHARED-BC-99');
    expect(fixedDup2.barcode).toMatch(/^299\d{10}$/);
    expect(validateEan13Checksum(fixedDup2.barcode)).toBe(true);
    expect(fixedDup2.barcode).not.toBe(fixedMissing.barcode);

    // Verify audit log
    const audit = db
      .prepare(
        "SELECT * FROM audit_logs WHERE action = 'DATA_DOCTOR_FIX' AND entity_id = 'barcode'"
      )
      .get();
    expect(audit).toBeDefined();
  });
});
