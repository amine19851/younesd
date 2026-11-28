// ==========================================
// Centralized OCR Service (server/services/ocrService.js)
// Multi-Touchpoint Vision & Intelligent Extraction Engine
// ==========================================

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { GoogleGenerativeAI } = require('@google/generative-ai');
const { db } = require('../db');
const { GEMINI_API_KEY } = require('../config/env');
const { uploadsDir } = require('../config/paths');
const {
  getGeminiModelName,
  getGeminiTemperature,
  checkAiQuota,
  incrementAiUsage,
  enforceAndTrackAiUsage,
  safeParseAiJson,
} = require('./aiService');

// Verified official active models for high-resilience fallback chain (retired 1.5/2.0-exp removed)
const OFFICIAL_FALLBACK_MODELS = [
  'gemini-3.8-flash',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash',
];

const RETIRED_OR_INVALID_MODELS = new Set([
  'gemini-3.5-flash',
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-2.0-flash-exp',
  'gemini-pro-vision',
]);

/**
 * Resolves the active Gemini API key from database settings or environment variables.
 */
function getActiveApiKey() {
  try {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('geminiApiKey');
    if (row && row.value && row.value.trim().length > 0) {
      return row.value.trim();
    }
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') {
      console.warn('Failed to read geminiApiKey from settings:', err);
    }
  }
  return GEMINI_API_KEY || process.env.GEMINI_API_KEY || null;
}

/**
 * Resolves the chain of Gemini models to try, filtering out any fictional or retired models.
 */
function getValidFallbackModels(preferredModel) {
  const candidate = (
    preferredModel ||
    (typeof getGeminiModelName === 'function' ? getGeminiModelName() : '') ||
    ''
  ).trim();
  const isCandidateValid =
    candidate.length > 0 &&
    !RETIRED_OR_INVALID_MODELS.has(candidate) &&
    !candidate.includes('preview') &&
    !candidate.includes('latest');

  const modelsList = isCandidateValid
    ? [candidate, ...OFFICIAL_FALLBACK_MODELS]
    : [...OFFICIAL_FALLBACK_MODELS];

  return Array.from(new Set(modelsList));
}

function normalizeInlineImage(image, mimeType = 'image/jpeg') {
  const rawStr = String(image || '').trim();
  const match = rawStr.match(/^data:([^;,]+);base64,(.*)$/is);
  if (match) {
    return {
      data: match[2].trim(),
      mimeType: String(match[1] || mimeType || 'image/jpeg')
        .trim()
        .toLowerCase(),
    };
  }
  return {
    data: rawStr.includes(',') ? rawStr.split(',').slice(1).join(',').trim() : rawStr,
    mimeType: String(mimeType || 'image/jpeg')
      .trim()
      .toLowerCase(),
  };
}

function isNonRetriableVisionError(err) {
  const status = Number(err?.status || err?.statusCode || 0);
  const msg = String(err?.message || '').toLowerCase();
  if (status === 401 || status === 403) return true;
  if (
    msg.includes('api key not valid') ||
    msg.includes('api_key_invalid') ||
    msg.includes('permission denied')
  ) {
    return true;
  }
  if (
    status === 400 &&
    !msg.includes('model') &&
    !msg.includes('not found') &&
    !msg.includes('not supported')
  ) {
    return true;
  }
  return false;
}

async function runVisionWithFallback({
  image,
  mimeType,
  customApiKey,
  prompt,
  responseSchema,
  missingImageMessage,
  failureMessage,
}) {
  if (!image) {
    const err = new Error(missingImageMessage || 'لا توجد صورة للمسح الضوئي.');
    err.status = 400;
    throw err;
  }

  const normalizedImage = normalizeInlineImage(image, mimeType);
  if (!normalizedImage.data) {
    const err = new Error('بيانات الصورة غير صالحة.');
    err.status = 400;
    throw err;
  }

  const apiKey = customApiKey || getActiveApiKey();
  if (!apiKey) {
    const error = new Error('لم يتم تكوين مفتاح API الخاص بـ Gemini في الإعدادات.');
    error.status = 401;
    throw error;
  }

  // Enforce quota before calling upstream without deducting on failed calls
  if (typeof checkAiQuota === 'function') {
    checkAiQuota();
  } else if (typeof enforceAndTrackAiUsage === 'function') {
    enforceAndTrackAiUsage();
  }

  const dynamicGenAI = new GoogleGenerativeAI(apiKey);
  const fallbackModels = getValidFallbackModels();
  const imagePart = {
    inlineData: {
      data: normalizedImage.data,
      mimeType: normalizedImage.mimeType,
    },
  };

  let result;
  let lastError;
  let usedModel;

  for (const m of fallbackModels) {
    try {
      const generationConfig = {
        temperature: typeof getGeminiTemperature === 'function' ? getGeminiTemperature() : 0.2,
        responseMimeType: 'application/json',
        ...(responseSchema ? { responseSchema } : {}),
      };
      const model = dynamicGenAI.getGenerativeModel({
        model: m,
        generationConfig,
      });

      result = await model.generateContent([prompt, imagePart]);
      usedModel = m;
      break;
    } catch (e) {
      lastError = e;
      if (process.env.NODE_ENV !== 'test') {
        console.warn(`OCR model ${m} failed: ${e.message}`);
      }
      if (isNonRetriableVisionError(e)) {
        break;
      }
    }
  }

  if (!result) {
    if (lastError && isNonRetriableVisionError(lastError)) {
      const errMsg = String(lastError.message || '');
      const status =
        lastError.status ||
        lastError.statusCode ||
        (errMsg.toLowerCase().includes('api key') ? 401 : 400);
      const err = new Error(
        status === 401 || status === 403
          ? 'مفتاح Gemini API غير صالح أو لا يملك صلاحية الوصول.'
          : failureMessage || 'بيانات الصورة أو الطلب غير صالحة.'
      );
      err.status = status;
      err.details = errMsg;
      throw err;
    }
    const error = new Error(
      failureMessage || 'فشل الذكاء الاصطناعي في معالجة الصورة عبر جميع النماذج.'
    );
    error.details = lastError?.message;
    error.status = lastError?.status || 500;
    throw error;
  }

  // Deduct quota ONLY after successful response from model (skip if legacy enforceAndTrackAiUsage already ran)
  if (typeof checkAiQuota === 'function' && typeof incrementAiUsage === 'function') {
    incrementAiUsage();
  }

  return { result, usedModel };
}

const ACTIVE_PRODUCT_FILTER = "(status IS NULL OR status NOT IN ('deleted', 'archived'))";
const ACTIVE_SUPPLIER_FILTER =
  "(isArchived IS NULL OR isArchived = 0) AND (status IS NULL OR status != 'archived')";

const FUZZY_GENERIC_STOP_WORDS = new Set([
  'حليب',
  'زيت',
  'ماء',
  'مياه',
  'عصير',
  'قهوة',
  'شاي',
  'سكر',
  'دقيق',
  'فرينة',
  'سميد',
  'طماطم',
  'صابون',
  'منظف',
  'شامبو',
  'بسكويت',
  'شوكولاتة',
  'شركة',
  'مؤسسة',
  'متجر',
  'محل',
  'توزيع',
  'تجارة',
  'استيراد',
  'sarl',
  'eurl',
  'spa',
  'snc',
  'ets',
  'distrib',
  'distribution',
  'commerce',
  'huile',
  'lait',
  'eau',
  'jus',
  'sucre',
  'cafe',
  'the',
]);

function escapeLikePattern(str) {
  return String(str || '').replace(/[\\%_]/g, '\\$&');
}

function buildSafeFuzzyPattern(rawText) {
  const words = String(rawText || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return null;

  const isGenericOrShort = w => w.length < 3 || FUZZY_GENERIC_STOP_WORDS.has(w.toLowerCase());

  if (words.length === 1) {
    const first = words[0];
    if (first.length < 4 || FUZZY_GENERIC_STOP_WORDS.has(first.toLowerCase())) {
      return null;
    }
    return `%${escapeLikePattern(first)}%`;
  }

  const w0 = words[0];
  const w1 = words[1];
  if (isGenericOrShort(w0) && isGenericOrShort(w1)) {
    if (words.length >= 3 && !isGenericOrShort(words[2])) {
      return `%${escapeLikePattern(w1)} ${escapeLikePattern(words[2])}%`;
    }
    return null;
  }

  return `%${escapeLikePattern(w0)} ${escapeLikePattern(w1)}%`;
}

/**
 * Matches extracted items with internal products and validates calculation mathematics.
 * Uses confidence tiers: Barcode -> Exact Alias -> Exact Name -> Fuzzy Search -> New Product.
 */
function enrichItemsAndValidateMath(rawProducts, meta = {}) {
  const getProductByBarcode = db.prepare(
    `SELECT id, name, buyPrice, sellPrice, barcode
     FROM products
     WHERE ${ACTIVE_PRODUCT_FILTER}
       AND (
         barcode = ?
         OR wholesaleBarcode = ?
         OR (
           metadata IS NOT NULL
           AND json_valid(metadata) = 1
           AND EXISTS (
             SELECT 1
             FROM json_each(json_extract(metadata, '$.additionalBarcodes'))
             WHERE json_each.value = ?
           )
         )
       )
     LIMIT 1`
  );
  const getProductExact = db.prepare(
    `SELECT id, name, buyPrice, sellPrice, barcode FROM products WHERE ${ACTIVE_PRODUCT_FILTER} AND name = ? COLLATE NOCASE LIMIT 1`
  );
  const getProductAlias = db.prepare(
    `SELECT p.id, p.name, p.buyPrice, p.sellPrice, p.barcode
     FROM item_aliases a
     JOIN products p ON a.internal_product_id = p.id
     WHERE (p.status IS NULL OR p.status NOT IN ('deleted', 'archived'))
       AND a.supplier_item_name = ? COLLATE NOCASE
     LIMIT 1`
  );
  const getProductFuzzy = db.prepare(
    `SELECT id, name, buyPrice, sellPrice, barcode FROM products WHERE ${ACTIVE_PRODUCT_FILTER} AND name LIKE ? ESCAPE '\\' COLLATE NOCASE LIMIT 1`
  );

  let totalCalculatedItems = 0;

  const enrichedItems = (rawProducts || []).map(item => {
    try {
      const rawName = String(item.productName || '').trim();
      const rawBarcode = String(item.barcode || '').trim();
      const qty = Number(item.qty) || 0;
      const buyPrice = Number(item.buyPrice) || 0;
      const calculatedTotal = Number((qty * buyPrice).toFixed(2));
      const isMathCorrected = Math.abs(Number(item.total || 0) - calculatedTotal) > 0.001;
      item.total = calculatedTotal;

      totalCalculatedItems += calculatedTotal;

      // Tier 0: Exact Barcode Match (hardware identity)
      if (rawBarcode) {
        const barcodeMatch = getProductByBarcode.get(rawBarcode, rawBarcode, rawBarcode);
        if (barcodeMatch) {
          const priceIncreased = buyPrice > barcodeMatch.buyPrice;
          return {
            ...item,
            productName: rawName,
            internalId: barcodeMatch.id,
            internalName: barcodeMatch.name,
            barcode: barcodeMatch.barcode || rawBarcode,
            matchType: 'exact',
            isMathCorrected,
            priceIncreased,
            oldPrice: barcodeMatch.buyPrice,
            suggestedRetailPrice: priceIncreased
              ? Math.ceil(buyPrice * 1.25)
              : barcodeMatch.sellPrice,
            isNew: false,
          };
        }
      }

      // Tier 1: Exact Alias Match (100% confidence)
      const aliasMatch = getProductAlias.get(rawName);
      if (aliasMatch) {
        const priceIncreased = buyPrice > aliasMatch.buyPrice;
        return {
          ...item,
          productName: rawName,
          internalId: aliasMatch.id,
          internalName: aliasMatch.name,
          barcode: aliasMatch.barcode || item.barcode,
          matchType: 'alias', // 🟢 Green
          isMathCorrected,
          priceIncreased,
          oldPrice: aliasMatch.buyPrice,
          suggestedRetailPrice: priceIncreased ? Math.ceil(buyPrice * 1.25) : aliasMatch.sellPrice,
          isNew: false,
        };
      }

      // Tier 2: Exact Name Match (100% confidence)
      const exactMatch = getProductExact.get(rawName);
      if (exactMatch) {
        const priceIncreased = buyPrice > exactMatch.buyPrice;
        return {
          ...item,
          productName: rawName,
          internalId: exactMatch.id,
          internalName: exactMatch.name,
          barcode: exactMatch.barcode || item.barcode,
          matchType: 'exact', // 🟢 Green
          isMathCorrected,
          priceIncreased,
          oldPrice: exactMatch.buyPrice,
          suggestedRetailPrice: priceIncreased ? Math.ceil(buyPrice * 1.25) : exactMatch.sellPrice,
          isNew: false,
        };
      }

      // Tier 3: Safe Fuzzy Match (Yellow confidence)
      const searchPattern = buildSafeFuzzyPattern(rawName);
      const fuzzyMatch = searchPattern ? getProductFuzzy.get(searchPattern) : null;

      if (fuzzyMatch) {
        const priceIncreased = buyPrice > fuzzyMatch.buyPrice;
        return {
          ...item,
          productName: rawName,
          internalId: fuzzyMatch.id,
          internalName: fuzzyMatch.name,
          barcode: fuzzyMatch.barcode || item.barcode,
          matchType: 'fuzzy', // 🟡 Yellow
          isMathCorrected,
          priceIncreased,
          oldPrice: fuzzyMatch.buyPrice,
          suggestedRetailPrice: priceIncreased ? Math.ceil(buyPrice * 1.25) : fuzzyMatch.sellPrice,
          isNew: false,
        };
      }

      // Tier 4: No Match (Red confidence -> New Product)
      return {
        ...item,
        productName: rawName,
        matchType: 'new', // 🔴 Red
        isMathCorrected,
        priceIncreased: false,
        suggestedRetailPrice: Math.ceil(buyPrice * 1.25),
        isNew: true,
      };
    } catch (e) {
      if (process.env.NODE_ENV !== 'test') {
        console.error('Enrichment error for item:', item, e);
      }
      return {
        ...item,
        matchType: 'new',
        isNew: true,
        suggestedRetailPrice: Math.ceil((Number(item.buyPrice) || 0) * 1.25),
      };
    }
  });

  // Financial document math validation (Algerian Factures include TVA + Timbre Fiscal)
  const metaSubtotal = Number(meta.subtotal) || 0;
  const metaDiscount = Number(meta.discount) || 0;
  const metaTax = Number(meta.taxAmount ?? meta.tva) || 0;
  const metaStampDuty = Number(meta.stampDuty ?? meta.timbre) || 0;
  const metaTotalTTC = Number(meta.totalTTC) || 0;

  totalCalculatedItems = Number(totalCalculatedItems.toFixed(2));

  // Check if sum of items matches the subtotal provided by AI
  const itemsSumMismatch = Math.abs(totalCalculatedItems - metaSubtotal) > 1.0;

  // Compute derived total (subtotal - discount + TVA + timbre) to check against document TTC
  const expectedTTC = Number(
    (totalCalculatedItems - metaDiscount + metaTax + metaStampDuty).toFixed(2)
  );
  const totalMismatch = Math.abs(expectedTTC - metaTotalTTC) > 1.0;

  return {
    meta: {
      ...meta,
      itemsSumMismatch,
      totalMismatch,
      totalCalculatedItems,
    },
    products: enrichedItems,
  };
}

/**
 * Matches an extracted raw supplier name against the database.
 * Order of matching: supplier_aliases -> Exact suppliers (name/company) -> Fuzzy suppliers.
 */
function matchSupplier(rawSupplierName) {
  if (!rawSupplierName || typeof rawSupplierName !== 'string') return null;
  const clean = rawSupplierName.trim();
  if (clean.length === 0) return null;

  try {
    // 1. Alias match (active suppliers only)
    const aliasStmt = db.prepare(`
      SELECT s.id, s.name, s.company, s.phone, s.balanceCents
      FROM supplier_aliases a
      JOIN suppliers s ON a.internal_supplier_id = s.id
      WHERE a.raw_supplier_name = ? COLLATE NOCASE
        AND (s.isArchived IS NULL OR s.isArchived = 0)
        AND (s.status IS NULL OR s.status != 'archived')
      LIMIT 1
    `);
    const aliasMatch = aliasStmt.get(clean);
    if (aliasMatch) {
      return { ...aliasMatch, matchType: 'alias' };
    }

    // 2. Exact match on name or company
    const exactStmt = db.prepare(`
      SELECT id, name, company, phone, balanceCents
      FROM suppliers
      WHERE ${ACTIVE_SUPPLIER_FILTER}
        AND (name = ? COLLATE NOCASE OR company = ? COLLATE NOCASE)
      LIMIT 1
    `);
    const exactMatch = exactStmt.get(clean, clean);
    if (exactMatch) {
      return { ...exactMatch, matchType: 'exact' };
    }

    // 3. Safe fuzzy search
    const searchPattern = buildSafeFuzzyPattern(clean);
    const fuzzyStmt = db.prepare(`
      SELECT id, name, company, phone, balanceCents
      FROM suppliers
      WHERE ${ACTIVE_SUPPLIER_FILTER}
        AND (name LIKE ? ESCAPE '\\' COLLATE NOCASE OR company LIKE ? ESCAPE '\\' COLLATE NOCASE)
      LIMIT 1
    `);
    const fuzzyMatch = searchPattern ? fuzzyStmt.get(searchPattern, searchPattern) : null;
    if (fuzzyMatch) {
      return { ...fuzzyMatch, matchType: 'fuzzy' };
    }
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') {
      console.warn('Supplier matching error:', clean, err);
    }
  }

  return null;
}

/**
 * Persists an item alias mapping in the database (upserting case-insensitively on correction).
 */
function saveItemAlias(supplierItemName, internalProductId) {
  const cleanName = String(supplierItemName || '').trim();
  if (!cleanName || !internalProductId) {
    throw new Error('supplierItemName and internalProductId are required');
  }
  const existing = db
    .prepare('SELECT id FROM item_aliases WHERE supplier_item_name = ? COLLATE NOCASE LIMIT 1')
    .get(cleanName);
  if (existing) {
    const info = db
      .prepare(
        'UPDATE item_aliases SET supplier_item_name = ?, internal_product_id = ? WHERE id = ?'
      )
      .run(cleanName, internalProductId, existing.id);
    return { success: true, changes: info.changes };
  }
  const insertAlias = db.prepare(
    `INSERT INTO item_aliases (supplier_item_name, internal_product_id)
     VALUES (?, ?)
     ON CONFLICT(supplier_item_name) DO UPDATE SET
       internal_product_id = excluded.internal_product_id`
  );
  const info = insertAlias.run(cleanName, internalProductId);
  return { success: true, changes: info.changes };
}

/**
 * Persists a supplier alias mapping in the database (upserting on correction).
 */
function saveSupplierAlias(rawSupplierName, internalSupplierId) {
  const cleanName = String(rawSupplierName || '').trim();
  const cleanSupplierId = String(internalSupplierId || '').trim();
  if (!cleanName || !cleanSupplierId) {
    throw new Error('rawSupplierName and internalSupplierId are required');
  }
  const insertAlias = db.prepare(
    `INSERT INTO supplier_aliases (raw_supplier_name, internal_supplier_id)
     VALUES (?, ?)
     ON CONFLICT(raw_supplier_name) DO UPDATE SET
       internal_supplier_id = excluded.internal_supplier_id`
  );
  const info = insertAlias.run(cleanName, cleanSupplierId);
  return { success: true, changes: info.changes };
}

/**
 * Scans a supplier invoice or delivery note (Bon de Livraison) using Gemini Vision API.
 */
async function scanSupplierInvoice({ image, mimeType, customApiKey }) {
  const prompt = `You are an expert OCR accountant specialized in Algerian commercial invoices and delivery notes (Facture / Bon de Livraison). Extract the invoice details from the image.
Return a strict JSON object with this exact structure:
{
  "meta": {
    "supplierName": "String or empty",
    "invoiceNumber": "String or empty",
    "date": "YYYY-MM-DD or empty",
    "subtotal": Number or 0 (HT / sum of items before tax & timbre),
    "discount": Number or 0,
    "taxAmount": Number or 0 (TVA amount if printed, else 0),
    "stampDuty": Number or 0 (Timbre fiscal / droit de timbre if printed, else 0),
    "totalTTC": Number or 0
  },
  "products": [
    {
      "productName": "String",
      "barcode": "String (EAN-13/UPC if printed, else null)",
      "expiryDate": "YYYY-MM-DD or null (if printed on line)",
      "qty": Number,
      "buyPrice": Number (unit price of a single item),
      "total": Number (line total = buyPrice * qty)
    }
  ]
}
Return ONLY valid JSON. Nothing else.`;

  const { result, usedModel } = await runVisionWithFallback({
    image,
    mimeType,
    customApiKey,
    prompt,
    responseSchema: {
      type: 'object',
      properties: {
        meta: {
          type: 'object',
          properties: {
            supplierName: { type: 'string' },
            invoiceNumber: { type: 'string' },
            date: { type: 'string' },
            subtotal: { type: 'number' },
            discount: { type: 'number' },
            taxAmount: { type: 'number' },
            stampDuty: { type: 'number' },
            totalTTC: { type: 'number' },
          },
        },
        products: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              productName: { type: 'string' },
              barcode: { type: 'string', nullable: true },
              expiryDate: { type: 'string', nullable: true },
              qty: { type: 'number' },
              buyPrice: { type: 'number' },
              total: { type: 'number' },
            },
            required: ['productName', 'qty', 'buyPrice', 'total'],
          },
        },
      },
      required: ['meta', 'products'],
    },
    missingImageMessage: 'لا توجد صورة للمسح الضوئي.',
    failureMessage: 'فشل الذكاء الاصطناعي في تحليل الفاتورة عبر جميع النماذج.',
  });

  const responseText = result.response.text();
  let parsedData;
  try {
    parsedData = safeParseAiJson(responseText);
  } catch {
    return {
      success: false,
      needsManualReview: true,
      rawText: responseText,
      error: 'تعذر تحليل مخرجات الذكاء الاصطناعي كبيانات مهيكلة.',
    };
  }

  const enrichedResult = enrichItemsAndValidateMath(parsedData.products, parsedData.meta);

  // Auto-match supplier if available
  if (enrichedResult.meta?.supplierName) {
    const matched = matchSupplier(enrichedResult.meta.supplierName);
    if (matched) {
      enrichedResult.meta.matchedSupplier = matched;
    }
  }

  return {
    success: true,
    meta: enrichedResult.meta,
    products: enrichedResult.products,
    status: 'draft',
    usedModel,
  };
}

/**
 * Scans an expense receipt / utility bill (Sonelgaz, Rent, Fuel, Maintenance, etc.).
 */
async function scanExpenseReceipt({ image, mimeType, customApiKey }) {
  const prompt = `You are an expert OCR accountant specialized in Algerian commercial receipts and utility invoices (Sonelgaz, Rent, Fuel, Maintenance, Telecom, Office Supplies, Salaries).
Extract the expense receipt details from the image.
Return a strict JSON object with this exact structure:
{
  "recipient": "String or empty",
  "date": "YYYY-MM-DD or empty",
  "amount": Number (total amount paid in DZD),
  "category": "String (one of: فواتير وخدمات, إيجار, وقود ومواصلات, صيانة ونظافة, رواتب ومكافآت, أدوات ومستلزمات, مصاريف عامة)",
  "invoiceNumber": "String or empty",
  "notes": "String brief summary or description"
}
Return ONLY valid JSON. Nothing else.`;

  const { result, usedModel } = await runVisionWithFallback({
    image,
    mimeType,
    customApiKey,
    prompt,
    responseSchema: {
      type: 'object',
      properties: {
        recipient: { type: 'string' },
        date: { type: 'string' },
        amount: { type: 'number' },
        category: { type: 'string' },
        invoiceNumber: { type: 'string' },
        notes: { type: 'string' },
      },
    },
    missingImageMessage: 'لا توجد صورة لمسح إيصال المصروف.',
    failureMessage: 'فشل مسح إيصال المصروف.',
  });

  const parsed = safeParseAiJson(result.response.text());
  const rawAmount = Number(parsed.amount) || 0;
  // Whole Dinar parity: round amount to nearest integer
  const cleanAmount = Math.max(0, Math.round(rawAmount));

  return {
    success: true,
    data: {
      recipient: String(parsed.recipient || '').trim(),
      date: parsed.date || new Date().toISOString().split('T')[0],
      amount: cleanAmount,
      category: parsed.category || 'مصاريف عامة',
      invoiceNumber: String(parsed.invoiceNumber || '').trim(),
      notes: String(parsed.notes || '').trim(),
    },
    usedModel,
  };
}

/**
 * Scans a product label / packaging (commercial goods, barcode, expiry, batch).
 */
async function scanProductLabel({ image, mimeType, customApiKey }) {
  const prompt = `You are an expert product cataloger.
Extract product packaging details from this item label image (commercial food, beverage, cosmetics, household items).
Return a strict JSON object with this exact structure:
{
  "productName": "String in Arabic or French as printed",
  "barcode": "String (EAN-13, UPC, or null if not readable)",
  "expiryDate": "YYYY-MM-DD or null",
  "batchNumber": "String or null",
  "netWeightOrVolume": "String (e.g. 500g, 1L, 250ml or null)",
  "suggestedCategory": "String (e.g. مواد غذائية, مشروبات, تنظيف, عناية شخصية, عام)"
}
Return ONLY valid JSON. Nothing else.`;

  const { result, usedModel } = await runVisionWithFallback({
    image,
    mimeType,
    customApiKey,
    prompt,
    responseSchema: {
      type: 'object',
      properties: {
        productName: { type: 'string' },
        barcode: { type: 'string', nullable: true },
        expiryDate: { type: 'string', nullable: true },
        batchNumber: { type: 'string', nullable: true },
        netWeightOrVolume: { type: 'string', nullable: true },
        suggestedCategory: { type: 'string' },
      },
    },
    missingImageMessage: 'لا توجد صورة لمسح ملصق المنتج.',
    failureMessage: 'فشل مسح ملصق المنتج.',
  });

  return {
    success: true,
    data: safeParseAiJson(result.response.text()),
    usedModel,
  };
}

/**
 * Scans a payment slip / transfer screenshot (BaridiMob, CCP, Bank Check).
 */
async function scanPaymentSlip({ image, mimeType, customApiKey }) {
  const prompt = `You are a financial auditor specialized in Algerian payment receipts (BaridiMob transfer screenshots, CCP receipt slips, Bank checks, Bank transfer vouchers).
Extract payment slip details from this image.
Return a strict JSON object with this exact structure:
{
  "transactionId": "String (transfer ID, reference number, check number or empty)",
  "date": "YYYY-MM-DD or empty",
  "amount": Number (transferred/paid amount in DZD),
  "senderName": "String or empty",
  "recipientAccount": "String or empty (e.g. RIP, CCP number, or BaridiMob account)",
  "paymentMethod": "String (one of: BaridiMob, CCP, Chèque, Virement)"
}
Return ONLY valid JSON. Nothing else.`;

  const { result, usedModel } = await runVisionWithFallback({
    image,
    mimeType,
    customApiKey,
    prompt,
    responseSchema: {
      type: 'object',
      properties: {
        transactionId: { type: 'string' },
        date: { type: 'string' },
        amount: { type: 'number' },
        senderName: { type: 'string' },
        recipientAccount: { type: 'string' },
        paymentMethod: { type: 'string' },
      },
    },
    missingImageMessage: 'لا توجد صورة لمسح سند التحصيل.',
    failureMessage: 'فشل مسح سند التحصيل.',
  });

  const parsed = safeParseAiJson(result.response.text());
  const rawAmount = Number(parsed.amount) || 0;
  const cleanAmount = Math.max(0, Math.round(rawAmount));

  return {
    success: true,
    data: {
      transactionId: String(parsed.transactionId || '').trim(),
      date: parsed.date || new Date().toISOString().split('T')[0],
      amount: cleanAmount,
      senderName: String(parsed.senderName || '').trim(),
      recipientAccount: String(parsed.recipientAccount || '').trim(),
      paymentMethod: parsed.paymentMethod || 'BaridiMob',
    },
    usedModel,
  };
}

/**
 * Extracts expiry date from product label image.
 */
async function extractExpiryDate({ image, mimeType, customApiKey }) {
  const prompt = `Extract the expiry date (Date d'expiration / EXP / DLUO) and optional batch/lot number from this product image.
Return ONLY a JSON object: {"expiryDate": "YYYY-MM-DD", "batchNumber": "String or null"}.
If expiry date is not found or unreadable, return {"expiryDate": null, "batchNumber": null}.`;

  const { result } = await runVisionWithFallback({
    image,
    mimeType,
    customApiKey,
    prompt,
    responseSchema: {
      type: 'object',
      properties: {
        expiryDate: { type: 'string', nullable: true },
        batchNumber: { type: 'string', nullable: true },
      },
    },
    missingImageMessage: 'لا توجد صورة لاستخراج تاريخ الصلاحية.',
    failureMessage: 'فشل استخراج تاريخ الصلاحية من الصورة.',
  });

  return safeParseAiJson(result.response.text());
}

const ALLOWED_ATTACHMENT_ENTITY_TYPES = new Set([
  'purchase',
  'purchase_order',
  'supplier_invoice',
  'expense',
  'payment',
  'customer_payment',
  'product',
  'sale',
  'return',
]);

const ALLOWED_ATTACHMENT_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
]);

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10MB

/**
 * Saves a scanned digital document image to the filesystem and persists its audit record.
 */
function saveDocumentAttachment({ entityType, entityId, imageBase64, mimeType = 'image/jpeg' }) {
  const cleanEntityType = String(entityType || '').trim();
  const cleanEntityId = String(entityId || '').trim();
  if (!cleanEntityType || !cleanEntityId || !imageBase64) {
    const err = new Error('entityType, entityId, and imageBase64 are required');
    err.status = 400;
    throw err;
  }

  if (!ALLOWED_ATTACHMENT_ENTITY_TYPES.has(cleanEntityType)) {
    const err = new Error('نوع الكيان غير مدعوم للمرفقات الرقمية.');
    err.status = 400;
    throw err;
  }

  const dataUrlMimeMatch =
    typeof imageBase64 === 'string' && imageBase64.startsWith('data:')
      ? imageBase64.match(/^data:([^;,]+);base64,/i)
      : null;
  const resolvedMime = String(dataUrlMimeMatch?.[1] || mimeType || 'image/jpeg')
    .split(';')[0]
    .trim()
    .toLowerCase();

  if (!ALLOWED_ATTACHMENT_MIMES.has(resolvedMime)) {
    const err = new Error('نوع الملف غير مسموح. الصيغ المدعومة: JPG, PNG, WebP, GIF, PDF.');
    err.status = 400;
    throw err;
  }

  const rawBase64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
  const buffer = Buffer.from(rawBase64 || '', 'base64');
  if (buffer.length === 0) {
    const err = new Error('بيانات الصورة غير صالحة.');
    err.status = 400;
    throw err;
  }

  if (buffer.length > MAX_ATTACHMENT_BYTES) {
    const err = new Error('حجم المرفق يتجاوز الحد الأقصى المسموح (10 ميجابايت).');
    err.status = 413;
    throw err;
  }

  const fileHash = crypto.createHash('sha256').update(buffer).digest('hex');
  const attachmentId = crypto.randomUUID();

  // Determine file extension
  let ext = 'jpg';
  if (resolvedMime.includes('png')) ext = 'png';
  else if (resolvedMime.includes('webp')) ext = 'webp';
  else if (resolvedMime.includes('gif')) ext = 'gif';
  else if (resolvedMime.includes('pdf')) ext = 'pdf';

  const fileName = `${attachmentId}.${ext}`;
  const targetDir = path.join(uploadsDir, 'attachments');
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }

  const relativePath = path.join('attachments', fileName).replace(/\\/g, '/');
  const fullPath = path.join(targetDir, fileName);

  fs.writeFileSync(fullPath, buffer);

  const insertStmt = db.prepare(`
    INSERT INTO document_attachments (
      id, entity_type, entity_id, file_path, file_hash, mime_type, file_size
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  insertStmt.run(
    attachmentId,
    cleanEntityType,
    cleanEntityId,
    relativePath,
    fileHash,
    resolvedMime,
    buffer.length
  );

  return {
    id: attachmentId,
    entityType: cleanEntityType,
    entityId: cleanEntityId,
    filePath: relativePath,
    fileHash,
    fileSize: buffer.length,
    mimeType: resolvedMime,
  };
}

/**
 * Retrieves all digital attachments associated with a specific entity.
 */
function getDocumentAttachments(entityType, entityId) {
  if (!entityType || !entityId) return [];
  const stmt = db.prepare(`
    SELECT id, entity_type, entity_id, file_path, file_hash, mime_type, file_size, created_at
    FROM document_attachments
    WHERE entity_type = ? AND entity_id = ?
    ORDER BY created_at DESC
  `);
  return stmt.all(String(entityType).trim(), String(entityId).trim());
}

/**
 * Deletes a digital attachment and cleans up its file on disk (with Path Traversal protection).
 */
function deleteDocumentAttachment(attachmentId) {
  if (!attachmentId) return { success: false, notFound: true, error: 'المرفق غير موجود' };
  const getStmt = db.prepare('SELECT file_path FROM document_attachments WHERE id = ?');
  const row = getStmt.get(attachmentId);
  if (!row) return { success: false, notFound: true, error: 'المرفق غير موجود' };

  try {
    const uploadsRoot = path.resolve(uploadsDir);
    const safePath = path.resolve(uploadsRoot, String(row.file_path || ''));
    if (safePath !== uploadsRoot && safePath.startsWith(uploadsRoot + path.sep)) {
      if (fs.existsSync(safePath)) {
        fs.unlinkSync(safePath);
      }
    } else if (process.env.NODE_ENV !== 'test') {
      console.warn('Blocked unsafe attachment deletion path:', row.file_path);
    }
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') {
      console.warn('Failed to delete attachment file from disk:', row.file_path, err);
    }
  }

  db.prepare('DELETE FROM document_attachments WHERE id = ?').run(attachmentId);
  return { success: true };
}

module.exports = {
  OFFICIAL_FALLBACK_MODELS,
  getActiveApiKey,
  getValidFallbackModels,
  normalizeInlineImage,
  isNonRetriableVisionError,
  enrichItemsAndValidateMath,
  matchSupplier,
  saveItemAlias,
  saveSupplierAlias,
  scanSupplierInvoice,
  scanExpenseReceipt,
  scanProductLabel,
  scanPaymentSlip,
  extractExpiryDate,
  saveDocumentAttachment,
  getDocumentAttachments,
  deleteDocumentAttachment,
};
