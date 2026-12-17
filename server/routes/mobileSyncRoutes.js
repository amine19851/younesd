const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { db } = require('../db');
const { requireRole } = require('../middleware/auth');
const { lockDateGuard } = require('../middleware/lockDateGuard');
const { hasTable, hasColumn } = require('../services/inventoryAdjustmentLedger');
const { findProductByBarcode, detectStaleMobileCount } = require('../services/mobileCountService');
const { deductBatchFEFO, restoreBatchFEFO } = require('../services/fefoService');
const { reconcileBatchesAfterStockChange } = require('../services/costingService');
const { getNowAlgiersStamp } = require('../utils/time');
const { sendInternalError } = require('../utils/sendInternalError');
const { appendFromActor } = require('../services/auditLog.service');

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
  res.json({ success: true, message: 'SuperPOS Mobile API is running', version: 1 });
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
    return res.json({ success: true, ...result });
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
    return res.json({ success: true, ...result });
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
          const eventId = ev.event_id || ev.id || crypto.randomUUID();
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
      res.json({ success: true, received: events.length, inserted: insertedCount });
    } catch (error) {
      sendInternalError(res, error, 'POST /mobile/push');
    }
  }
);

// GET /api/mobile/counts/pending — get all pending mobile counts for desktop review
router.get('/counts/pending', requireRole('admin', 'manager'), (req, res) => {
  try {
    // Ensure any newly pushed sync_events are processed before reading pending_mobile_counts
    if (hasTable(db, 'sync_events')) {
      const {
        fetchAndLockPendingEvents,
        processSyncEvent,
      } = require('../services/mobileSyncProcessorService');
      const pendingEvents = fetchAndLockPendingEvents(50);
      for (const ev of pendingEvents) {
        processSyncEvent(ev);
      }
    }

    const selectBaseline = hasColumn(db, 'pending_mobile_counts', 'baseline_stock')
      ? ', c.baseline_stock'
      : '';
    const counts = db
      .prepare(
        `
      SELECT 
        c.id, c.event_id, c.device_id, d.device_name,
        c.barcode, p.id as product_id, p.name as product_name,
        p.shopStock as current_stock, c.counted_quantity${selectBaseline},
        c.status, c.created_at
      FROM pending_mobile_counts c
      LEFT JOIN products p ON (p.status IS NULL OR p.status != 'deleted') AND (p.barcode = c.barcode OR p.wholesaleBarcode = c.barcode)
      LEFT JOIN mobile_devices d ON d.device_id = c.device_id
      WHERE c.status = 'pending'
      ORDER BY c.created_at DESC
    `
      )
      .all();

    // Enrich any counts unlinked by primary/wholesale barcode with additionalBarcodes metadata
    counts.forEach(c => {
      if (!c.product_id && c.barcode) {
        const matched = findProductByBarcode(db, c.barcode);
        if (matched) {
          c.product_id = matched.id;
          c.product_name = matched.name;
          c.current_stock = matched.shopStock;
        }
      }
    });

    res.json({ success: true, counts });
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

    db.transaction(() => {
      const dbModule = require('../db');
      const { toCents, fromCents, mulCents } = require('../money');
      const { ceilToDinarCents } = require('../settlementRounding');
      const nowStr = getNowAlgiersStamp();

      const updateCountStmt = db.prepare(
        `UPDATE pending_mobile_counts 
         SET status = 'approved', processed_at = CAST(strftime('%s', 'now') AS INTEGER)
         WHERE id = ? AND status = 'pending'`
      );

      const updateProductStmt = db.prepare(
        "UPDATE products SET shopStock = ?, status = ?, updated_at = datetime('now') WHERE id = ?"
      );

      const insertAdjustmentStmt = hasTable(db, 'inventory_adjustments')
        ? db.prepare(
            `INSERT INTO inventory_adjustments
              (productId, oldShop, oldWarehouse, countedShop, countedWarehouse, diffShop, diffWarehouse, valueDiff, valueDiffCents, reason, created_by, sessionId, idempotencyKey)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
          )
        : null;

      const insertLedgerStmt = db.prepare(
        'INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );

      for (const countRow of pendingRows) {
        const product = findProductByBarcode(db, countRow.barcode);
        if (!product) {
          missingIds.push(countRow.id);
          if (countRow.barcode) missingBarcodes.push(countRow.barcode);
          continue;
        }

        if (!forceApprove) {
          const staleCheck = detectStaleMobileCount(db, countRow, product);
          if (staleCheck.stale) {
            staleIds.push(countRow.id);
            continue;
          }
        }

        const updateRes = updateCountStmt.run(countRow.id);
        if (updateRes.changes === 0) {
          continue;
        }

        approvedCountIds.push(countRow.id);
        approvedProductIds.push(product.id);

        const oldShop = product.shopStock || 0;
        const oldWarehouse = product.warehouseStock || 0;
        const diff = countRow.counted_quantity - oldShop;
        const nextTotal = countRow.counted_quantity + oldWarehouse;
        const minThreshold =
          product.minStock != null && product.minStock > 0 ? product.minStock : 10;
        const newStatus = nextTotal <= 0 ? 'out' : nextTotal <= minThreshold ? 'low' : 'good';

        updateProductStmt.run(countRow.counted_quantity, newStatus, product.id);

        if (diff > 0) {
          restoreBatchFEFO(db, product.id, diff, [], { location: 'shop' });
        } else if (diff < 0) {
          deductBatchFEFO(db, product.id, Math.abs(diff), {
            allowExpired: true,
            location: 'shop',
          });
        }
        reconcileBatchesAfterStockChange(db, {
          productId: product.id,
          newShopStock: countRow.counted_quantity,
          newWarehouseStock: oldWarehouse,
        });

        if (diff !== 0) {
          const valuationRateCents =
            product.buyPriceCents != null ? product.buyPriceCents : toCents(product.buyPrice || 0);
          const rawValueDiffCents = mulCents(valuationRateCents, diff);
          const wholeDinarValueDiffCents =
            rawValueDiffCents === 0
              ? 0
              : Math.sign(rawValueDiffCents) * ceilToDinarCents(Math.abs(rawValueDiffCents));
          const valueDiff = fromCents(wholeDinarValueDiffCents);

          if (insertAdjustmentStmt) {
            insertAdjustmentStmt.run(
              product.id,
              oldShop,
              oldWarehouse,
              countRow.counted_quantity,
              oldWarehouse,
              diff,
              0,
              valueDiff,
              wholeDinarValueDiffCents,
              `جرد هاتف جماعي (${countRow.device_id})`,
              req.user?.username || 'admin',
              `MOB-SESSION-${countRow.device_id}`,
              `MOB-COUNT-${countRow.id}`
            );
          }

          if (typeof dbModule.recordStockLedgerEntry === 'function') {
            dbModule.recordStockLedgerEntry(db, {
              productId: product.id,
              location: 'shop',
              qtyChange: diff,
              valuationRateCents,
              voucherType: 'Stock Reconciliation',
              voucherRef: `MOB-COUNT-${countRow.id}`,
              createdBy: req.user?.username || 'admin',
            });
          }

          if (valueDiff !== 0) {
            const docRef = `MOB-COUNT-${countRow.id}`;
            const absValue = Math.abs(valueDiff);
            const absValueCents = Math.abs(wholeDinarValueDiffCents);
            const ledUid = crypto.randomUUID();
            if (hasTable(db, 'documents')) {
              const docDetails = JSON.stringify({
                source: 'Mobile Bulk Count Approval',
                productId: product.id,
                deviceId: countRow.device_id,
                oldShop,
                counted: countRow.counted_quantity,
                diff,
                direction: valueDiff > 0 ? 'increase' : 'decrease',
              });
              const docMeta = JSON.stringify({
                voucherType: 'Stock Reconciliation',
                productId: product.id,
                mobileCountId: countRow.id,
              });
              if (hasColumn(db, 'documents', 'amountCents')) {
                db.prepare(
                  `INSERT OR IGNORE INTO documents (id, type, date, amount, amountCents, status, details, metadata)
                   VALUES (?, 'adjustment', ?, ?, ?, 'posted', ?, ?)`
                ).run(docRef, nowStr, absValue, absValueCents, docDetails, docMeta);
              } else {
                db.prepare(
                  `INSERT OR IGNORE INTO documents (id, type, date, amount, status, details, metadata)
                   VALUES (?, 'adjustment', ?, ?, 'posted', ?, ?)`
                ).run(docRef, nowStr, absValue, docDetails, docMeta);
              }
            }

            if (valueDiff < 0) {
              insertLedgerStmt.run(
                `LED-${ledUid}-${countRow.id}-SHR`,
                nowStr,
                'Inventory Shrinkage',
                absValue,
                0,
                absValueCents,
                0,
                'تسوية نقص جرد موبايل',
                docRef
              );
              insertLedgerStmt.run(
                `LED-${ledUid}-${countRow.id}-INV`,
                nowStr,
                'Inventory',
                0,
                absValue,
                0,
                absValueCents,
                'تسوية نقص جرد موبايل',
                docRef
              );
            } else {
              insertLedgerStmt.run(
                `LED-${ledUid}-${countRow.id}-INV`,
                nowStr,
                'Inventory',
                absValue,
                0,
                absValueCents,
                0,
                'تسوية زيادة جرد موبايل',
                docRef
              );
              insertLedgerStmt.run(
                `LED-${ledUid}-${countRow.id}-GAIN`,
                nowStr,
                'Inventory Gain',
                0,
                absValue,
                0,
                absValueCents,
                'تسوية زيادة جرد موبايل',
                docRef
              );
            }
          }
        }
      }

      if (approvedCountIds.length > 0) {
        appendFromActor(db, {
          actor: req.user?.username || req.user?.fullName || 'system',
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

// POST /api/mobile/counts/:id/approve — approve pending count and apply inventory adjustment
router.post('/counts/:id/approve', requireRole('admin', 'manager'), lockDateGuard, (req, res) => {
  try {
    const { id } = req.params;
    const forceApprove = req.body?.force === true;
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

      if (!forceApprove) {
        const staleCheck = detectStaleMobileCount(db, countRow, product);
        if (staleCheck.stale) {
          const err = new Error(
            `تعارض جرد الهاتف: تم تسجيل حركة مخزون (${staleCheck.latestMovement?.voucher_type || 'تغيير رصيد'}) بعد وقت العدّ؛ يرجى إعادة الجرد أو تأكيد التجاوز`
          );
          err.statusCode = 409;
          err.code = 'STALE_MOBILE_COUNT';
          err.details = staleCheck;
          throw err;
        }
      }

      const updateResult = db
        .prepare(
          `UPDATE pending_mobile_counts 
           SET status = 'approved', processed_at = CAST(strftime('%s', 'now') AS INTEGER)
           WHERE id = ? AND status = 'pending'`
        )
        .run(id);

      if (updateResult.changes === 0) {
        const err = new Error('Count record is already processed or not pending');
        err.statusCode = 409;
        throw err;
      }

      approvedProductId = product.id;
      countedQuantity = countRow.counted_quantity;

      const oldShop = product.shopStock || 0;
      const oldWarehouse = product.warehouseStock || 0;
      const diff = countRow.counted_quantity - oldShop;
      const nextTotal = countRow.counted_quantity + oldWarehouse;
      const minThreshold = product.minStock != null && product.minStock > 0 ? product.minStock : 10;
      const newStatus = nextTotal <= 0 ? 'out' : nextTotal <= minThreshold ? 'low' : 'good';
      db.prepare(
        "UPDATE products SET shopStock = ?, status = ?, updated_at = datetime('now') WHERE id = ?"
      ).run(countRow.counted_quantity, newStatus, product.id);

      if (diff > 0) {
        restoreBatchFEFO(db, product.id, diff, [], { location: 'shop' });
      } else if (diff < 0) {
        deductBatchFEFO(db, product.id, Math.abs(diff), {
          allowExpired: true,
          location: 'shop',
        });
      }
      reconcileBatchesAfterStockChange(db, {
        productId: product.id,
        newShopStock: countRow.counted_quantity,
        newWarehouseStock: oldWarehouse,
      });

      // Record inventory adjustment in stock_ledger, inventory_adjustments, and ledger if there is a difference
      if (diff !== 0) {
        const dbModule = require('../db');
        const { toCents, fromCents, mulCents } = require('../money');
        const { ceilToDinarCents } = require('../settlementRounding');
        const valuationRateCents =
          product.buyPriceCents != null ? product.buyPriceCents : toCents(product.buyPrice || 0);
        const rawValueDiffCents = mulCents(valuationRateCents, diff);
        const wholeDinarValueDiffCents =
          rawValueDiffCents === 0
            ? 0
            : Math.sign(rawValueDiffCents) * ceilToDinarCents(Math.abs(rawValueDiffCents));
        const valueDiff = fromCents(wholeDinarValueDiffCents);

        if (hasTable(db, 'inventory_adjustments')) {
          db.prepare(
            `INSERT INTO inventory_adjustments
              (productId, oldShop, oldWarehouse, countedShop, countedWarehouse, diffShop, diffWarehouse, valueDiff, valueDiffCents, reason, created_by, sessionId, idempotencyKey)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
          ).run(
            product.id,
            oldShop,
            oldWarehouse,
            countRow.counted_quantity,
            oldWarehouse,
            diff,
            0,
            valueDiff,
            wholeDinarValueDiffCents,
            `جرد هاتف (${countRow.device_id})`,
            req.user?.username || 'admin',
            `MOB-SESSION-${countRow.device_id}`,
            `MOB-COUNT-${id}`
          );
        }

        if (typeof dbModule.recordStockLedgerEntry === 'function') {
          dbModule.recordStockLedgerEntry(db, {
            productId: product.id,
            location: 'shop',
            qtyChange: diff,
            valuationRateCents,
            voucherType: 'Stock Reconciliation',
            voucherRef: `MOB-COUNT-${id}`,
            createdBy: req.user?.username || 'admin',
          });
        }

        if (valueDiff !== 0) {
          const nowStr = getNowAlgiersStamp();
          const ledUid = crypto.randomUUID();
          const docRef = `MOB-COUNT-${id}`;
          const absValue = Math.abs(valueDiff);
          const absValueCents = Math.abs(wholeDinarValueDiffCents);

          const insertLedger = db.prepare(
            'INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
          );

          if (hasTable(db, 'documents')) {
            const docDetails = JSON.stringify({
              source: 'Mobile Count Approval',
              productId: product.id,
              deviceId: countRow.device_id,
              oldShop,
              counted: countRow.counted_quantity,
              diff,
              direction: valueDiff > 0 ? 'increase' : 'decrease',
            });
            const docMeta = JSON.stringify({
              voucherType: 'Stock Reconciliation',
              productId: product.id,
              mobileCountId: Number(id),
            });
            if (hasColumn(db, 'documents', 'amountCents')) {
              db.prepare(
                `INSERT OR IGNORE INTO documents (id, type, date, amount, amountCents, status, details, metadata)
                 VALUES (?, 'adjustment', ?, ?, ?, 'posted', ?, ?)`
              ).run(docRef, nowStr, absValue, absValueCents, docDetails, docMeta);
            } else {
              db.prepare(
                `INSERT OR IGNORE INTO documents (id, type, date, amount, status, details, metadata)
                 VALUES (?, 'adjustment', ?, ?, 'posted', ?, ?)`
              ).run(docRef, nowStr, absValue, docDetails, docMeta);
            }
          }

          if (valueDiff < 0) {
            insertLedger.run(
              `LED-${ledUid}-${id}-SHR`,
              nowStr,
              'Inventory Shrinkage',
              absValue,
              0,
              absValueCents,
              0,
              'تسوية نقص جرد موبايل',
              docRef
            );
            insertLedger.run(
              `LED-${ledUid}-${id}-INV`,
              nowStr,
              'Inventory',
              0,
              absValue,
              0,
              absValueCents,
              'تسوية نقص جرد موبايل',
              docRef
            );
          } else {
            insertLedger.run(
              `LED-${ledUid}-${id}-INV`,
              nowStr,
              'Inventory',
              absValue,
              0,
              absValueCents,
              0,
              'تسوية زيادة جرد موبايل',
              docRef
            );
            insertLedger.run(
              `LED-${ledUid}-${id}-GAIN`,
              nowStr,
              'Inventory Gain',
              0,
              absValue,
              0,
              absValueCents,
              'تسوية زيادة جرد موبايل',
              docRef
            );
          }
        }
      }

      appendFromActor(db, {
        actor: req.user?.username || req.user?.fullName || 'system',
        action: 'MOBILE_COUNT_APPROVED',
        entityType: 'pending_mobile_count',
        entityId: id,
        ip: req.ip,
        details: {
          productId: approvedProductId,
          countedQuantity,
          forceApprove,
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

router.get('/pull', mobileDeviceAuthLimiter, (req, res) => {
  try {
    const device_id = String(req.query.device_id || req.headers['x-device-id'] || '').trim();
    const hasTokenHeader = Boolean(req.headers['x-device-token']);
    let verifiedDevice = false;
    if (device_id || hasTokenHeader) {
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
    const serverTime = db.prepare("SELECT datetime('now') AS t").get().t;
    const activeProdFilter = "(status IS NULL OR status NOT IN ('deleted', 'archived'))";

    let rawProducts;
    if (hasSinceParam) {
      rawProducts =
        lastId > 0
          ? db
              .prepare(
                `SELECT id, barcode, wholesaleBarcode, unitsPerPack, name, sellPriceCents, wholesalePriceCents, category, metadata, COALESCE(updated_at, '') AS updated_at
                 FROM products
                 WHERE ${activeProdFilter}
                   AND (updated_at, id) > (?, ?)
                 ORDER BY updated_at ASC, id ASC
                 LIMIT ?`
              )
              .all(since, lastId, limit)
          : db
              .prepare(
                `SELECT id, barcode, wholesaleBarcode, unitsPerPack, name, sellPriceCents, wholesalePriceCents, category, metadata, COALESCE(updated_at, '') AS updated_at
                 FROM products
                 WHERE ${activeProdFilter}
                   AND updated_at > ?
                 ORDER BY updated_at ASC, id ASC
                 LIMIT ?`
              )
              .all(since, limit);
    } else {
      rawProducts =
        lastId > 0
          ? db
              .prepare(
                `SELECT id, barcode, wholesaleBarcode, unitsPerPack, name, sellPriceCents, wholesalePriceCents, category, metadata, COALESCE(updated_at, '') AS updated_at
                 FROM products
                 WHERE ${activeProdFilter}
                   AND (
                     updated_at > ''
                     OR (updated_at = '' AND id > ?)
                     OR (updated_at IS NULL AND id > ?)
                   )
                 ORDER BY updated_at ASC, id ASC
                 LIMIT ?`
              )
              .all(lastId, lastId, limit)
          : db
              .prepare(
                `SELECT id, barcode, wholesaleBarcode, unitsPerPack, name, sellPriceCents, wholesalePriceCents, category, metadata, COALESCE(updated_at, '') AS updated_at
                 FROM products
                 WHERE ${activeProdFilter}
                 ORDER BY updated_at ASC, id ASC
                 LIMIT ?`
              )
              .all(limit);
    }

    let deletedIds = [];
    let deletedBarcodes = [];
    if (hasSinceParam && lastId === 0) {
      const delRows = db
        .prepare(
          `SELECT id, barcode FROM products
           WHERE status IN ('deleted', 'archived')
             AND updated_at > ?`
        )
        .all(since);
      deletedIds = delRows.map(r => r.id);
      deletedBarcodes = delRows.map(r => r.barcode).filter(Boolean);
    }

    const products = rawProducts.map(p => {
      let additionalBarcodes = [];
      let packTiers = [];
      try {
        const meta =
          p.metadata && typeof p.metadata === 'string' ? JSON.parse(p.metadata) : p.metadata || {};
        if (Array.isArray(meta.additionalBarcodes)) {
          additionalBarcodes = meta.additionalBarcodes
            .map(b => (typeof b === 'string' ? b.trim() : ''))
            .filter(Boolean);
        }
        if (Array.isArray(meta.packTiers)) {
          packTiers = meta.packTiers.filter(
            t => t && typeof t.barcode === 'string' && t.barcode.trim() && Number(t.units) > 0
          );
        }
      } catch {
        /* ignore malformed metadata */
      }
      const { metadata: _ignoredMeta, ...rest } = p;
      return {
        ...rest,
        ...(additionalBarcodes.length > 0 ? { additionalBarcodes } : {}),
        ...(packTiers.length > 0 ? { packTiers } : {}),
      };
    });

    const lastItem = products[products.length - 1];
    const hasMore = products.length === limit;

    res.json({
      success: true,
      timestamp: Math.floor(Date.now() / 1000),
      serverTime,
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

// POST /api/mobile/live-scan — forward a live barcode scan from paired mobile device to desktop POS/Inventory via Socket.IO
router.post('/live-scan', mobileDeviceAuthLimiter, requireMobileDeviceAuth, (req, res) => {
  try {
    const barcode = String(req.body?.barcode || '').trim();
    if (!barcode) {
      return res.status(400).json({ success: false, error: 'device_id and barcode are required' });
    }

    const { resolveScannedProductWithDb } = require('../utils/scaleBarcode');
    const resolved = resolveScannedProductWithDb(db, barcode);
    const product = resolved?.product || null;
    const scaleParsed = resolved?.scaleParsed || null;
    const packParsed = resolved?.packParsed || null;

    const ioModule = require('./ioShim');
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

      const payload = {
        ...product,
        scannedBarcode: barcode,
        ...(scaleParsed ? { scaleParsed } : {}),
        ...(packParsed ? { packParsed } : {}),
      };

      ioModule.io.emit('phone_scan_barcode', payload);

      // M1-B privacy & blind-count guard: strip cost/stock/internal blobs from HTTP phone response
      const sanitizedProduct = {
        id: product.id,
        name: product.name,
        barcode: product.barcode,
        sellPriceCents: product.sellPriceCents ?? 0,
        wholesalePriceCents: product.wholesalePriceCents ?? 0,
      };
      return res.json({ success: true, product: sanitizedProduct, scaleParsed, packParsed });
    }

    ioModule.io.emit('phone_scan_barcode', { barcode, notFound: true });
    return res.json({ success: false, notFound: true, barcode, error: 'Product not found' });
  } catch (error) {
    sendInternalError(res, error, 'POST /mobile/live-scan', { includeSuccessFalse: true });
  }
});

module.exports = router;
