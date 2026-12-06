const request = require('supertest');
const crypto = require('crypto');
const { app } = require('../index');
const { db } = require('../db');
const { resolveScannedProductWithDb } = require('../utils/scaleBarcode');

describe('Wave A: Weighted Checkout (isScale) & Unified Multi-UoM Pack Barcode Resolution', () => {
  let scaleProdId;
  let packProdId;

  beforeAll(() => {
    const sRes = db
      .prepare(
        `INSERT INTO products (name, barcode, wholesaleBarcode, unitsPerPack, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'good')`
      )
      .run('WaveA Cheese Weight', '00881', '00881-W', 1, 800, 80000, 1200, 120000, 20, 0);
    scaleProdId = Number(sRes.lastInsertRowid);

    const pRes = db
      .prepare(
        `INSERT INTO products (name, barcode, wholesaleBarcode, unitsPerPack, buyPrice, buyPriceCents, sellPrice, sellPriceCents, wholesalePrice, wholesalePriceCents, shopStock, warehouseStock, metadata, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'good')`
      )
      .run(
        'WaveA Water Pack',
        '613991001',
        '613991012',
        12,
        25,
        2500,
        40,
        4000,
        35,
        3500,
        100,
        50,
        JSON.stringify({
          additionalBarcodes: ['613991000-ALT'],
          packTiers: [{ barcode: '613991006', label: 'ربطة 6', units: 6, unitPrice: 37 }],
        })
      );
    packProdId = Number(pRes.lastInsertRowid);
  });

  afterAll(() => {
    try {
      db.prepare('DELETE FROM document_items WHERE product_id IN (?, ?)').run(
        scaleProdId,
        packProdId
      );
      db.prepare('DELETE FROM stock_ledger WHERE product_id IN (?, ?)').run(
        scaleProdId,
        packProdId
      );
      db.prepare('DELETE FROM product_daily_sales WHERE productId IN (?, ?)').run(
        scaleProdId,
        packProdId
      );
      db.prepare(
        "DELETE FROM ledger WHERE documentRef LIKE 'DOC-SAL-%' AND description LIKE '%WaveA%'"
      ).run();
      db.prepare("DELETE FROM documents WHERE idempotencyKey LIKE 'wavea-%'").run();
      db.prepare('DELETE FROM products WHERE id IN (?, ?)').run(scaleProdId, packProdId);
    } catch {
      // ignore cleanup failures
    }
  });

  it('allows fractional qty on POST /api/checkout when isScale is true and rejects non-scale fractional qty', async () => {
    const rejectNonScale = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'cashier')
      .send({
        cart: [
          {
            id: packProdId,
            qty: 1.5,
            isScale: false,
            price: 40,
            priceCents: 4000,
          },
        ],
        paymentMethod: 'cash',
        amountPaid: 60,
        idempotencyKey: `wavea-reject-${crypto.randomUUID()}`,
      });
    expect(rejectNonScale.status).toBe(400);
    expect(rejectNonScale.body.code).toBe('INVALID_QTY');

    const scaleKey = `wavea-scale-${crypto.randomUUID()}`;
    const acceptScale = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'cashier')
      .send({
        cart: [
          {
            id: scaleProdId,
            qty: 0.375,
            barcode: '00881',
            isScale: true,
            price: 1200,
            priceCents: 120000,
          },
        ],
        paymentMethod: 'cash',
        amountPaid: 450,
        idempotencyKey: scaleKey,
      });

    expect(acceptScale.status).toBe(200);
    expect(acceptScale.body.success).toBe(true);
    const updatedScaleProd = db
      .prepare('SELECT shopStock FROM products WHERE id = ?')
      .get(scaleProdId);
    expect(updatedScaleProd.shopStock).toBeCloseTo(19.625, 3);
  });

  it('resolves retail, wholesaleBarcode (unitsPerPack), packTiers, additionalBarcodes, and scale barcodes via shared resolver', async () => {
    const wholesaleRes = resolveScannedProductWithDb(db, '613991012');
    expect(wholesaleRes?.product?.id).toBe(packProdId);
    expect(wholesaleRes?.qty).toBe(12);
    expect(wholesaleRes?.packParsed?.isWholesale).toBe(true);
    expect(wholesaleRes?.packParsed?.packUnits).toBe(12);

    const packRes = resolveScannedProductWithDb(db, '613991006');
    expect(packRes?.product?.id).toBe(packProdId);
    expect(packRes?.qty).toBe(6);
    expect(packRes?.packParsed?.packLabel).toBe('ربطة 6');
    expect(packRes?.packParsed?.customPrice).toBe(37);

    const altRes = resolveScannedProductWithDb(db, '613991000-ALT');
    expect(altRes?.product?.id).toBe(packProdId);
    expect(altRes?.qty).toBe(1);

    const phoneRes = await request(app)
      .post('/api/phone/barcode')
      .set('x-test-role', 'cashier')
      .send({ barcode: '613991012' });
    expect(phoneRes.status).toBe(200);
    expect(phoneRes.body.success).toBe(true);
    expect(phoneRes.body.packParsed?.packUnits).toBe(12);
    expect(phoneRes.body.packParsed?.isWholesale).toBe(true);
  });

  it('exposes unitsPerPack and packTiers in GET /api/mobile/pull', async () => {
    db.prepare("UPDATE products SET updated_at = '2099-01-01T00:00:00Z' WHERE id = ?").run(
      packProdId
    );
    const pullRes = await request(app)
      .get('/api/mobile/pull?since=2098-01-01T00:00:00Z&limit=500')
      .set('x-test-role', 'admin');
    expect(pullRes.status).toBe(200);
    const found = (pullRes.body.data?.products || pullRes.body.products || []).find(
      p => Number(p.id) === packProdId
    );
    expect(found).toBeDefined();
    expect(found.unitsPerPack).toBe(12);
    expect(found.packTiers).toEqual([
      { barcode: '613991006', label: 'ربطة 6', units: 6, unitPrice: 37 },
    ]);
  });
});
