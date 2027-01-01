// ==========================================
// OCR Service Integration & Math Validation Tests
// server/__tests__/ocrService.test.js
// ==========================================

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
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
    expect(modelsWithFictional).not.toContain('gemini-2.5-flash');
    expect(modelsWithFictional).not.toContain('gemini-2.0-flash');
    expect(modelsWithFictional).toContain('gemini-helium');
    expect(modelsWithFictional).toContain('gemini-4-hydrogen');
    expect(modelsWithFictional).toContain('gemini-3.5-flash-lite');
    expect(modelsWithFictional).not.toContain('gemini-4-argon');
    expect(modelsWithFictional).toContain('gemini-4-carbon');
    expect(modelsWithFictional).toContain('gemini-3.1-flash-lite');

    const modelsWithPreview = ocrService.getValidFallbackModels('gemini-3-flash-preview');
    expect(modelsWithPreview).not.toContain('gemini-3-flash-preview');

    const modelsWithRetired = ocrService.getValidFallbackModels('gemini-1.5-flash');
    expect(modelsWithRetired).not.toContain('gemini-1.5-flash');
    expect(aiService.resolveActiveGeminiModel('gemini-2.5-flash-lite')).toBe(
      'gemini-3.5-flash-lite'
    );
    expect(aiService.resolveActiveGeminiModel('gemini-4-argon')).toBe('gemini-4-carbon');
    expect(aiService.resolveActiveGeminiModel('gemini-3.8-flash')).toBe('gemini-helium');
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

  it('يتحقق من التوقيع الثنائي (Magic Bytes) ويرفض الملفات المزيفة قبل استهلاك الكوتا', async () => {
    const jpegBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
    const pdfBuf = Buffer.from('%PDF-1.7\n1 0 obj', 'latin1');
    const spoofedHtmlBuf = Buffer.from('<script>alert(1)</script>', 'utf8');

    expect(ocrService.detectMimeFromBuffer(jpegBuf)).toBe('image/jpeg');
    expect(ocrService.detectMimeFromBuffer(pdfBuf)).toBe('application/pdf');
    expect(ocrService.detectMimeFromBuffer(spoofedHtmlBuf)).toBeNull();

    const quotaBefore = aiService.checkAiQuota().count;
    await expect(
      ocrService.scanSupplierInvoice({
        image: `data:image/jpeg;base64,${spoofedHtmlBuf.toString('base64')}`,
        customApiKey: 'test-key-1234',
      })
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_FILE_SIGNATURE' });

    await expect(
      ocrService.scanSupplierInvoice({
        image: `data:application/pdf;base64,${jpegBuf.toString('base64')}`,
        customApiKey: 'test-key-1234',
      })
    ).rejects.toMatchObject({ status: 400, code: 'MIME_SIGNATURE_MISMATCH' });

    expect(aiService.checkAiQuota().count).toBe(quotaBefore);
  });

  it('يفعل المهلة الزمنية لكل محاولة نموذج وينتقل إلى النموذج الاحتياطي الأسرع بنجاح', async () => {
    const mockCreate = vi
      .fn()
      .mockImplementationOnce(
        (_params, opts) =>
          new Promise((_resolve, reject) => {
            opts.signal.addEventListener('abort', () => reject(opts.signal.reason), { once: true });
          })
      )
      .mockResolvedValueOnce({
        output_text: JSON.stringify({
          meta: { supplierName: 'مورد تجريبي', subtotal: 500, totalTTC: 500 },
          products: [],
        }),
      });

    const spyClient = { interactions: { create: mockCreate } };
    const result = await aiService.runAiWithFallback({
      prompt: 'test',
      client: spyClient,
      customApiKey: 'fake-key',
      preferredModel: 'gemini-4-hydrogen',
      perAttemptTimeoutMs: 40,
      totalBudgetMs: 3000,
      trackQuota: false,
      failureMessage: 'failed',
    });

    expect(mockCreate).toHaveBeenCalledTimes(2);
    expect(mockCreate.mock.calls[0][0].model).toBe('gemini-4-hydrogen');
    expect(mockCreate.mock.calls[1][0].model).toBe('gemini-helium');
    expect(result.usedModel).toBe('gemini-helium');
  });

  it('يفضل الأسماء البديلة المخصصة للمورد على الاسم العام ويطبع الحروف العربية واللاتينية', () => {
    db.prepare(
      `INSERT OR IGNORE INTO suppliers (id, name, company, phone, balanceCents)
       VALUES (?, ?, ?, ?, 0), (?, ?, ?, ?, 0)`
    ).run(
      'OCR-SUP-A',
      'مورد ألف',
      'SUP A',
      '0550000001',
      'OCR-SUP-B',
      'مورد باء',
      'SUP B',
      '0550000002'
    );

    const accentProd = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, sellPrice, warehouseStock, category)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run('Cafe Creme 250g', 'OCR-ACCENT-1', 300, 420, 5, 'مشروبات');
    const accentProdId = accentProd.lastInsertRowid;

    try {
      // حفظ اسم بديل عام وآخر مخصص للمورد A
      ocrService.saveItemAlias('TEST-SCOPED-ITEM', secondProductId);
      ocrService.saveItemAlias('TEST-SCOPED-ITEM', testProductId, 'OCR-SUP-A');

      const resSupA = ocrService.enrichItemsAndValidateMath(
        [{ productName: 'TEST-SCOPED-ITEM', qty: 1, buyPrice: 600, total: 600 }],
        { supplierId: 'OCR-SUP-A', subtotal: 600, totalTTC: 600 }
      );
      expect(resSupA.products[0].matchType).toBe('alias');
      expect(resSupA.products[0].internalId).toBe(testProductId);

      const resSupB = ocrService.enrichItemsAndValidateMath(
        [{ productName: 'TEST-SCOPED-ITEM', qty: 1, buyPrice: 450, total: 450 }],
        { supplierId: 'OCR-SUP-B', subtotal: 450, totalTTC: 450 }
      );
      expect(resSupB.products[0].matchType).toBe('alias');
      expect(resSupB.products[0].internalId).toBe(secondProductId);

      // تطبيع الهمزات/الأرقام والحروف اللاتينية المشكلة في المطابقة التامة
      const normRes = ocrService.enrichItemsAndValidateMath(
        [{ productName: 'Café Crème ٢٥٠g', qty: 2, buyPrice: 300, total: 600 }],
        { subtotal: 600, totalTTC: 600 }
      );
      expect(normRes.products[0].matchType).toBe('exact');
      expect(normRes.products[0].internalId).toBe(accentProdId);
    } finally {
      db.prepare('DELETE FROM item_aliases WHERE internal_product_id = ?').run(accentProdId);
      db.prepare('DELETE FROM item_aliases WHERE supplier_id IN (?, ?)').run(
        'OCR-SUP-A',
        'OCR-SUP-B'
      );
      db.prepare('DELETE FROM products WHERE id = ?').run(accentProdId);
      db.prepare('DELETE FROM suppliers WHERE id IN (?, ?)').run('OCR-SUP-A', 'OCR-SUP-B');
    }
  });

  it('يرتب نتائج المطابقة الضبابية حسب التشابه الفعلي ويرفض الحفظ لمعرفات غير موجودة', () => {
    const p1 = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, sellPrice, warehouseStock, category)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run('شوكولاتة بالحليب واللوز 200غ', 'OCR-RANK-1', 250, 320, 5, 'حلويات').lastInsertRowid;
    const p2 = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, sellPrice, warehouseStock, category)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run('شوكولاتة داكنة 100غ', 'OCR-RANK-2', 200, 260, 5, 'حلويات').lastInsertRowid;

    try {
      const fuzzyRes = ocrService.enrichItemsAndValidateMath(
        [{ productName: 'شوكولاتة داكنة بالحليب 100 غ', qty: 1, buyPrice: 200, total: 200 }],
        { subtotal: 200, totalTTC: 200 }
      );
      expect(fuzzyRes.products[0].internalId).toBe(p2);

      expect(() => ocrService.saveItemAlias('TEST-MISSING-PROD', 999999999)).toThrow();
      expect(() =>
        ocrService.saveSupplierAlias('TEST-MISSING-SUP', 'SUP-DOES-NOT-EXIST')
      ).toThrow();
    } finally {
      db.prepare('DELETE FROM products WHERE id IN (?, ?)').run(p1, p2);
    }
  });
});
