// ==========================================
// OCR Service Integration & Math Validation Tests
// server/__tests__/ocrService.test.js
// ==========================================

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
const { db } = require('../db');
const ocrService = require('../services/ocrService');

describe('OCR Service (ocrService.js) - محرك التعرف الذكي والتدقيق المحاسبي', () => {
  const testBarcode = 'OCR-TEST-001';
  let testProductId;

  beforeEach(() => {
    // تنظيف جدول item_aliases أولاً لتفادي قيود المفاتيح الأجنبية
    db.prepare(
      'DELETE FROM item_aliases WHERE internal_product_id IN (SELECT id FROM products WHERE barcode = ?)'
    ).run(testBarcode);
    db.prepare("DELETE FROM item_aliases WHERE supplier_item_name LIKE 'TEST-%'").run();
    db.prepare('DELETE FROM products WHERE barcode = ?').run(testBarcode);

    const result = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, sellPrice, warehouseStock, category)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run('زيت صولجان 5 لتر', testBarcode, 600, 750, 20, 'مواد غذائية');
    testProductId = result.lastInsertRowid;
  });

  afterEach(() => {
    db.prepare(
      'DELETE FROM item_aliases WHERE internal_product_id IN (SELECT id FROM products WHERE barcode = ?)'
    ).run(testBarcode);
    db.prepare("DELETE FROM item_aliases WHERE supplier_item_name LIKE 'TEST-%'").run();
    db.prepare('DELETE FROM products WHERE barcode = ?').run(testBarcode);
  });

  it('يستبعد النماذج الوهمية ويرتب النماذج الرسمية الموثقة في سلسلة البدائل', () => {
    const modelsWithFictional = ocrService.getValidFallbackModels('gemini-3.5-flash');
    expect(modelsWithFictional).not.toContain('gemini-3.5-flash');
    expect(modelsWithFictional).toContain('gemini-2.5-flash');
    expect(modelsWithFictional).toContain('gemini-1.5-flash');

    const modelsWithPreview = ocrService.getValidFallbackModels('gemini-3-flash-preview');
    expect(modelsWithPreview).not.toContain('gemini-3-flash-preview');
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
});
