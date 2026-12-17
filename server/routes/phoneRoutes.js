const express = require('express');
const router = express.Router();
const { db } = require('../db');

const { getGeminiApiKey, getGeminiModelName, runAiWithFallback } = require('../services/aiService');
const ocrService = require('../services/ocrService');
const { getLiveTickerData } = require('../services/statsService');
const { requireRole } = require('../middleware/auth');
const { resolveScannedProductWithDb } = require('../utils/scaleBarcode');
const { sendInternalError } = require('../utils/sendInternalError');
const { appendFromActor } = require('../services/auditLog.service');
const { mobileDeviceAuthLimiter } = require('../middleware/mobileDeviceThrottle');
const {
  resolveDeviceFromRequest,
  touchDeviceLastSync,
  savePendingOcrDraft,
  listPendingOcrDrafts,
  updatePendingOcrDraftStatus,
} = require('../services/mobileDeviceService');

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

    const resolved = resolveScannedProductWithDb(db, barcode);
    const product = resolved?.product || null;
    const scaleParsed = resolved?.scaleParsed || null;
    const packParsed = resolved?.packParsed || null;

    if (product) {
      // Parse JSON fields safely
      product.expiryBatches = safeParseJson(product.expiryBatches, []);
      product.salesHistory = safeParseJson(product.salesHistory, []);
      product.metadata = safeParseJson(product.metadata, {});

      const payload = {
        ...product,
        scannedBarcode: barcode,
        ...(scaleParsed ? { scaleParsed } : {}),
        ...(packParsed ? { packParsed } : {}),
      };

      // Emit to desktop
      io.emit('phone_scan_barcode', payload);
      return res.json({ success: true, product, scaleParsed, packParsed });
    } else {
      return res.json({ success: false, notFound: true, barcode, error: 'Product not found' });
    }
  } catch (error) {
    sendInternalError(res, error, 'POST /phone/barcode', { includeSuccessFalse: true });
  }
});

function verifyMobileOcrDevice(req) {
  const headerDevId = String(req.headers['x-device-id'] || '').trim();
  const rawToken = String(req.headers['x-device-token'] || '').trim();
  if (!headerDevId && !rawToken) return { ok: false, status: 401, error: 'Login token required' };
  return resolveDeviceFromRequest(db, req, headerDevId);
}

function requirePhoneOcrAuth(req, res, next) {
  if (req.user) {
    return requireRole('admin', 'manager')(req, res, next);
  }
  const auth = verifyMobileOcrDevice(req);
  if (!auth.ok) {
    return res
      .status(auth.status)
      .json({ success: false, ...(auth.code ? { code: auth.code } : {}), error: auth.error });
  }
  req.mobileDevice = auth.device;
  touchDeviceLastSync(db, auth.device.device_id, undefined, req.ip || null);
  return next();
}

router.post('/phone/ocr', mobileDeviceAuthLimiter, requirePhoneOcrAuth, async (req, res) => {
  const controller = new AbortController();
  const abortIfClosed = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.on('close', abortIfClosed);
  try {
    const rawText = req.body?.text;
    const text = typeof rawText === 'string' ? rawText.trim() : '';
    const rawImage = req.body?.imageBase64 || req.body?.image;
    const imageBase64 = typeof rawImage === 'string' ? rawImage.trim() : '';
    const mimeType =
      typeof req.body?.mimeType === 'string' && req.body.mimeType.trim()
        ? req.body.mimeType.trim()
        : 'image/jpeg';

    if (!text && !imageBase64) {
      return res.status(400).json({ success: false, error: 'No text or image provided' });
    }

    const enrichedDraft = imageBase64
      ? await ocrService.scanSupplierInvoice({
          image: imageBase64,
          mimeType,
          supplierId: req.body?.supplierId,
          signal: controller.signal,
        })
      : await ocrService.scanSupplierInvoiceText({
          text,
          signal: controller.signal,
        });
    if (!enrichedDraft?.success) {
      return res.status(422).json({
        success: false,
        error: enrichedDraft?.error || 'تعذر تحليل الفاتورة عبر OCR',
        items: enrichedDraft,
      });
    }

    const payload = {
      success: true,
      meta: enrichedDraft.meta,
      products: enrichedDraft.products,
      usedModel: enrichedDraft.usedModel,
    };

    const draftId = savePendingOcrDraft(db, {
      deviceId: req.mobileDevice?.device_id || req.headers['x-device-id'] || null,
      userId: req.user?.id ?? req.user?.uid ?? null,
      payload,
    });
    const emitPayload = draftId ? { ...payload, draftId } : payload;

    io.emit('phone_scan_ocr_invoice', emitPayload);
    res.json({ success: true, draftId, items: emitPayload });
  } catch (error) {
    if (error?.code === 'CLIENT_ABORTED' || res.writableEnded) return;
    if (error.status && error.status < 500) {
      return res
        .status(error.status)
        .json({ success: false, code: error.code, error: error.message });
    }
    if (error.status === 502 || error.status === 504) {
      return res
        .status(error.status)
        .json({ success: false, code: error.code, error: error.message });
    }
    return sendInternalError(res, error, 'POST /phone/ocr', { includeSuccessFalse: true });
  } finally {
    res.off('close', abortIfClosed);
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
  try {
    const currentLocked = isPosRemoteLocked(db);
    const nextLocked = typeof req.body?.locked === 'boolean' ? req.body.locked : !currentLocked;
    const actor = req.user?.username || req.user?.fullName || 'admin';

    db.transaction(() => {
      db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
        'posRemoteLocked',
        nextLocked ? 'true' : 'false'
      );
      appendFromActor(db, {
        actor,
        action: 'REMOTE_LOCK',
        entityType: 'pos_terminal',
        entityId: 'primary',
        ip: req.ip || null,
        details: { locked: nextLocked, previousLocked: currentLocked },
      });
    })();

    isPOSLocked = nextLocked;
    io.emit('remote_lock', { locked: isPOSLocked });
    res.json({ success: true, locked: isPOSLocked });
  } catch (error) {
    return sendInternalError(res, error, 'POST /phone/remote-lock', { includeSuccessFalse: true });
  }
});

// 🚀 جلب حالة قفل الكاشير الحالية
router.get('/phone/remote-status', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  isPOSLocked = isPosRemoteLocked(db);
  res.json({ locked: isPOSLocked });
});

//  محادثة الذكاء الاصطناعي الإدارية (تحليل بيانات المحل للمالك)
router.post('/phone/analytics', requireRole('admin', 'manager'), async (req, res) => {
  const controller = new AbortController();
  const abortIfClosed = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.on('close', abortIfClosed);
  try {
    const { query } = req.body;
    if (!query) return res.status(400).json({ success: false, error: 'لا يوجد سؤال.' });
    const apiKey = typeof getGeminiApiKey === 'function' ? getGeminiApiKey() : '';
    if (!apiKey) {
      return res.status(503).json({
        success: false,
        code: 'AI_NOT_CONFIGURED',
        error: 'خدمة الذكاء الاصطناعي غير مفعلة',
      });
    }

    const products = db
      .prepare(
        `SELECT name, shopStock, warehouseStock, minStock, metadata, buyPrice, sellPrice
         FROM products
         WHERE (status IS NULL OR (status != 'deleted' AND status != 'archived'))
           AND (metadata IS NULL OR COALESCE(json_extract(metadata, '$.isComposite'), 0) NOT IN (1, 'true'))`
      )
      .all();
    const lowStock = products
      .filter(p => {
        const total = (Number(p.shopStock) || 0) + (Number(p.warehouseStock) || 0);
        const threshold = p.minStock != null && p.minStock > 0 ? p.minStock : 10;
        return total <= threshold;
      })
      .slice(0, 10);
    const stats = getLiveTickerData();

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

    const aiRes = await runAiWithFallback({
      prompt,
      customApiKey: apiKey,
      preferredModel: typeof getGeminiModelName === 'function' ? getGeminiModelName() : undefined,
      signal: controller.signal,
      trackQuota: true,
      failureMessage: 'فشل مساعد الذكاء الاصطناعي.',
    });
    res.json({ success: true, answer: aiRes.text.trim(), usedModel: aiRes.usedModel });
  } catch (error) {
    if (error?.code === 'CLIENT_ABORTED' || res.writableEnded) return;
    if (error.status && error.status < 500) {
      return res.status(error.status).json({
        success: false,
        code: error.code,
        error: error.message || 'فشل مساعد الذكاء الاصطناعي.',
      });
    }
    if (error.status === 502 || error.status === 504) {
      return res.status(error.status).json({
        success: false,
        code: error.code,
        error: error.message || 'فشل مساعد الذكاء الاصطناعي.',
      });
    }
    return sendInternalError(res, error, 'Analytics Error', { includeSuccessFalse: true });
  } finally {
    res.off('close', abortIfClosed);
  }
});

router.get('/phone/ocr-drafts', requireRole('admin', 'manager'), (req, res) => {
  try {
    const status = typeof req.query?.status === 'string' ? req.query.status : 'pending';
    const drafts = listPendingOcrDrafts(db, status);
    return res.json({ success: true, drafts });
  } catch (err) {
    return sendInternalError(res, err, 'GET /phone/ocr-drafts', { includeSuccessFalse: true });
  }
});

router.post('/phone/ocr-drafts/:id/status', requireRole('admin', 'manager'), (req, res) => {
  try {
    const status = typeof req.body?.status === 'string' ? req.body.status.trim() : '';
    const result = updatePendingOcrDraftStatus(db, req.params.id, status);
    if (!result.ok) {
      return res.status(result.status).json({ success: false, error: result.error });
    }
    return res.json({ success: true, id: result.id, status: result.status });
  } catch (err) {
    return sendInternalError(res, err, 'POST /phone/ocr-drafts/:id/status', {
      includeSuccessFalse: true,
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
    sendInternalError(res, err, 'phoneRoutes /ghost-items');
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
    sendInternalError(res, err, 'phoneRoutes /ghost-items');
  }
});

module.exports = { router, setIo, isPosRemoteLocked };
