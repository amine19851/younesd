const { db } = require('../db');
const { hasTable, hasColumn } = require('./inventoryAdjustmentLedger');
const { findProductByBarcode, detectStaleMobileCount } = require('./mobileCountService');
const { applyApprovedMobileCount } = require('./mobileCountApprovalService');
const { sendInternalError } = require('../utils/sendInternalError');
const { appendFromActor } = require('./auditLog.service');
const { toCents } = require('../money');
const { getOrCreateDbEpoch } = require('./goLiveResetService');
const { emitDocumentsDelta, emitLedgerDelta } = require('./realtimeDelta');
const { uploadsDir } = require('../config/paths');
const { persistDataUrlAsWebp } = require('./imageService');

function handleGetPendingCounts(req, res) {
  try {
    // Flush ALL newly pushed sync_events before reading pending_mobile_counts (bounded to 5000 events)
    if (hasTable(db, 'sync_events')) {
      const {
        fetchAndLockPendingEvents,
        processSyncEvent,
      } = require('./mobileSyncProcessorService');
      for (let batchIdx = 0; batchIdx < 25; batchIdx++) {
        const pendingEvents = fetchAndLockPendingEvents(200);
        if (pendingEvents.length === 0) break;
        for (const ev of pendingEvents) {
          processSyncEvent(ev);
        }
      }
    }

    const selectBaseline = hasColumn(db, 'pending_mobile_counts', 'baseline_stock')
      ? hasColumn(db, 'pending_mobile_counts', 'baseline_ledger_id')
        ? ', c.baseline_stock, c.baseline_ledger_id'
        : ', c.baseline_stock'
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
      let matchedProduct = null;
      if (!c.product_id && c.barcode) {
        matchedProduct = findProductByBarcode(db, c.barcode);
        if (matchedProduct) {
          c.product_id = matchedProduct.id;
          c.product_name = matchedProduct.name;
          c.shopStock = matchedProduct.shopStock;
          c.warehouseStock = matchedProduct.warehouseStock;
          c.current_stock =
            c.location === 'warehouse' ? matchedProduct.warehouseStock : matchedProduct.shopStock;
          c.buyPriceCents =
            matchedProduct.buyPriceCents != null
              ? matchedProduct.buyPriceCents
              : toCents(matchedProduct.buyPrice || 0);
        }
      } else if (c.product_id) {
        c.buyPriceCents = c.buyPriceCents != null ? c.buyPriceCents : toCents(c.buyPrice || 0);
        matchedProduct = {
          id: c.product_id,
          shopStock: c.shopStock,
          warehouseStock: c.warehouseStock,
        };
      }
      if (matchedProduct) {
        const staleInfo = detectStaleMobileCount(db, c, matchedProduct);
        c.is_stale_hint = staleInfo.stale;
        c.historical_baseline = staleInfo.historicalBaseline ?? c.baseline_stock ?? null;
        c.net_after_scan = staleInfo.netAfterScan ?? 0;
      } else {
        c.is_stale_hint = Boolean(
          c.baseline_stock !== null &&
          c.baseline_stock !== undefined &&
          c.current_stock !== null &&
          c.current_stock !== undefined &&
          Math.abs(Number(c.baseline_stock) - Number(c.current_stock)) > 1e-6
        );
        c.historical_baseline = c.baseline_stock ?? null;
        c.net_after_scan = 0;
      }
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
}

function handleBulkApproveCounts(req, res) {
  try {
    const forceApprove = req.body?.force === true;
    const resolutionMode =
      req.body?.resolutionMode === 'variance' || req.body?.resolutionMode === 'overwrite'
        ? req.body.resolutionMode
        : null;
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
          resolutionMode,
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

    const ioModule = require('../routes/ioShim');
    if (updatedProducts.length > 0) {
      ioModule.io.emit('products_delta', updatedProducts);
      ioModule.io.emit('stock_ledger_updated', true);
    }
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
}

function handleBulkRejectCounts(req, res) {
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
      require('../routes/ioShim').io.emit('mobile_counts_updated', {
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
}

function handleApproveCount(req, res) {
  try {
    const { id } = req.params;
    const forceApprove = req.body?.force === true;
    const resolutionMode =
      req.body?.resolutionMode === 'variance' || req.body?.resolutionMode === 'overwrite'
        ? req.body.resolutionMode
        : null;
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
        resolutionMode,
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

    const ioModule = require('../routes/ioShim');
    const updatedProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(approvedProductId);
    ioModule.io.emit('products_delta', updatedProduct ? [updatedProduct] : []);
    ioModule.io.emit('stock_ledger_updated', true);
    ioModule.io.emit('mobile_counts_updated', { action: 'approved', id });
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
}

function handleSyncEventAction(req, res, action) {
  const isRetry = action === 'retry';
  try {
    const eventId = String(req.params.eventId || '').trim();
    const actor = req.user?.username || req.user?.fullName || 'admin';
    const result = db.transaction(() => {
      const ev = db
        .prepare('SELECT event_id, sync_status FROM sync_events WHERE event_id = ?')
        .get(eventId);
      if (!ev) return { ok: false, status: 404, error: 'Sync event not found' };
      if (isRetry) {
        db.prepare(
          "UPDATE sync_events SET sync_status = 'pending', error_message = NULL, processed_at = NULL WHERE event_id = ?"
        ).run(eventId);
      } else {
        db.prepare(
          "UPDATE sync_events SET sync_status = 'dismissed', processed_at = CAST(strftime('%s', 'now') AS INTEGER) WHERE event_id = ?"
        ).run(eventId);
      }
      appendFromActor(db, {
        actor,
        action: isRetry ? 'MOBILE_SYNC_EVENT_RETRIED' : 'MOBILE_SYNC_EVENT_DISMISSED',
        entityType: 'sync_event',
        entityId: eventId,
        ip: req.ip,
      });
      return { ok: true };
    })();
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    return res.json({ success: true, eventId });
  } catch (error) {
    return sendInternalError(
      res,
      error,
      isRetry
        ? 'POST /mobile/sync-events/:eventId/retry'
        : 'POST /mobile/sync-events/:eventId/dismiss'
    );
  }
}

function handleRejectCount(req, res) {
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
      require('../routes/ioShim').io.emit('mobile_counts_updated', { action: 'rejected', id });
    } catch {
      // non-fatal if socket not running
    }

    res.json({ success: true, rejected: true });
  } catch (error) {
    sendInternalError(res, error, 'POST /mobile/counts/:id/reject');
  }
}

function handleGetMySubmissions(req, res, flushPendingSyncEvents) {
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
}

function handleLiveScan(req, res) {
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

    const ioModule = require('../routes/ioShim');
    const socketService = require('./socketService');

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
      const rawImg = typeof product.imageUrl === 'string' ? product.imageUrl.trim() : '';
      const safeLiveImageUrl =
        rawImg && rawImg.length <= 512 && !rawImg.toLowerCase().startsWith('data:') ? rawImg : null;
      const sanitizedProduct = {
        id: product.id,
        name: product.name,
        barcode: product.barcode,
        sellPriceCents: product.sellPriceCents ?? 0,
        wholesalePriceCents: product.wholesalePriceCents ?? 0,
        ...(safeLiveImageUrl ? { imageUrl: safeLiveImageUrl } : {}),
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
}

async function handleMobileProductPhotoUpload(req, res, resolveMobileReadOrUserAuth) {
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
        require('../routes/ioShim').io.emit('products_delta', [updatedProduct]);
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
}

module.exports = {
  handleGetPendingCounts,
  handleBulkApproveCounts,
  handleBulkRejectCounts,
  handleApproveCount,
  handleSyncEventAction,
  handleRejectCount,
  handleGetMySubmissions,
  handleLiveScan,
  handleMobileProductPhotoUpload,
};
