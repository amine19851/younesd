const { db } = require('../db');
const { hasTable, hasColumn } = require('./inventoryAdjustmentLedger');
const { findProductByBarcode } = require('./mobileCountService');
const { resolveScannedProductWithDb } = require('../utils/scaleBarcode');
const { assertValidQuantityValue, isFractionalUnitType } = require('../checkoutGuards');

let isWorking = false;
let syncInterval = null;

function parseBoundedTimestamp(rawTs) {
  const nowSec = Math.floor(Date.now() / 1000);
  const MAX_PAST_SKEW_SEC = 365 * 24 * 60 * 60;
  const MAX_FUTURE_SKEW_SEC = 24 * 60 * 60;
  if (rawTs === null || rawTs === undefined || rawTs === '') return nowSec;
  const parsed = Number(rawTs);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid event created_at timestamp: ${String(rawTs)}`);
  }
  const normalized = Math.trunc(parsed);
  if (normalized < nowSec - MAX_PAST_SKEW_SEC || normalized > nowSec + MAX_FUTURE_SKEW_SEC) {
    throw new Error(`Out-of-bounds event created_at timestamp: ${normalized}`);
  }
  return normalized;
}

function fetchAndLockPendingEvents(batchSize = 50) {
  const stmt = db.prepare(`
    UPDATE sync_events 
    SET sync_status = 'processing', processed_at = CAST(strftime('%s', 'now') AS INTEGER)
    WHERE event_id IN (
      SELECT event_id FROM sync_events 
      WHERE sync_status = 'pending' 
      ORDER BY created_at ASC 
      LIMIT ?
    )
    RETURNING *;
  `);

  return stmt.all(batchSize);
}

function recoverStaleProcessingEvents(timeoutSeconds = 300) {
  const cutoff = Math.floor(Date.now() / 1000) - timeoutSeconds;
  const stmt = db.prepare(`
    UPDATE sync_events 
    SET sync_status = 'pending', error_message = 'Recovered from stale lock'
    WHERE sync_status = 'processing' AND processed_at < ?
  `);
  return stmt.run(cutoff).changes;
}

function emitMobileCountsSocket(payload) {
  try {
    require('./socketService').emit('mobile_counts_updated', payload);
  } catch {
    // non-fatal when socket isn't initialized in unit tests
  }
}

function processAuditSessionEvent(event, payload, eventCreatedAt) {
  if (!hasTable(db, 'mobile_audit_sessions')) return;
  const sessionId = String(event.entity_id || '').trim();
  if (!sessionId) throw new Error('audit_session requires entity_id');
  const action = String(event.action || 'OPEN')
    .trim()
    .toUpperCase();
  const statusMap = {
    OPEN: 'open',
    SUBMIT: 'submitted',
    CLOSE: 'closed',
    CANCEL: 'cancelled',
    DELETE: 'cancelled',
  };
  const nextStatus = statusMap[action] || 'open';
  const name =
    typeof payload?.name === 'string' && payload.name.trim()
      ? payload.name.trim().slice(0, 120)
      : `جلسة جرد (${sessionId})`;
  const zone = typeof payload?.zone === 'string' ? payload.zone.trim().slice(0, 120) || null : null;
  const location = payload?.location === 'warehouse' ? 'warehouse' : 'shop';
  const countMode = payload?.countMode === 'assisted' ? 'assisted' : 'blind';
  const notes =
    typeof payload?.notes === 'string' ? payload.notes.trim().slice(0, 500) || null : null;
  const submittedAt = nextStatus === 'submitted' ? eventCreatedAt : null;
  const closedAt = nextStatus === 'closed' || nextStatus === 'cancelled' ? eventCreatedAt : null;

  db.prepare(
    `INSERT INTO mobile_audit_sessions (
       id, device_id, name, zone, location, count_mode, status, started_at, submitted_at, closed_at, notes
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = COALESCE(NULLIF(excluded.name, ''), mobile_audit_sessions.name),
       zone = COALESCE(excluded.zone, mobile_audit_sessions.zone),
       location = excluded.location,
       count_mode = excluded.count_mode,
       status = excluded.status,
       submitted_at = COALESCE(excluded.submitted_at, mobile_audit_sessions.submitted_at),
       closed_at = COALESCE(excluded.closed_at, mobile_audit_sessions.closed_at),
       notes = COALESCE(excluded.notes, mobile_audit_sessions.notes)`
  ).run(
    sessionId,
    event.device_id,
    name,
    zone,
    location,
    countMode,
    nextStatus,
    eventCreatedAt,
    submittedAt,
    closedAt,
    notes
  );
}

function processGhostItemEvent(event, payload, eventCreatedAt) {
  if (!hasTable(db, 'ghost_items')) return;
  const barcode = String(event.entity_id || '').trim();
  if (!barcode) throw new Error('ghost_item requires entity_id barcode');
  const sessionId =
    typeof payload?.sessionId === 'string' && payload.sessionId.trim()
      ? payload.sessionId.trim()
      : null;
  const suggestedName =
    typeof payload?.suggestedName === 'string' && payload.suggestedName.trim()
      ? payload.suggestedName.trim().slice(0, 160)
      : null;
  const rawPriceCents = payload?.suggestedPriceCents;
  const suggestedPriceCents =
    typeof rawPriceCents === 'number' && Number.isFinite(rawPriceCents) && rawPriceCents >= 0
      ? Math.round(rawPriceCents)
      : null;
  const rawCounted = payload?.countedQuantity;
  const countedQuantity =
    typeof rawCounted === 'number' && Number.isFinite(rawCounted) && rawCounted >= 0
      ? Number(rawCounted.toFixed(3))
      : null;
  const notes =
    typeof payload?.notes === 'string' && payload.notes.trim()
      ? payload.notes.trim().slice(0, 500)
      : null;
  const imageBase64 =
    typeof payload?.imageBase64 === 'string' && payload.imageBase64.trim()
      ? payload.imageBase64.trim()
      : null;
  const createdAtIso = new Date(eventCreatedAt * 1000).toISOString();

  if (hasColumn(db, 'ghost_items', 'suggested_name')) {
    db.prepare(
      `INSERT INTO ghost_items (
         barcode, imageBase64, device_id, session_id, notes, suggested_name, suggested_price_cents, counted_quantity, status, createdAt
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
    ).run(
      barcode,
      imageBase64,
      event.device_id,
      sessionId,
      notes,
      suggestedName,
      suggestedPriceCents,
      countedQuantity,
      createdAtIso
    );
  } else {
    db.prepare(
      `INSERT INTO ghost_items (barcode, imageBase64, device_id, notes, status, createdAt)
       VALUES (?, ?, ?, ?, 'pending', ?)`
    ).run(barcode, imageBase64, event.device_id, notes, createdAtIso);
  }
}

function processInventoryCountEvent(event, payload, eventCreatedAt) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Invalid inventory_count payload: expected object');
  }
  const rawCounted = payload.counted;
  const isValidCountedType = typeof rawCounted === 'number' || typeof rawCounted === 'string';
  if (!isValidCountedType || (typeof rawCounted === 'string' && rawCounted.trim() === '')) {
    throw new Error(`Invalid counted quantity: ${String(rawCounted)}`);
  }
  const baseCounted = Number(rawCounted);
  if (!Number.isFinite(baseCounted) || baseCounted < 0) {
    throw new Error(`Invalid counted quantity: ${String(rawCounted)}`);
  }

  const sessionId =
    typeof payload.sessionId === 'string' && payload.sessionId.trim()
      ? payload.sessionId.trim().slice(0, 120)
      : typeof payload.session_id === 'string' && payload.session_id.trim()
        ? payload.session_id.trim().slice(0, 120)
        : null;
  const location = payload.location === 'warehouse' ? 'warehouse' : 'shop';
  const scanMode =
    typeof payload.scanMode === 'string' && payload.scanMode.trim()
      ? payload.scanMode.trim().slice(0, 40)
      : 'audit';
  const rawBarcode =
    typeof payload.rawBarcode === 'string' && payload.rawBarcode.trim()
      ? payload.rawBarcode.trim().slice(0, 128)
      : String(event.entity_id || '').trim();
  const note =
    typeof payload.note === 'string' && payload.note.trim()
      ? payload.note.trim().slice(0, 500)
      : null;
  const unitResolved = payload.unitResolved === true;

  const entityBarcode = String(event.entity_id || '').trim();
  const resolved =
    resolveScannedProductWithDb(db, entityBarcode) ||
    (rawBarcode && rawBarcode !== entityBarcode
      ? resolveScannedProductWithDb(db, rawBarcode)
      : null);
  let matchedProduct =
    resolved?.product && resolved.product.status !== 'archived'
      ? resolved.product
      : findProductByBarcode(db, entityBarcode);

  let finalCounted = baseCounted;
  if (!unitResolved && resolved?.product) {
    if (resolved.isScale && Number(resolved.qty) > 0) {
      finalCounted = Number((baseCounted * Number(resolved.qty)).toFixed(3));
    } else if (resolved.packParsed && Number(resolved.packParsed.packUnits) > 1) {
      finalCounted = Number((baseCounted * Number(resolved.packParsed.packUnits)).toFixed(3));
    }
  }

  const canonicalBarcode =
    matchedProduct && typeof matchedProduct.barcode === 'string' && matchedProduct.barcode.trim()
      ? matchedProduct.barcode.trim()
      : entityBarcode;

  if (matchedProduct && finalCounted > 0) {
    assertValidQuantityValue(finalCounted, {
      productId: matchedProduct.id,
      isScale: isFractionalUnitType(matchedProduct.unitType) || matchedProduct.isScale === 1,
      unitType: matchedProduct.unitType,
      barcode: matchedProduct.barcode,
      productBarcode: matchedProduct.barcode,
    });
  }

  const baselineStock = matchedProduct
    ? Number(
        location === 'warehouse'
          ? (matchedProduct.warehouseStock ?? 0)
          : (matchedProduct.shopStock ?? 0)
      )
    : null;
  const baselineLedgerId = hasTable(db, 'stock_ledger')
    ? (db.prepare('SELECT COALESCE(MAX(id), 0) AS maxId FROM stock_ledger').get()?.maxId ?? 0)
    : 0;

  const existingByEvent = db
    .prepare('SELECT id FROM pending_mobile_counts WHERE event_id = ?')
    .get(event.event_id);
  if (existingByEvent) {
    return;
  }

  const hasSessionCols = hasColumn(db, 'pending_mobile_counts', 'session_id');
  const nowSec = Math.floor(Date.now() / 1000);

  if (hasSessionCols && sessionId) {
    const existingPendingForSession = db
      .prepare(
        "SELECT id FROM pending_mobile_counts WHERE session_id = ? AND barcode = ? AND status = 'pending'"
      )
      .get(sessionId, canonicalBarcode);

    if (existingPendingForSession) {
      db.prepare(
        `UPDATE pending_mobile_counts
            SET event_id = ?,
                device_id = ?,
                counted_quantity = ?,
                baseline_stock = ?,
                baseline_ledger_id = ?,
                location = ?,
                scan_mode = ?,
                raw_barcode = ?,
                note = COALESCE(?, note),
                updated_at = ?
          WHERE id = ? AND status = 'pending'`
      ).run(
        event.event_id,
        event.device_id,
        finalCounted,
        baselineStock,
        baselineLedgerId,
        location,
        scanMode,
        rawBarcode,
        note,
        nowSec,
        existingPendingForSession.id
      );
      return;
    }

    db.prepare(
      `INSERT INTO pending_mobile_counts (
         event_id, device_id, barcode, counted_quantity, status, created_at,
         baseline_stock, baseline_ledger_id, session_id, location, scan_mode, raw_barcode, note, updated_at
       ) VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      event.event_id,
      event.device_id,
      canonicalBarcode,
      finalCounted,
      eventCreatedAt,
      baselineStock,
      baselineLedgerId,
      sessionId,
      location,
      scanMode,
      rawBarcode,
      note,
      nowSec
    );
    return;
  }

  if (hasColumn(db, 'pending_mobile_counts', 'baseline_stock')) {
    if (hasSessionCols) {
      db.prepare(
        `INSERT OR IGNORE INTO pending_mobile_counts (
           event_id, device_id, barcode, counted_quantity, status, created_at,
           baseline_stock, baseline_ledger_id, session_id, location, scan_mode, raw_barcode, note, updated_at
         ) VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, NULL, ?, ?, ?, ?, ?)`
      ).run(
        event.event_id,
        event.device_id,
        canonicalBarcode,
        finalCounted,
        eventCreatedAt,
        baselineStock,
        baselineLedgerId,
        location,
        scanMode,
        rawBarcode,
        note,
        nowSec
      );
    } else {
      db.prepare(
        `INSERT OR IGNORE INTO pending_mobile_counts
          (event_id, device_id, barcode, counted_quantity, status, created_at, baseline_stock, baseline_ledger_id)
         VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)`
      ).run(
        event.event_id,
        event.device_id,
        canonicalBarcode,
        finalCounted,
        eventCreatedAt,
        baselineStock,
        baselineLedgerId
      );
    }
  } else {
    db.prepare(
      `INSERT OR IGNORE INTO pending_mobile_counts
        (event_id, device_id, barcode, counted_quantity, status, created_at)
       VALUES (?, ?, ?, ?, 'pending', ?)`
    ).run(event.event_id, event.device_id, canonicalBarcode, finalCounted, eventCreatedAt);
  }
}

function processSyncEvent(event) {
  try {
    const payload = JSON.parse(event.payload);
    const eventCreatedAt = parseBoundedTimestamp(event.created_at);

    const processTransaction = db.transaction(() => {
      if (event.entity_type === 'inventory_count') {
        processInventoryCountEvent(event, payload, eventCreatedAt);
      } else if (event.entity_type === 'audit_session') {
        processAuditSessionEvent(event, payload, eventCreatedAt);
      } else if (event.entity_type === 'ghost_item') {
        processGhostItemEvent(event, payload, eventCreatedAt);
      } else if (event.entity_type === 'receiving') {
        throw new Error('RECEIVING_NOT_SUPPORTED');
      } else {
        throw new Error(`UNSUPPORTED_ENTITY_TYPE: ${event.entity_type}`);
      }

      db.prepare(
        `UPDATE sync_events
         SET sync_status = 'processed'
         WHERE event_id = ?`
      ).run(event.event_id);
    });

    processTransaction();

    if (event.entity_type === 'inventory_count') {
      emitMobileCountsSocket({
        action: 'ingested',
        eventId: event.event_id,
        deviceId: event.device_id,
      });
    } else if (event.entity_type === 'audit_session') {
      emitMobileCountsSocket({
        action: 'session_updated',
        sessionId: event.entity_id,
        deviceId: event.device_id,
      });
    } else if (event.entity_type === 'ghost_item') {
      emitMobileCountsSocket({
        action: 'ghost_created',
        barcode: event.entity_id,
        deviceId: event.device_id,
      });
    }
  } catch (error) {
    console.error(`Failed to process event ${event.event_id}:`, error);

    db.prepare(
      `UPDATE sync_events
       SET sync_status = 'failed', error_message = ?
       WHERE event_id = ?`
    ).run(error.message, event.event_id);
  }
}

function startSyncProcessor(intervalMs = 5000) {
  if (syncInterval) return;
  console.log('[Mobile Sync] Processor worker started.');

  syncInterval = setInterval(() => {
    if (isWorking) return;

    isWorking = true;
    try {
      recoverStaleProcessingEvents(300);
      const events = fetchAndLockPendingEvents(50);

      for (const event of events) {
        processSyncEvent(event);
      }
    } catch (err) {
      console.error('Error in Mobile Sync Processor Loop:', err);
    } finally {
      isWorking = false;
    }
  }, intervalMs);
}

function stopSyncProcessor() {
  if (syncInterval) {
    clearInterval(syncInterval);
    syncInterval = null;
    isWorking = false;
    console.log('[Mobile Sync] Processor worker stopped.');
  }
}

module.exports = {
  startSyncProcessor,
  stopSyncProcessor,
  fetchAndLockPendingEvents,
  processSyncEvent,
  recoverStaleProcessingEvents,
};
