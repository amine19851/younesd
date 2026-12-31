const express = require('express');
const router = express.Router();
const { db } = require('../db');
const { requireRole } = require('../middleware/auth');
const { lockDateGuard } = require('../middleware/lockDateGuard');
const { hasTable } = require('../services/inventoryAdjustmentLedger');
const { sendInternalError } = require('../utils/sendInternalError');
const { getOrCreateDbEpoch } = require('../services/goLiveResetService');
const AppError = require('../errors/AppError');
const { extractIdempotencyKey } = require('../idempotency');
const { formatAlgiersDateKey } = require('../utils/time');
const {
  emitDocumentsDelta,
  emitLedgerDelta,
  emitSuppliersDelta,
} = require('../services/realtimeDelta');
const purchaseService = require('../services/purchaseService');
const {
  handleGetPendingCounts,
  handleBulkApproveCounts,
  handleBulkRejectCounts,
  handleApproveCount,
  handleSyncEventAction,
  handleRejectCount,
  handleGetMySubmissions,
  handleLiveScan,
  handleMobileProductPhotoUpload,
} = require('../services/mobileSyncRouteService');
const {
  listPendingReceipts,
  approvePendingReceipt,
  rejectPendingReceipt,
  listPendingTransfers,
  approvePendingTransfer,
  rejectPendingTransfer,
  listPendingProductEdits,
  approvePendingProductEdit,
  rejectPendingProductEdit,
  listPendingWriteoffs,
  approvePendingWriteoff,
  rejectPendingWriteoff,
} = require('../services/mobileWarehouseApprovalService');

function flushPendingSyncEvents() {
  if (!hasTable(db, 'sync_events')) return;
  const {
    fetchAndLockPendingEvents,
    processSyncEvent,
  } = require('../services/mobileSyncProcessorService');
  for (let batchIdx = 0; batchIdx < 25; batchIdx++) {
    const pendingEvents = fetchAndLockPendingEvents(200);
    if (pendingEvents.length === 0) break;
    for (const ev of pendingEvents) {
      processSyncEvent(ev);
    }
  }
}

function resolveMobileReadOrUserAuth(req, res) {
  const hasTokenHeader = Boolean(req.headers['x-device-token']);
  const hasDeviceHints = Boolean(
    req.query?.device_id || req.headers['x-device-id'] || hasTokenHeader
  );
  if (hasTokenHeader || (!req.user && hasDeviceHints)) {
    const auth = resolveDeviceFromRequest(db, req);
    if (!auth.ok) {
      res.status(auth.status).json({
        success: false,
        code: auth.code,
        error: auth.error,
      });
      return null;
    }
    touchDeviceLastSync(db, auth.device.device_id, undefined, req.ip || null);
    return { mode: 'device', device: auth.device };
  }
  if (!req.user) {
    res.status(401).json({ success: false, error: 'Authentication required' });
    return null;
  }
  const roleName = typeof req.user.role === 'string' ? req.user.role : req.user.role?.name || '';
  if (!['admin', 'manager', 'cashier'].includes(roleName)) {
    res.status(403).json({ success: false, error: 'Insufficient permission' });
    return null;
  }
  return { mode: 'user', roleName };
}

function handleWarehouseApprovalError(res, error, context) {
  if (error instanceof AppError) {
    return res.status(error.statusCode).json({
      success: false,
      error: error.message,
      ...(error.code ? { code: error.code } : {}),
      ...(error.field ? { field: error.field } : {}),
      ...(error.details ? { details: error.details } : {}),
    });
  }
  if (error && (error.statusCode === 400 || error.statusCode === 404 || error.statusCode === 409)) {
    return res.status(error.statusCode).json({
      success: false,
      error: error.message,
      ...(error.code ? { code: error.code } : {}),
      ...(error.details ? { details: error.details } : {}),
    });
  }
  return sendInternalError(res, error, context, { includeSuccessFalse: true });
}

const {
  mobileDeviceAuthLimiter,
  mobilePairExchangeLimiter,
} = require('../middleware/mobileDeviceThrottle');
const {
  resolveDeviceFromRequest,
  touchDeviceLastSync,
  registerMobileDevice,
  createPairingCode,
  exchangePairingCode,
  listMobileDevices,
  updateMobileDevice,
  revokeMobileDevice,
  validatePushEvent,
  getMobileClientConfig,
  getServerFingerprint,
} = require('../services/mobileDeviceService');

const MAX_PUSH_EVENTS_PER_BATCH = 500;

function requireMobileDeviceAuth(req, res, next) {
  const auth = resolveDeviceFromRequest(db, req);
  if (!auth.ok) {
    return res.status(auth.status).json({
      success: false,
      code: auth.code,
      error: auth.error,
    });
  }
  req.mobileDevice = auth.device;
  touchDeviceLastSync(db, auth.device.device_id, undefined, req.ip || null);
  return next();
}

/**
 * Mobile V2 Sync API (Hub-and-Spoke Event Sourcing)
 */

router.get(['/health', '/sync/health'], (req, res) => {
  res.json({
    success: true,
    message: 'SuperPOS Mobile API is running',
    version: 1,
    serverFingerprint: getServerFingerprint(),
  });
});

router.get('/verify', mobileDeviceAuthLimiter, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const auth = resolveDeviceFromRequest(db, req);
    if (!auth.ok) {
      return res.status(auth.status).json({
        success: false,
        verified: false,
        code: auth.code,
        error: auth.error,
      });
    }
    touchDeviceLastSync(db, auth.device.device_id, undefined, req.ip || null);
    return res.json({
      success: true,
      verified: true,
      serverFingerprint: getServerFingerprint(),
      dbEpoch: getOrCreateDbEpoch(db),
      device: auth.device,
    });
  } catch (error) {
    return sendInternalError(res, error, 'GET /mobile/verify', { includeSuccessFalse: true });
  }
});

router.get('/config', mobileDeviceAuthLimiter, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const auth = resolveDeviceFromRequest(db, req);
    if (!auth.ok && !req.user) {
      return res.status(auth.status).json({
        success: false,
        code: auth.code,
        error: auth.error,
      });
    }
    if (req.user && !auth.ok) {
      const roleName =
        typeof req.user.role === 'string' ? req.user.role : req.user.role?.name || '';
      if (!['admin', 'manager', 'cashier'].includes(roleName)) {
        return res.status(403).json({ success: false, error: 'Insufficient permission' });
      }
    }
    return res.json({
      success: true,
      dbEpoch: getOrCreateDbEpoch(db),
      config: getMobileClientConfig(db),
    });
  } catch (error) {
    return sendInternalError(res, error, 'GET /mobile/config', { includeSuccessFalse: true });
  }
});

router.get('/devices', requireRole('admin', 'manager'), (req, res) => {
  try {
    const devices = listMobileDevices(db);
    return res.json({ success: true, devices });
  } catch (error) {
    return sendInternalError(res, error, 'GET /mobile/devices', { includeSuccessFalse: true });
  }
});

router.patch('/devices/:deviceId', requireRole('admin'), (req, res) => {
  try {
    const result = updateMobileDevice(db, req.params.deviceId, req.body || {}, {
      actor: req.user?.username || 'admin',
      ipAddress: req.ip || null,
    });
    if (!result.ok) {
      return res.status(result.status).json({
        success: false,
        ...(result.code ? { code: result.code } : {}),
        error: result.error,
      });
    }
    return res.json({ success: true, device: result.device });
  } catch (error) {
    return sendInternalError(res, error, 'PATCH /mobile/devices/:deviceId', {
      includeSuccessFalse: true,
    });
  }
});

router.delete('/devices/:deviceId', requireRole('admin'), (req, res) => {
  try {
    const result = revokeMobileDevice(db, req.params.deviceId, {
      actor: req.user?.username || 'admin',
      ipAddress: req.ip || null,
    });
    if (!result.ok) {
      return res.status(result.status).json({ success: false, error: result.error });
    }
    return res.json({ success: true, revoked: true, device_id: result.device_id });
  } catch (error) {
    return sendInternalError(res, error, 'DELETE /mobile/devices/:deviceId', {
      includeSuccessFalse: true,
    });
  }
});

router.post('/pair/code', requireRole('admin'), (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const { device_id, device_name, ttlSeconds } = req.body || {};
    const result = createPairingCode(db, {
      deviceId: device_id,
      deviceName: device_name,
      actor: req.user?.username || 'admin',
      ipAddress: req.ip || null,
      ttlSeconds,
    });
    if (!result.ok) {
      return res.status(result.status).json({
        success: false,
        ...(result.code ? { code: result.code } : {}),
        error: result.error,
      });
    }
    try {
      require('./ioShim').io.emit('mobile_device_paired', {
        device_id: result.device_id,
        device_name: result.device_name,
        pairedAt: Math.floor(Date.now() / 1000),
      });
    } catch {
      // non-fatal if socket not running
    }
    return res.json({
      success: true,
      serverFingerprint: getServerFingerprint(),
      ...result,
    });
  } catch (error) {
    return sendInternalError(res, error, 'POST /mobile/pair/code', { includeSuccessFalse: true });
  }
});

router.post('/pair/exchange', mobilePairExchangeLimiter, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const { code, device_id, deviceId, device_name, deviceName } = req.body || {};
    const result = exchangePairingCode(db, {
      code,
      deviceId: device_id || deviceId,
      deviceName: device_name || deviceName,
      ipAddress: req.ip || null,
    });
    if (!result.ok) {
      return res.status(result.status).json({
        success: false,
        ...(result.code ? { code: result.code } : {}),
        error: result.error,
      });
    }
    try {
      require('./ioShim').io.emit('mobile_device_paired', {
        device_id: result.device_id,
        device_name: result.device_name,
        pairedAt: Math.floor(Date.now() / 1000),
      });
    } catch {
      // non-fatal if socket not running
    }
    return res.json({
      success: true,
      serverFingerprint: getServerFingerprint(),
      dbEpoch: getOrCreateDbEpoch(db),
      ...result,
    });
  } catch (error) {
    return sendInternalError(res, error, 'POST /mobile/pair/exchange', {
      includeSuccessFalse: true,
    });
  }
});

router.post('/register', requireRole('admin'), (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const { device_id, device_name } = req.body || {};
    const result = registerMobileDevice(db, {
      deviceId: device_id,
      deviceName: device_name,
      actor: req.user?.username || 'admin',
      ipAddress: req.ip || null,
    });
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    return res.json({
      success: true,
      message: 'Device registered successfully',
      device_id: result.device_id,
      token: result.token,
    });
  } catch (error) {
    sendInternalError(res, error, 'POST /mobile/register');
  }
});

router.post(
  ['/push', '/sync/push'],
  mobileDeviceAuthLimiter,
  requireMobileDeviceAuth,
  (req, res) => {
    try {
      const device_id = req.mobileDevice.device_id;
      const events = req.body?.events;
      if (!Array.isArray(events)) {
        return res.status(400).json({ error: 'Invalid payload format' });
      }

      if (events.length > MAX_PUSH_EVENTS_PER_BATCH) {
        return res.status(400).json({
          error: `Batch size exceeds limit of ${MAX_PUSH_EVENTS_PER_BATCH} events`,
          code: 'BATCH_LIMIT_EXCEEDED',
          maxBatchSize: MAX_PUSH_EVENTS_PER_BATCH,
        });
      }
      const nowSec = Math.floor(Date.now() / 1000);
      for (let i = 0; i < events.length; i++) {
        const check = validatePushEvent(events[i], nowSec);
        if (!check.ok) {
          return res.status(400).json({
            error: check.error,
            code: 'INVALID_EVENT_PAYLOAD',
            index: i,
          });
        }
      }

      let insertedCount = 0;
      const insertEvent = db.prepare(`
      INSERT OR IGNORE INTO sync_events 
      (event_id, device_id, entity_type, entity_id, action, payload, created_at, sync_status)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')
    `);

      const transaction = db.transaction(eventsList => {
        for (const ev of eventsList) {
          const eventId = String(ev.event_id ?? ev.id).trim();
          const createdAt = ev.created_at || Math.floor(Date.now() / 1000);
          const info = insertEvent.run(
            eventId,
            device_id,
            ev.entity_type.trim(),
            String(ev.entity_id).trim(),
            String(ev.action).trim().toUpperCase(),
            JSON.stringify(ev.payload || {}),
            createdAt
          );
          if (info.changes > 0) insertedCount++;
        }
        touchDeviceLastSync(db, device_id, Math.floor(Date.now() / 1000), req.ip || null);
      });

      transaction(events);
      if (insertedCount > 0) {
        // Immediately process newly ingested warehouse-domain events (receiving/transfer/product_edit)
        // so Desktop PurchaseOrders & MobileAuditReview receive live socket updates right away (< 50ms),
        // while leaving inventory_count/audit_session pending for the normal count-queue contract.
        const hasWarehouseEvents = events.some(
          ev =>
            ev &&
            (ev.entity_type === 'receiving' ||
              ev.entity_type === 'transfer' ||
              ev.entity_type === 'product_edit' ||
              ev.entity_type === 'damage_writeoff')
        );
        if (hasWarehouseEvents) {
          try {
            const { processSyncEvent } = require('../services/mobileSyncProcessorService');
            const immediateBatch = db
              .prepare(
                `UPDATE sync_events
                 SET sync_status = 'processing', processed_at = CAST(strftime('%s', 'now') AS INTEGER)
                 WHERE event_id IN (
                   SELECT event_id FROM sync_events
                   WHERE sync_status = 'pending'
                     AND device_id = ?
                     AND entity_type IN ('receiving', 'transfer', 'product_edit', 'damage_writeoff')
                   ORDER BY created_at ASC
                   LIMIT ?
                 )
                 RETURNING *`
              )
              .all(device_id, Math.min(insertedCount + 10, MAX_PUSH_EVENTS_PER_BATCH));
            for (const ev of immediateBatch) {
              processSyncEvent(ev);
            }
          } catch {
            // non-fatal: background processor will retry pending rows
          }
        }
        try {
          require('./ioShim').io.emit('mobile_counts_updated', {
            action: 'pushed',
            deviceId: device_id,
            inserted: insertedCount,
          });
        } catch {
          // non-fatal if socket not running
        }
      }
      res.json({
        success: true,
        received: events.length,
        inserted: insertedCount,
        dbEpoch: getOrCreateDbEpoch(db),
      });
    } catch (error) {
      sendInternalError(res, error, 'POST /mobile/push');
    }
  }
);

// GET /api/mobile/counts/pending — get all pending mobile counts, sessions & failed sync events
router.get('/counts/pending', requireRole('admin', 'manager'), handleGetPendingCounts);

// POST /api/mobile/counts/bulk-approve — approve multiple pending counts in one atomic transaction
router.post(
  '/counts/bulk-approve',
  requireRole('admin', 'manager'),
  lockDateGuard,
  handleBulkApproveCounts
);

// POST /api/mobile/counts/bulk-reject — reject multiple pending counts in one atomic transaction
router.post('/counts/bulk-reject', requireRole('admin', 'manager'), handleBulkRejectCounts);

// POST /api/mobile/counts/:id/approve — approve pending count (shop or warehouse) and apply inventory adjustment
router.post(
  '/counts/:id/approve',
  requireRole('admin', 'manager'),
  lockDateGuard,
  handleApproveCount
);

router.post('/sync-events/:eventId/retry', requireRole('admin', 'manager'), (req, res) =>
  handleSyncEventAction(req, res, 'retry')
);

router.post('/sync-events/:eventId/dismiss', requireRole('admin', 'manager'), (req, res) =>
  handleSyncEventAction(req, res, 'dismiss')
);

// POST /api/mobile/counts/:id/reject — reject count without updating inventory
router.post('/counts/:id/reject', requireRole('admin', 'manager'), handleRejectCount);

// ============================================================
// M2 Warehouse, PO Receiving, Transfers & Product Edit Routes
// ============================================================

const CLOSED_PO_STATUSES = [
  'مستلم',
  'received',
  'ملغي',
  'cancelled',
  'canceled',
  'closed',
  'archived',
];

function stripControlChars(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  let out = '';
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || code === 0x200b || code === 0xfeff) {
      continue;
    }
    out += str[i];
  }
  return out.trim();
}

router.get('/purchase-orders', mobileDeviceAuthLimiter, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const authCtx = resolveMobileReadOrUserAuth(req, res);
    if (!authCtx) return;

    const openPos = purchaseService.listPurchaseOrders({
      limit: 200,
      excludeStatuses: CLOSED_PO_STATUSES,
    });
    const closedStatuses = new Set(CLOSED_PO_STATUSES);
    const hideCosts = authCtx.mode === 'device';

    const purchaseOrders = openPos
      .filter(po => {
        const st = String(po.status || '')
          .trim()
          .toLowerCase();
        return !closedStatuses.has(st) && !closedStatuses.has(String(po.status || '').trim());
      })
      .map(po => {
        const items = Array.isArray(po.items)
          ? po.items.map(it => {
              const sanitizedItem = { ...it };
              if (hideCosts) {
                delete sanitizedItem.unitPrice;
                delete sanitizedItem.unitCost;
                delete sanitizedItem.buyPrice;
                delete sanitizedItem.unitCostCents;
                delete sanitizedItem.unitPriceCents;
              }
              return sanitizedItem;
            })
          : [];
        const basePo = {
          id: po.id,
          orderNumber: po.orderNumber,
          supplierId: po.supplierId,
          supplierName: po.supplierName,
          date: po.date,
          expectedDelivery: po.expectedDelivery || null,
          status: po.status,
          items,
          notesText: po.notesText || '',
        };
        if (!hideCosts) {
          basePo.totalAmount = po.totalAmount;
          basePo.totalAmountCents = po.totalAmountCents;
        }
        return basePo;
      });

    return res.json({ success: true, purchaseOrders });
  } catch (error) {
    return handleWarehouseApprovalError(res, error, 'GET /mobile/purchase-orders');
  }
});

router.get('/batches/expiring', mobileDeviceAuthLimiter, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const authCtx = resolveMobileReadOrUserAuth(req, res);
    if (!authCtx) return;

    const rawDays = req.query.days;
    const parsedDays =
      rawDays !== undefined && rawDays !== null && String(rawDays).trim() !== ''
        ? parseInt(String(rawDays), 10)
        : 30;
    const days = Number.isFinite(parsedDays) ? Math.max(0, Math.min(365, parsedDays)) : 30;
    const rawLocation = String(req.query.location || 'all')
      .trim()
      .toLowerCase();
    const locationFilter =
      rawLocation === 'shop' || rawLocation === 'warehouse' ? rawLocation : 'all';

    const todayAlgiers = formatAlgiersDateKey();
    const cutoffDateObj = new Date(`${todayAlgiers}T12:00:00Z`);
    cutoffDateObj.setUTCDate(cutoffDateObj.getUTCDate() + days);
    const cutoff = cutoffDateObj.toISOString().slice(0, 10);

    const rawLimit = Number(req.query.limit);
    const batchLimit =
      Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 1000) : 500;

    const locationClause = locationFilter === 'all' ? '' : "AND COALESCE(pb.location, 'shop') = ?";
    const params =
      locationFilter === 'all' ? [cutoff, batchLimit] : [cutoff, locationFilter, batchLimit];

    const batches = hasTable(db, 'product_batches')
      ? db
          .prepare(
            `SELECT pb.id, pb.productId, pb.batchNumber, pb.expiryDate, pb.quantityCents,
                    COALESCE(pb.location, 'shop') AS location,
                    p.name AS productName, p.barcode, COALESCE(p.unitType, 'piece') AS unitType,
                    COALESCE(p.sellPriceCents, 0) AS sellPriceCents
             FROM product_batches pb
             JOIN products p ON p.id = pb.productId
             WHERE pb.expiryDate <= ?
               AND pb.expiryDate GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
               AND pb.quantityCents > 0
               ${locationClause}
               AND (p.status IS NULL OR (p.status != 'deleted' AND p.status != 'archived'))
               AND (p.metadata IS NULL OR COALESCE(json_extract(p.metadata, '$.isComposite'), 0) NOT IN (1, 'true'))
             ORDER BY pb.expiryDate ASC
             LIMIT ?`
          )
          .all(...params)
      : [];

    return res.json({
      success: true,
      batches,
      cutoffDate: cutoff,
      daysAhead: days,
      location: locationFilter,
    });
  } catch (error) {
    return handleWarehouseApprovalError(res, error, 'GET /mobile/batches/expiring');
  }
});

router.get('/receipts/pending', requireRole('admin', 'manager'), (req, res) => {
  try {
    flushPendingSyncEvents();
    const receipts = listPendingReceipts(db);
    return res.json({ success: true, receipts });
  } catch (error) {
    return handleWarehouseApprovalError(res, error, 'GET /mobile/receipts/pending');
  }
});

router.post('/receipts/:id/approve', requireRole('admin', 'manager'), lockDateGuard, (req, res) => {
  try {
    flushPendingSyncEvents();
    const idempotencyKey = extractIdempotencyKey(req);
    const result = approvePendingReceipt({
      db,
      receiptId: req.params.id,
      body: req.body || {},
      idempotencyKey,
      actor: req.user,
      ip: req.ip || null,
    });

    if (!result.duplicate) {
      const ioModule = require('./ioShim');
      if (Array.isArray(result.changedProductIds) && result.changedProductIds.length > 0) {
        const ph = result.changedProductIds.map(() => '?').join(', ');
        const updatedProducts = db
          .prepare(`SELECT * FROM products WHERE id IN (${ph})`)
          .all(...result.changedProductIds);
        if (updatedProducts.length > 0) ioModule.io.emit('products_delta', updatedProducts);
      }
      if (result.document?.id) {
        emitDocumentsDelta(ioModule.io, db, [result.document.id]);
        emitLedgerDelta(ioModule.io, db, result.document.id);
      }
      if (result.supplierId) {
        const updatedSup = db
          .prepare('SELECT * FROM suppliers WHERE id = ?')
          .get(result.supplierId);
        if (updatedSup) emitSuppliersDelta(ioModule.io, [updatedSup]);
      }
      if (result.purchaseOrder) {
        ioModule.io.emit('purchase_orders_updated', { purchaseOrder: result.purchaseOrder });
      }
      if (result.supplierInvoice) {
        ioModule.io.emit('supplier_invoices_updated', { invoice: result.supplierInvoice });
      }
      ioModule.io.emit('stock_ledger_updated', true);
      ioModule.io.emit('batches_updated', true);
      ioModule.io.emit('mobile_po_receipts_updated', {
        action: 'approved',
        id: req.params.id,
      });
    }

    return res.json(result);
  } catch (error) {
    return handleWarehouseApprovalError(res, error, 'POST /mobile/receipts/:id/approve');
  }
});

router.post('/receipts/:id/reject', requireRole('admin', 'manager'), (req, res) => {
  try {
    flushPendingSyncEvents();
    const result = rejectPendingReceipt({
      db,
      receiptId: req.params.id,
      actor: req.user,
      ip: req.ip || null,
      reason: req.body?.reason,
    });
    try {
      require('./ioShim').io.emit('mobile_po_receipts_updated', {
        action: 'rejected',
        id: req.params.id,
      });
    } catch {
      // non-fatal
    }
    return res.json(result);
  } catch (error) {
    return handleWarehouseApprovalError(res, error, 'POST /mobile/receipts/:id/reject');
  }
});

router.get('/transfers/pending', requireRole('admin', 'manager'), (req, res) => {
  try {
    flushPendingSyncEvents();
    const transfers = listPendingTransfers(db);
    return res.json({ success: true, transfers });
  } catch (error) {
    return handleWarehouseApprovalError(res, error, 'GET /mobile/transfers/pending');
  }
});

router.post(
  '/transfers/:id/approve',
  requireRole('admin', 'manager'),
  lockDateGuard,
  (req, res) => {
    try {
      flushPendingSyncEvents();
      const idempotencyKey =
        req.headers['x-idempotency-key'] ||
        req.headers['idempotency-key'] ||
        req.body?.idempotencyKey ||
        null;
      const result = approvePendingTransfer({
        db,
        transferId: req.params.id,
        body: { ...(req.body || {}), ...(idempotencyKey ? { idempotencyKey } : {}) },
        actor: req.user,
        ip: req.ip || null,
      });
      const ioModule = require('./ioShim');
      if (result.product) {
        ioModule.io.emit('products_delta', [result.product]);
      }
      ioModule.io.emit('stock_ledger_updated', true);
      ioModule.io.emit('batches_updated', true);
      ioModule.io.emit('mobile_transfers_updated', {
        action: 'approved',
        id: req.params.id,
      });
      return res.json(result);
    } catch (error) {
      return handleWarehouseApprovalError(res, error, 'POST /mobile/transfers/:id/approve');
    }
  }
);

router.post('/transfers/:id/reject', requireRole('admin', 'manager'), (req, res) => {
  try {
    flushPendingSyncEvents();
    const result = rejectPendingTransfer({
      db,
      transferId: req.params.id,
      actor: req.user,
      ip: req.ip || null,
      reason: req.body?.reason,
    });
    try {
      require('./ioShim').io.emit('mobile_transfers_updated', {
        action: 'rejected',
        id: req.params.id,
      });
    } catch {
      // non-fatal
    }
    return res.json(result);
  } catch (error) {
    return handleWarehouseApprovalError(res, error, 'POST /mobile/transfers/:id/reject');
  }
});

router.get('/product-edits/pending', requireRole('admin', 'manager'), (req, res) => {
  try {
    flushPendingSyncEvents();
    const edits = listPendingProductEdits(db);
    return res.json({ success: true, edits });
  } catch (error) {
    return handleWarehouseApprovalError(res, error, 'GET /mobile/product-edits/pending');
  }
});

router.post('/product-edits/:id/approve', requireRole('admin'), lockDateGuard, (req, res) => {
  try {
    flushPendingSyncEvents();
    const result = approvePendingProductEdit({
      db,
      editId: req.params.id,
      body: req.body || {},
      actor: req.user,
      ip: req.ip || null,
    });
    const ioModule = require('./ioShim');
    if (result.product) {
      ioModule.io.emit('products_delta', [result.product]);
    }
    ioModule.io.emit('mobile_product_edits_updated', {
      action: 'approved',
      id: req.params.id,
    });
    return res.json(result);
  } catch (error) {
    return handleWarehouseApprovalError(res, error, 'POST /mobile/product-edits/:id/approve');
  }
});

router.post('/product-edits/:id/reject', requireRole('admin'), (req, res) => {
  try {
    flushPendingSyncEvents();
    const result = rejectPendingProductEdit({
      db,
      editId: req.params.id,
      actor: req.user,
      ip: req.ip || null,
      reason: req.body?.reason,
    });
    try {
      require('./ioShim').io.emit('mobile_product_edits_updated', {
        action: 'rejected',
        id: req.params.id,
      });
    } catch {
      // non-fatal
    }
    return res.json(result);
  } catch (error) {
    return handleWarehouseApprovalError(res, error, 'POST /mobile/product-edits/:id/reject');
  }
});

router.get('/writeoffs/pending', requireRole('admin', 'manager'), (req, res) => {
  try {
    flushPendingSyncEvents();
    const writeoffs = listPendingWriteoffs(db);
    return res.json({ success: true, writeoffs });
  } catch (error) {
    return handleWarehouseApprovalError(res, error, 'GET /mobile/writeoffs/pending');
  }
});

router.post(
  '/writeoffs/:eventId/approve',
  requireRole('admin', 'manager'),
  lockDateGuard,
  (req, res) => {
    try {
      flushPendingSyncEvents();
      const result = approvePendingWriteoff({
        db,
        eventId: req.params.eventId,
        body: req.body || {},
        actor: req.user,
        ip: req.ip || null,
      });
      const ioModule = require('./ioShim');
      if (result.product) {
        ioModule.io.emit('products_delta', [result.product]);
      }
      if (result.documentId) {
        emitDocumentsDelta(ioModule.io, db, [result.documentId]);
        emitLedgerDelta(ioModule.io, db, result.documentId);
      }
      ioModule.io.emit('stock_ledger_updated', true);
      ioModule.io.emit('batches_updated', true);
      ioModule.io.emit('mobile_writeoffs_updated', {
        action: 'approved',
        eventId: req.params.eventId,
      });
      return res.json(result);
    } catch (error) {
      return handleWarehouseApprovalError(res, error, 'POST /mobile/writeoffs/:eventId/approve');
    }
  }
);

router.post('/writeoffs/:eventId/reject', requireRole('admin', 'manager'), (req, res) => {
  try {
    flushPendingSyncEvents();
    const result = rejectPendingWriteoff({
      db,
      eventId: req.params.eventId,
      actor: req.user,
      ip: req.ip || null,
      reason: req.body?.reason,
    });
    try {
      require('./ioShim').io.emit('mobile_writeoffs_updated', {
        action: 'rejected',
        eventId: req.params.eventId,
      });
    } catch {
      // non-fatal
    }
    return res.json(result);
  } catch (error) {
    return handleWarehouseApprovalError(res, error, 'POST /mobile/writeoffs/:eventId/reject');
  }
});

router.get('/pull', mobileDeviceAuthLimiter, (req, res) => {
  try {
    const device_id = String(req.query.device_id || req.headers['x-device-id'] || '').trim();
    const hasTokenHeader = Boolean(req.headers['x-device-token']);
    let verifiedDevice = false;
    if (hasTokenHeader || (!req.user && device_id)) {
      const auth = resolveDeviceFromRequest(db, req);
      if (!auth.ok) {
        return res.status(auth.status).json({
          success: false,
          code: auth.code,
          error: auth.error,
        });
      }
      verifiedDevice = true;
      touchDeviceLastSync(db, auth.device.device_id, undefined, req.ip || null);
    }

    if (!req.user && !verifiedDevice) {
      return res.status(401).json({ error: 'Device authentication required' });
    }
    if (req.user && !verifiedDevice) {
      const roleName =
        typeof req.user.role === 'string' ? req.user.role : req.user.role?.name || '';
      if (!['admin', 'manager', 'cashier'].includes(roleName)) {
        return res.status(403).json({ error: 'Insufficient permission for mobile pull' });
      }
    }

    const since = (req.query.since || '').toString();
    const hasSinceParam = req.query.since !== undefined && String(req.query.since).trim() !== '';
    const lastId = Number(req.query.last_id || req.query.lastId) || 0;
    const rawLimit = Number(req.query.limit);
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 2000) : 1000;
    const fetchLimit = limit + 1;
    const serverTime = db.prepare("SELECT datetime('now') AS t").get().t;
    const activeProdFilter =
      "(status IS NULL OR status NOT IN ('deleted', 'archived')) AND (metadata IS NULL OR COALESCE(json_extract(metadata, '$.isComposite'), 0) NOT IN (1, 'true'))";
    const totalCount =
      !hasSinceParam && lastId === 0
        ? Number(
            db.prepare(`SELECT COUNT(*) AS c FROM products WHERE ${activeProdFilter}`).get()?.c || 0
          )
        : undefined;
    const mobileConfig = getMobileClientConfig(db);
    const includeExpectedStock =
      mobileConfig.allowExpectedStock === true &&
      (req.query.include_stock === '1' || req.query.include_stock === 'true');
    const includeLookupStock =
      mobileConfig.allowStockLookup === true &&
      (req.query.include_lookup_stock === '1' || req.query.include_lookup_stock === 'true');
    const exposeStockInPull = includeExpectedStock || includeLookupStock;

    const hasImageUrlCol = (() => {
      try {
        return db
          .prepare('PRAGMA table_info(products)')
          .all()
          .some(c => c.name === 'imageUrl');
      } catch {
        return false;
      }
    })();
    const pullSelectCols = `id, barcode, wholesaleBarcode, unitsPerPack, name, sellPriceCents, wholesalePriceCents, category, minStock, COALESCE(unitType, 'piece') AS unitType, shopStock, warehouseStock, metadata, ${hasImageUrlCol ? 'imageUrl, ' : ''}COALESCE(updated_at, '') AS updated_at`;

    let fetchedRows;
    if (hasSinceParam) {
      fetchedRows =
        lastId > 0
          ? db
              .prepare(
                `SELECT ${pullSelectCols}
                 FROM products
                 WHERE ${activeProdFilter}
                   AND (COALESCE(updated_at, ''), id) > (?, ?)
                 ORDER BY COALESCE(updated_at, '') ASC, id ASC
                 LIMIT ?`
              )
              .all(since, lastId, fetchLimit)
          : db
              .prepare(
                `SELECT ${pullSelectCols}
                 FROM products
                 WHERE ${activeProdFilter}
                   AND COALESCE(updated_at, '') > ?
                 ORDER BY COALESCE(updated_at, '') ASC, id ASC
                 LIMIT ?`
              )
              .all(since, fetchLimit);
    } else {
      fetchedRows =
        lastId > 0
          ? db
              .prepare(
                `SELECT ${pullSelectCols}
                 FROM products
                 WHERE ${activeProdFilter}
                   AND (COALESCE(updated_at, ''), id) > ('', ?)
                 ORDER BY COALESCE(updated_at, '') ASC, id ASC
                 LIMIT ?`
              )
              .all(lastId, fetchLimit)
          : db
              .prepare(
                `SELECT ${pullSelectCols}
                 FROM products
                 WHERE ${activeProdFilter}
                 ORDER BY COALESCE(updated_at, '') ASC, id ASC
                 LIMIT ?`
              )
              .all(fetchLimit);
    }

    const hasMore = fetchedRows.length > limit;
    const rawProducts = hasMore ? fetchedRows.slice(0, limit) : fetchedRows;

    const expirySummaryByProductId = new Map();
    if (rawProducts.length > 0 && hasTable(db, 'product_batches')) {
      const prodIds = rawProducts.map(p => p.id);
      const chunkSize = 500;
      for (let idx = 0; idx < prodIds.length; idx += chunkSize) {
        const chunk = prodIds.slice(idx, idx + chunkSize);
        const ph = chunk.map(() => '?').join(', ');
        const expRows = db
          .prepare(
            `SELECT productId,
                    MIN(expiryDate) AS nearestExpiry,
                    COUNT(*) AS activeBatchCount
             FROM product_batches
             WHERE quantityCents > 0 AND productId IN (${ph})
             GROUP BY productId`
          )
          .all(...chunk);
        for (const er of expRows) {
          expirySummaryByProductId.set(er.productId, {
            nearestExpiry: er.nearestExpiry || null,
            activeBatchCount: Number(er.activeBatchCount || 0),
          });
        }
      }
    }

    let deletedIds = [];
    let deletedBarcodes = [];
    if (hasSinceParam && lastId === 0) {
      const delIdSet = new Set();
      const delBcSet = new Set();
      const delRows = db
        .prepare(
          `SELECT id, barcode FROM products
           WHERE status IN ('deleted', 'archived')
             AND updated_at > ?
           LIMIT 2000`
        )
        .all(since);
      for (const r of delRows) {
        if (r.id !== undefined && r.id !== null) delIdSet.add(r.id);
        const cleanBc = stripControlChars(r.barcode);
        if (cleanBc) delBcSet.add(cleanBc);
      }
      if (hasTable(db, 'product_sync_tombstones')) {
        const tombRows = db
          .prepare(
            `SELECT product_id, barcode FROM product_sync_tombstones
             WHERE deleted_at > ?
             LIMIT 2000`
          )
          .all(since);
        for (const t of tombRows) {
          if (t.product_id !== undefined && t.product_id !== null) delIdSet.add(t.product_id);
          const cleanBc = stripControlChars(t.barcode);
          if (cleanBc) delBcSet.add(cleanBc);
        }
      }
      // INV-C5: Exclude any barcode currently owned by ANY active non-deleted product
      // (e.g. merged target product inheriting source barcode into metadata.additionalBarcodes)
      // so mobile Delta Sync NEVER deletes the surviving merged target product!
      if (delBcSet.size > 0) {
        const activeOwnedRows = db
          .prepare(
            `SELECT barcode, wholesaleBarcode, metadata FROM products WHERE ${activeProdFilter}`
          )
          .all();
        const activeBarcodes = new Set();
        for (const ap of activeOwnedRows) {
          const pBc = stripControlChars(ap.barcode);
          if (pBc) activeBarcodes.add(pBc);
          const wBc = stripControlChars(ap.wholesaleBarcode);
          if (wBc) activeBarcodes.add(wBc);
          if (ap.metadata) {
            try {
              const meta = typeof ap.metadata === 'string' ? JSON.parse(ap.metadata) : ap.metadata;
              if (Array.isArray(meta?.additionalBarcodes)) {
                for (const b of meta.additionalBarcodes) {
                  const cb = stripControlChars(b);
                  if (cb) activeBarcodes.add(cb);
                }
              }
              if (Array.isArray(meta?.packTiers)) {
                for (const t of meta.packTiers) {
                  const tb = stripControlChars(t?.barcode);
                  if (tb) activeBarcodes.add(tb);
                }
              }
            } catch {
              /* ignore malformed metadata */
            }
          }
        }
        for (const ownedBc of activeBarcodes) {
          delBcSet.delete(ownedBc);
        }
      }
      deletedIds = Array.from(delIdSet);
      deletedBarcodes = Array.from(delBcSet);
    }

    const products = rawProducts.map(p => {
      let additionalBarcodes = [];
      let packTiers = [];
      let scaleBarcodeType = null;
      try {
        const meta =
          p.metadata && typeof p.metadata === 'string' ? JSON.parse(p.metadata) : p.metadata || {};
        if (meta.scaleBarcodeType === 'price' || meta.scaleBarcodeType === 'weight') {
          scaleBarcodeType = meta.scaleBarcodeType;
        }
        if (Array.isArray(meta.additionalBarcodes)) {
          additionalBarcodes = meta.additionalBarcodes
            .map(b =>
              typeof b === 'string' || (typeof b === 'number' && Number.isFinite(b))
                ? stripControlChars(b)
                : ''
            )
            .filter(Boolean);
        }
        if (Array.isArray(meta.packTiers)) {
          packTiers = meta.packTiers
            .map(t => {
              if (!t || typeof t !== 'object') return null;
              const bc = stripControlChars(t.barcode);
              const u = Number(t.units);
              if (!bc || !Number.isFinite(u) || u <= 0) return null;
              return {
                ...t,
                barcode: bc,
                units: Number(u.toFixed(3)),
              };
            })
            .filter(Boolean);
        }
      } catch {
        /* ignore malformed metadata */
      }
      const { metadata: _ignoredMeta, shopStock, warehouseStock, imageUrl: rawImg, ...rest } = p;
      const safeImageUrl =
        typeof rawImg === 'string' &&
        rawImg.trim().length > 0 &&
        rawImg.trim().length <= 512 &&
        !rawImg.trim().toLowerCase().startsWith('data:')
          ? rawImg.trim()
          : null;
      const safeBarcode = stripControlChars(p.barcode);
      const safeWholesaleBarcode = stripControlChars(p.wholesaleBarcode);
      const safeSellPriceCents = Number.isSafeInteger(Number(p.sellPriceCents))
        ? Number(p.sellPriceCents)
        : 0;
      const safeWholesalePriceCents = Number.isSafeInteger(Number(p.wholesalePriceCents))
        ? Number(p.wholesalePriceCents)
        : 0;
      const safeUnitsPerPack =
        Number.isFinite(Number(p.unitsPerPack)) && Number(p.unitsPerPack) > 0
          ? Number(p.unitsPerPack)
          : 1;
      return {
        ...rest,
        name: stripControlChars(p.name),
        barcode: safeBarcode,
        wholesaleBarcode: safeWholesaleBarcode || null,
        unitsPerPack: safeUnitsPerPack,
        sellPriceCents: safeSellPriceCents,
        wholesalePriceCents: safeWholesalePriceCents,
        minStock: p.minStock ?? 5,
        unitType: p.unitType || 'piece',
        ...(safeImageUrl ? { imageUrl: safeImageUrl } : {}),
        expirySummary: expirySummaryByProductId.get(p.id) || {
          nearestExpiry: null,
          activeBatchCount: 0,
        },
        ...(exposeStockInPull ? { shopStock, warehouseStock } : {}),
        ...(scaleBarcodeType ? { scaleBarcodeType } : {}),
        ...(additionalBarcodes.length > 0 ? { additionalBarcodes } : {}),
        ...(packTiers.length > 0 ? { packTiers } : {}),
      };
    });

    const lastItem = products[products.length - 1];

    res.json({
      success: true,
      timestamp: Math.floor(Date.now() / 1000),
      serverTime,
      dbEpoch: getOrCreateDbEpoch(db),
      ...(totalCount !== undefined ? { totalCount } : {}),
      count: products.length,
      hasMore,
      nextCursor: {
        since: lastItem ? String(lastItem.updated_at ?? '') : since,
        lastId: lastItem ? lastItem.id : lastId,
      },
      deletedIds,
      deletedBarcodes,
      data: { products, deletedIds, deletedBarcodes },
    });
  } catch (error) {
    sendInternalError(res, error, 'GET /mobile/pull');
  }
});

// GET /api/mobile/my-submissions — closed-loop reconciliation status for items submitted by this paired phone
router.get('/my-submissions', mobileDeviceAuthLimiter, requireMobileDeviceAuth, (req, res) =>
  handleGetMySubmissions(req, res, flushPendingSyncEvents)
);

// GET /api/mobile/pos-terminals — list currently open POS screens ready to receive wireless scans
router.get('/pos-terminals', mobileDeviceAuthLimiter, requireMobileDeviceAuth, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const socketService = require('../services/socketService');
    const terminals =
      typeof socketService.getActivePosTerminals === 'function'
        ? socketService.getActivePosTerminals()
        : [];
    return res.json({ success: true, terminals });
  } catch (error) {
    return sendInternalError(res, error, 'GET /mobile/pos-terminals', {
      includeSuccessFalse: true,
    });
  }
});

// POST /api/mobile/live-scan — forward a live barcode scan from paired mobile device to desktop POS/Inventory via Socket.IO
router.post('/live-scan', mobileDeviceAuthLimiter, requireMobileDeviceAuth, handleLiveScan);

// POST /api/mobile/products/:id/photo — walk-aisle mobile camera product photo update (WebP deduped on disk)
router.post('/products/:id/photo', mobileDeviceAuthLimiter, (req, res) =>
  handleMobileProductPhotoUpload(req, res, resolveMobileReadOrUserAuth)
);

module.exports = router;
