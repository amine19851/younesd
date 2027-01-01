const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { db } = require('../db');

const ocrService = require('../services/ocrService');
const aiAnalyticsService = require('../services/aiAnalyticsService');
const { requireRole } = require('../middleware/auth');
const { resolveScannedProductWithDb } = require('../utils/scaleBarcode');
const { sendInternalError } = require('../utils/sendInternalError');
const { appendFromActor } = require('../services/auditLog.service');
const { assertBarcodesUniqueAcrossProducts } = require('../services/barcodeUniquenessService');
const { normalizeSalePriceDinars, toCents } = require('../money');
const { uploadsDir } = require('../config/paths');
const { persistDataUrlAsWebp } = require('../services/imageService');
const AppError = require('../errors/AppError');
const { mobileDeviceAuthLimiter } = require('../middleware/mobileDeviceThrottle');
const {
  resolveDeviceFromRequest,
  touchDeviceLastSync,
  findExistingOcrDraftByIdempotencyKey,
  savePendingOcrDraft,
  listPendingOcrDrafts,
  updatePendingOcrDraftStatus,
} = require('../services/mobileDeviceService');

const MAX_GHOST_IMAGE_BASE64_BYTES = 1_572_864;

function hasTableColumn(dbInstance, tableName, columnName) {
  try {
    const cols = dbInstance.prepare(`PRAGMA table_info(${tableName})`).all();
    return cols.some(c => c.name === columnName);
  } catch {
    return false;
  }
}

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

    const maxPages = ocrService.MAX_OCR_PAGES || 5;
    const rawImages = Array.isArray(req.body?.images) ? req.body.images : [];
    const normalizedPages = [];
    if (rawImages.length > 0) {
      if (rawImages.length > maxPages) {
        return res.status(400).json({
          success: false,
          error: `الحد الأقصى لعدد الصفحات في العملية الواحدة هو ${maxPages} صفحات.`,
        });
      }
      for (const entry of rawImages) {
        if (typeof entry === 'string' && entry.trim()) {
          normalizedPages.push({ image: entry.trim(), mimeType });
        } else if (
          entry &&
          typeof entry === 'object' &&
          typeof entry.image === 'string' &&
          entry.image.trim()
        ) {
          const pageMime =
            typeof entry.mimeType === 'string' && entry.mimeType.trim()
              ? entry.mimeType.trim()
              : mimeType;
          normalizedPages.push({ image: entry.image.trim(), mimeType: pageMime });
        }
      }
    } else if (imageBase64) {
      normalizedPages.push({ image: imageBase64, mimeType });
    }

    if (!text && normalizedPages.length === 0) {
      return res.status(400).json({ success: false, error: 'No text or image provided' });
    }

    const deviceId = req.mobileDevice?.device_id || req.headers['x-device-id'] || null;
    const userId = req.user?.id ?? req.user?.uid ?? null;
    const rawExplicitIdemKey = req.headers['x-idempotency-key'] || req.body?.idempotencyKey;
    const explicitIdemKey =
      typeof rawExplicitIdemKey === 'string' && rawExplicitIdemKey.trim()
        ? rawExplicitIdemKey.trim().slice(0, 128)
        : '';
    const autoHash = crypto.createHash('sha256');
    autoHash.update(`${deviceId || ''}|${userId || ''}|${mimeType}|${text}`);
    for (const p of normalizedPages) {
      autoHash.update(`|${p.mimeType}|${p.image}`);
    }
    const resolvedIdemKey = explicitIdemKey || `auto:${autoHash.digest('hex')}`;

    const existingDraft = findExistingOcrDraftByIdempotencyKey(db, resolvedIdemKey, {
      maxAgeSec: explicitIdemKey ? null : 300,
    });
    if (existingDraft) {
      const existingAttachments = ocrService.getDocumentAttachments(
        'ocr_draft',
        String(existingDraft.id)
      );
      const emitPayload = {
        ...existingDraft.payload,
        draftId: existingDraft.id,
        attachments: existingAttachments,
      };
      return res.json({
        success: true,
        draftId: existingDraft.id,
        duplicate: true,
        attachments: existingAttachments,
        items: emitPayload,
      });
    }

    const enrichedDraft =
      normalizedPages.length > 0
        ? await ocrService.scanSupplierInvoice({
            ...(normalizedPages.length > 1 ? { images: normalizedPages } : {}),
            image: normalizedPages[0].image,
            mimeType: normalizedPages[0].mimeType,
            supplierId: req.body?.supplierId,
            signal: controller.signal,
          })
        : await ocrService.scanSupplierInvoiceText({
            text,
            signal: controller.signal,
          });
    if (!enrichedDraft?.success) {
      if (normalizedPages.length > 0 && enrichedDraft?.needsManualReview) {
        const manualPayload = {
          success: true,
          needsManualReview: true,
          rawText: enrichedDraft.rawText || '',
          error:
            enrichedDraft.error ||
            'تعذر الهيكلة الآلية للفاتورة؛ تم حفظ الصور للمراجعة والإدخال اليدوي على الحاسوب.',
          meta: { supplierName: '', invoiceNumber: '', subtotal: 0, totalTTC: 0 },
          products: [],
        };
        const manualDraftId = savePendingOcrDraft(db, {
          deviceId,
          userId,
          payload: manualPayload,
          idempotencyKey: resolvedIdemKey,
        });
        if (manualDraftId) {
          for (const page of normalizedPages) {
            try {
              ocrService.saveDocumentAttachment({
                entityType: 'ocr_draft',
                entityId: String(manualDraftId),
                imageBase64: page.image,
                mimeType: page.mimeType,
              });
            } catch (attErr) {
              if (process.env.NODE_ENV !== 'test') {
                console.warn(
                  'Non-fatal phone OCR manual-review attachment save failure:',
                  attErr?.message || attErr
                );
              }
            }
          }
        }
        const manualAttachments = manualDraftId
          ? ocrService.getDocumentAttachments('ocr_draft', String(manualDraftId))
          : [];
        const manualEmitPayload = manualDraftId
          ? { ...manualPayload, draftId: manualDraftId, attachments: manualAttachments }
          : { ...manualPayload, attachments: manualAttachments };
        io.emit('phone_scan_ocr_invoice', manualEmitPayload);
        return res.json({
          success: true,
          needsManualReview: true,
          draftId: manualDraftId,
          attachments: manualAttachments,
          items: manualEmitPayload,
        });
      }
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
      deviceId,
      userId,
      payload,
      idempotencyKey: resolvedIdemKey,
    });

    if (draftId && normalizedPages.length > 0) {
      for (const page of normalizedPages) {
        try {
          ocrService.saveDocumentAttachment({
            entityType: 'ocr_draft',
            entityId: String(draftId),
            imageBase64: page.image,
            mimeType: page.mimeType,
          });
        } catch (attErr) {
          if (process.env.NODE_ENV !== 'test') {
            console.warn('Non-fatal phone OCR attachment save failure:', attErr?.message || attErr);
          }
        }
      }
    }

    const attachments = draftId
      ? ocrService.getDocumentAttachments('ocr_draft', String(draftId))
      : [];
    const emitPayload = draftId
      ? { ...payload, draftId, attachments }
      : { ...payload, attachments };

    io.emit('phone_scan_ocr_invoice', emitPayload);
    res.json({ success: true, draftId, attachments, items: emitPayload });
  } catch (error) {
    if (error?.code === 'CLIENT_ABORTED' || res.writableEnded) return;
    if (error.status && error.status < 500) {
      return res
        .status(error.status)
        .json({ success: false, code: error.code, error: error.message });
    }
    if (error.status === 502 || error.status === 503 || error.status === 504) {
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
    const userRole =
      typeof req.user?.role === 'string' ? req.user.role : req.user?.role?.name || 'manager';
    const result = await aiAnalyticsService.answerPhoneAnalytics({
      db,
      query: req.body?.query,
      userRole,
      signal: controller.signal,
    });
    res.json(result);
  } catch (error) {
    if (error?.code === 'CLIENT_ABORTED' || res.writableEnded) return;
    if (error.status && (error.status < 500 || [502, 503, 504].includes(error.status))) {
      return res.status(error.status).json({
        success: false,
        code: error.code,
        error: error.message || 'فشل مساعد الذكاء الاصطناعي.',
      });
    }
    if (error.status === 502 || error.status === 503 || error.status === 504) {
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
    const drafts = listPendingOcrDrafts(db, status).map(d => ({
      ...d,
      attachments: ocrService.getDocumentAttachments('ocr_draft', String(d.id)),
    }));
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
    let attachmentsPromoted = 0;
    if (status === 'imported') {
      const targetEntityType =
        typeof req.body?.entityType === 'string' ? req.body.entityType.trim() : '';
      const targetEntityId =
        req.body?.entityId !== undefined && req.body?.entityId !== null
          ? String(req.body.entityId).trim()
          : '';
      if (targetEntityType && targetEntityId) {
        try {
          const promoted = ocrService.promoteOcrDraftAttachments(
            result.id,
            targetEntityType,
            targetEntityId
          );
          attachmentsPromoted = promoted.movedCount;
        } catch (attErr) {
          if (process.env.NODE_ENV !== 'test') {
            console.warn('Non-fatal OCR attachment promotion error:', attErr?.message || attErr);
          }
        }
      }
    } else if (status === 'dismissed') {
      try {
        ocrService.deleteEntityAttachments('ocr_draft', String(result.id));
      } catch (attErr) {
        if (process.env.NODE_ENV !== 'test') {
          console.warn('Non-fatal OCR attachment cleanup error:', attErr?.message || attErr);
        }
      }
    }
    return res.json({
      success: true,
      id: result.id,
      status: result.status,
      attachmentsPromoted,
    });
  } catch (err) {
    return sendInternalError(res, err, 'POST /phone/ocr-drafts/:id/status', {
      includeSuccessFalse: true,
    });
  }
});

function requireGhostItemPostAuth(req, res, next) {
  const hasBearer =
    typeof req.headers?.authorization === 'string' &&
    req.headers.authorization.startsWith('Bearer ');
  if (req.headers?.['x-device-id'] && (req.headers?.['x-device-token'] || hasBearer)) {
    const auth = resolveDeviceFromRequest(db, req);
    if (!auth.ok) {
      return res
        .status(auth.status)
        .json({ success: false, ...(auth.code ? { code: auth.code } : {}), error: auth.error });
    }
    req.mobileDevice = auth.device;
    touchDeviceLastSync(db, auth.device.device_id, undefined, req.ip || null);
    return next();
  }
  return requireRole('admin', 'manager', 'cashier')(req, res, next);
}

router.post('/ghost-items', mobileDeviceAuthLimiter, requireGhostItemPostAuth, (req, res) => {
  try {
    const {
      barcode,
      imageBase64,
      createdAt,
      sessionId,
      suggestedName,
      suggestedPriceCents,
      countedQuantity,
      notes,
    } = req.body || {};
    const cleanBarcode = String(barcode || '').trim();
    if (!cleanBarcode) {
      return res.status(400).json({ error: 'barcode is required' });
    }
    const cleanImageBase64 =
      typeof imageBase64 === 'string' && imageBase64.trim() ? imageBase64.trim() : null;
    if (
      cleanImageBase64 &&
      Buffer.byteLength(cleanImageBase64, 'utf8') > MAX_GHOST_IMAGE_BASE64_BYTES
    ) {
      return res.status(413).json({
        error: 'Image exceeds maximum allowed size (1.5MB)',
        code: 'GHOST_IMAGE_TOO_LARGE',
      });
    }
    const rawEventId =
      req.headers['x-idempotency-key'] || req.body?.event_id || req.body?.eventId || '';
    const cleanEventId =
      typeof rawEventId === 'string' && rawEventId.trim() ? rawEventId.trim().slice(0, 128) : null;
    const hasEventIdCol = hasTableColumn(db, 'ghost_items', 'event_id');
    if (cleanEventId && hasEventIdCol) {
      const existing = db
        .prepare('SELECT id, barcode, status FROM ghost_items WHERE event_id = ? LIMIT 1')
        .get(cleanEventId);
      if (existing) {
        return res.json({
          id: existing.id,
          barcode: existing.barcode,
          status: existing.status,
          duplicate: true,
        });
      }
    }
    const devId = req.mobileDevice?.device_id || req.body?.device_id || null;
    const cleanPriceCents =
      typeof suggestedPriceCents === 'number' &&
      Number.isFinite(suggestedPriceCents) &&
      suggestedPriceCents >= 0
        ? Math.round(suggestedPriceCents)
        : null;
    const cleanQty =
      typeof countedQuantity === 'number' &&
      Number.isFinite(countedQuantity) &&
      countedQuantity >= 0
        ? Number(countedQuantity.toFixed(3))
        : null;
    const info = hasEventIdCol
      ? db
          .prepare(
            `INSERT OR IGNORE INTO ghost_items (
               barcode, imageBase64, device_id, session_id, notes, suggested_name, suggested_price_cents, counted_quantity, createdAt, event_id
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            cleanBarcode,
            cleanImageBase64,
            devId,
            typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : null,
            typeof notes === 'string' && notes.trim() ? notes.trim().slice(0, 500) : null,
            typeof suggestedName === 'string' && suggestedName.trim()
              ? suggestedName.trim().slice(0, 160)
              : null,
            cleanPriceCents,
            cleanQty,
            createdAt || new Date().toISOString(),
            cleanEventId
          )
      : db
          .prepare(
            `INSERT INTO ghost_items (
               barcode, imageBase64, device_id, session_id, notes, suggested_name, suggested_price_cents, counted_quantity, createdAt
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            cleanBarcode,
            cleanImageBase64,
            devId,
            typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : null,
            typeof notes === 'string' && notes.trim() ? notes.trim().slice(0, 500) : null,
            typeof suggestedName === 'string' && suggestedName.trim()
              ? suggestedName.trim().slice(0, 160)
              : null,
            cleanPriceCents,
            cleanQty,
            createdAt || new Date().toISOString()
          );
    if (hasEventIdCol && cleanEventId && info.changes === 0) {
      const existing = db
        .prepare('SELECT id, barcode, status FROM ghost_items WHERE event_id = ? LIMIT 1')
        .get(cleanEventId);
      if (existing) {
        return res.json({
          id: existing.id,
          barcode: existing.barcode,
          status: existing.status,
          duplicate: true,
        });
      }
    }
    try {
      io.emit('mobile_counts_updated', {
        action: 'ghost_created',
        id: info.lastInsertRowid,
        barcode: cleanBarcode,
        deviceId: devId,
      });
    } catch {
      // non-fatal if socket not running
    }
    res.json({ id: info.lastInsertRowid, barcode: cleanBarcode, status: 'pending' });
  } catch (err) {
    sendInternalError(res, err, 'phoneRoutes /ghost-items');
  }
});

router.get('/ghost-items', requireRole('admin', 'manager'), (req, res) => {
  try {
    const requestedStatus =
      typeof req.query?.status === 'string' &&
      ['pending', 'resolved', 'dismissed'].includes(req.query.status)
        ? req.query.status
        : 'pending';
    const rows = db
      .prepare(
        `SELECT g.id, g.barcode, g.imageBase64, g.device_id, d.device_name,
                g.session_id, g.notes, g.suggested_name, g.suggested_price_cents,
                g.counted_quantity, g.resolved_product_id, g.resolved_at, g.resolved_by,
                g.status, g.createdAt
         FROM ghost_items g
         LEFT JOIN mobile_devices d ON d.device_id = g.device_id
         WHERE g.status = ?
         ORDER BY g.createdAt DESC, g.id DESC
         LIMIT 100`
      )
      .all(requestedStatus);
    res.json(rows);
  } catch (err) {
    sendInternalError(res, err, 'phoneRoutes /ghost-items');
  }
});

router.post('/ghost-items/:id/resolve', requireRole('admin', 'manager'), async (req, res) => {
  try {
    const ghostId = Number(req.params.id);
    if (!Number.isInteger(ghostId) || ghostId <= 0) {
      return res.status(400).json({ error: 'Invalid ghost item id' });
    }
    const { action, targetProductId, name, sellPriceCents, buyPriceCents, category } =
      req.body || {};
    if (!['link', 'create', 'dismiss'].includes(action)) {
      return res.status(400).json({ error: 'action must be link, create, or dismiss' });
    }
    const actor = req.user?.username || req.user?.fullName || 'admin';
    const nowSec = Math.floor(Date.now() / 1000);

    // Pre-persist ghost image outside synchronous better-sqlite3 transaction (persistDataUrlAsWebp is async)
    let persistedImageUrl = null;
    if (action === 'create') {
      const preGhost = db
        .prepare('SELECT imageBase64, status FROM ghost_items WHERE id = ?')
        .get(ghostId);
      if (
        preGhost &&
        preGhost.status === 'pending' &&
        typeof preGhost.imageBase64 === 'string' &&
        preGhost.imageBase64.trim()
      ) {
        try {
          const rawImg = preGhost.imageBase64.trim();
          const dataUrl = rawImg.startsWith('data:') ? rawImg : `data:image/jpeg;base64,${rawImg}`;
          const savedUrl = await persistDataUrlAsWebp(dataUrl, uploadsDir, 'ghost');
          if (typeof savedUrl === 'string' && savedUrl.trim()) {
            persistedImageUrl = savedUrl.trim();
          }
        } catch {
          // non-fatal if image cannot be decoded
        }
      }
    }

    const outcome = db.transaction(() => {
      const ghost = db.prepare('SELECT * FROM ghost_items WHERE id = ?').get(ghostId);
      if (!ghost) return { ok: false, status: 404, error: 'Ghost item not found' };
      if (ghost.status !== 'pending') {
        return { ok: false, status: 409, error: `Ghost item is already ${ghost.status}` };
      }

      if (action === 'dismiss') {
        db.prepare(
          "UPDATE ghost_items SET status = 'dismissed', resolved_at = ?, resolved_by = ? WHERE id = ?"
        ).run(nowSec, actor, ghostId);
        appendFromActor(db, {
          actor,
          action: 'GHOST_ITEM_DISMISSED',
          entityType: 'ghost_item',
          entityId: ghostId,
          ip: req.ip || null,
          details: { barcode: ghost.barcode },
        });
        return { ok: true, resolved: true, action: 'dismiss' };
      }

      if (action === 'link') {
        const prodId = Number(targetProductId);
        if (!Number.isInteger(prodId) || prodId <= 0) {
          return { ok: false, status: 400, error: 'Valid targetProductId is required for link' };
        }
        const product = db
          .prepare(
            "SELECT id, name, barcode, wholesaleBarcode, metadata FROM products WHERE id = ? AND (status IS NULL OR status != 'deleted')"
          )
          .get(prodId);
        if (!product) return { ok: false, status: 404, error: 'Target product not found' };

        if (ghost.barcode) {
          assertBarcodesUniqueAcrossProducts(db, {
            excludeProductId: prodId,
            barcodes: [{ barcode: ghost.barcode, field: 'additionalBarcodes' }],
          });
        }

        const meta = safeParseJson(product.metadata, {});
        const existingAdditional = Array.isArray(meta.additionalBarcodes)
          ? meta.additionalBarcodes.filter(b => typeof b === 'string' && b.trim())
          : [];
        if (
          ghost.barcode &&
          ghost.barcode !== product.barcode &&
          ghost.barcode !== product.wholesaleBarcode &&
          !existingAdditional.includes(ghost.barcode)
        ) {
          existingAdditional.push(ghost.barcode);
        }
        meta.additionalBarcodes = existingAdditional;
        db.prepare(
          "UPDATE products SET metadata = ?, updated_at = datetime('now') WHERE id = ?"
        ).run(JSON.stringify(meta), prodId);
        db.prepare(
          "UPDATE ghost_items SET status = 'resolved', resolved_product_id = ?, resolved_at = ?, resolved_by = ? WHERE id = ?"
        ).run(prodId, nowSec, actor, ghostId);

        appendFromActor(db, {
          actor,
          action: 'GHOST_ITEM_LINKED',
          entityType: 'ghost_item',
          entityId: ghostId,
          ip: req.ip || null,
          details: { barcode: ghost.barcode, targetProductId: prodId },
        });
        const updatedProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(prodId);
        return {
          ok: true,
          resolved: true,
          action: 'link',
          productId: prodId,
          product: updatedProduct,
        };
      }

      // action === 'create'
      const cleanName = String(name || ghost.suggested_name || '').trim();
      if (!cleanName) {
        return { ok: false, status: 400, error: 'Product name is required to create product' };
      }
      const rawSellCents =
        sellPriceCents !== undefined && sellPriceCents !== null
          ? Math.round(Number(sellPriceCents))
          : Math.round(Number(ghost.suggested_price_cents || 0));
      const cleanBuyCents =
        buyPriceCents !== undefined && buyPriceCents !== null
          ? Math.round(Number(buyPriceCents))
          : 0;
      if (
        !Number.isFinite(rawSellCents) ||
        rawSellCents < 0 ||
        !Number.isFinite(cleanBuyCents) ||
        cleanBuyCents < 0
      ) {
        return { ok: false, status: 400, error: 'Prices must be non-negative integer cents' };
      }
      if (ghost.barcode) {
        assertBarcodesUniqueAcrossProducts(db, {
          barcodes: [{ barcode: ghost.barcode, field: 'barcode' }],
        });
      }

      const sellWhole = rawSellCents > 0 ? normalizeSalePriceDinars(rawSellCents / 100) : 0;
      const cleanSellCents = toCents(sellWhole);
      const buyWhole = cleanBuyCents / 100;

      const imageCol = hasTableColumn(db, 'products', 'imageUrl')
        ? 'imageUrl'
        : hasTableColumn(db, 'products', 'image')
          ? 'image'
          : null;
      const insertProd = imageCol
        ? db
            .prepare(
              `INSERT INTO products (
                 name, barcode, category, buyPrice, sellPrice, buyPriceCents, sellPriceCents,
                 shopStock, warehouseStock, status, ${imageCol}, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 'out', ?, datetime('now'))`
            )
            .run(
              cleanName,
              ghost.barcode || null,
              typeof category === 'string' && category.trim() ? category.trim() : 'أخرى',
              buyWhole,
              sellWhole,
              cleanBuyCents,
              cleanSellCents,
              persistedImageUrl
            )
        : db
            .prepare(
              `INSERT INTO products (
                 name, barcode, category, buyPrice, sellPrice, buyPriceCents, sellPriceCents,
                 shopStock, warehouseStock, status, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 'out', datetime('now'))`
            )
            .run(
              cleanName,
              ghost.barcode || null,
              typeof category === 'string' && category.trim() ? category.trim() : 'أخرى',
              buyWhole,
              sellWhole,
              cleanBuyCents,
              cleanSellCents
            );
      const newProductId = Number(insertProd.lastInsertRowid);
      db.prepare(
        "UPDATE ghost_items SET status = 'resolved', resolved_product_id = ?, resolved_at = ?, resolved_by = ? WHERE id = ?"
      ).run(newProductId, nowSec, actor, ghostId);

      appendFromActor(db, {
        actor,
        action: 'GHOST_ITEM_CREATED_PRODUCT',
        entityType: 'ghost_item',
        entityId: ghostId,
        ip: req.ip || null,
        details: {
          barcode: ghost.barcode,
          productId: newProductId,
          sellPriceCents: cleanSellCents,
        },
      });
      const createdProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(newProductId);
      return {
        ok: true,
        resolved: true,
        action: 'create',
        productId: newProductId,
        product: createdProduct,
      };
    })();

    if (!outcome.ok) {
      return res.status(outcome.status).json({ error: outcome.error });
    }
    try {
      if (outcome.product) {
        io.emit('products_delta', [outcome.product]);
      }
      io.emit('mobile_counts_updated', {
        action: 'ghost_resolved',
        id: ghostId,
        productId: outcome.productId ?? null,
      });
    } catch {
      // non-fatal
    }
    return res.json({ success: true, ...outcome });
  } catch (err) {
    if (err instanceof AppError) {
      return res.status(err.statusCode).json({
        success: false,
        error: err.message,
        ...(err.code ? { code: err.code } : {}),
        ...(err.field ? { field: err.field } : {}),
      });
    }
    return sendInternalError(res, err, 'POST /ghost-items/:id/resolve');
  }
});

module.exports = { router, setIo, isPosRemoteLocked };
