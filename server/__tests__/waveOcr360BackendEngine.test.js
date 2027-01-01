import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';

const { app, db } = require('../index');
const ocrService = require('../services/ocrService');
const {
  toPhoneticBrandSkeleton,
  computeCrossScriptPhoneticScore,
} = require('../utils/normalizeArabic');

const PNG_HEADER = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde,
]);

describe('Wave 3 (OCR-BACKEND-360): Bilingual Engine, Net Remise/UG Math, PDF Guard, RBAC & Atomic Pricing', () => {
  const createdBarcodes = [
    'OCR360-CANDIA-1L',
    'OCR360-SOUMMAM',
    'OCR360-CEVITAL-5L',
    'OCR360-MGR-LOWMARGIN',
    'OCR360-MGR-BELOWCOST',
    'OCR360-PUR-SELL',
    '6138889991112',
  ];
  const createdDevIds = [];
  let createdSupplierId;

  function cleanup() {
    for (const bc of createdBarcodes) {
      const rows = db.prepare('SELECT id FROM products WHERE barcode = ?').all(bc);
      for (const r of rows) {
        for (const tbl of ['stock_ledger', 'product_batches', 'item_aliases']) {
          try {
            db.prepare(`DELETE FROM ${tbl} WHERE product_id = ?`).run(r.id);
          } catch {
            try {
              db.prepare(`DELETE FROM ${tbl} WHERE productId = ?`).run(r.id);
            } catch {
              try {
                db.prepare(`DELETE FROM ${tbl} WHERE internal_product_id = ?`).run(r.id);
              } catch {
                /* ignore */
              }
            }
          }
        }
        try {
          db.prepare('DELETE FROM products WHERE id = ?').run(r.id);
        } catch {
          /* ignore */
        }
      }
    }
    for (const devId of createdDevIds.splice(0)) {
      const drafts = db.prepare('SELECT id FROM pending_ocr_drafts WHERE device_id = ?').all(devId);
      for (const d of drafts) {
        ocrService.deleteEntityAttachments('ocr_draft', String(d.id));
      }
      db.prepare('DELETE FROM pending_ocr_drafts WHERE device_id = ?').run(devId);
      db.prepare('DELETE FROM mobile_devices WHERE device_id = ?').run(devId);
    }
    if (createdSupplierId) {
      db.prepare('DELETE FROM suppliers WHERE id = ?').run(createdSupplierId);
      createdSupplierId = null;
    }
  }

  beforeEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  it('matches cross-script Arabic <-> French Algerian brands via phonetic skeleton while preserving capacity guard', () => {
    expect(toPhoneticBrandSkeleton('Candia')).toBe('kandia');
    expect(toPhoneticBrandSkeleton('كانديا')).toBe('kandia');
    expect(
      computeCrossScriptPhoneticScore('LAIT CANDIA 1L', 'حليب كانديا 1 لتر')
    ).toBeGreaterThanOrEqual(0.8);
    expect(
      computeCrossScriptPhoneticScore('YAOURT SOUMMAM', 'ياغورت صومام')
    ).toBeGreaterThanOrEqual(0.8);
    expect(
      computeCrossScriptPhoneticScore('HUILE CEVITAL 5L', 'زيت سيفيتال 5 لتر')
    ).toBeGreaterThanOrEqual(0.8);

    const candiaId = Number(
      db
        .prepare(
          `INSERT INTO products (name, barcode, buyPrice, sellPrice, shopStock, warehouseStock, category)
           VALUES ('حليب كانديا 1 لتر', 'OCR360-CANDIA-1L', 95, 115, 10, 0, 'ألبان')`
        )
        .run().lastInsertRowid
    );
    const soummamId = Number(
      db
        .prepare(
          `INSERT INTO products (name, barcode, buyPrice, sellPrice, shopStock, warehouseStock, category)
           VALUES ('ياغورت صومام طبيعي', 'OCR360-SOUMMAM', 25, 35, 20, 0, 'ألبان')`
        )
        .run().lastInsertRowid
    );
    const cevitalId = Number(
      db
        .prepare(
          `INSERT INTO products (name, barcode, buyPrice, sellPrice, shopStock, warehouseStock, category)
           VALUES ('زيت سيفيتال 5 لتر', 'OCR360-CEVITAL-5L', 600, 660, 15, 0, 'مواد أساسية')`
        )
        .run().lastInsertRowid
    );

    const enriched = ocrService.enrichItemsAndValidateMath([
      { productName: 'LAIT CANDIA 1L', qty: 12, buyPrice: 95, total: 1140 },
      { productName: 'LAIT CANDIA 2L', qty: 6, buyPrice: 185, total: 1110 },
      { productName: 'YAOURT SOUMMAM', qty: 24, buyPrice: 25, total: 600 },
      { productName: 'HUILE CEVITAL 5L', qty: 10, buyPrice: 600, total: 6000 },
    ]);

    expect(enriched.products[0].matchType).toBe('fuzzy');
    expect(enriched.products[0].internalId).toBe(candiaId);
    expect(enriched.products[0].rawExtractedName).toBe('LAIT CANDIA 1L');

    // Capacity mismatch guard MUST still keep 2L as 'new' (never mismatched to 1L!)
    expect(enriched.products[1].matchType).toBe('new');
    expect(enriched.products[1].isNew).toBe(true);

    expect(enriched.products[2].matchType).toBe('fuzzy');
    expect(enriched.products[2].internalId).toBe(soummamId);

    expect(enriched.products[3].matchType).toBe('fuzzy');
    expect(enriched.products[3].internalId).toBe(cevitalId);
  });

  it('preserves Remise % net totals, incorporates Gratuit/UG into net WAC, and filters Report/Sous-total carry-forward rows', () => {
    const result = ocrService.enrichItemsAndValidateMath(
      [
        { productName: 'Report', qty: 1, buyPrice: 99999, total: 99999 },
        { productName: 'Sous-total page 1', qty: 1, buyPrice: 50000, total: 50000 },
        {
          productName: 'بسكويت بيمو 12 قطعة',
          qty: 10,
          buyPrice: 500,
          remisePct: 10,
          tvaRatePct: 19,
          total: 4500,
        },
        {
          productName: 'عصير رويبة 1 لتر',
          qty: 10,
          freeQty: 2,
          buyPrice: 600,
          total: 6000,
        },
      ],
      { subtotal: 10500, totalTTC: 10500 }
    );

    expect(result.products).toHaveLength(2);
    // Line 1: 10 * 500 with 10% Remise => net total 4500, net unit buyPrice 450, no false math correction
    expect(result.products[0].total).toBe(4500);
    expect(result.products[0].buyPrice).toBe(450);
    expect(result.products[0].remisePct).toBe(10);
    expect(result.products[0].tvaRatePct).toBe(19);
    expect(result.products[0].isMathCorrected).toBe(false);

    // Line 2: 10 paid + 2 UG free = 12 stock units for 6000 DZD => net unit buyPrice 500
    expect(result.products[1].qty).toBe(12);
    expect(result.products[1].freeQty).toBe(2);
    expect(result.products[1].buyPrice).toBe(500);
    expect(result.products[1].total).toBe(6000);
    expect(result.meta.itemsSumMismatch).toBe(false);
    expect(result.meta.totalMismatch).toBe(false);
  });

  it('rejects PDF invoices exceeding 10 pages with 400 PDF_TOO_MANY_PAGES before calling Gemini', async () => {
    const elevenPagesPdf = Buffer.from(
      '%PDF-1.7\n' +
        Array.from({ length: 11 }, (_, i) => `${i + 1} 0 obj << /Type /Page >> endobj`).join('\n'),
      'latin1'
    );
    expect(ocrService.countPdfPagesApprox(elevenPagesPdf)).toBe(11);

    await expect(
      ocrService.scanSupplierInvoice({
        image: `data:application/pdf;base64,${elevenPagesPdf.toString('base64')}`,
        mimeType: 'application/pdf',
        customApiKey: 'test-key-ocr360',
      })
    ).rejects.toMatchObject({ status: 400, code: 'PDF_TOO_MANY_PAGES' });
  });

  it('saves a manual-review pending draft with archived photos (HTTP 200) on POST /api/phone/ocr when structuring fails on images', async () => {
    const devId = 'ocr360-manual-dev';
    const reg = await request(app)
      .post('/api/mobile/register')
      .set('x-test-role', 'admin')
      .send({ device_id: devId, device_name: 'هاتف اختبار مسودة يدوية' });
    expect(reg.status).toBe(200);
    createdDevIds.push(devId);

    vi.spyOn(ocrService, 'scanSupplierInvoice').mockResolvedValueOnce({
      success: false,
      needsManualReview: true,
      rawText: 'BON DE LIVRAISON ILLISIBLE 123',
      error: 'تعذر الهيكلة الآلية',
    });

    const pageBase64 = Buffer.concat([PNG_HEADER, Buffer.from('manual-fallback-page')]).toString(
      'base64'
    );

    const res = await request(app)
      .post('/api/phone/ocr')
      .set('x-device-id', devId)
      .set('x-device-token', reg.body.token)
      .send({ imageBase64: pageBase64, mimeType: 'image/png' });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.needsManualReview).toBe(true);
    expect(res.body.draftId).toBeGreaterThan(0);
    expect(res.body.attachments).toHaveLength(1);
    expect(res.body.items.needsManualReview).toBe(true);
  });

  it('enforces Owner Decision 1 (manager creates valid-margin products & updates sellPrice on purchase; below-cost forcePrice & DELETE stay admin-only) and persists sellPrice + missing barcode on POST /api/purchase', async () => {
    createdSupplierId = 'SUP-OCR360-TEST';
    db.prepare(
      `INSERT OR REPLACE INTO suppliers (id, name, company, phone, balanceCents)
       VALUES (?, 'مورد اختبار OCR360', 'شركة التوزيع', '0550123123', 0)`
    ).run(createdSupplierId);

    // 1. Manager CAN create a low-margin (<11.1%) basic commodity (buy 95, sell 100, wholesalePrice 0)
    const mgrCreateRes = await request(app)
      .post('/api/products')
      .set('x-test-role', 'manager')
      .send({
        name: 'سكر 1 كغ هامش منخفض',
        barcode: 'OCR360-MGR-LOWMARGIN',
        buyPrice: 95,
        sellPrice: 100,
        wholesalePrice: 0,
        shopStock: 0,
        warehouseStock: 0,
      });
    expect(mgrCreateRes.status).toBe(200);
    expect(mgrCreateRes.body.success).toBe(true);
    const createdId = mgrCreateRes.body.product.id;

    // 2. Manager CANNOT force below-cost creation -> 403 FORCE_PRICE_ADMIN_ONLY
    const mgrBelowCostRes = await request(app)
      .post('/api/products')
      .set('x-test-role', 'manager')
      .send({
        name: 'منتج تحت التكلفة',
        barcode: 'OCR360-MGR-BELOWCOST',
        buyPrice: 200,
        sellPrice: 150,
        forcePrice: true,
        shopStock: 0,
        warehouseStock: 0,
      });
    expect(mgrBelowCostRes.status).toBe(403);
    expect(mgrBelowCostRes.body.code).toBe('FORCE_PRICE_ADMIN_ONLY');

    // 3. Manager CANNOT delete products -> 403
    const mgrDeleteRes = await request(app)
      .delete(`/api/products/${createdId}`)
      .set('x-test-role', 'manager');
    expect(mgrDeleteRes.status).toBe(403);

    // 4. Existing product without barcode: POST /api/purchase as manager atomically persists new sellPrice & backfills barcode
    const existingId = Number(
      db
        .prepare(
          `INSERT INTO products (name, barcode, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock, category)
           VALUES ('قهوة بدون باركود', '', 300, 30000, 360, 36000, 5, 0, 'قهوة وشاي')`
        )
        .run().lastInsertRowid
    );

    const purRes = await request(app)
      .post('/api/purchase')
      .set('x-test-role', 'manager')
      .send({
        idempotencyKey: `PUR-OCR360-${Date.now()}`,
        supplierId: createdSupplierId,
        location: 'shop',
        products: [
          {
            productId: existingId,
            qtyAdded: 10,
            buyPrice: 350,
            sellPrice: 425,
            barcode: '6138889991112',
          },
        ],
      });
    expect(purRes.status).toBe(200);
    expect(purRes.body.success).toBe(true);

    const refreshed = db
      .prepare('SELECT sellPrice, sellPriceCents, barcode, shopStock FROM products WHERE id = ?')
      .get(existingId);
    expect(refreshed.sellPrice).toBe(425);
    expect(refreshed.sellPriceCents).toBe(42500);
    expect(refreshed.barcode).toBe('6138889991112');
    expect(refreshed.shopStock).toBe(15);

    // 5. Manager CANNOT pass below-cost sellPrice + forcePrice on POST /api/purchase -> 403 FORCE_PRICE_ADMIN_ONLY
    const badPurRes = await request(app)
      .post('/api/purchase')
      .set('x-test-role', 'manager')
      .send({
        idempotencyKey: `PUR-OCR360-BAD-${Date.now()}`,
        supplierId: createdSupplierId,
        location: 'shop',
        products: [
          {
            productId: existingId,
            qtyAdded: 2,
            buyPrice: 400,
            sellPrice: 300,
            forcePrice: true,
          },
        ],
      });
    expect(badPurRes.status).toBe(403);
    expect(badPurRes.body.code).toBe('FORCE_PRICE_ADMIN_ONLY');
  });
});
