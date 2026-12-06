const { db } = require('../db');
const { hasTable, hasColumn } = require('./inventoryAdjustmentLedger');
const { findProductByBarcode } = require('./mobileCountService');
const { assertValidQuantityValue, isFractionalUnitType } = require('../checkoutGuards');

let isWorking = false;
let syncInterval = null;

function fetchAndLockPendingEvents(batchSize = 10) {
  // SQLite RETURNING syntax to lock rows atomically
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

function processSyncEvent(event) {
  try {
    const payload = JSON.parse(event.payload);

    const processTransaction = db.transaction(() => {
      if (event.entity_type === 'inventory_count') {
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
          throw new Error('Invalid inventory_count payload: expected object');
        }
        const rawCounted = payload.counted;
        const isValidCountedType = typeof rawCounted === 'number' || typeof rawCounted === 'string';
        if (!isValidCountedType || (typeof rawCounted === 'string' && rawCounted.trim() === '')) {
          throw new Error(`Invalid counted quantity: ${String(rawCounted)}`);
        }
        const counted = Number(rawCounted);
        if (!Number.isFinite(counted) || counted < 0) {
          throw new Error(`Invalid counted quantity: ${String(rawCounted)}`);
        }

        const nowSec = Math.floor(Date.now() / 1000);
        const MAX_PAST_SKEW_SEC = 365 * 24 * 60 * 60; // 1 year in the past
        const MAX_FUTURE_SKEW_SEC = 24 * 60 * 60; // 24 hours in the future
        let eventCreatedAt = nowSec;
        if (
          event.created_at !== null &&
          event.created_at !== undefined &&
          event.created_at !== ''
        ) {
          const parsedCreatedAt = Number(event.created_at);
          if (!Number.isFinite(parsedCreatedAt)) {
            throw new Error(`Invalid event created_at timestamp: ${String(event.created_at)}`);
          }
          const normalizedCreatedAt = Math.trunc(parsedCreatedAt);
          if (
            normalizedCreatedAt < nowSec - MAX_PAST_SKEW_SEC ||
            normalizedCreatedAt > nowSec + MAX_FUTURE_SKEW_SEC
          ) {
            throw new Error(`Out-of-bounds event created_at timestamp: ${normalizedCreatedAt}`);
          }
          eventCreatedAt = normalizedCreatedAt;
        }

        const matchedProduct = findProductByBarcode(db, event.entity_id);
        if (matchedProduct && counted > 0) {
          assertValidQuantityValue(counted, {
            productId: matchedProduct.id,
            isScale: isFractionalUnitType(matchedProduct.unitType) || matchedProduct.isScale === 1,
            unitType: matchedProduct.unitType,
            barcode: matchedProduct.barcode,
            productBarcode: matchedProduct.barcode,
          });
        }
        const baselineStock = matchedProduct ? Number(matchedProduct.shopStock ?? 0) : null;
        const baselineLedgerId = hasTable(db, 'stock_ledger')
          ? (db.prepare('SELECT COALESCE(MAX(id), 0) AS maxId FROM stock_ledger').get()?.maxId ?? 0)
          : 0;

        // Insert into pending_mobile_counts (idempotent on event_id)
        if (hasColumn(db, 'pending_mobile_counts', 'baseline_stock')) {
          db.prepare(
            `INSERT OR IGNORE INTO pending_mobile_counts
              (event_id, device_id, barcode, counted_quantity, status, created_at, baseline_stock, baseline_ledger_id)
             VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)`
          ).run(
            event.event_id,
            event.device_id,
            event.entity_id,
            counted,
            eventCreatedAt,
            baselineStock,
            baselineLedgerId
          );
        } else {
          db.prepare(
            `INSERT OR IGNORE INTO pending_mobile_counts
              (event_id, device_id, barcode, counted_quantity, status, created_at)
             VALUES (?, ?, ?, ?, 'pending', ?)`
          ).run(event.event_id, event.device_id, event.entity_id, counted, eventCreatedAt);
        }
      } else if (event.entity_type === 'receiving') {
        throw new Error('RECEIVING_NOT_SUPPORTED');
      } else {
        throw new Error(`UNSUPPORTED_ENTITY_TYPE: ${event.entity_type}`);
      }

      const markProcessed = db.prepare(`
        UPDATE sync_events 
        SET sync_status = 'processed' 
        WHERE event_id = ?
      `);
      markProcessed.run(event.event_id);
    });

    processTransaction();
    if (event.entity_type === 'inventory_count') {
      try {
        require('./socketService').emit('mobile_counts_updated', {
          action: 'ingested',
          eventId: event.event_id,
          deviceId: event.device_id,
        });
      } catch {
        // non-fatal when socket isn't initialized in unit tests
      }
    }
  } catch (error) {
    console.error(`Failed to process event ${event.event_id}:`, error);

    const markFailed = db.prepare(`
      UPDATE sync_events 
      SET sync_status = 'failed', error_message = ?
      WHERE event_id = ?
    `);
    markFailed.run(error.message, event.event_id);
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
      const events = fetchAndLockPendingEvents(10);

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
