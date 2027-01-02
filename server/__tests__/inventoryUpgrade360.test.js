import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
const fs = require('fs');
const path = require('path');
const os = require('os');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const express = require('express');
const request = require('supertest');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-inv360-test-'));
process.env.DATABASE_DIR = tempDir;
process.env.NODE_ENV = 'inv360-test';
process.env.E2E_TEST = '1';
process.env.JWT_SECRET = 'superpos_inv360_test_secret_min_24_chars';

const { authMiddleware } = require('../middleware/auth');
const systemRoutes = require('../routes/systemRoutes');
const productRoutes = require('../routes/productRoutes');
const aiRoutes = require('../routes/aiRoutes');
const {
  mergeProducts,
  consolidateSafeDuplicateGroups,
  isCorruptUrlBarcode,
  isShortSerialBarcode,
  normalizeProductDedupKey,
} = require('../services/productMergeService');
const { classifyAlgerianGroceryProduct } = require('../services/localCatalogCategorizer');

describe('INV-UPGRADE-360: dedup accounting, local categorizer, diagnostics & bulk ops', () => {
  let dbModule;
  let db;
  let app;
  let adminToken;

  beforeAll(() => {
    dbModule = require('../db');
    db = dbModule.db;

    const hash = bcrypt.hashSync('TestPass123!', 10);
    db.prepare(
      `INSERT INTO users (full_name, username, pin_hash, password_hash, role_id, is_active, created_at, must_change_credentials, token_version)
       VALUES ('Admin 360', 'admin_360', '!bcrypt-only!', ?, 3, 1, datetime('now'), 0, 1)`
    ).run(hash);
    const adminId = db.prepare("SELECT id FROM users WHERE username = 'admin_360'").get().id;
    adminToken = jwt.sign(
      { uid: adminId, username: 'admin_360', role: 'admin', tokenVersion: 1 },
      process.env.JWT_SECRET,
      { expiresIn: '1d' }
    );

    app = express();
    app.use(express.json());
    app.use('/api', (req, res, next) => {
      if (req.headers.authorization) return authMiddleware(req, res, next);
      next();
    });
    app.use('/api', systemRoutes.router);
    app.use('/api', productRoutes.router);
    app.use('/api', aiRoutes.router || aiRoutes);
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
    db.prepare('DELETE FROM stock_ledger').run();
    db.prepare('DELETE FROM ledger').run();
    db.prepare('DELETE FROM documents').run();
    db.prepare('DELETE FROM products').run();
  });

  it('normalizes token-order names & identifies corrupt URL / short serial barcodes', () => {
    expect(normalizeProductDedupKey('gusti bifa')).toBe(normalizeProductDedupKey('BIFA GUSTI'));
    expect(normalizeProductDedupKey('GATO 2*2')).toBe(normalizeProductDedupKey('gato 2 * 2'));
    expect(isCorruptUrlBarcode('\\000026https://qrco.de/bgQdKo')).toBe(true);
    expect(isCorruptUrlBarcode('https://nes.tl/q/BreaksForGood/Cocoa')).toBe(true);
    expect(isCorruptUrlBarcode('6131234567890')).toBe(false);
    expect(isShortSerialBarcode('42')).toBe(true);
    expect(isShortSerialBarcode('1234')).toBe(true);
    expect(isShortSerialBarcode('6131234567890')).toBe(false);
  });

  it('mergeProducts(keep_max) keeps max stock, promotes EAN-13, drops short/URL codes, posts stock_ledger & balanced GL reversal', () => {
    const pShort = db
      .prepare(
        `INSERT INTO products (name, barcode, category, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock, minStock, status)
         VALUES ('FANTA 2L', '15', 'عام', 120, 12000, 160, 16000, 0, 0, 10, 'out')`
      )
      .run().lastInsertRowid;
    const pUrl = db
      .prepare(
        `INSERT INTO products (name, barcode, category, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock, minStock, status)
         VALUES ('FANTA 2L', 'https://qrco.de/bad', 'عام', 120, 12000, 160, 16000, 44, 0, 10, 'good')`
      )
      .run().lastInsertRowid;
    const pEan1 = db
      .prepare(
        `INSERT INTO products (name, barcode, category, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock, minStock, status)
         VALUES ('FANTA 2L', '6131000000011', 'عام', 120, 12000, 160, 16000, 44, 0, 10, 'good')`
      )
      .run().lastInsertRowid;
    const pEan2 = db
      .prepare(
        `INSERT INTO products (name, barcode, category, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock, minStock, status)
         VALUES ('FANTA 2L', '6131000000028', 'عام', 120, 12000, 160, 16000, 44, 0, 10, 'good')`
      )
      .run().lastInsertRowid;

    db.transaction(() => {
      for (const pid of [pUrl, pEan1, pEan2]) {
        dbModule.recordStockLedgerEntry(db, {
          productId: Number(pid),
          location: 'shop',
          qtyChange: 44,
          valuationRateCents: 12000,
          voucherType: 'Manual Adjustment',
          voucherRef: `INIT-${pid}`,
          createdBy: 'test',
        });
      }
    })();

    const res = mergeProducts(db, {
      targetProductId: pShort,
      sourceProductIds: [pUrl, pEan1, pEan2],
      stockStrategy: 'keep_max',
      preferStandardBarcode: true,
      ignoreShortSerialBarcodes: true,
      actor: 'admin_360',
      recordStockLedgerEntry: dbModule.recordStockLedgerEntry,
    });

    expect(res.merged).toBe(3);
    expect(res.shopDelta).toBe(-88);
    expect(res.valueDeltaCents).toBe(-88 * 12000);
    expect(res.docId).toMatch(/^DOC-INV-MERGE-/);

    const survivor = db.prepare('SELECT * FROM products WHERE id = ?').get(pShort);
    expect(survivor.shopStock).toBe(44);
    expect(survivor.barcode).toBe('6131000000011');
    const meta = JSON.parse(survivor.metadata);
    expect(meta.additionalBarcodes).toEqual(['6131000000028']);

    const slSum = db
      .prepare('SELECT SUM(qty_change) AS total FROM stock_ledger WHERE product_id = ?')
      .get(pShort).total;
    expect(slSum).toBe(44);

    const gl = db
      .prepare(
        'SELECT SUM(debitCents) AS d, SUM(creditCents) AS c FROM ledger WHERE documentRef = ?'
      )
      .get(res.docId);
    expect(gl.d).toBe(88 * 12000);
    expect(gl.c).toBe(88 * 12000);
  });

  it('consolidateSafeDuplicateGroups merges same-price token-order duplicates and skips price conflicts', () => {
    const insertProd = (name, bc, buy, sell, stock) =>
      db
        .prepare(
          `INSERT INTO products (name, barcode, category, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock, minStock, status)
           VALUES (?, ?, 'عام', ?, ?, ?, ?, ?, 0, 10, 'good')`
        )
        .run(name, bc, buy, buy * 100, sell, sell * 100, stock).lastInsertRowid;

    const a1 = insertProd('gusti bifa', '6132000000011', 50, 70, 10);
    const a2 = insertProd('bifa gusti', '6132000000028', 50, 70, 10);
    insertProd('NETTO', '6133000000011', 80, 100, 5);
    insertProd('NETTO', '6133000000028', 1200, 1500, 5);

    db.transaction(() => {
      dbModule.recordStockLedgerEntry(db, {
        productId: Number(a1),
        location: 'shop',
        qtyChange: 10,
        valuationRateCents: 5000,
        voucherType: 'Manual Adjustment',
        voucherRef: 'INIT-A1',
        createdBy: 'test',
      });
      dbModule.recordStockLedgerEntry(db, {
        productId: Number(a2),
        location: 'shop',
        qtyChange: 10,
        valuationRateCents: 5000,
        voucherType: 'Manual Adjustment',
        voucherRef: 'INIT-A2',
        createdBy: 'test',
      });
    })();

    const preview = consolidateSafeDuplicateGroups(db, { dryRun: true, stockStrategy: 'keep_max' });
    expect(preview.safeGroupCount).toBe(1);
    expect(preview.conflictGroupCount).toBe(1);
    expect(preview.unitsRemoved).toBe(10);
    expect(preview.valueReversalCents).toBe(-50000);

    const commit = consolidateSafeDuplicateGroups(db, {
      dryRun: false,
      stockStrategy: 'keep_max',
      actor: 'admin_360',
      recordStockLedgerEntry: dbModule.recordStockLedgerEntry,
    });
    expect(commit.mergedCount).toBe(1);
    expect(commit.docId).toMatch(/^DOC-INV-DEDUP-/);
    expect(db.prepare('SELECT COUNT(*) AS c FROM products').get().c).toBe(3);

    const gl = db
      .prepare(
        'SELECT SUM(debitCents) AS d, SUM(creditCents) AS c FROM ledger WHERE documentRef = ?'
      )
      .get(commit.docId);
    expect(gl.d).toBe(50000);
    expect(gl.c).toBe(50000);
  });

  it('doctor/diagnose flags zero-margin, short serial, URL barcode, and token-sort duplicates', async () => {
    db.prepare(
      `INSERT INTO products (name, barcode, category, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock, minStock, status)
       VALUES ('GUM DALLAA', '6131940000196', 'عام', 500, 50000, 500, 50000, 2, 0, 10, 'low'),
              ('Zero Pair', '0', 'عام', 0, 0, 0, 0, 1, 0, 10, 'low'),
              ('kit ket', 'https://nes.tl/q/Cocoa', 'عام', 80, 8000, 100, 10000, 3, 0, 10, 'low'),
              ('toumi madlin', '6134000000011', 'عام', 40, 4000, 60, 6000, 5, 0, 10, 'low'),
              ('madlin toumi', '6134000000028', 'عام', 40, 4000, 60, 6000, 5, 0, 10, 'low')`
    ).run();

    const res = await request(app)
      .get('/api/system/doctor/diagnose')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.duplicateSummary.safeGroupCount).toBe(1);
    expect(res.body.data.loss.map(p => p.name)).toContain('GUM DALLAA');
    expect(res.body.data.loss.map(p => p.name)).not.toContain('Zero Pair');
    expect(res.body.data.barcode.map(p => p.name)).toContain('kit ket');
    expect(res.body.data.barcode.map(p => p.name)).toContain('Zero Pair');
    expect(res.body.data.duplicateNames).toHaveLength(2);
  });

  it('classifies Algerian grocery products offline and exposes POST /api/products/bulk-auto-categorize/local', async () => {
    expect(classifyAlgerianGroceryProduct('CANDIA LAIT 1L')).toBe('ألبان');
    expect(classifyAlgerianGroceryProduct('FANTA 2L')).toBe('مشروبات');
    expect(classifyAlgerianGroceryProduct('BINGO LIQUIDE 1L')).toBe('منظفات');
    expect(classifyAlgerianGroceryProduct('CAFE BOUKHALFA 250G')).toBe('قهوة وشاي');
    expect(classifyAlgerianGroceryProduct('BIFA GUSTI')).toBe('حلويات');
    expect(classifyAlgerianGroceryProduct('MAMA SPAGHETTI 500G')).toBe('مواد أساسية');

    db.prepare(
      `INSERT INTO products (name, barcode, category, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock, minStock, status)
       VALUES ('FANTA 2L', '6131000000101', 'عام', 120, 12000, 160, 16000, 5, 0, 10, 'low'),
              ('BINGO JAVEL', '6131000000102', 'عام', 80, 8000, 110, 11000, 5, 0, 10, 'low')`
    ).run();

    const res = await request(app)
      .post('/api/products/bulk-auto-categorize/local')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ dryRun: false });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.categorizedCount).toBe(2);
    expect(res.body.breakdown).toEqual({ مشروبات: 1, منظفات: 1 });
  });

  it('POST /api/products/bulk-update-fields updates category & minStock and recomputes status respecting minStock=0', async () => {
    const p1 = db
      .prepare(
        `INSERT INTO products (name, barcode, category, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock, minStock, status)
         VALUES ('Item 1', '6135000000011', 'عام', 100, 10000, 130, 13000, 5, 0, 10, 'low')`
      )
      .run().lastInsertRowid;
    const p2 = db
      .prepare(
        `INSERT INTO products (name, barcode, category, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock, minStock, status)
         VALUES ('Item 2', '6135000000028', 'عام', 100, 10000, 130, 13000, 0, 0, 10, 'out')`
      )
      .run().lastInsertRowid;

    const res = await request(app)
      .post('/api/products/bulk-update-fields')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        productIds: [p1, p2],
        updates: { category: 'مشروبات', minStock: 3 },
      });

    expect(res.status).toBe(200);
    expect(res.body.updatedCount).toBe(2);
    const r1 = db.prepare('SELECT category, minStock, status FROM products WHERE id = ?').get(p1);
    const r2 = db.prepare('SELECT category, minStock, status FROM products WHERE id = ?').get(p2);
    expect(r1).toEqual({ category: 'مشروبات', minStock: 3, status: 'good' });
    expect(r2).toEqual({ category: 'مشروبات', minStock: 3, status: 'out' });
  });
});
