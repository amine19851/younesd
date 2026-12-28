const express = require('express');
const router = express.Router();
const { db } = require('../db');
const { requireRole } = require('../middleware/auth');
const { lockDateGuard } = require('../middleware/lockDateGuard');
const { hasTable, hasColumn } = require('../services/inventoryAdjustmentLedger');
const { findProductByBarcode } = require('../services/mobileCountService');
const { applyApprovedMobileCount } = require('../services/mobileCountApprovalService');
const { sendInternalError } = require('../utils/sendInternalError');
const { appendFromActor } = require('../services/auditLog.service');
const { toCents } = require('../money');
const { getOrCreateDbEpoch } = require('../services/goLiveResetService');
const AppError = require('../errors/AppError');
const { extractIdempotencyKey } = require('../idempotency');
const { formatAlgiersDateKey } = require('../utils/time');
const {
  emitDocumentsDelta,
  emitLedgerDelta,
  emitSuppliersDelta,
} = require('../services/realtimeDelta');
const { uploadsDir } = require('../config/paths');
const { persistDataUrlAsWebp } = require('../services/imageService');
const purchaseService = require('../services/purchaseService');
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
              ev.entity_type === 'product_edit')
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
                     AND entity_type IN ('receiving', 'transfer', 'product_edit')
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
router.get('/counts/pending', requireRole('admin', 'manager'), (req, res) => {
  try {
    // Flush ALL newly pushed sync_events before reading pending_mobile_counts (bounded to 5000 events)
    if (hasTable(db, 'sync_events')) {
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

    const selectBaseline = hasColumn(db, 'pending_mobile_counts', 'baseline_stock')
      ? ', c.baseline_stock'
      : '';
    const hasSessionCols = hasColumn(db, 'pending_mobile_counts', 'session_id');
    const hasSessionsTable = hasTable(db, 'mobile_audit_sessions');
    const selectSessionCols = hasSessionCols
      ? ", c.session_id, COALESCE(c.location, 'shop') AS location, COALESCE(c.scan_mode, 'audit') AS scan_mode, c.raw_barcode, c.note, c.updated_at"
      : ", NULL AS session_id, 'shop' AS location, 'audit' AS scan_mode, NULL AS raw_barcode, NULL AS note, NULL AS updated_at";
    const sessionJoin =
      hasSessionCols && hasSessionsTable
        ? 'LEFT JOIN mobile_audit_sessions s ON s.id = c.session_id'
        : '';
    const selectSessionMeta =
      hasSessionCols && hasSessionsTable
        ? ', s.name AS session_name, s.zone AS session_zone, s.location AS session_location, s.status AS session_status'
        : ', NULL AS session_name, NULL AS session_zone, NULL AS session_location, NULL AS session_status';
    const currentStockExpr = hasSessionCols
      ? "CASE WHEN COALESCE(c.location, 'shop') = 'warehouse' THEN p.warehouseStock ELSE p.shopStock END"
      : 'p.shopStock';

    const counts = db
      .prepare(
        `
      SELECT
        c.id, c.event_id, c.device_id, d.device_name,
        c.barcode, p.id AS product_id, p.name AS product_name,
        p.buyPriceCents, p.buyPrice, p.shopStock, p.warehouseStock,
        ${currentStockExpr} AS current_stock, c.counted_quantity${selectBaseline}${selectSessionCols}${selectSessionMeta},
        c.status, c.created_at
      FROM pending_mobile_counts c
      LEFT JOIN products p ON (p.status IS NULL OR p.status != 'deleted') AND (p.barcode = c.barcode OR p.wholesaleBarcode = c.barcode)
      LEFT JOIN mobile_devices d ON d.device_id = c.device_id
      ${sessionJoin}
      WHERE c.status = 'pending'
      ORDER BY c.created_at DESC, c.id DESC
    `
      )
      .all();

    // Enrich any counts unlinked by primary/wholesale barcode & compute buyPriceCents + stale conflict hints
    counts.forEach(c => {
      if (!c.product_id && c.barcode) {
        const matched = findProductByBarcode(db, c.barcode);
        if (matched) {
          c.product_id = matched.id;
          c.product_name = matched.name;
          c.shopStock = matched.shopStock;
          c.warehouseStock = matched.warehouseStock;
          c.current_stock = c.location === 'warehouse' ? matched.warehouseStock : matched.shopStock;
          c.buyPriceCents =
            matched.buyPriceCents != null ? matched.buyPriceCents : toCents(matched.buyPrice || 0);
        }
      } else if (c.product_id) {
        c.buyPriceCents = c.buyPriceCents != null ? c.buyPriceCents : toCents(c.buyPrice || 0);
      }
      c.is_stale_hint = Boolean(
        c.baseline_stock !== null &&
        c.baseline_stock !== undefined &&
        c.current_stock !== null &&
        c.current_stock !== undefined &&
        Math.abs(Number(c.baseline_stock) - Number(c.current_stock)) > 1e-6
      );
    });

    const failedEvents = hasTable(db, 'sync_events')
      ? db
          .prepare(
            `SELECT e.event_id, e.device_id, d.device_name, e.entity_type, e.entity_id, e.action, e.payload, e.error_message, e.created_at
             FROM sync_events e
             LEFT JOIN mobile_devices d ON d.device_id = e.device_id
             WHERE e.sync_status = 'failed'
             ORDER BY e.created_at DESC
             LIMIT 100`
          )
          .all()
      : [];

    const sessions = hasSessionsTable
      ? db
          .prepare(
            `SELECT s.*, d.device_name
             FROM mobile_audit_sessions s
             LEFT JOIN mobile_devices d ON d.device_id = s.device_id
             ORDER BY s.started_at DESC
             LIMIT 50`
          )
          .all()
      : [];

    res.json({ success: true, counts, failedEvents, sessions });
  } catch (error) {
    sendInternalError(res, error, 'GET /mobile/counts/pending');
  }
});

// POST /api/mobile/counts/bulk-approve — approve multiple pending counts in one atomic transaction
router.post('/counts/bulk-approve', requireRole('admin', 'manager'), lockDateGuard, (req, res) => {
  try {
    const forceApprove = req.body?.force === true;
    const hasExplicitIds = req.body?.ids !== undefined;
    let requestedIds = null;

    if (hasExplicitIds) {
      if (!Array.isArray(req.body.ids)) {
        return res.status(400).json({ error: 'ids must be an array', code: 'INVALID_COUNT_IDS' });
      }
      const normalized = [];
      for (const rawId of req.body.ids) {
        const num = Number(rawId);
        if (!Number.isInteger(num) || num <= 0) {
          return res
            .status(400)
            .json({ error: 'ids must contain positive integers only', code: 'INVALID_COUNT_IDS' });
        }
        normalized.push(num);
      }
      requestedIds = Array.from(new Set(normalized));
      if (requestedIds.length === 0) {
        return res.json({
          success: true,
          approvedCount: 0,
          approvedProducts: [],
          staleCount: 0,
          staleIds: [],
          missingCount: 0,
          missingIds: [],
          missingBarcodes: [],
        });
      }
    }

    let pendingRows = [];
    if (requestedIds && requestedIds.length > 0) {
      const placeholders = requestedIds.map(() => '?').join(',');
      pendingRows = db
        .prepare(
          `SELECT * FROM pending_mobile_counts WHERE id IN (${placeholders}) AND status = 'pending'`
        )
        .all(...requestedIds);
    } else {
      pendingRows = db
        .prepare("SELECT * FROM pending_mobile_counts WHERE status = 'pending'")
        .all();
    }

    if (pendingRows.length === 0) {
      return res.json({
        success: true,
        approvedCount: 0,
        approvedProducts: [],
        staleCount: 0,
        staleIds: [],
        missingCount: 0,
        missingIds: [],
        missingBarcodes: [],
      });
    }

    const approvedProductIds = [];
    const staleIds = [];
    const missingIds = [];
    const missingBarcodes = [];
    const approvedCountIds = [];
    const actor = req.user?.username || req.user?.fullName || 'admin';

    db.transaction(() => {
      for (const countRow of pendingRows) {
        const product = findProductByBarcode(db, countRow.barcode);
        if (!product) {
          missingIds.push(countRow.id);
          if (countRow.barcode) missingBarcodes.push(countRow.barcode);
          continue;
        }

        const applied = applyApprovedMobileCount({
          db,
          countRow,
          product,
          actor,
          forceApprove,
          sourceLabel: 'Mobile Bulk Count Approval',
        });

        if (applied.stale) {
          staleIds.push(countRow.id);
          continue;
        }
        if (applied.ok) {
          approvedCountIds.push(applied.countId);
          approvedProductIds.push(applied.productId);
        }
      }

      if (approvedCountIds.length > 0) {
        appendFromActor(db, {
          actor,
          action: 'MOBILE_COUNT_BULK_APPROVED',
          entityType: 'mobile_count_batch',
          entityId: approvedCountIds.join(','),
          ip: req.ip,
          details: {
            approvedCount: approvedCountIds.length,
            approvedCountIds,
          },
        });
      }
    })();

    let updatedProducts = [];
    if (approvedProductIds.length > 0) {
      const uniqueIds = Array.from(new Set(approvedProductIds));
      const placeholders = uniqueIds.map(() => '?').join(',');
      updatedProducts = db
        .prepare(`SELECT * FROM products WHERE id IN (${placeholders})`)
        .all(...uniqueIds);
    }

    const ioModule = require('./ioShim');
    if (updatedProducts.length > 0) {
      ioModule.io.emit('products_delta', updatedProducts);
      ioModule.io.emit('stock_ledger_updated', true);
    }
    const { emitDocumentsDelta, emitLedgerDelta } = require('../services/realtimeDelta');
    const mobDocIds = approvedCountIds.map(cId => `MOB-COUNT-${cId}`);
    if (mobDocIds.length > 0 && hasTable(db, 'documents')) {
      emitDocumentsDelta(ioModule.io, db, mobDocIds);
    }
    for (const cId of approvedCountIds) {
      emitLedgerDelta(ioModule.io, db, `MOB-COUNT-${cId}`);
      ioModule.io.emit('mobile_counts_updated', { action: 'approved', id: cId });
    }

    res.json({
      success: true,
      approvedCount: approvedCountIds.length,
      approvedProducts: updatedProducts,
      staleCount: staleIds.length,
      staleIds,
      missingCount: missingIds.length,
      missingIds,
      missingBarcodes,
    });
  } catch (error) {
    sendInternalError(res, error, 'POST /mobile/counts/bulk-approve');
  }
});

// POST /api/mobile/counts/bulk-reject — reject multiple pending counts in one atomic transaction
router.post('/counts/bulk-reject', requireRole('admin', 'manager'), (req, res) => {
  try {
    const rawIds = req.body?.ids;
    if (!Array.isArray(rawIds)) {
      return res.status(400).json({ error: 'ids must be an array', code: 'INVALID_COUNT_IDS' });
    }
    const cleanIds = [];
    for (const rawId of rawIds) {
      const n = Number(rawId);
      if (!Number.isInteger(n) || n <= 0) {
        return res
          .status(400)
          .json({ error: 'ids must contain positive integers only', code: 'INVALID_COUNT_IDS' });
      }
      cleanIds.push(n);
    }
    const uniqueIds = Array.from(new Set(cleanIds));
    if (uniqueIds.length === 0) {
      return res.json({ success: true, rejectedCount: 0, rejectedIds: [] });
    }

    const actor = req.user?.username || req.user?.fullName || 'admin';
    const rejectedIds = db.transaction(() => {
      const placeholders = uniqueIds.map(() => '?').join(',');
      const pending = db
        .prepare(
          `SELECT id FROM pending_mobile_counts WHERE id IN (${placeholders}) AND status = 'pending'`
        )
        .all(...uniqueIds)
        .map(r => r.id);
      if (pending.length === 0) return [];

      const updatePlaceholders = pending.map(() => '?').join(',');
      db.prepare(
        `UPDATE pending_mobile_counts
            SET status = 'rejected', processed_at = CAST(strftime('%s', 'now') AS INTEGER)
          WHERE id IN (${updatePlaceholders}) AND status = 'pending'`
      ).run(...pending);

      appendFromActor(db, {
        actor,
        action: 'MOBILE_COUNT_BULK_REJECTED',
        entityType: 'mobile_count_batch',
        entityId: pending.join(','),
        ip: req.ip,
        details: { rejectedCount: pending.length, rejectedIds: pending },
      });
      return pending;
    })();

    try {
      require('./ioShim').io.emit('mobile_counts_updated', {
        action: 'bulk_rejected',
        ids: rejectedIds,
      });
    } catch {
      // non-fatal
    }

    return res.json({ success: true, rejectedCount: rejectedIds.length, rejectedIds });
  } catch (error) {
    return sendInternalError(res, error, 'POST /mobile/counts/bulk-reject');
  }
});

// POST /api/mobile/counts/:id/approve — approve pending count (shop or warehouse) and apply inventory adjustment
router.post('/counts/:id/approve', requireRole('admin', 'manager'), lockDateGuard, (req, res) => {
  try {
    const { id } = req.params;
    const forceApprove = req.body?.force === true;
    const countedQuantityOverride = req.body?.countedQuantity;
    const actor = req.user?.username || req.user?.fullName || 'admin';
    let approvedProductId = null;
    let countedQuantity = 0;

    db.transaction(() => {
      const countRow = db.prepare('SELECT * FROM pending_mobile_counts WHERE id = ?').get(id);
      if (!countRow) {
        const err = new Error('Count record not found');
        err.statusCode = 404;
        throw err;
      }
      if (countRow.status !== 'pending') {
        const err = new Error(`Count is already ${countRow.status}`);
        err.statusCode = 409;
        throw err;
      }

      const product = findProductByBarcode(db, countRow.barcode);
      if (!product) {
        const err = new Error(`Product with barcode ${countRow.barcode} not found`);
        err.statusCode = 404;
        throw err;
      }

      const applied = applyApprovedMobileCount({
        db,
        countRow,
        product,
        actor,
        forceApprove,
        countedQuantityOverride,
        sourceLabel: 'Mobile Count Approval',
      });

      if (applied.stale) {
        const err = new Error(
          `تعارض جرد الهاتف: تم تسجيل حركة مخزون (${applied.staleCheck.latestMovement?.voucher_type || 'تغيير رصيد'}) بعد وقت العدّ؛ يرجى إعادة الجرد أو تأكيد التجاوز`
        );
        err.statusCode = 409;
        err.code = 'STALE_MOBILE_COUNT';
        err.details = applied.staleCheck;
        throw err;
      }
      if (!applied.ok) {
        const err = new Error('Count record is already processed or not pending');
        err.statusCode = 409;
        throw err;
      }

      approvedProductId = applied.productId;
      countedQuantity = applied.countedQuantity;

      appendFromActor(db, {
        actor,
        action: 'MOBILE_COUNT_APPROVED',
        entityType: 'pending_mobile_count',
        entityId: id,
        ip: req.ip,
        details: {
          productId: approvedProductId,
          location: applied.location,
          countedQuantity,
          forceApprove,
          adjustedOverride: countedQuantityOverride !== undefined,
        },
      });
    })();

    const ioModule = require('./ioShim');
    const updatedProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(approvedProductId);
    ioModule.io.emit('products_delta', updatedProduct ? [updatedProduct] : []);
    ioModule.io.emit('stock_ledger_updated', true);
    ioModule.io.emit('mobile_counts_updated', { action: 'approved', id });
    const { emitDocumentsDelta, emitLedgerDelta } = require('../services/realtimeDelta');
    if (hasTable(db, 'documents')) {
      emitDocumentsDelta(ioModule.io, db, [`MOB-COUNT-${id}`]);
    }
    emitLedgerDelta(ioModule.io, db, `MOB-COUNT-${id}`);

    res.json({
      success: true,
      approved: true,
      newStock: countedQuantity,
      product: updatedProduct || null,
    });
  } catch (error) {
    if (error.statusCode === 400) {
      return res.status(400).json({ error: error.message });
    }
    if (error.statusCode === 404) {
      return res.status(404).json({ error: error.message });
    }
    if (error.statusCode === 409) {
      return res.status(409).json({
        error: error.message,
        ...(error.code ? { code: error.code } : {}),
        ...(error.details ? { details: error.details } : {}),
      });
    }
    sendInternalError(res, error, 'POST /mobile/counts/:id/approve');
  }
});

router.post('/sync-events/:eventId/retry', requireRole('admin', 'manager'), (req, res) => {
  try {
    const eventId = String(req.params.eventId || '').trim();
    const actor = req.user?.username || req.user?.fullName || 'admin';
    const result = db.transaction(() => {
      const ev = db
        .prepare('SELECT event_id, sync_status FROM sync_events WHERE event_id = ?')
        .get(eventId);
      if (!ev) return { ok: false, status: 404, error: 'Sync event not found' };
      db.prepare(
        "UPDATE sync_events SET sync_status = 'pending', error_message = NULL, processed_at = NULL WHERE event_id = ?"
      ).run(eventId);
      appendFromActor(db, {
        actor,
        action: 'MOBILE_SYNC_EVENT_RETRIED',
        entityType: 'sync_event',
        entityId: eventId,
        ip: req.ip,
      });
      return { ok: true };
    })();
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    return res.json({ success: true, eventId });
  } catch (error) {
    return sendInternalError(res, error, 'POST /mobile/sync-events/:eventId/retry');
  }
});

router.post('/sync-events/:eventId/dismiss', requireRole('admin', 'manager'), (req, res) => {
  try {
    const eventId = String(req.params.eventId || '').trim();
    const actor = req.user?.username || req.user?.fullName || 'admin';
    const result = db.transaction(() => {
      const ev = db
        .prepare('SELECT event_id, sync_status FROM sync_events WHERE event_id = ?')
        .get(eventId);
      if (!ev) return { ok: false, status: 404, error: 'Sync event not found' };
      db.prepare(
        "UPDATE sync_events SET sync_status = 'dismissed', processed_at = CAST(strftime('%s', 'now') AS INTEGER) WHERE event_id = ?"
      ).run(eventId);
      appendFromActor(db, {
        actor,
        action: 'MOBILE_SYNC_EVENT_DISMISSED',
        entityType: 'sync_event',
        entityId: eventId,
        ip: req.ip,
      });
      return { ok: true };
    })();
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    return res.json({ success: true, eventId });
  } catch (error) {
    return sendInternalError(res, error, 'POST /mobile/sync-events/:eventId/dismiss');
  }
});

// POST /api/mobile/counts/:id/reject — reject count without updating inventory
router.post('/counts/:id/reject', requireRole('admin', 'manager'), (req, res) => {
  try {
    const { id } = req.params;
    const actor = req.user?.username || req.user?.fullName || 'system';

    const txOutcome = db.transaction(() => {
      const existing = db.prepare('SELECT * FROM pending_mobile_counts WHERE id = ?').get(id);
      if (!existing) {
        return { ok: false, status: 404, error: 'Count record not found' };
      }
      if (existing.status !== 'pending') {
        return { ok: false, status: 409, error: `Count is already ${existing.status}` };
      }

      const updateResult = db
        .prepare(
          `UPDATE pending_mobile_counts 
           SET status = 'rejected', processed_at = CAST(strftime('%s', 'now') AS INTEGER)
           WHERE id = ? AND status = 'pending'`
        )
        .run(id);
      if (updateResult.changes === 0) {
        return { ok: false, status: 409, error: 'Count is already processed' };
      }

      appendFromActor(db, {
        actor,
        action: 'MOBILE_COUNT_REJECTED',
        entityType: 'pending_mobile_count',
        entityId: id,
        ip: req.ip || null,
        details: {
          barcode: existing.barcode,
          deviceId: existing.device_id,
          countedQuantity: existing.counted_quantity,
        },
      });
      return { ok: true };
    })();

    if (!txOutcome.ok) {
      return res.status(txOutcome.status).json({ error: txOutcome.error });
    }

    try {
      require('./ioShim').io.emit('mobile_counts_updated', { action: 'rejected', id });
    } catch {
      // non-fatal if socket not running
    }

    res.json({ success: true, rejected: true });
  } catch (error) {
    sendInternalError(res, error, 'POST /mobile/counts/:id/reject');
  }
});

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

router.get('/product-edits/pending', requireRole('admin'), (req, res) => {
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
    const activeProdFilter = "(status IS NULL OR status NOT IN ('deleted', 'archived'))";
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

    let fetchedRows;
    if (hasSinceParam) {
      fetchedRows =
        lastId > 0
          ? db
              .prepare(
                `SELECT id, barcode, wholesaleBarcode, unitsPerPack, name, sellPriceCents, wholesalePriceCents, category, minStock, COALESCE(unitType, 'piece') AS unitType, shopStock, warehouseStock, metadata, COALESCE(updated_at, '') AS updated_at
                 FROM products
                 WHERE ${activeProdFilter}
                   AND (COALESCE(updated_at, ''), id) > (?, ?)
                 ORDER BY COALESCE(updated_at, '') ASC, id ASC
                 LIMIT ?`
              )
              .all(since, lastId, fetchLimit)
          : db
              .prepare(
                `SELECT id, barcode, wholesaleBarcode, unitsPerPack, name, sellPriceCents, wholesalePriceCents, category, minStock, COALESCE(unitType, 'piece') AS unitType, shopStock, warehouseStock, metadata, COALESCE(updated_at, '') AS updated_at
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
                `SELECT id, barcode, wholesaleBarcode, unitsPerPack, name, sellPriceCents, wholesalePriceCents, category, minStock, COALESCE(unitType, 'piece') AS unitType, shopStock, warehouseStock, metadata, COALESCE(updated_at, '') AS updated_at
                 FROM products
                 WHERE ${activeProdFilter}
                   AND (COALESCE(updated_at, ''), id) > ('', ?)
                 ORDER BY COALESCE(updated_at, '') ASC, id ASC
                 LIMIT ?`
              )
              .all(lastId, fetchLimit)
          : db
              .prepare(
                `SELECT id, barcode, wholesaleBarcode, unitsPerPack, name, sellPriceCents, wholesalePriceCents, category, minStock, COALESCE(unitType, 'piece') AS unitType, shopStock, warehouseStock, metadata, COALESCE(updated_at, '') AS updated_at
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
      deletedIds = Array.from(delIdSet);
      deletedBarcodes = Array.from(delBcSet);
    }

    const products = rawProducts.map(p => {
      let additionalBarcodes = [];
      let packTiers = [];
      try {
        const meta =
          p.metadata && typeof p.metadata === 'string' ? JSON.parse(p.metadata) : p.metadata || {};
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
      const { metadata: _ignoredMeta, shopStock, warehouseStock, ...rest } = p;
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
        expirySummary: expirySummaryByProductId.get(p.id) || {
          nearestExpiry: null,
          activeBatchCount: 0,
        },
        ...(exposeStockInPull ? { shopStock, warehouseStock } : {}),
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
router.get('/my-submissions', mobileDeviceAuthLimiter, requireMobileDeviceAuth, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    flushPendingSyncEvents();
    const deviceId = req.mobileDevice.device_id;
    const rawLimit = Number(req.query.limit);
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 100) : 40;

    const counts = hasTable(db, 'pending_mobile_counts')
      ? db
          .prepare(
            `SELECT id, event_id, barcode, counted_quantity,
                    ${hasColumn(db, 'pending_mobile_counts', 'location') ? "COALESCE(location, 'shop')" : "'shop'"} AS location,
                    status, created_at,
                    ${hasColumn(db, 'pending_mobile_counts', 'processed_at') ? 'processed_at' : 'NULL'} AS processed_at
             FROM pending_mobile_counts
             WHERE device_id = ?
             ORDER BY created_at DESC, id DESC
             LIMIT ?`
          )
          .all(deviceId, limit)
      : [];

    const ghosts = hasTable(db, 'ghost_items')
      ? db
          .prepare(
            `SELECT id,
                    ${hasColumn(db, 'ghost_items', 'event_id') ? 'event_id' : 'NULL'} AS event_id,
                    barcode,
                    ${hasColumn(db, 'ghost_items', 'suggested_name') ? 'suggested_name' : 'NULL'} AS suggested_name,
                    status, createdAt,
                    ${hasColumn(db, 'ghost_items', 'resolved_at') ? 'resolved_at' : 'NULL'} AS resolved_at
             FROM ghost_items
             WHERE device_id = ?
             ORDER BY id DESC
             LIMIT ?`
          )
          .all(deviceId, limit)
      : [];

    const receipts = hasTable(db, 'pending_mobile_receipts')
      ? db
          .prepare(
            `SELECT id, event_id, po_id, location, status, notes, resulting_document_id, created_at, processed_at, processed_by
             FROM pending_mobile_receipts
             WHERE device_id = ?
             ORDER BY created_at DESC, id DESC
             LIMIT ?`
          )
          .all(deviceId, limit)
      : [];

    const transfers = hasTable(db, 'pending_mobile_transfers')
      ? db
          .prepare(
            `SELECT id, event_id, barcode, from_location, to_location, requested_quantity, status, notes, resulting_ledger_ref, created_at, processed_at, processed_by
             FROM pending_mobile_transfers
             WHERE device_id = ?
             ORDER BY created_at DESC, id DESC
             LIMIT ?`
          )
          .all(deviceId, limit)
      : [];

    const productEdits = hasTable(db, 'pending_mobile_product_edits')
      ? db
          .prepare(
            `SELECT id, event_id, barcode, proposed_sell_price_cents, proposed_additional_barcode, status, notes, created_at, processed_at, processed_by
             FROM pending_mobile_product_edits
             WHERE device_id = ?
             ORDER BY created_at DESC, id DESC
             LIMIT ?`
          )
          .all(deviceId, limit)
      : [];

    const ocrDrafts = hasTable(db, 'pending_ocr_drafts')
      ? db
          .prepare(
            `SELECT id, supplier_name, product_count, status, created_at, processed_at
             FROM pending_ocr_drafts
             WHERE device_id = ?
             ORDER BY created_at DESC, id DESC
             LIMIT ?`
          )
          .all(deviceId, limit)
      : [];

    return res.json({
      success: true,
      deviceId,
      counts,
      ghosts,
      receipts,
      transfers,
      productEdits,
      ocrDrafts,
    });
  } catch (error) {
    return sendInternalError(res, error, 'GET /mobile/my-submissions', {
      includeSuccessFalse: true,
    });
  }
});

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
router.post('/live-scan', mobileDeviceAuthLimiter, requireMobileDeviceAuth, (req, res) => {
  try {
    const barcode = String(req.body?.barcode || '').trim();
    if (!barcode) {
      return res.status(400).json({ success: false, error: 'device_id and barcode are required' });
    }
    const requireActivePos = req.body?.requireActivePos === true;
    const requestedTerminalId =
      typeof req.body?.terminalId === 'string' && req.body.terminalId.trim()
        ? req.body.terminalId.trim()
        : null;

    const { resolveScannedProductWithDb } = require('../utils/scaleBarcode');
    const resolved = resolveScannedProductWithDb(db, barcode);
    const product = resolved?.product || null;
    const scaleParsed = resolved?.scaleParsed || null;
    const packParsed = resolved?.packParsed || null;

    const ioModule = require('./ioShim');
    const socketService = require('../services/socketService');

    const emitTargetedOrBroadcast = eventPayload => {
      if (requireActivePos && typeof socketService.deliverLiveScanToPos === 'function') {
        return socketService.deliverLiveScanToPos(eventPayload, {
          terminalId: requestedTerminalId,
        });
      }
      ioModule.io.emit('phone_scan_barcode', eventPayload);
      return { delivered: true, terminalId: requestedTerminalId };
    };

    if (product) {
      try {
        product.expiryBatches =
          typeof product.expiryBatches === 'string'
            ? JSON.parse(product.expiryBatches || '[]')
            : product.expiryBatches || [];
      } catch {
        product.expiryBatches = [];
      }
      try {
        product.salesHistory =
          typeof product.salesHistory === 'string'
            ? JSON.parse(product.salesHistory || '[]')
            : product.salesHistory || [];
      } catch {
        product.salesHistory = [];
      }
      try {
        product.metadata =
          typeof product.metadata === 'string'
            ? JSON.parse(product.metadata || '{}')
            : product.metadata || {};
      } catch {
        product.metadata = {};
      }

      const {
        buyPrice: _ignoredBuyPrice,
        buyPriceCents: _ignoredBuyCents,
        ...desktopSafeProduct
      } = product;
      const payload = {
        ...desktopSafeProduct,
        scannedBarcode: barcode,
        ...(scaleParsed ? { scaleParsed } : {}),
        ...(packParsed ? { packParsed } : {}),
      };

      const delivery = emitTargetedOrBroadcast(payload);
      if (!delivery.delivered) {
        return res.status(409).json({
          success: false,
          delivered: false,
          code: delivery.reason || 'POS_SCREEN_NOT_READY',
          error:
            delivery.reason === 'POS_MODAL_OPEN'
              ? 'شاشة البيع منشغلة حالياً بنافذة دفع أو حوار — أغلق النافذة ثم أعد المسح.'
              : 'شاشة البيع (POS) غير مفتوحة حالياً على الحاسوب — افتح شاشة الكاشير أولاً.',
        });
      }

      // M1-B privacy & blind-count guard: strip cost/stock/internal blobs from HTTP phone response
      const sanitizedProduct = {
        id: product.id,
        name: product.name,
        barcode: product.barcode,
        sellPriceCents: product.sellPriceCents ?? 0,
        wholesalePriceCents: product.wholesalePriceCents ?? 0,
      };
      return res.json({
        success: true,
        delivered: true,
        ...(delivery.terminalId ? { terminalId: delivery.terminalId } : {}),
        product: sanitizedProduct,
        scaleParsed,
        packParsed,
      });
    }

    const notFoundDelivery = emitTargetedOrBroadcast({ barcode, notFound: true });
    if (!notFoundDelivery.delivered) {
      return res.status(409).json({
        success: false,
        delivered: false,
        code: notFoundDelivery.reason || 'POS_SCREEN_NOT_READY',
        error:
          notFoundDelivery.reason === 'POS_MODAL_OPEN'
            ? 'شاشة البيع منشغلة حالياً بنافذة دفع أو حوار — أغلق النافذة ثم أعد المسح.'
            : 'شاشة البيع (POS) غير مفتوحة حالياً على الحاسوب — افتح شاشة الكاشير أولاً.',
      });
    }
    return res.json({
      success: false,
      delivered: true,
      notFound: true,
      barcode,
      error: 'Product not found',
    });
  } catch (error) {
    sendInternalError(res, error, 'POST /mobile/live-scan', { includeSuccessFalse: true });
  }
});

// POST /api/mobile/products/:id/photo — walk-aisle mobile camera product photo update (WebP deduped on disk)
router.post('/products/:id/photo', mobileDeviceAuthLimiter, async (req, res) => {
  try {
    const actorCtx = resolveMobileReadOrUserAuth(req, res);
    if (!actorCtx) return;

    const productId = Number(req.params.id);
    if (!Number.isInteger(productId) || productId <= 0) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_PRODUCT_ID',
        error: 'معرّف المنتج غير صالح',
      });
    }

    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    if (!product) {
      return res.status(404).json({
        success: false,
        code: 'PRODUCT_NOT_FOUND',
        error: 'المنتج غير موجود في الكتالوج',
      });
    }

    const rawDataUrl = typeof req.body?.dataUrl === 'string' ? req.body.dataUrl.trim() : '';
    const rawBase64 = typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64.trim() : '';
    const rawMime =
      typeof req.body?.mimeType === 'string' &&
      /^image\/[a-z0-9.+-]+$/i.test(req.body.mimeType.trim())
        ? req.body.mimeType.trim().toLowerCase()
        : 'image/jpeg';

    let dataUrl = rawDataUrl || rawBase64;
    if (!dataUrl) {
      return res.status(400).json({
        success: false,
        code: 'MISSING_IMAGE_PAYLOAD',
        error: 'يرجى إرسال صورة صالحة لتحديث المنتج',
      });
    }
    if (!/^data:image\//i.test(dataUrl)) {
      dataUrl = `data:${rawMime};base64,${dataUrl}`;
    }

    let imageUrl;
    try {
      imageUrl = await persistDataUrlAsWebp(dataUrl, uploadsDir, 'prod');
    } catch (imgErr) {
      const status =
        imgErr?.statusCode && imgErr.statusCode >= 400 && imgErr.statusCode < 500
          ? imgErr.statusCode
          : 400;
      return res.status(status).json({
        success: false,
        code: imgErr?.code || 'INVALID_IMAGE_PAYLOAD',
        error: imgErr?.message || 'تعذر معالجة صورة المنتج',
      });
    }

    if (hasColumn(db, 'products', 'updated_at')) {
      db.prepare(
        'UPDATE products SET imageUrl = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
      ).run(imageUrl, productId);
    } else {
      db.prepare('UPDATE products SET imageUrl = ? WHERE id = ?').run(imageUrl, productId);
    }

    const updatedProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    const actor =
      actorCtx.mode === 'device'
        ? `mobile:${actorCtx.device.device_id}`
        : req.user?.username || req.user?.fullName || 'admin';

    appendFromActor(db, {
      actor,
      action: 'MOBILE_PRODUCT_PHOTO_UPDATED',
      entityType: 'product',
      entityId: String(productId),
      ip: req.ip,
      details: { imageUrl, productName: product.name, barcode: product.barcode },
    });

    try {
      if (updatedProduct) {
        require('./ioShim').io.emit('products_delta', [updatedProduct]);
      }
    } catch {
      // non-fatal socket broadcast
    }

    return res.json({
      success: true,
      productId,
      imageUrl,
      dbEpoch: getOrCreateDbEpoch(db),
    });
  } catch (error) {
    return sendInternalError(res, error, 'POST /mobile/products/:id/photo', {
      includeSuccessFalse: true,
    });
  }
});

module.exports = router;
