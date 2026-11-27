const express = require('express');
const router = express.Router();
const { db } = require('../db');

const {
  genAI,
  getGeminiApiKey,
  getGeminiModelName,
  getGeminiTemperature,
  enforceAndTrackAiUsage,
  safeParseAiJson,
} = require('../services/aiService');
const { getLiveTickerData } = require('../services/statsService');
const { requireRole } = require('../middleware/auth');
const { parseScaleBarcodeWithDb } = require('../utils/scaleBarcode');

let _io = null;
const setIo = instance => {
  _io = instance;
};
const io = {
  emit: (...args) => {
    if (_io) _io.emit(...args);
  },
};

let isPOSLocked = false;

function safeParseJson(val, fallback) {
  if (val === null || val === undefined || val === '') return fallback;
  if (typeof val === 'object') return val;
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
}

router.post('/phone/barcode', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const rawBarcode = req.body?.barcode;
    const barcode =
      typeof rawBarcode === 'string' ? rawBarcode.trim() : String(rawBarcode || '').trim();
    if (!barcode) return res.status(400).json({ success: false, error: 'No barcode' });

    // Query local DB by primary or wholesale barcode
    const stmt = db.prepare(
      "SELECT * FROM products WHERE (status IS NULL OR status != 'deleted') AND (barcode = ? OR wholesaleBarcode = ?) LIMIT 1"
    );
    let product = stmt.get(barcode, barcode);
    let scaleParsed = null;

    // Fallback to additionalBarcodes in metadata
    if (!product) {
      const candidates = db
        .prepare(
          "SELECT * FROM products WHERE (status IS NULL OR status != 'deleted') AND metadata IS NOT NULL AND metadata LIKE ? LIMIT 10"
        )
        .all(`%"${barcode}"%`);
      for (const cand of candidates) {
        const meta = safeParseJson(cand.metadata, {});
        if (Array.isArray(meta?.additionalBarcodes) && meta.additionalBarcodes.includes(barcode)) {
          product = cand;
          break;
        }
      }
    }

    // Fallback to variable-weight/price scale barcode decoding
    if (!product) {
      const scaleMatch = parseScaleBarcodeWithDb(db, barcode);
      if (scaleMatch?.product) {
        product = scaleMatch.product;
        scaleParsed = {
          qty: scaleMatch.qty,
          totalPrice: scaleMatch.totalPrice,
          isScale: true,
          barcode,
        };
      }
    }

    if (product) {
      // Parse JSON fields safely
      product.expiryBatches = safeParseJson(product.expiryBatches, []);
      product.salesHistory = safeParseJson(product.salesHistory, []);
      product.metadata = safeParseJson(product.metadata, {});

      const payload = scaleParsed
        ? { ...product, scannedBarcode: barcode, scaleParsed }
        : { ...product, scannedBarcode: barcode };

      // Emit to desktop
      io.emit('phone_scan_barcode', payload);
      return res.json({ success: true, product, scaleParsed });
    } else {
      return res.json({ success: false, notFound: true, barcode, error: 'Product not found' });
    }
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.post('/phone/ocr', requireRole('admin', 'manager'), async (req, res) => {
  try {
    const { text } = req.body;
    if (!text) return res.status(400).json({ success: false, error: 'No text' });
    const apiKey = typeof getGeminiApiKey === 'function' ? getGeminiApiKey() : '';
    if (!apiKey || !genAI || typeof genAI.getGenerativeModel !== 'function') {
      return res.status(503).json({
        success: false,
        code: 'AI_NOT_CONFIGURED',
        error: 'خدمة الذكاء الاصطناعي غير مفعلة',
      });
    }

    enforceAndTrackAiUsage();
    const geminiModelName = getGeminiModelName ? getGeminiModelName() : 'gemini-3.8-flash';

    const model = genAI.getGenerativeModel({
      model: geminiModelName,
      generationConfig: {
        temperature: typeof getGeminiTemperature === 'function' ? getGeminiTemperature() : 0.2,
        responseMimeType: 'application/json',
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
                totalTTC: { type: 'number' },
              },
            },
            products: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  productName: { type: 'string' },
                  qty: { type: 'number' },
                  buyPrice: { type: 'number' },
                  total: { type: 'number' },
                },
              },
            },
          },
        },
      },
    });
    const prompt = `Extract wholesale invoice items and metadata from the following raw text scanned via OCR.
    Return a JSON object with: { meta: { supplierName, invoiceNumber, date, subtotal, discount, totalTTC }, products: [{ productName, qty, buyPrice, total }] }.
    Context: Algerian retail market (DZD). Raw Text: ${text}`;

    const result = await model.generateContent(prompt);
    const invoiceDraft = safeParseAiJson(result.response.text());

    io.emit('phone_scan_ocr_invoice', invoiceDraft);
    res.json({ success: true, items: invoiceDraft });
  } catch (error) {
    res
      .status(error.status || 500)
      .json({ success: false, code: error.code, error: error.message });
  }
});

// 🚀 قفل الكاشير عن بعد (مع حفظ الحالة في قاعدة البيانات لمنع الضياع عند إعادة التشغيل)
function isPosRemoteLocked(dbInstance = db) {
  try {
    const row = dbInstance
      .prepare('SELECT value FROM settings WHERE key = ?')
      .get('posRemoteLocked');
    if (row && (row.value === 'true' || row.value === '1')) return true;
    if (row && (row.value === 'false' || row.value === '0')) return false;
  } catch {
    // fallback to memory
  }
  return isPOSLocked;
}

router.post('/phone/remote-lock', requireRole('admin'), (req, res) => {
  const currentLocked = isPosRemoteLocked(db);
  isPOSLocked = typeof req.body?.locked === 'boolean' ? req.body.locked : !currentLocked;
  try {
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
      'posRemoteLocked',
      isPOSLocked ? 'true' : 'false'
    );
  } catch {
    // ignore if settings table unavailable
  }
  io.emit('remote_lock', { locked: isPOSLocked });
  res.json({ success: true, locked: isPOSLocked });
});

// 🚀 جلب حالة قفل الكاشير الحالية
router.get('/phone/remote-status', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  isPOSLocked = isPosRemoteLocked(db);
  res.json({ locked: isPOSLocked });
});

//  محادثة الذكاء الاصطناعي الإدارية (تحليل بيانات المحل للمالك)
router.post('/phone/analytics', requireRole('admin', 'manager'), async (req, res) => {
  try {
    const { query } = req.body;
    if (!query) return res.status(400).json({ success: false, error: 'لا يوجد سؤال.' });
    const apiKey = typeof getGeminiApiKey === 'function' ? getGeminiApiKey() : '';
    if (!apiKey || !genAI || typeof genAI.getGenerativeModel !== 'function') {
      return res.status(503).json({
        success: false,
        code: 'AI_NOT_CONFIGURED',
        error: 'خدمة الذكاء الاصطناعي غير مفعلة',
      });
    }

    enforceAndTrackAiUsage();
    const products = db
      .prepare(
        "SELECT name, shopStock, warehouseStock, buyPrice, sellPrice FROM products WHERE (status IS NULL OR (status != 'deleted' AND status != 'archived'))"
      )
      .all();
    const lowStock = products.filter(p => p.shopStock + p.warehouseStock <= 10).slice(0, 10);
    const stats = getLiveTickerData();

    const model = genAI.getGenerativeModel({
      model: getGeminiModelName(),
      generationConfig: {
        temperature: typeof getGeminiTemperature === 'function' ? getGeminiTemperature() : 0.2,
      },
    });
    const prompt = `أنت الخبير المالي ومساعد المدير الذكي لمتجر YounesPOS. 
    قم بالإجابة على سؤال المدير التالي باللغة العربية بذكاء واختصار وبطريقة مهنية بناءً على بيانات المتجر الحالية:
    
    البيانات الحالية للمحل:
    - إجمالي مبيعات اليوم: ${stats.dailyRevenue} د.ج
    - إجمالي أرباح اليوم التقريبية: ${stats.dailyProfit} د.ج
    - عدد عمليات اليوم: ${stats.recentTransactionsCount} عملية
    - عدد المنتجات الإجمالي: ${products.length} منتج
    - عينة من المنتجات منخفضة المخزون: ${JSON.stringify(lowStock)}
    
    سؤال المدير: "${query}"
    الإجابة:`;

    const result = await model.generateContent(prompt);
    res.json({ success: true, answer: result.response.text().trim() });
  } catch (error) {
    console.error('Analytics Error:', error);
    res.status(error.status || 500).json({
      success: false,
      code: error.code,
      error: error.message || 'فشل مساعد الذكاء الاصطناعي.',
    });
  }
});

router.post('/ghost-items', requireRole('admin', 'manager'), (req, res) => {
  try {
    const { barcode, imageBase64, createdAt } = req.body;
    const stmt = db.prepare(
      `INSERT INTO ghost_items (barcode, imageBase64, createdAt) VALUES (?, ?, ?)`
    );
    const info = stmt.run(
      barcode || '',
      imageBase64 || null,
      createdAt || new Date().toISOString()
    );
    res.json({ id: info.lastInsertRowid, barcode, status: 'pending' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/ghost-items', requireRole('admin', 'manager'), (req, res) => {
  try {
    const rows = db
      .prepare(
        `SELECT id, barcode, createdAt, status FROM ghost_items WHERE status = 'pending' ORDER BY createdAt DESC`
      )
      .all();
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = { router, setIo, isPosRemoteLocked };
