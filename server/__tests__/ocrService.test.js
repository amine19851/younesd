// ==========================================
// OCR Service Integration & Math Validation Tests
// server/__tests__/ocrService.test.js
// ==========================================

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
const { db } = require('../db');
const ocrService = require('../services/ocrService');
const aiService = require('../services/aiService');

describe('OCR Service (ocrService.js) - محرك التعرف الذكي والتدقيق المحاسبي', () => {
  const testBarcode = 'OCR-TEST-001';
  const deletedBarcode = 'OCR-DEL-999';
  let testProductId;
  let secondProductId;
  let deletedProductId;

  beforeEach(() => {
    // تنظيف جدول item_aliases أولاً لتفادي قيود المفاتيح الأجنبية
    db.prepare(
      'DELETE FROM item_aliases WHERE internal_product_id IN (SELECT id FROM products WHERE barcode IN (?, ?, ?))'
    ).run(testBarcode, deletedBarcode, 'OCR-TEST-002');
    db.prepare("DELETE FROM item_aliases WHERE supplier_item_name LIKE 'TEST-%'").run();
    db.prepare('DELETE FROM products WHERE barcode IN (?, ?, ?)').run(
      testBarcode,
      deletedBarcode,
      'OCR-TEST-002'
    );

    const result = db
      .prepare(
        `INSERT INTO products (name, barcode, wholesaleBarcode, buyPrice, sellPrice, warehouseStock, category, metadata)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        'زيت صولجان 5 لتر',
        testBarcode,
        'WHL-OCR-001',
        600,
        750,
        20,
        'مواد غذائية',
        JSON.stringify({ additionalBarcodes: ['ADD-OCR-001'] })
      );
    testProductId = result.lastInsertRowid;

    const second = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, sellPrice, warehouseStock, category)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run('حليب نيدو 400 غ', 'OCR-TEST-002', 450, 560, 10, 'ألبان');
    secondProductId = second.lastInsertRowid;

    const deleted = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, sellPrice, warehouseStock, category, status)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run('منتج محذوف قديم', deletedBarcode, 100, 130, 0, 'عام', 'deleted');
    deletedProductId = deleted.lastInsertRowid;
  });

  afterEach(() => {
    db.prepare(
      'DELETE FROM item_aliases WHERE internal_product_id IN (SELECT id FROM products WHERE barcode IN (?, ?, ?))'
    ).run(testBarcode, deletedBarcode, 'OCR-TEST-002');
    db.prepare("DELETE FROM item_aliases WHERE supplier_item_name LIKE 'TEST-%'").run();
    db.prepare('DELETE FROM products WHERE barcode IN (?, ?, ?)').run(
      testBarcode,
      deletedBarcode,
      'OCR-TEST-002'
    );
    db.prepare("DELETE FROM settings WHERE key IN ('aiUsageDate', 'aiUsageCount')").run();
  });

  it('يستبعد النماذج الوهمية والمتقاعدة ويرتب النماذج الرسمية النشطة في سلسلة البدائل', () => {
    const modelsWithFictional = ocrService.getValidFallbackModels('gemini-3.5-flash');
    expect(modelsWithFictional).not.toContain('gemini-3.5-flash');
    expect(modelsWithFictional).not.toContain('gemini-1.5-flash');
    expect(modelsWithFictional).not.toContain('gemini-2.0-flash-exp');
    expect(modelsWithFictional).toContain('gemini-2.5-flash');
    expect(modelsWithFictional).toContain('gemini-2.5-flash-lite');
    expect(modelsWithFictional).toContain('gemini-2.0-flash');

    const modelsWithPreview = ocrService.getValidFallbackModels('gemini-3-flash-preview');
    expect(modelsWithPreview).not.toContain('gemini-3-flash-preview');

    const modelsWithRetired = ocrService.getValidFallbackModels('gemini-1.5-flash');
    expect(modelsWithRetired).not.toContain('gemini-1.5-flash');
  });

  it('يطابق المنتجات التامة بالاسم (Exact Name Match) ويرصد ارتفاع الأسعار', () => {
    const rawProducts = [
      {
        productName: 'زيت صولجان 5 لتر',
        qty: 10,
        buyPrice: 650, // سعر الشراء ارتفع من 600 إلى 650
        total: 6500,
      },
    ];

    const result = ocrService.enrichItemsAndValidateMath(rawProducts, {
      subtotal: 6500,
      totalTTC: 6500,
    });

    expect(result.products).toHaveLength(1);
    const item = result.products[0];
    expect(item.matchType).toBe('exact');
    expect(item.internalId).toBe(testProductId);
    expect(item.priceIncreased).toBe(true);
    expect(item.oldPrice).toBe(600);
    expect(item.suggestedRetailPrice).toBe(Math.ceil(650 * 1.25));
    expect(result.meta.itemsSumMismatch).toBe(false);
    expect(result.meta.totalMismatch).toBe(false);
  });

  it('يحفظ الأسماء البديلة بنجاح ويحقق المطابقة التامة عبر الاسم البديل (Alias Match)', () => {
    const aliasName = 'TEST-HUILE-SOLJAN-5L';

    // حفظ الاسم البديل في قاعدة البيانات
    const saveRes = ocrService.saveItemAlias(aliasName, testProductId);
    expect(saveRes.success).toBe(true);

    const rawProducts = [
      {
        productName: aliasName,
        qty: 5,
        buyPrice: 600,
        total: 3000,
      },
    ];

    const result = ocrService.enrichItemsAndValidateMath(rawProducts, {
      subtotal: 3000,
      totalTTC: 3000,
    });

    expect(result.products).toHaveLength(1);
    const item = result.products[0];
    expect(item.matchType).toBe('alias');
    expect(item.internalId).toBe(testProductId);
    expect(item.internalName).toBe('زيت صولجان 5 لتر');
    expect(item.priceIncreased).toBe(false);
  });

  it('يطابق المنتجات تقريبياً (Fuzzy Match) عند تطابق الكلمات الأولى', () => {
    const rawProducts = [
      {
        productName: 'زيت صولجان قارورة بلاستيك',
        qty: 2,
        buyPrice: 600,
        total: 1200,
      },
    ];

    const result = ocrService.enrichItemsAndValidateMath(rawProducts, {
      subtotal: 1200,
      totalTTC: 1200,
    });

    expect(result.products).toHaveLength(1);
    const item = result.products[0];
    expect(item.matchType).toBe('fuzzy');
    expect(item.internalId).toBe(testProductId);
  });

  it('يعلم البند كمنتج جديد تماماً عند انعدام أي تشابه', () => {
    const rawProducts = [
      {
        productName: 'شوكولاتة مجهولة المصدر 100غ',
        qty: 12,
        buyPrice: 150,
        total: 1800,
      },
    ];

    const result = ocrService.enrichItemsAndValidateMath(rawProducts, {
      subtotal: 1800,
      totalTTC: 1800,
    });

    expect(result.products).toHaveLength(1);
    const item = result.products[0];
    expect(item.matchType).toBe('new');
    expect(item.isNew).toBe(true);
    expect(item.suggestedRetailPrice).toBe(Math.ceil(150 * 1.25));
  });

  it('يصحح الأخطاء الحسابية في أسطر الفاتورة ويكتشف فروق الجمع الإجمالية', () => {
    const rawProducts = [
      {
        productName: 'زيت صولجان 5 لتر',
        qty: 10,
        buyPrice: 600,
        total: 5500, // خطأ في الفاتورة المطبوعة: 10 * 600 يجب أن يكون 6000
      },
    ];

    const result = ocrService.enrichItemsAndValidateMath(rawProducts, {
      subtotal: 5500,
      discount: 0,
      totalTTC: 5500,
    });

    const item = result.products[0];
    expect(item.isMathCorrected).toBe(true);
    expect(item.total).toBe(6000);
    // هناك فرق حسابي بين مجموع البنود المحسوب (6000) وإجمالي الوصل المطبوع (5500)
    expect(result.meta.itemsSumMismatch).toBe(true);
    expect(result.meta.totalMismatch).toBe(true);
  });

  it('يرمي خطأ عند استدعاء saveItemAlias ببيانات مفقودة', () => {
    expect(() => ocrService.saveItemAlias('', testProductId)).toThrow();
    expect(() => ocrService.saveItemAlias('TEST-ITEM', null)).toThrow();
  });

  it('يرمي خطأ 401 عند محاولة المسح بدون توفر مفتاح Gemini API', async () => {
    await expect(
      ocrService.scanSupplierInvoice({
        image: 'fake-base64',
        customApiKey: '',
      })
    ).rejects.toThrow();
  });

  it('يطابق الأصناف بالباركود (الرئيسي، الكرتون، والإضافي) ويستبعد المنتجات المحذوفة', () => {
    const result = ocrService.enrichItemsAndValidateMath(
      [
        {
          productName: 'اسم مختلف تماماً',
          barcode: 'WHL-OCR-001',
          qty: 2,
          buyPrice: 600,
          total: 1200,
        },
        {
          productName: 'صنف باركود إضافي',
          barcode: 'ADD-OCR-001',
          qty: 1,
          buyPrice: 600,
          total: 600,
        },
        {
          productName: 'منتج محذوف قديم',
          barcode: deletedBarcode,
          qty: 1,
          buyPrice: 100,
          total: 100,
        },
      ],
      { subtotal: 1900, totalTTC: 1900 }
    );

    expect(result.products[0].matchType).toBe('exact');
    expect(result.products[0].internalId).toBe(testProductId);
    expect(result.products[1].matchType).toBe('exact');
    expect(result.products[1].internalId).toBe(testProductId);
    expect(result.products[2].matchType).toBe('new');
    expect(result.products[2].internalId).not.toBe(deletedProductId);
  });

  it('يتجنب المطابقة الضبابية الخاطئة للكلمات العامة ويهرب رموز LIKE', () => {
    const result = ocrService.enrichItemsAndValidateMath(
      [
        { productName: 'حليب', qty: 1, buyPrice: 120, total: 120 },
        { productName: '100% خصم_خاص', qty: 1, buyPrice: 200, total: 200 },
      ],
      { subtotal: 320, totalTTC: 320 }
    );

    expect(result.products[0].matchType).toBe('new');
    expect(result.products[1].matchType).toBe('new');
  });

  it('يحدث الاسم البديل (Upsert) بدلاً من تجاهل التصحيح ويطابق بدون حساسية لحالة الأحرف', () => {
    ocrService.saveItemAlias('test-multi-product', testProductId);
    ocrService.saveItemAlias('TEST-MULTI-PRODUCT', secondProductId);

    const res = ocrService.enrichItemsAndValidateMath(
      [{ productName: 'test-multi-product', qty: 1, buyPrice: 450, total: 450 }],
      { subtotal: 450, totalTTC: 450 }
    );
    expect(res.products[0].matchType).toBe('alias');
    expect(res.products[0].internalId).toBe(secondProductId);
  });

  it('يحتسب ضريبة TVA والطابع الجبائي في مطابقة الإجمالي دون تحذير كاذب', () => {
    const res = ocrService.enrichItemsAndValidateMath(
      [{ productName: 'زيت صولجان 5 لتر', qty: 10, buyPrice: 600, total: 6000 }],
      {
        subtotal: 6000,
        discount: 0,
        taxAmount: 1140, // TVA 19%
        stampDuty: 72, // Timbre
        totalTTC: 7212,
      }
    );

    expect(res.meta.itemsSumMismatch).toBe(false);
    expect(res.meta.totalMismatch).toBe(false);
  });

  it('يجرد بادئة data URL ويميز أخطاء Fast-Fail ولا يستهلك الكوتا قبل النجاح', () => {
    const stripped = ocrService.normalizeInlineImage('data:image/webp;base64,SGVsbG8=');
    expect(stripped).toEqual({ data: 'SGVsbG8=', mimeType: 'image/webp' });

    expect(ocrService.isNonRetriableVisionError({ status: 401, message: 'Unauthorized' })).toBe(
      true
    );
    expect(
      ocrService.isNonRetriableVisionError({ status: 400, message: 'Unable to process image' })
    ).toBe(true);
    expect(ocrService.isNonRetriableVisionError({ status: 429, message: 'Rate Limit' })).toBe(
      false
    );
    expect(
      ocrService.isNonRetriableVisionError({ status: 503, message: 'Service Unavailable' })
    ).toBe(false);

    const q1 = aiService.checkAiQuota();
    const q2 = aiService.checkAiQuota();
    expect(q1.count).toBe(q2.count);
    const inc = aiService.incrementAiUsage();
    expect(inc.count).toBe(q1.count + 1);
  });
});
