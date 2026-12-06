const express = require('express');
const { requireRole } = require('../middleware/auth');
const router = express.Router();
const path = require('path');
const fs = require('fs');

const { db } = require('../db');
const {
  getGeminiModelName,
  getGeminiApiKey,
  safeParseAiJson,
  runAiWithFallback,
} = require('../services/aiService');
const { uploadsDir } = require('../config/paths');
const { getAlgiersDate } = require('../services/profitService');
const ocrService = require('../services/ocrService');
const { sendInternalError } = require('../utils/sendInternalError');
const { logAudit } = require('../services/auditService');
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

function createRequestAbortController(req, res) {
  const controller = new AbortController();
  const abortIfClosed = () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  };
  res.on('close', abortIfClosed);
  return {
    signal: controller.signal,
    cleanup: () => res.off('close', abortIfClosed),
  };
}

// 🔒 مسار توليد نصي عام للمساعد الذكي — يستخدم مفتاح الخادم فقط (لا مفتاح في العميل).
router.post('/ai/generate', requireRole('admin', 'manager'), async (req, res) => {
  const { signal, cleanup } = createRequestAbortController(req, res);
  try {
    const { prompt } = req.body;
    if (!prompt) return res.status(400).json({ success: false, error: 'لا يوجد نص.' });

    const result = await runAiWithFallback({
      prompt: String(prompt),
      preferredModel: getGeminiModelName(),
      signal,
      trackQuota: true,
      failureMessage: 'فشل مساعد الذكاء الاصطناعي.',
    });
    res.json({ success: true, text: result.text.trim(), usedModel: result.usedModel });
  } catch (e) {
    if (e?.code === 'CLIENT_ABORTED' || res.writableEnded) return;
    if (e?.status && e.status >= 400 && e.status < 500) {
      return res
        .status(e.status)
        .json({ success: false, code: e.code, error: e.message || 'فشل مساعد الذكاء الاصطناعي.' });
    }
    if (e?.status === 504 || e?.status === 502) {
      return res
        .status(e.status)
        .json({ success: false, code: e.code, error: e.message || 'فشل مساعد الذكاء الاصطناعي.' });
    }
    return sendInternalError(res, e, 'POST /ai/generate', { includeSuccessFalse: true });
  } finally {
    cleanup();
  }
});

// ==========================================
// 3. الذكاء الاصطناعي (Smart OCR) - Delegated to ocrService
// ==========================================
function handleOcrRouteError(res, error, fallbackMessage) {
  if (error?.code === 'CLIENT_ABORTED' || res.writableEnded) {
    return;
  }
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
      code: error?.code || 'AI_AUTH_ERROR',
      error:
        lowerMsg.includes('api key not valid') || lowerMsg.includes('api_key_invalid')
          ? 'مفتاح API غير صالح. يرجى التحقق من الإعدادات.'
          : msg || 'لم يتم تكوين مفتاح API الخاص بـ Gemini في الإعدادات.',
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

  if (status === 504 || error?.code === 'AI_TIMEOUT' || error?.name === 'RequestTimeoutError') {
    return res.status(504).json({
      success: false,
      code: 'AI_TIMEOUT',
      error:
        'انتهت مهلة تحليل المستند بالذكاء الاصطناعي. يرجى المحاولة مجدداً أو التقاط صورة أوضح.',
    });
  }

  if (status >= 400 && status < 500) {
    return res.status(status).json({
      success: false,
      code: error?.code || 'OCR_BAD_REQUEST',
      error: msg || fallbackMessage,
    });
  }

  if (status === 502 || error?.code === 'AI_INVALID_JSON') {
    return res.status(502).json({
      success: false,
      code: error?.code || 'AI_UPSTREAM_ERROR',
      error: msg || fallbackMessage,
    });
  }

  return sendInternalError(res, error, 'OCR Route Error', {
    includeSuccessFalse: true,
    publicMessage: fallbackMessage,
  });
}

router.post('/ocr/scan-invoice', requireRole('admin', 'manager'), async (req, res) => {
  const { signal, cleanup } = createRequestAbortController(req, res);
  try {
    const { image, images, mimeType } = req.body;
    if (!image && (!Array.isArray(images) || images.length === 0)) {
      return res.status(400).json({ success: false, error: 'لا توجد صورة.' });
    }

    const result = await ocrService.scanSupplierInvoice({ image, images, mimeType, signal });
    return res.json(result);
  } catch (error) {
    return handleOcrRouteError(res, error, 'فشل الذكاء الاصطناعي في تحليل الفاتورة.');
  } finally {
    cleanup();
  }
});

router.post('/ocr/save-alias', requireRole('admin', 'manager'), (req, res) => {
  const { supplierItemName, internalProductId, supplierId } = req.body;
  if (!supplierItemName || !internalProductId) {
    return res.status(400).json({ success: false, error: 'Missing parameters' });
  }

  try {
    const result = ocrService.saveItemAlias(supplierItemName, internalProductId, supplierId);
    res.json(result);
  } catch (err) {
    if (err.status && err.status < 500) {
      return res.status(err.status).json({ success: false, error: err.message });
    }
    sendInternalError(res, err, 'Save Alias Error', { includeSuccessFalse: true });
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
    if (err.status && err.status < 500) {
      return res.status(err.status).json({ success: false, error: err.message });
    }
    sendInternalError(res, err, 'Save Supplier Alias Error', { includeSuccessFalse: true });
  }
});

router.get('/ocr/check-duplicate-invoice', requireRole('admin', 'manager'), (req, res) => {
  try {
    const { supplierId, invoiceNumber } = req.query;
    const duplicate = ocrService.checkDuplicateSupplierInvoice(supplierId, invoiceNumber);
    res.json({ success: true, duplicate });
  } catch (err) {
    sendInternalError(res, err, 'Duplicate Invoice Check Error', { includeSuccessFalse: true });
  }
});

router.post('/ocr/scan-expense', requireRole('admin', 'manager'), async (req, res) => {
  const { signal, cleanup } = createRequestAbortController(req, res);
  try {
    const { image, images, mimeType } = req.body;
    if (!image && (!Array.isArray(images) || images.length === 0)) {
      return res.status(400).json({ success: false, error: 'لا توجد صورة.' });
    }

    const result = await ocrService.scanExpenseReceipt({ image, images, mimeType, signal });
    res.json(result);
  } catch (error) {
    return handleOcrRouteError(res, error, 'فشل مسح إيصال المصروف.');
  } finally {
    cleanup();
  }
});

router.post('/ocr/scan-product-label', requireRole('admin', 'manager'), async (req, res) => {
  const { signal, cleanup } = createRequestAbortController(req, res);
  try {
    const { image, images, mimeType } = req.body;
    if (!image && (!Array.isArray(images) || images.length === 0)) {
      return res.status(400).json({ success: false, error: 'لا توجد صورة.' });
    }

    const result = await ocrService.scanProductLabel({ image, images, mimeType, signal });
    res.json(result);
  } catch (error) {
    return handleOcrRouteError(res, error, 'فشل مسح ملصق المنتج.');
  } finally {
    cleanup();
  }
});

router.post('/ocr/scan-payment-slip', requireRole('admin', 'manager'), async (req, res) => {
  const { signal, cleanup } = createRequestAbortController(req, res);
  try {
    const { image, images, mimeType } = req.body;
    if (!image && (!Array.isArray(images) || images.length === 0)) {
      return res.status(400).json({ success: false, error: 'لا توجد صورة.' });
    }

    const result = await ocrService.scanPaymentSlip({ image, images, mimeType, signal });
    res.json(result);
  } catch (error) {
    return handleOcrRouteError(res, error, 'فشل مسح سند التحصيل.');
  } finally {
    cleanup();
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

    logAudit(
      req.user?.username || req.user?.fullName || 'system',
      'OCR_ATTACHMENT_SAVED',
      entityType,
      String(entityId),
      {
        attachmentId: attachment.id,
        fileHash: attachment.fileHash,
        mimeType: attachment.mimeType,
        fileSize: attachment.fileSize,
        deduplicated: Boolean(attachment.deduplicated),
      },
      req.ip
    );

    res.json({ success: true, attachment });
  } catch (err) {
    if (err.status && err.status < 500) {
      return res.status(err.status).json({ success: false, error: err.message });
    }
    return sendInternalError(res, err, 'Attach Document Error', { includeSuccessFalse: true });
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
    sendInternalError(res, err, 'Get Attachment File Error', { includeSuccessFalse: true });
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
      sendInternalError(res, err, 'Get Attachments Error', { includeSuccessFalse: true });
    }
  }
);

router.delete('/ocr/attachments/:id', requireRole('admin', 'manager'), (req, res) => {
  try {
    const result = ocrService.deleteDocumentAttachment(req.params.id);
    if (!result.success && result.notFound) {
      return res.status(404).json(result);
    }
    logAudit(
      req.user?.username || req.user?.fullName || 'system',
      'OCR_ATTACHMENT_DELETED',
      'document_attachment',
      String(req.params.id),
      { filePath: result.filePath },
      req.ip
    );
    res.json(result);
  } catch (err) {
    sendInternalError(res, err, 'Delete Attachment Error', { includeSuccessFalse: true });
  }
});

// ==========================================
// 3.1 OCR Auto-Learned Aliases Management
// ==========================================
router.get('/ocr/aliases', requireRole('admin', 'manager'), (req, res) => {
  try {
    const search = typeof req.query?.search === 'string' ? req.query.search : '';
    const limit = Number(req.query?.limit) || 100;
    const aliases = ocrService.listItemAliases({ search, limit });
    res.json({ success: true, aliases });
  } catch (err) {
    sendInternalError(res, err, 'List Item Aliases Error', { includeSuccessFalse: true });
  }
});

router.delete('/ocr/aliases/:id', requireRole('admin', 'manager'), (req, res) => {
  try {
    const aliasId = Number(req.params.id);
    if (!Number.isInteger(aliasId) || aliasId <= 0) {
      return res.status(400).json({ success: false, error: 'معرف الاسم البديل غير صالح' });
    }
    const result = ocrService.deleteItemAlias(aliasId);
    if (result.notFound) {
      return res.status(404).json({ success: false, error: 'الاسم البديل غير موجود' });
    }
    logAudit(
      req.user?.username || req.user?.fullName || 'system',
      'OCR_ITEM_ALIAS_DELETED',
      'item_alias',
      String(aliasId),
      result.alias,
      req.ip
    );
    res.json({ success: true, deletedId: aliasId });
  } catch (err) {
    sendInternalError(res, err, 'Delete Item Alias Error', { includeSuccessFalse: true });
  }
});

router.get('/ocr/supplier-aliases', requireRole('admin', 'manager'), (req, res) => {
  try {
    const search = typeof req.query?.search === 'string' ? req.query.search : '';
    const limit = Number(req.query?.limit) || 100;
    const aliases = ocrService.listSupplierAliases({ search, limit });
    res.json({ success: true, aliases });
  } catch (err) {
    sendInternalError(res, err, 'List Supplier Aliases Error', { includeSuccessFalse: true });
  }
});

router.delete('/ocr/supplier-aliases/:id', requireRole('admin', 'manager'), (req, res) => {
  try {
    const aliasId = Number(req.params.id);
    if (!Number.isInteger(aliasId) || aliasId <= 0) {
      return res.status(400).json({ success: false, error: 'معرف المورد البديل غير صالح' });
    }
    const result = ocrService.deleteSupplierAlias(aliasId);
    if (result.notFound) {
      return res.status(404).json({ success: false, error: 'الاسم البديل للمورد غير موجود' });
    }
    logAudit(
      req.user?.username || req.user?.fullName || 'system',
      'OCR_SUPPLIER_ALIAS_DELETED',
      'supplier_alias',
      String(aliasId),
      result.alias,
      req.ip
    );
    res.json({ success: true, deletedId: aliasId });
  } catch (err) {
    sendInternalError(res, err, 'Delete Supplier Alias Error', { includeSuccessFalse: true });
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

    const prompt = `Analyze this supermarket inventory data. 'n' is name, 's' is current stock, 'h' is an array of daily sales for the last 7 days. Generate a Smart Purchase Order JSON array: [{"productName": "...", "recommendedQty": 100, "reason": "High sales velocity, low stock"}]. Only include items that urgently need restocking. Data: ${JSON.stringify(data)}`;

    const aiRes = await runAiWithFallback({
      prompt,
      preferredModel: getGeminiModelName(),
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
      trackQuota: true,
      failureMessage: 'فشل توليد توصيات إعادة التزويد.',
    });
    res.json({ success: true, recommendations: safeParseAiJson(aiRes.text) });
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
    } catch (err) {
      sendInternalError(res, err, 'Predictive Restock Fallback Error', {
        includeSuccessFalse: true,
      });
    }
  }
});

// Phase 2.4: Anti-Scrap Engine (Expiry Tracking) - Delegated to ocrService
router.post('/ocr/extract-date', requireRole('admin', 'manager'), async (req, res) => {
  const { signal, cleanup } = createRequestAbortController(req, res);
  try {
    const { image, images, mimeType } = req.body;
    if (!image && (!Array.isArray(images) || images.length === 0)) {
      return res.status(400).json({ success: false, error: 'لا توجد صورة.' });
    }

    const data = await ocrService.extractExpiryDate({ image, images, mimeType, signal });
    res.json({ success: true, data });
  } catch (e) {
    return handleOcrRouteError(res, e, 'فشل استخراج تاريخ الصلاحية من الصورة.');
  } finally {
    cleanup();
  }
});

// ==========================================
// 🚀 Feature 1: Voice-Activated POS (AI Cashier)
// ==========================================
router.post('/voice-command', requireRole('admin', 'manager'), async (req, res) => {
  const { signal, cleanup } = createRequestAbortController(req, res);
  try {
    const { text } = req.body;
    if (!text) return res.status(400).json({ success: false, error: 'لا يوجد نص.' });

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

    const aiRes = await runAiWithFallback({
      prompt,
      preferredModel: getGeminiModelName(),
      signal,
      trackQuota: true,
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
      failureMessage: 'فشل تحليل الصوت.',
    });
    const parsedCommand = safeParseAiJson(aiRes.text);

    res.json({ success: true, command: parsedCommand });
  } catch (error) {
    if (error?.code === 'CLIENT_ABORTED' || res.writableEnded) return;
    if (error.status && error.status < 500) {
      return res
        .status(error.status)
        .json({ success: false, code: error.code, error: error.message || 'فشل تحليل الصوت.' });
    }
    return sendInternalError(res, error, 'Voice Command Error', { includeSuccessFalse: true });
  } finally {
    cleanup();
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
            const geminiApiKey = getGeminiApiKey();
            const geminiModelName = getGeminiModelName();

            if (!geminiApiKey) {
              throw new Error('API Key is missing. Please configure it in settings.');
            }

            const aiRes = await runAiWithFallback({
              prompt,
              customApiKey: geminiApiKey,
              preferredModel: geminiModelName,
              trackQuota: true,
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
              failureMessage: 'فشل التصنيف الذكي بالذكاء الاصطناعي.',
            });
            const categorizedData = safeParseAiJson(aiRes.text);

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
    if (!res.headersSent) {
      sendInternalError(res, error, 'Bulk Auto Categorize Error');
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
  const { signal, cleanup } = createRequestAbortController(req, res);
  try {
    const geminiApiKey = getGeminiApiKey();
    if (!geminiApiKey) {
      return res.status(400).json({ success: false, message: 'Gemini API key not configured' });
    }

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

    const prompt = `أنت خبير مالي لمحل تجاري (SuperPOS ERP).
    حلل البيانات التالية لآخر 30 يوم وأعطني تقرير JSON يحتوي على:
    1. executiveSummary (ملخص تنفيذي)
    2. strengths (نقاط قوة)
    3. warnings (تحذيرات)
    4. recommendations (توصيات)
    
    البيانات: ${JSON.stringify(dataPayload)}`;

    const aiRes = await runAiWithFallback({
      prompt,
      customApiKey: geminiApiKey,
      preferredModel: geminiModelName,
      signal,
      trackQuota: true,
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
      failureMessage: 'فشل توليد الرؤى المالية.',
    });
    const insights = safeParseAiJson(aiRes.text);

    res.json({ success: true, insights });
  } catch (error) {
    if (error?.code === 'CLIENT_ABORTED' || res.writableEnded) return;
    if (error.status && error.status < 500) {
      return res
        .status(error.status)
        .json({ success: false, code: error.code, error: error.message });
    }
    return sendInternalError(res, error, 'Financial Insights Error', { includeSuccessFalse: true });
  } finally {
    cleanup();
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
