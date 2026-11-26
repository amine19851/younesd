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
  enforceAndTrackAiUsage,
  safeParseAiJson,
} = require('./aiService');

// Verified official models for high resilience fallback chain
const OFFICIAL_FALLBACK_MODELS = [
  'gemini-3.8-flash',
  'gemini-2.5-flash',
  'gemini-2.0-flash-exp',
  'gemini-1.5-flash',
];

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
    candidate !== 'gemini-3.5-flash' &&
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
 * Matches an extracted raw supplier name against the database.
 * Order of matching: supplier_aliases -> Exact suppliers (name/company) -> Fuzzy suppliers.
 */
function matchSupplier(rawSupplierName) {
  if (!rawSupplierName || typeof rawSupplierName !== 'string') return null;
  const clean = rawSupplierName.trim();
  if (clean.length === 0) return null;

  try {
    // 1. Alias match
    const aliasStmt = db.prepare(`
      SELECT s.id, s.name, s.company, s.phone, s.balanceCents
      FROM supplier_aliases a
      JOIN suppliers s ON a.internal_supplier_id = s.id
      WHERE a.raw_supplier_name = ? COLLATE NOCASE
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
      WHERE name = ? COLLATE NOCASE OR company = ? COLLATE NOCASE
      LIMIT 1
    `);
    const exactMatch = exactStmt.get(clean, clean);
    if (exactMatch) {
      return { ...exactMatch, matchType: 'exact' };
    }

    // 3. Fuzzy search
    const words = clean.split(/\s+/).filter(Boolean);
    const searchPattern = words.length > 1 ? `%${words[0]} ${words[1]}%` : `%${words[0] || ''}%`;
    const fuzzyStmt = db.prepare(`
      SELECT id, name, company, phone, balanceCents
      FROM suppliers
      WHERE name LIKE ? OR company LIKE ?
      LIMIT 1
    `);
    const fuzzyMatch = words.length > 0 ? fuzzyStmt.get(searchPattern, searchPattern) : null;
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
 * Persists a supplier alias mapping in the database to power continuous self-learning.
 */
function saveSupplierAlias(rawSupplierName, internalSupplierId) {
  if (!rawSupplierName || !internalSupplierId) {
    throw new Error('rawSupplierName and internalSupplierId are required');
  }
  const cleanName = String(rawSupplierName).trim();
  const insertAlias = db.prepare(
    'INSERT OR IGNORE INTO supplier_aliases (raw_supplier_name, internal_supplier_id) VALUES (?, ?)'
  );
  const info = insertAlias.run(cleanName, String(internalSupplierId).trim());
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

  enforceAndTrackAiUsage();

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
          temperature: getGeminiTemperature(),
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
  if (!image) {
    throw new Error('لا توجد صورة لمسح إيصال المصروف.');
  }

  const apiKey = customApiKey || getActiveApiKey();
  if (!apiKey) {
    const error = new Error('لم يتم تكوين مفتاح API الخاص بـ Gemini في الإعدادات.');
    error.status = 401;
    throw error;
  }

  const dynamicGenAI = new GoogleGenerativeAI(apiKey);
  const fallbackModels = getValidFallbackModels();

  enforceAndTrackAiUsage();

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
          temperature: getGeminiTemperature(),
          responseMimeType: 'application/json',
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
        },
      });

      result = await model.generateContent([prompt, imagePart]);
      usedModel = m;
      break;
    } catch (e) {
      lastError = e;
    }
  }

  if (!result) {
    const error = new Error('فشل مسح إيصال المصروف.');
    error.details = lastError?.message;
    error.status = lastError?.status || 500;
    throw error;
  }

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
  if (!image) {
    throw new Error('لا توجد صورة لمسح ملصق المنتج.');
  }

  const apiKey = customApiKey || getActiveApiKey();
  if (!apiKey) {
    const error = new Error('لم يتم تكوين مفتاح API الخاص بـ Gemini في الإعدادات.');
    error.status = 401;
    throw error;
  }

  const dynamicGenAI = new GoogleGenerativeAI(apiKey);
  const fallbackModels = getValidFallbackModels();

  enforceAndTrackAiUsage();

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
          temperature: getGeminiTemperature(),
          responseMimeType: 'application/json',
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
        },
      });

      result = await model.generateContent([prompt, imagePart]);
      usedModel = m;
      break;
    } catch (e) {
      lastError = e;
    }
  }

  if (!result) {
    const error = new Error('فشل مسح ملصق المنتج.');
    error.details = lastError?.message;
    error.status = lastError?.status || 500;
    throw error;
  }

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
  if (!image) {
    throw new Error('لا توجد صورة لمسح سند التحصيل.');
  }

  const apiKey = customApiKey || getActiveApiKey();
  if (!apiKey) {
    const error = new Error('لم يتم تكوين مفتاح API الخاص بـ Gemini في الإعدادات.');
    error.status = 401;
    throw error;
  }

  const dynamicGenAI = new GoogleGenerativeAI(apiKey);
  const fallbackModels = getValidFallbackModels();

  enforceAndTrackAiUsage();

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
          temperature: getGeminiTemperature(),
          responseMimeType: 'application/json',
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
        },
      });

      result = await model.generateContent([prompt, imagePart]);
      usedModel = m;
      break;
    } catch (e) {
      lastError = e;
    }
  }

  if (!result) {
    const error = new Error('فشل مسح سند التحصيل.');
    error.details = lastError?.message;
    error.status = lastError?.status || 500;
    throw error;
  }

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

  enforceAndTrackAiUsage();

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
          temperature: getGeminiTemperature(),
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
    error.status = lastError?.status || 500;
    throw error;
  }

  return safeParseAiJson(result.response.text());
}

/**
 * Saves a scanned digital document image to the filesystem and persists its audit record.
 */
function saveDocumentAttachment({ entityType, entityId, imageBase64, mimeType = 'image/jpeg' }) {
  if (!entityType || !entityId || !imageBase64) {
    throw new Error('entityType, entityId, and imageBase64 are required');
  }

  const rawBase64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
  const buffer = Buffer.from(rawBase64 || '', 'base64');
  if (buffer.length === 0) {
    throw new Error('بيانات الصورة غير صالحة.');
  }

  const fileHash = crypto.createHash('sha256').update(buffer).digest('hex');
  const attachmentId = crypto.randomUUID();

  // Determine file extension
  let ext = 'jpg';
  if (mimeType.includes('png')) ext = 'png';
  else if (mimeType.includes('webp')) ext = 'webp';
  else if (mimeType.includes('pdf')) ext = 'pdf';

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
    String(entityType).trim(),
    String(entityId).trim(),
    relativePath,
    fileHash,
    mimeType,
    buffer.length
  );

  return {
    id: attachmentId,
    entityType,
    entityId,
    filePath: relativePath,
    fileHash,
    fileSize: buffer.length,
    mimeType,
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
 * Deletes a digital attachment and cleans up its file on disk.
 */
function deleteDocumentAttachment(attachmentId) {
  if (!attachmentId) return { success: false };
  const getStmt = db.prepare('SELECT file_path FROM document_attachments WHERE id = ?');
  const row = getStmt.get(attachmentId);
  if (!row) return { success: false, error: 'المرفق غير موجود' };

  try {
    const fullPath = path.join(uploadsDir, row.file_path);
    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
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
