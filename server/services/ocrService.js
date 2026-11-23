// ==========================================
// Centralized OCR Service (server/services/ocrService.js)
// Multi-Touchpoint Vision & Intelligent Extraction Engine
// ==========================================

const { GoogleGenerativeAI } = require('@google/generative-ai');
const { db } = require('../db');
const { GEMINI_API_KEY } = require('../config/env');
const { getGeminiModelName, trackAiUsage } = require('./aiService');

// Verified official models for high resilience fallback chain
const OFFICIAL_FALLBACK_MODELS = ['gemini-2.5-flash', 'gemini-2.0-flash-exp', 'gemini-1.5-flash'];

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
  const candidate = (preferredModel || getGeminiModelName() || '').trim();
  // Filter out invalid/fictional model names
  const isCandidateValid =
    candidate.length > 0 &&
    !candidate.includes('3.5') &&
    !candidate.includes('preview') &&
    !candidate.includes('latest');

  const modelsList = isCandidateValid
    ? [candidate, ...OFFICIAL_FALLBACK_MODELS]
    : [...OFFICIAL_FALLBACK_MODELS];

  return Array.from(new Set(modelsList));
}

/**
 * Matches extracted items with internal products and validates calculation mathematics.
 * Uses 4 confidence tiers: Exact Alias -> Exact Name -> Fuzzy Search -> New Product.
 */
function enrichItemsAndValidateMath(rawProducts, meta = {}) {
  const getProductExact = db.prepare(
    'SELECT id, name, buyPrice, sellPrice, barcode FROM products WHERE name = ? COLLATE NOCASE LIMIT 1'
  );
  const getProductAlias = db.prepare(
    'SELECT p.id, p.name, p.buyPrice, p.sellPrice, p.barcode FROM item_aliases a JOIN products p ON a.internal_product_id = p.id WHERE a.supplier_item_name = ? COLLATE NOCASE LIMIT 1'
  );
  const getProductFuzzy = db.prepare(
    'SELECT id, name, buyPrice, sellPrice, barcode FROM products WHERE name LIKE ? LIMIT 1'
  );

  let totalCalculatedItems = 0;

  const enrichedItems = (rawProducts || []).map(item => {
    try {
      const rawName = String(item.productName || '').trim();
      const qty = Number(item.qty) || 0;
      const buyPrice = Number(item.buyPrice) || 0;
      const calculatedTotal = Number((qty * buyPrice).toFixed(2));
      const isMathCorrected = Math.abs(Number(item.total || 0) - calculatedTotal) > 0.001;
      item.total = calculatedTotal;

      totalCalculatedItems += calculatedTotal;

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

      // Tier 3: Fuzzy Match (Yellow confidence)
      const words = rawName.split(/\s+/).filter(Boolean);
      const searchPattern = words.length > 1 ? `%${words[0]} ${words[1]}%` : `%${words[0] || ''}%`;
      const fuzzyMatch = words.length > 0 ? getProductFuzzy.get(searchPattern) : null;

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

  // Financial document math validation
  const metaSubtotal = Number(meta.subtotal) || 0;
  const metaDiscount = Number(meta.discount) || 0;
  const metaTotalTTC = Number(meta.totalTTC) || 0;

  totalCalculatedItems = Number(totalCalculatedItems.toFixed(2));

  // Check if sum of items matches the subtotal provided by AI
  const itemsSumMismatch = Math.abs(totalCalculatedItems - metaSubtotal) > 1.0;

  // Compute derived total to check if it matches the document's TTC
  const expectedTTC = Number((totalCalculatedItems - metaDiscount).toFixed(2));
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
 * Persists an item alias mapping in the database to power continuous self-learning.
 */
function saveItemAlias(supplierItemName, internalProductId) {
  if (!supplierItemName || !internalProductId) {
    throw new Error('supplierItemName and internalProductId are required');
  }
  const cleanName = String(supplierItemName).trim();
  const insertAlias = db.prepare(
    'INSERT OR IGNORE INTO item_aliases (supplier_item_name, internal_product_id) VALUES (?, ?)'
  );
  const info = insertAlias.run(cleanName, internalProductId);
  return { success: true, changes: info.changes };
}

/**
 * Scans a supplier invoice or delivery note (Bon de Livraison) using Gemini Vision API.
 */
async function scanSupplierInvoice({ image, mimeType, customApiKey }) {
  if (!image) {
    throw new Error('لا توجد صورة للمسح الضوئي.');
  }

  const apiKey = customApiKey || getActiveApiKey();
  if (!apiKey) {
    const error = new Error('لم يتم تكوين مفتاح API الخاص بـ Gemini في الإعدادات.');
    error.status = 401;
    throw error;
  }

  const dynamicGenAI = new GoogleGenerativeAI(apiKey);
  const fallbackModels = getValidFallbackModels();

  trackAiUsage();

  const prompt = `You are an expert OCR accountant. Extract the invoice details from the image. 
Return a strict JSON object with this exact structure:
{
  "meta": {
    "supplierName": "String or empty",
    "invoiceNumber": "String or empty",
    "date": "YYYY-MM-DD or empty",
    "subtotal": Number or 0,
    "discount": Number or 0,
    "totalTTC": Number or 0
  },
  "products": [
    {
      "productName": "String",
      "qty": Number,
      "buyPrice": Number (unit price of a single item),
      "total": Number (line total = buyPrice * qty)
    }
  ]
}
Return ONLY valid JSON. Nothing else.`;

  const imagePart = {
    inlineData: {
      data: image,
      mimeType: mimeType || 'image/jpeg',
    },
  };

  let result;
  let lastError;
  let usedModel;

  for (const m of fallbackModels) {
    try {
      const model = dynamicGenAI.getGenerativeModel({
        model: m,
        generationConfig: {
          responseMimeType: 'application/json',
        },
      });

      result = await model.generateContent([prompt, imagePart]);
      usedModel = m;
      break;
    } catch (e) {
      lastError = e;
      if (process.env.NODE_ENV !== 'test') {
        console.warn(`OCR model ${m} failed: ${e.message}. Trying next fallback...`);
      }
    }
  }

  if (!result) {
    const error = new Error('فشل الذكاء الاصطناعي في تحليل الفاتورة عبر جميع النماذج.');
    error.details = lastError?.message;
    error.status = lastError?.status || 500;
    throw error;
  }

  const responseText = result.response.text();
  let parsedData;
  try {
    const cleanJson = responseText
      .replace(/```json/g, '')
      .replace(/```/g, '')
      .trim();
    parsedData = JSON.parse(cleanJson);
  } catch {
    return {
      success: false,
      needsManualReview: true,
      rawText: responseText,
      error: 'تعذر تحليل مخرجات الذكاء الاصطناعي كبيانات مهيكلة.',
    };
  }

  const enrichedResult = enrichItemsAndValidateMath(parsedData.products, parsedData.meta);

  return {
    success: true,
    meta: enrichedResult.meta,
    products: enrichedResult.products,
    status: 'draft',
    usedModel,
  };
}

/**
 * Extracts expiry date from product label image.
 */
async function extractExpiryDate({ image, mimeType, customApiKey }) {
  if (!image) {
    throw new Error('لا توجد صورة لاستخراج تاريخ الصلاحية.');
  }

  const apiKey = customApiKey || getActiveApiKey();
  if (!apiKey) {
    const error = new Error('لم يتم تكوين مفتاح API الخاص بـ Gemini في الإعدادات.');
    error.status = 401;
    throw error;
  }

  const dynamicGenAI = new GoogleGenerativeAI(apiKey);
  const fallbackModels = getValidFallbackModels();

  trackAiUsage();

  const prompt = `Extract the expiry date (Date d'expiration / EXP / DLUO) and optional batch/lot number from this product image.
Return ONLY a JSON object: {"expiryDate": "YYYY-MM-DD", "batchNumber": "String or null"}.
If expiry date is not found or unreadable, return {"expiryDate": null, "batchNumber": null}.`;

  const imagePart = {
    inlineData: {
      data: image,
      mimeType: mimeType || 'image/jpeg',
    },
  };

  let result;
  let lastError;

  for (const m of fallbackModels) {
    try {
      const model = dynamicGenAI.getGenerativeModel({
        model: m,
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: 'object',
            properties: {
              expiryDate: { type: 'string', nullable: true },
              batchNumber: { type: 'string', nullable: true },
            },
          },
        },
      });

      result = await model.generateContent([prompt, imagePart]);
      break;
    } catch (e) {
      lastError = e;
    }
  }

  if (!result) {
    const error = new Error('فشل استخراج تاريخ الصلاحية من الصورة.');
    error.details = lastError?.message;
    throw error;
  }

  const jsonStr = result.response
    .text()
    .replace(/```json/g, '')
    .replace(/```/g, '')
    .trim();

  return JSON.parse(jsonStr);
}

module.exports = {
  OFFICIAL_FALLBACK_MODELS,
  getActiveApiKey,
  getValidFallbackModels,
  enrichItemsAndValidateMath,
  saveItemAlias,
  scanSupplierInvoice,
  extractExpiryDate,
};
