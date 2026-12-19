const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { app, db } = require('../index');
const { uploadsDir } = require('../config/paths');
const ocrService = require('../services/ocrService');
const { mergeProducts } = require('../services/productMergeService');
const integrityCheck = require('../services/integrityCheck');

const TINY_PNG_B64 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const TINY_PNG_2_B64 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function cleanupTestData() {
  db.prepare(
    "DELETE FROM settings WHERE key IN ('returnWindowHours', 'quickReturnMaxCashDzd')"
  ).run();
  db.prepare('DELETE FROM document_attachments WHERE entity_id IN (?, ?, ?)').run(
    '9201',
    '9202',
    '9203'
  );
  db.prepare("DELETE FROM item_aliases WHERE supplier_item_name LIKE 'W2L_%'").run();
  db.prepare("DELETE FROM supplier_aliases WHERE raw_supplier_name LIKE 'W2L_%'").run();
  try {
    db.prepare(
      'DELETE FROM product_merge_redirects WHERE source_id IN (9201, 9202, 9203) OR target_id IN (9201, 9202, 9203)'
    ).run();
  } catch {
    /* ignore */
  }
  try {
    db.prepare('DELETE FROM item_aliases WHERE internal_product_id IN (9201, 9202, 9203)').run();
    db.prepare('DELETE FROM document_items WHERE product_id IN (9201, 9202, 9203)').run();
    db.prepare('DELETE FROM stock_ledger WHERE product_id IN (9201, 9202, 9203)').run();
    db.prepare('DELETE FROM product_batches WHERE productId IN (9201, 9202, 9203)').run();
  } catch {
    /* ignore */
  }
  db.prepare('DELETE FROM product_daily_sales WHERE productId IN (9201, 9202, 9203)').run();
  db.prepare('DELETE FROM products WHERE id IN (9201, 9202, 9203)').run();
  db.prepare("DELETE FROM suppliers WHERE id = 'SUP-W2L-1'").run();
  db.prepare('DELETE FROM documents WHERE id LIKE ? OR idempotencyKey LIKE ?').run(
    'DOC-W2L-%',
    'w2l-%'
  );
}

describe('Wave 2 Lifecycle, Attachments Cleanup, Returns Policy & OCR Aliases', () => {
  beforeEach(() => {
    cleanupTestData();
  });

  afterAll(() => {
    cleanupTestData();
  });

  it('deletes product digital attachments on disk & DB when product is hard-deleted', async () => {
    db.prepare(
      `INSERT INTO products (id, barcode, name, category, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock, status)
       VALUES (9201, 'BAR-W2L-9201', 'Deletable Product', 'Misc', 50, 5000, 100, 10000, 0, 0, 'active')`
    ).run();

    const att = ocrService.saveDocumentAttachment({
      entityType: 'product',
      entityId: '9201',
      imageBase64: TINY_PNG_B64,
      mimeType: 'image/png',
    });
    const diskPath = path.resolve(uploadsDir, att.filePath);
    expect(fs.existsSync(diskPath)).toBe(true);

    const res = await request(app).delete('/api/products/9201').set('x-test-role', 'admin');
    expect(res.status).toBe(200);
    expect(fs.existsSync(diskPath)).toBe(false);
    expect(ocrService.getDocumentAttachments('product', '9201')).toHaveLength(0);
  });

  it('reassigns product attachments and deduplicates identical hashes on mergeProducts', () => {
    db.prepare(
      `INSERT INTO products (id, barcode, name, category, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock, status)
       VALUES
       (9202, 'BAR-W2L-9202', 'Merge Target', 'Misc', 50, 5000, 100, 10000, 5, 0, 'active'),
       (9203, 'BAR-W2L-9203', 'Merge Source', 'Misc', 50, 5000, 100, 10000, 3, 0, 'active')`
    ).run();

    const targetDup = ocrService.saveDocumentAttachment({
      entityType: 'product',
      entityId: '9202',
      imageBase64: TINY_PNG_B64,
      mimeType: 'image/png',
    });
    const sourceDup = ocrService.saveDocumentAttachment({
      entityType: 'product',
      entityId: '9203',
      imageBase64: TINY_PNG_B64,
      mimeType: 'image/png',
    });
    const sourceUnique = ocrService.saveDocumentAttachment({
      entityType: 'product',
      entityId: '9203',
      imageBase64: TINY_PNG_2_B64,
      mimeType: 'image/png',
    });

    mergeProducts(db, { targetProductId: 9202, sourceProductIds: [9203] });

    const mergedAtts = ocrService.getDocumentAttachments('product', '9202');
    expect(mergedAtts).toHaveLength(2);
    expect(fs.existsSync(path.resolve(uploadsDir, targetDup.filePath))).toBe(true);
    expect(fs.existsSync(path.resolve(uploadsDir, sourceUnique.filePath))).toBe(true);
    expect(fs.existsSync(path.resolve(uploadsDir, sourceDup.filePath))).toBe(false);
  });

  it('flags orphan_attachments in Data Doctor integrity checks', () => {
    const att = ocrService.saveDocumentAttachment({
      entityType: 'product',
      entityId: '9201', // non-existent product -> orphan
      imageBase64: TINY_PNG_B64,
      mimeType: 'image/png',
    });
    const report = integrityCheck.runIntegrityChecks(db);
    const orphanCheck = report.checks.find(c => c.id === 'orphan_attachments');
    expect(orphanCheck).toBeDefined();
    expect(orphanCheck.status).toBe('fail');
    expect(orphanCheck.count).toBeGreaterThanOrEqual(1);
    expect(
      orphanCheck.samples.some(s => s.id === att.id && s.reason === 'missing_parent_entity')
    ).toBe(true);
  });

  it('lists and deletes OCR item_aliases and supplier_aliases for admin/manager and rejects cashier', async () => {
    db.prepare(
      `INSERT INTO products (id, barcode, name, category, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock, status)
       VALUES (9201, 'BAR-W2L-9201', 'Alias Product', 'Misc', 50, 5000, 100, 10000, 5, 0, 'active')`
    ).run();
    db.prepare('INSERT INTO suppliers (id, name, balanceCents) VALUES (?, ?, ?)').run(
      'SUP-W2L-1',
      'W2L Supplier',
      0
    );
    ocrService.saveItemAlias('W2L_ITEM_ALIAS', 9201, '');
    ocrService.saveSupplierAlias('W2L_SUPPLIER_ALIAS', 'SUP-W2L-1');

    const cashierRes = await request(app).get('/api/ocr/aliases').set('x-test-role', 'cashier');
    expect(cashierRes.status).toBe(403);

    const listItems = await request(app)
      .get('/api/ocr/aliases?search=W2L_')
      .set('x-test-role', 'manager');
    expect(listItems.status).toBe(200);
    expect(listItems.body.aliases).toHaveLength(1);
    const itemAliasId = listItems.body.aliases[0].id;

    const delItem = await request(app)
      .delete(`/api/ocr/aliases/${itemAliasId}`)
      .set('x-test-role', 'manager');
    expect(delItem.status).toBe(200);

    const listSup = await request(app)
      .get('/api/ocr/supplier-aliases?search=W2L_')
      .set('x-test-role', 'admin');
    expect(listSup.status).toBe(200);
    expect(listSup.body.aliases).toHaveLength(1);
    const supAliasId = listSup.body.aliases[0].id;

    const delSup = await request(app)
      .delete(`/api/ocr/supplier-aliases/${supAliasId}`)
      .set('x-test-role', 'admin');
    expect(delSup.status).toBe(200);
  });

  it('enforces configurable returnWindowHours, quickReturnMaxCashDzd, and optional originalDocId pricing guard', async () => {
    db.prepare(
      `INSERT INTO products (id, barcode, name, category, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock, status)
       VALUES (9201, 'BAR-W2L-9201', 'Return Policy Item', 'Misc', 100, 10000, 200, 20000, 10, 0, 'active')`
    ).run();

    // Update policy settings: 48h window, 300 DZD quick return cash cap
    const setRes = await request(app)
      .post('/api/settings')
      .set('x-test-role', 'admin')
      .send({ returnWindowHours: 48, quickReturnMaxCashDzd: 300 });
    expect(setRes.status).toBe(200);

    // Sale 36 hours ago with 20% promo/manual discount (200 -> effective 160 DZD)
    const thirtySixHoursAgo = new Date(Date.now() - 36 * 3600 * 1000).toISOString();
    db.prepare(
      `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata, cashier_user_id)
       VALUES (?, 'sale', ?, 160, 16000, 'completed', ?, '{}', 1)`
    ).run(
      'DOC-W2L-ORIG-1',
      thirtySixHoursAgo,
      JSON.stringify({
        cart: [{ id: 9201, name: 'Return Policy Item', qty: 1, price: 200, priceCents: 20000 }],
        subtotalCents: 20000,
        discountCents: 4000,
      })
    );

    // 1. Over cashier quick return cash cap (2 x 200 = 400 > 300 DZD) -> 403 for cashier
    const capRes = await request(app)
      .post('/api/returns/quick')
      .set('x-test-role', 'cashier')
      .send({
        cart: [{ id: 9201, qty: 2, price: 200, priceCents: 20000 }],
        paymentMethod: 'cash',
        idempotencyKey: 'w2l-cap-1',
      });
    expect(capRes.status).toBe(403);
    expect(capRes.body.code).toBe('QUICK_RETURN_LIMIT_EXCEEDED');

    // 2. Quick return linked to originalDocId with inflated pre-discount price (200 vs effective 160) -> rejected
    const overOrigPrice = await request(app)
      .post('/api/returns/quick')
      .set('x-test-role', 'cashier')
      .send({
        originalDocId: 'DOC-W2L-ORIG-1',
        cart: [{ id: 9201, qty: 1, price: 200, priceCents: 20000 }],
        paymentMethod: 'cash',
        idempotencyKey: 'w2l-orig-price-1',
      });
    expect(overOrigPrice.status).toBe(400);
    expect(overOrigPrice.body.code).toBe('RETURN_PRICE_EXCEEDS_ORIGINAL');

    // 3. Linked return within extended 48h window at effective 160 DZD -> succeeds
    const validLinked = await request(app)
      .post('/api/returns/quick')
      .set('x-test-role', 'cashier')
      .send({
        originalDocId: 'DOC-W2L-ORIG-1',
        cart: [{ id: 9201, qty: 1, price: 160, priceCents: 16000 }],
        paymentMethod: 'cash',
        idempotencyKey: 'w2l-orig-ok-1',
      });
    expect(validLinked.status).toBe(200);
    expect(validLinked.body.success).toBe(true);
  });
});
