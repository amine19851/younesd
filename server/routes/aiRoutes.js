const express = require('express');
const { requireRole } = require('../middleware/auth');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const { GoogleGenerativeAI } = require('@google/generative-ai');

const { db } = require('../db');
const {
  getGenAI,
  getGeminiModelName,
  getGeminiApiKey,
  getGeminiTemperature,
  enforceAndTrackAiUsage,
  safeParseAiJson,
} = require('../services/aiService');
const { uploadsDir } = require('../config/paths');
const { getAlgiersDate } = require('../services/profitService');
const ocrService = require('../services/ocrService');
const {
  createAiImageRouter,
  isSafeExternalUrl,
  downloadFile,
  ssrfSafeLookup,
} = require('./aiImageRoutes');

// io shim so moved handlers keep calling io.emit(...) verbatim
let _io = null;
const setIo = instance => {
  _io = instance;
};
const io = {
  emit: (...args) => {
    if (_io) _io.emit(...args);
  },
};

const INLINE_SAFE_ATTACHMENT_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
]);

// Image upload/fetch handlers extracted to aiImageRoutes.js
router.use(createAiImageRouter({ db, requireRole, io }));

// ==========================================
// Route Handlers
// ==========================================

// 🔒 مسار توليد نصي عام للمساعد الذكي — يستخدم مفتاح الخادم فقط (لا مفتاح في العميل).
router.post('/ai/generate', requireRole('admin', 'manager'), async (req, res) => {
  try {
    const { prompt } = req.body;
    if (!prompt) return res.status(400).json({ success: false, error: 'لا يوجد نص.' });
    const apiKey = getGeminiApiKey();
    if (!apiKey)
      return res.status(401).json({ success: false, error: 'مفتاح Gemini مفقود في الخادم.' });
    enforceAndTrackAiUsage();
    const model = getGenAI().getGenerativeModel({
      model: getGeminiModelName(),
      generationConfig: { temperature: getGeminiTemperature() },
    });
    const result = await model.generateContent(prompt);
    res.json({ success: true, text: result.response.text().trim() });
  } catch (e) {
    if (process.env.NODE_ENV !== 'test') console.error('AI generate error:', e);
    res
      .status(e.status || 500)
      .json({ success: false, code: e.code, error: e.message || 'فشل مساعد الذكاء الاصطناعي.' });
  }
});

// ==========================================
// 3. الذكاء الاصطناعي (Smart OCR) - Delegated to ocrService
// ==========================================
function handleOcrRouteError(res, error, fallbackMessage) {
  if (process.env.NODE_ENV !== 'test') console.error('OCR Route Error:', error);

  const msg = String(error?.message || '');
  const lowerMsg = msg.toLowerCase();
  const status = Number(error?.status || error?.statusCode || 0);

  if (
    status === 401 ||
    lowerMsg.includes('api key not valid') ||
    lowerMsg.includes('api_key_invalid')
  ) {
    return res.status(401).json({
      success: false,
      error:
        lowerMsg.includes('api key not valid') || lowerMsg.includes('api_key_invalid')
          ? 'مفتاح API غير صالح. يرجى التحقق من الإعدادات.'
          : msg || 'لم يتم تكوين مفتاح API الخاص بـ Gemini في الإعدادات.',
      details: error?.details || msg,
    });
  }

  if (
    status === 429 ||
    msg.includes('429') ||
    msg.includes('Rate Limit') ||
    msg.includes('Quota') ||
    error?.code === 'AI_QUOTA_EXCEEDED'
  ) {
    return res.status(429).json({
      success: false,
      error:
        error?.code === 'AI_QUOTA_EXCEEDED'
          ? msg
          : 'تم تجاوز الحد المسموح للاستخدام المجاني (Rate Limit). يرجى المحاولة بعد قليل.',
      code: error?.code === 'AI_QUOTA_EXCEEDED' ? 'AI_QUOTA_EXCEEDED' : 'RATE_LIMIT',
    });
  }

  return res.status(status >= 400 && status < 600 ? status : 500).json({
    success: false,
    error: status >= 400 && status < 500 && msg ? msg : fallbackMessage,
    details: error?.details || msg,
  });
}

router.post('/ocr/scan-invoice', requireRole('admin', 'manager'), async (req, res) => {
  try {
    const { image, mimeType } = req.body;
    if (!image) return res.status(400).json({ success: false, error: 'لا توجد صورة.' });

    const result = await ocrService.scanSupplierInvoice({ image, mimeType });
    return res.json(result);
  } catch (error) {
    return handleOcrRouteError(res, error, 'فشل الذكاء الاصطناعي في تحليل الفاتورة.');
  }
});

router.post('/ocr/save-alias', requireRole('admin', 'manager'), (req, res) => {
  const { supplierItemName, internalProductId } = req.body;
  if (!supplierItemName || !internalProductId) {
    return res.status(400).json({ success: false, error: 'Missing parameters' });
  }

  try {
    const result = ocrService.saveItemAlias(supplierItemName, internalProductId);
    res.json(result);
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') console.error('Save Alias Error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/ocr/save-supplier-alias', requireRole('admin', 'manager'), (req, res) => {
  const { rawSupplierName, internalSupplierId } = req.body;
  if (!rawSupplierName || !internalSupplierId) {
    return res.status(400).json({ success: false, error: 'Missing parameters' });
  }

  try {
    const result = ocrService.saveSupplierAlias(rawSupplierName, internalSupplierId);
    res.json(result);
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') console.error('Save Supplier Alias Error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/ocr/scan-expense', requireRole('admin', 'manager'), async (req, res) => {
  try {
    const { image, mimeType } = req.body;
    if (!image) return res.status(400).json({ success: false, error: 'لا توجد صورة.' });

    const result = await ocrService.scanExpenseReceipt({ image, mimeType });
    res.json(result);
  } catch (error) {
    return handleOcrRouteError(res, error, 'فشل مسح إيصال المصروف.');
  }
});

router.post('/ocr/scan-product-label', requireRole('admin', 'manager'), async (req, res) => {
  try {
    const { image, mimeType } = req.body;
    if (!image) return res.status(400).json({ success: false, error: 'لا توجد صورة.' });

    const result = await ocrService.scanProductLabel({ image, mimeType });
    res.json(result);
  } catch (error) {
    return handleOcrRouteError(res, error, 'فشل مسح ملصق المنتج.');
  }
});

router.post('/ocr/scan-payment-slip', requireRole('admin', 'manager'), async (req, res) => {
  try {
    const { image, mimeType } = req.body;
    if (!image) return res.status(400).json({ success: false, error: 'لا توجد صورة.' });

    const result = await ocrService.scanPaymentSlip({ image, mimeType });
    res.json(result);
  } catch (error) {
    return handleOcrRouteError(res, error, 'فشل مسح سند التحصيل.');
  }
});

// Digital Attachments Endpoints
router.post('/ocr/attach-document', requireRole('admin', 'manager'), (req, res) => {
  try {
    const { entityType, entityId, imageBase64, mimeType } = req.body;
    if (!entityType || !entityId || !imageBase64) {
      return res.status(400).json({ success: false, error: 'معاملات المرفق غير مكتملة.' });
    }

    const attachment = ocrService.saveDocumentAttachment({
      entityType,
      entityId,
      imageBase64,
      mimeType,
    });

    res.json({ success: true, attachment });
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') console.error('Attach Document Error:', err);
    res.status(err.status || 500).json({ success: false, error: err.message });
  }
});

router.get('/ocr/attachments/:id/file', requireRole('admin', 'manager'), (req, res) => {
  try {
    const row = db
      .prepare('SELECT file_path, mime_type FROM document_attachments WHERE id = ?')
      .get(req.params.id);
    if (!row || !row.file_path) {
      return res.status(404).json({ success: false, error: 'Attachment not found' });
    }
    const uploadsRoot = path.resolve(uploadsDir);
    const safePath = path.resolve(uploadsRoot, row.file_path);
    if (safePath === uploadsRoot || !safePath.startsWith(uploadsRoot + path.sep)) {
      return res.status(403).json({ success: false, error: 'Path traversal denied' });
    }
    if (!fs.existsSync(safePath)) {
      return res.status(404).json({ success: false, error: 'File on disk not found' });
    }
    const mimeType = String(row.mime_type || 'application/octet-stream')
      .split(';')[0]
      .trim()
      .toLowerCase();
    const disposition = INLINE_SAFE_ATTACHMENT_MIMES.has(mimeType) ? 'inline' : 'attachment';
    const downloadName = path.basename(row.file_path) || `attachment-${req.params.id}`;
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', mimeType || 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `${disposition}; filename="${encodeURIComponent(downloadName)}"`
    );
    fs.createReadStream(safePath).pipe(res);
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') console.error('Get Attachment File Error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

router.get(
  '/ocr/attachments/:entityType/:entityId',
  requireRole('admin', 'manager'),
  (req, res) => {
    try {
      const { entityType, entityId } = req.params;
      const attachments = ocrService.getDocumentAttachments(entityType, entityId);
      res.json({ success: true, attachments });
    } catch (err) {
      if (process.env.NODE_ENV !== 'test') console.error('Get Attachments Error:', err);
      res.status(500).json({ success: false, error: err.message });
    }
  }
);

router.delete('/ocr/attachments/:id', requireRole('admin', 'manager'), (req, res) => {
  try {
    const result = ocrService.deleteDocumentAttachment(req.params.id);
    if (!result.success && result.notFound) {
      return res.status(404).json(result);
    }
    res.json(result);
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') console.error('Delete Attachment Error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Phase 2.3: Predictive Restocking Engine
router.get('/predictive-restock', requireRole('admin', 'manager'), async (req, res) => {
  try {
    const products = db
      .prepare(
        "SELECT name, warehouseStock, salesHistory FROM products WHERE (status IS NULL OR (status != 'deleted' AND status != 'archived'))"
      )
      .all();
    const data = products.map(p => {
      let hist = [];
      try {
        hist = JSON.parse(p.salesHistory || '[]').slice(-7);
      } catch {
        hist = [];
      }
      return {
        n: p.name,
        s: p.warehouseStock,
        h: hist, // Last 7 days only
      };
    });

    const geminiModelName = getGeminiModelName();
    const model = getGenAI().getGenerativeModel({
      model: geminiModelName,
      generationConfig: {
        temperature: getGeminiTemperature(),
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              productName: { type: 'string' },
              recommendedQty: { type: 'number' },
              reason: { type: 'string' },
            },
            required: ['productName', 'recommendedQty', 'reason'],
          },
        },
      },
    });
    enforceAndTrackAiUsage();
    const prompt = `Analyze this supermarket inventory data. 'n' is name, 's' is current stock, 'h' is an array of daily sales for the last 7 days. Generate a Smart Purchase Order JSON array: [{"productName": "...", "recommendedQty": 100, "reason": "High sales velocity, low stock"}]. Only include items that urgently need restocking. Data: ${JSON.stringify(data)}`;

    const result = await model.generateContent(prompt);
    res.json({ success: true, recommendations: safeParseAiJson(result.response.text()) });
  } catch (err) {
    if (err.status === 429) {
      return res.status(429).json({ success: false, code: err.code, error: err.message });
    }
    if (process.env.NODE_ENV !== 'test')
      console.error('AI Restock Error, falling back to deterministic:', err);
    try {
      const allProducts = db
        .prepare(
          `SELECT name, warehouseStock, shopStock, minStock, salesHistory
           FROM products
           WHERE (status IS NULL OR (status != 'deleted' AND status != 'archived'))
             AND (metadata IS NULL OR COALESCE(json_extract(metadata, '$.isComposite'), 0) NOT IN (1, 'true'))`
        )
        .all();
      const fallback = allProducts
        .filter(p => {
          const threshold = p.minStock != null && p.minStock > 0 ? p.minStock : 10;
          return (Number(p.shopStock) || 0) + (Number(p.warehouseStock) || 0) <= threshold;
        })
        .map(p => {
          let h = [];
          try {
            h = JSON.parse(p.salesHistory || '[]');
          } catch {
            /* ignore */
          }
          const totalStock = (Number(p.shopStock) || 0) + (Number(p.warehouseStock) || 0);
          const threshold = p.minStock != null && p.minStock > 0 ? p.minStock : 10;
          const avgD = h.length > 0 ? h.reduce((a, b) => a + (b.qty || 0), 0) / h.length : 1;
          const recQty = Math.max(10, Math.round(avgD * 15 - totalStock + threshold));
          return {
            productName: p.name,
            recommendedQty: recQty,
            reason: 'Fallback: Low stock threshold reached',
          };
        });
      res.json({ success: true, recommendations: fallback });
    } catch {
      res.status(500).json({ success: false, error: err.message });
    }
  }
});

// Phase 2.4: Anti-Scrap Engine (Expiry Tracking) - Delegated to ocrService
router.post('/ocr/extract-date', requireRole('admin', 'manager'), async (req, res) => {
  try {
    const { image, mimeType } = req.body;
    if (!image) return res.status(400).json({ success: false, error: 'لا توجد صورة.' });

    const data = await ocrService.extractExpiryDate({ image, mimeType });
    res.json({ success: true, data });
  } catch (e) {
    return handleOcrRouteError(res, e, 'فشل استخراج تاريخ الصلاحية من الصورة.');
  }
});

// ==========================================
// 🚀 Feature 1: Voice-Activated POS (AI Cashier)
// ==========================================
router.post('/voice-command', requireRole('admin', 'manager'), async (req, res) => {
  try {
    const { text } = req.body;
    if (!text) return res.status(400).json({ success: false, error: 'لا يوجد نص.' });

    enforceAndTrackAiUsage();
    const model = getGenAI().getGenerativeModel({
      model: getGeminiModelName(),
      generationConfig: {
        temperature: getGeminiTemperature(),
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'object',
          properties: {
            action: { type: 'string', enum: ['add_to_cart', 'checkout', 'set_customer'] },
            items: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  qty: { type: 'number' },
                },
                required: ['name', 'qty'],
              },
            },
            customerName: { type: 'string' },
            paymentMethod: { type: 'string', enum: ['cash', 'credit'] },
          },
          required: ['action'],
        },
      },
    });

    const prompt = `أنت مساعد كاشير ذكي في سوبر ماركت جزائري. قم بتحويل هذا الأمر الصوتي إلى كائن JSON فقط.
    الأوامر الممكنة (action): 'add_to_cart', 'checkout', 'set_customer'.
    الصيغة المطلوبة: 
    {
      "action": "add_to_cart" | "checkout" | "set_customer", 
      "items": [{"name": "اسم المنتج", "qty": 2}],
      "customerName": "اسم الزبون",
      "paymentMethod": "cash" | "credit"
    }
    أمثلة: 
    - "أعطيني زوج حليب لوموند و واحد سكر" -> {"action": "add_to_cart", "items": [{"name": "حليب لوموند", "qty": 2}, {"name": "سكر", "qty": 1}]}
    - "سجلها كريدي على محمد" -> {"action": "set_customer", "customerName": "محمد", "paymentMethod": "credit"}
    - "خلص الفاتورة" -> {"action": "checkout"}
    
    الأمر الصوتي: "${text}"`;

    const result = await model.generateContent(prompt);
    const parsedCommand = safeParseAiJson(result.response.text());

    res.json({ success: true, command: parsedCommand });
  } catch (error) {
    if (process.env.NODE_ENV !== 'test') console.error('Voice Command Error:', error);
    res
      .status(error.status || 500)
      .json({ success: false, code: error.code, error: error.message || 'فشل تحليل الصوت.' });
  }
});

// --- BULK AUTO CATEGORIZE WITH AI ---
let isBulkCategorizing = false;

router.post('/products/bulk-auto-categorize', requireRole('admin', 'manager'), async (req, res) => {
  const geminiApiKey = getGeminiApiKey();
  if (!geminiApiKey) {
    return res
      .status(400)
      .json({ success: false, message: 'Gemini API key not configured — set it in Settings' });
  }

  if (isBulkCategorizing) {
    return res
      .status(400)
      .json({ success: false, message: 'عملية التصنيف التلقائي قيد التشغيل بالفعل في الخلفية.' });
  }

  try {
    const productsToCategorize = db
      .prepare(
        `
      SELECT id, name 
      FROM products 
      WHERE (status IS NULL OR (status != 'deleted' AND status != 'archived'))
        AND (
          category IS NULL 
          OR category = '' 
          OR category = 'أخرى'
        )
    `
      )
      .all();

    if (productsToCategorize.length === 0) {
      return res.json({ success: true, message: 'جميع المنتجات تمتلك تصنيفاً بالفعل!', total: 0 });
    }

    // Acknowledge the request immediately
    res.json({
      success: true,
      message: 'بدأت عملية التصنيف الذكي في الخلفية.',
      total: productsToCategorize.length,
    });

    isBulkCategorizing = true;

    // Process in background
    (async () => {
      try {
        const CHUNK_SIZE = 40;
        let currentProcessed = 0;
        const total = productsToCategorize.length;
        const categorizedIds = [];

        for (let i = 0; i < total; i += CHUNK_SIZE) {
          const chunk = productsToCategorize.slice(i, i + CHUNK_SIZE);

          const prompt = `أنت مساعد خبير في تصنيف منتجات السوبرماركت (ERP System).
لديك قائمة بالمنتجات التالية. يرجى تصنيف كل منتج إلى قسم رئيسي معياري وقصير من بين الخيارات التالية فقط:
- "مواد أساسية" (للسكر، الزيت، السميد، الدقيق، البقوليات وغيرها)
- "ألبان" (للحليب، الجبن، الياغورت، الزبدة وغيرها)
- "مشروبات" (العصائر، المياه المعدنية، المشروبات الغازية وغيرها)
- "قهوة وشاي" (البن، الشاي، النسكافيه وغيرها)
- "حلويات" (البسكويت، الشوكولاتة، الكيك وغيرها)
- "منظفات" (مساحيق الغسيل، الصابون، الشامبو، ورق التواليت وغيرها)
إذا لم يطابق المنتج أي من هذه الأقسام الستة بدقة، صنفه كـ "مواد أساسية" أو "حلويات" حسب طبيعته الغذائية الأكثر قرباً.

المنتجات:
${JSON.stringify(chunk)}

يجب أن يكون الرد عبارة عن مصفوفة JSON فقط بالشكل التالي:
[{"id": 1, "category": "ألبان"}, {"id": 2, "category": "مشروبات"}]
مهم جداً: لا تكتب أي نص آخر خارج الـ JSON.`;

          try {
            // 🛠️ Fetch Gemini settings from DB cleanly via centralized service
            const geminiApiKey = getGeminiApiKey();
            const geminiModelName = getGeminiModelName();

            if (!geminiApiKey) {
              throw new Error('API Key is missing. Please configure it in settings.');
            }

            enforceAndTrackAiUsage();
            const dynamicGenAI = new GoogleGenerativeAI(geminiApiKey);
            const model = dynamicGenAI.getGenerativeModel({
              model: geminiModelName,
              generationConfig: {
                temperature: getGeminiTemperature(),
                responseMimeType: 'application/json',
                responseSchema: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      id: { type: 'number' },
                      category: { type: 'string' },
                    },
                    required: ['id', 'category'],
                  },
                },
              },
            });
            const result = await model.generateContent(prompt);
            const categorizedData = safeParseAiJson(result.response.text());

            const updateStmt = db.prepare('UPDATE products SET category = ? WHERE id = ?');

            const handledIdsInChunk = new Set();
            db.transaction(() => {
              for (const item of categorizedData) {
                if (item.category && item.id) {
                  updateStmt.run(item.category, item.id);
                  categorizedIds.push(item.id);
                  handledIdsInChunk.add(item.id);
                  currentProcessed++;
                  io.emit('bulk_categorize_progress', {
                    current: currentProcessed,
                    total: total,
                    productId: item.id,
                    productName: chunk.find(p => p.id === item.id)?.name || '',
                    category: item.category,
                    status: 'success',
                  });
                }
              }
            })();
            for (const prod of chunk) {
              if (!handledIdsInChunk.has(prod.id)) {
                currentProcessed++;
                io.emit('bulk_categorize_progress', {
                  current: currentProcessed,
                  total: total,
                  productId: prod.id,
                  productName: prod.name,
                  status: 'failed',
                });
              }
            }
          } catch (chunkError) {
            if (process.env.NODE_ENV !== 'test')
              console.error('Error processing chunk:', chunkError);
            // Notify failure for this chunk
            for (const prod of chunk) {
              currentProcessed++;
              io.emit('bulk_categorize_progress', {
                current: currentProcessed,
                total: total,
                productId: prod.id,
                productName: prod.name,
                status: 'failed',
              });
            }
          }

          // Wait 2 seconds between chunks to avoid rate limiting
          await new Promise(r => setTimeout(r, 2000));
        }

        // Notify complete via compact delta (never full table dump)
        if (categorizedIds.length > 0) {
          const uniqueIds = [...new Set(categorizedIds)];
          if (uniqueIds.length <= 200) {
            const placeholders = uniqueIds.map(() => '?').join(', ');
            const changed = db
              .prepare(`SELECT * FROM products WHERE id IN (${placeholders})`)
              .all(...uniqueIds);
            if (changed.length > 0) io.emit('products_delta', changed);
          } else {
            io.emit('products_updated', { refresh: true });
          }
        }
      } catch (err) {
        if (process.env.NODE_ENV !== 'test')
          console.error('Background bulk categorize error:', err);
      } finally {
        isBulkCategorizing = false;
      }
    })();
  } catch (error) {
    if (process.env.NODE_ENV !== 'test') console.error('Bulk Auto Categorize Error:', error);
    if (!res.headersSent) {
      res.status(500).json({ error: error.message });
    }
  }
});

function summarizeRecentStockActivity(ledgerRows) {
  const salesRefs = new Set();
  const returnsRefs = new Set();
  let unrefSalesCount = 0;
  let unrefReturnsCount = 0;

  for (const l of ledgerRows || []) {
    const vt = String(l?.voucher_type || '');
    if (vt === 'Sales Invoice' || vt === 'Sales Invoice - Composite Component') {
      if (l.voucher_ref) salesRefs.add(String(l.voucher_ref));
      else unrefSalesCount++;
    } else if (vt === 'Sales Return' || vt === 'Sales Return - Composite Component') {
      if (l.voucher_ref) returnsRefs.add(String(l.voucher_ref));
      else unrefReturnsCount++;
    }
  }

  return {
    salesCount: salesRefs.size + unrefSalesCount,
    returnsCount: returnsRefs.size + unrefReturnsCount,
  };
}

// --- AI FINANCIAL INSIGHTS ---
router.get('/ai/financial-insights', requireRole('admin', 'manager'), async (req, res) => {
  try {
    const geminiApiKey = getGeminiApiKey();
    if (!geminiApiKey) {
      return res.status(400).json({ success: false, message: 'Gemini API key not configured' });
    }

    const { GoogleGenerativeAI } = require('@google/generative-ai');
    const dynamicGenAI = new GoogleGenerativeAI(geminiApiKey);
    const geminiModelName = getGeminiModelName();

    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const thirtyStr =
      getAlgiersDate(thirtyDaysAgo.toISOString()) || thirtyDaysAgo.toISOString().substring(0, 10);

    const ledger = db
      .prepare('SELECT voucher_type, voucher_ref FROM stock_ledger WHERE posting_date >= ?')
      .all(thirtyStr);
    const { salesCount, returnsCount } = summarizeRecentStockActivity(ledger);

    const topStock = db
      .prepare(
        "SELECT name, shopStock FROM products WHERE (status IS NULL OR (status != 'deleted' AND status != 'archived')) ORDER BY shopStock DESC LIMIT 5"
      )
      .all();
    const lowStock = db
      .prepare(
        `SELECT name, shopStock, warehouseStock, minStock
         FROM products
         WHERE (status IS NULL OR (status != 'deleted' AND status != 'archived'))
           AND COALESCE(CASE WHEN json_valid(metadata) = 1 THEN json_extract(metadata, '$.isComposite') END, 0) NOT IN (1, 'true')
           AND (COALESCE(shopStock, 0) + COALESCE(warehouseStock, 0)) <= CASE
             WHEN minStock IS NOT NULL AND minStock > 0 THEN minStock
             ELSE 10
           END
         LIMIT 5`
      )
      .all();

    const customersDebt =
      db
        .prepare('SELECT SUM(currentDebtCents) as d FROM customers WHERE currentDebtCents > 0')
        .get()?.d || 0;
    const suppliersDebt =
      db.prepare('SELECT SUM(balanceCents) as d FROM suppliers WHERE balanceCents > 0').get()?.d ||
      0;
    const suppliersCredit =
      db.prepare('SELECT SUM(balanceCents) as c FROM suppliers WHERE balanceCents < 0').get()?.c ||
      0;

    const dataPayload = {
      period: 'Last 30 Days',
      transactions: { salesCount, returnsCount },
      topStockedItems: topStock,
      lowStockItems: lowStock,
      financials: {
        customersDebtDZD: customersDebt / 100,
        suppliersDebtDZD: suppliersDebt / 100,
        suppliersCreditDZD: Math.abs(suppliersCredit / 100),
      },
    };

    const model = dynamicGenAI.getGenerativeModel({
      model: geminiModelName,
      generationConfig: {
        temperature: getGeminiTemperature(),
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'object',
          properties: {
            executiveSummary: { type: 'string' },
            strengths: { type: 'array', items: { type: 'string' } },
            warnings: { type: 'array', items: { type: 'string' } },
            recommendations: { type: 'array', items: { type: 'string' } },
          },
          required: ['executiveSummary', 'strengths', 'warnings', 'recommendations'],
        },
      },
    });

    enforceAndTrackAiUsage();

    const prompt = `أنت خبير مالي لمحل تجاري (SuperPOS ERP).
    حلل البيانات التالية لآخر 30 يوم وأعطني تقرير JSON يحتوي على:
    1. executiveSummary (ملخص تنفيذي)
    2. strengths (نقاط قوة)
    3. warnings (تحذيرات)
    4. recommendations (توصيات)
    
    البيانات: ${JSON.stringify(dataPayload)}`;

    const result = await model.generateContent(prompt);
    const insights = safeParseAiJson(result.response.text());

    res.json({ success: true, insights });
  } catch (error) {
    if (process.env.NODE_ENV !== 'test') console.error('Financial Insights Error:', error);
    res
      .status(error.status || 500)
      .json({ success: false, code: error.code, error: error.message });
  }
});

module.exports = {
  router,
  setIo,
  isSafeExternalUrl,
  downloadFile,
  ssrfSafeLookup,
  summarizeRecentStockActivity,
};
