const { db } = require('../db');
const { hasTable, hasColumn } = require('./inventoryAdjustmentLedger');
const { findProductByBarcode } = require('./mobileCountService');
const { resolveMergedProductId } = require('./productMergeService');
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

function emitMobileCountsSocket(payload, eventName = 'mobile_counts_updated') {
  try {
    require('./socketService').emit(eventName, payload);
  } catch {
    // non-fatal when socket isn't initialized in unit tests
  }
}

function productMatchesBarcode(product, rawBarcode) {
  if (!product || !rawBarcode) return false;
  const clean = String(rawBarcode).trim();
  if (!clean) return false;
  if (product.barcode && String(product.barcode).trim() === clean) return true;
  if (product.wholesaleBarcode && String(product.wholesaleBarcode).trim() === clean) return true;
  if (product.metadata) {
    try {
      const meta =
        typeof product.metadata === 'string' ? JSON.parse(product.metadata) : product.metadata;
      if (
        Array.isArray(meta?.additionalBarcodes) &&
        meta.additionalBarcodes.some(b => String(b || '').trim() === clean)
      ) {
        return true;
      }
      if (
        Array.isArray(meta?.packTiers) &&
        meta.packTiers.some(t => String(t?.barcode || '').trim() === clean)
      ) {
        return true;
      }
    } catch {
      /* ignore malformed metadata */
    }
  }
  return false;
}

function resolveProductForMobileEvent(dbInstance, { productId, barcode }) {
  const cleanBarcode =
    typeof barcode === 'string' && barcode.trim()
      ? barcode.trim()
      : barcode !== undefined && barcode !== null
        ? String(barcode).trim()
        : '';

  if (productId !== undefined && productId !== null && productId !== '') {
    const numId = Number(productId);
    if (Number.isInteger(numId) && numId > 0) {
      const resolvedId = resolveMergedProductId(dbInstance, numId);
      const byId = dbInstance
        .prepare("SELECT * FROM products WHERE id = ? AND (status IS NULL OR status != 'deleted')")
        .get(resolvedId);
      if (byId) {
        // Guard against post-Go-Live productId remapping collision: when both productId and barcode
        // are provided, require barcode parity before trusting numeric ID alone.
        if (!cleanBarcode || productMatchesBarcode(byId, cleanBarcode)) {
          return byId;
        }
      }
    }
  }
  if (cleanBarcode) {
    return findProductByBarcode(dbInstance, cleanBarcode);
  }
  return null;
}

function processReceivingEvent(event, payload, eventCreatedAt) {
  if (!hasTable(db, 'pending_mobile_receipts')) {
    throw new Error('RECEIVING_TABLE_MISSING');
  }
  const rawItems = Array.isArray(payload?.items) ? payload.items : [];
  if (rawItems.length === 0) {
    throw new Error('receiving requires non-empty payload.items');
  }

  const rawEntityPo =
    typeof event.entity_id === 'string' &&
    event.entity_id.trim() &&
    !event.entity_id.trim().startsWith('ADHOC-')
      ? event.entity_id.trim().slice(0, 128)
      : null;
  const poId =
    typeof payload?.poId === 'string' && payload.poId.trim()
      ? payload.poId.trim().slice(0, 128)
      : typeof payload?.po_id === 'string' && payload.po_id.trim()
        ? payload.po_id.trim().slice(0, 128)
        : rawEntityPo;
  const supplierId =
    typeof payload?.supplierId === 'string' && payload.supplierId.trim()
      ? payload.supplierId.trim().slice(0, 128)
      : typeof payload?.supplier_id === 'string' && payload.supplier_id.trim()
        ? payload.supplier_id.trim().slice(0, 128)
        : null;
  const location = payload?.location === 'warehouse' ? 'warehouse' : 'shop';
  const notes =
    typeof payload?.notes === 'string' && payload.notes.trim()
      ? payload.notes.trim().slice(0, 500)
      : null;

  const normalizedItems = rawItems.map(item => {
    const prod = resolveProductForMobileEvent(db, {
      productId: item?.productId ?? item?.id,
      barcode: item?.barcode || item?.rawBarcode,
    });
    // Contract M2: mobile converts pack/weight to baseUnitsQty before push; server NEVER re-multiplies.
    const baseUnitsQty = Number(item?.baseUnitsQty ?? item?.qty ?? item?.quantity);
    if (!Number.isFinite(baseUnitsQty) || baseUnitsQty <= 0) {
      throw new Error(`Invalid receiving baseUnitsQty: ${String(item?.baseUnitsQty ?? item?.qty)}`);
    }
    if (prod) {
      assertValidQuantityValue(baseUnitsQty, {
        productId: prod.id,
        isScale: isFractionalUnitType(prod.unitType) || prod.isScale === 1,
        unitType: prod.unitType,
        barcode: prod.barcode,
        productBarcode: prod.barcode,
      });
    }
    const itemLocation =
      item?.location === 'warehouse' || item?.location === 'shop' ? item.location : location;
    const batchNumber =
      (item?.batchNumber ?? item?.batchNo ?? '').toString().trim().slice(0, 64) || null;
    const expiryDate = (item?.expiryDate ?? '').toString().trim().slice(0, 32) || null;
    return {
      productId: prod?.id ?? item?.productId ?? null,
      barcode:
        (prod?.barcode && String(prod.barcode).trim()) ||
        (item?.barcode ? String(item.barcode).trim() : null) ||
        null,
      rawBarcode: item?.rawBarcode ? String(item.rawBarcode).trim().slice(0, 128) : null,
      productName: prod?.name ?? (item?.productName ? String(item.productName).trim() : null),
      baseUnitsQty,
      unitResolved: true,
      location: itemLocation,
      ...(batchNumber ? { batchNumber } : {}),
      ...(expiryDate ? { expiryDate } : {}),
    };
  });

  db.prepare(
    `INSERT OR IGNORE INTO pending_mobile_receipts (
       event_id, device_id, po_id, supplier_id, location, items_json, notes, status, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
  ).run(
    event.event_id,
    event.device_id,
    poId,
    supplierId,
    location,
    JSON.stringify(normalizedItems),
    notes,
    eventCreatedAt
  );
}

function processTransferEvent(event, payload, eventCreatedAt) {
  if (!hasTable(db, 'pending_mobile_transfers')) {
    throw new Error('TRANSFER_TABLE_MISSING');
  }
  const fromLocation = payload?.fromLocation === 'warehouse' ? 'warehouse' : 'shop';
  const toLocation = payload?.toLocation === 'warehouse' ? 'warehouse' : 'shop';
  if (fromLocation === toLocation) {
    throw new Error('transfer requires different fromLocation and toLocation');
  }
  const requestedQty = Number(
    payload?.requestedQty ?? payload?.baseUnitsQty ?? payload?.qty ?? payload?.quantity
  );
  if (!Number.isFinite(requestedQty) || requestedQty <= 0) {
    throw new Error(`Invalid transfer quantity: ${String(requestedQty)}`);
  }

  const rawBarcode = String(payload?.barcode || event.entity_id || '').trim();
  const matchedProduct = resolveProductForMobileEvent(db, {
    productId: payload?.productId,
    barcode: rawBarcode,
  });

  if (matchedProduct) {
    assertValidQuantityValue(requestedQty, {
      productId: matchedProduct.id,
      isScale: isFractionalUnitType(matchedProduct.unitType) || matchedProduct.isScale === 1,
      unitType: matchedProduct.unitType,
      barcode: matchedProduct.barcode,
      productBarcode: matchedProduct.barcode,
    });
  }

  const canonicalBarcode =
    matchedProduct && typeof matchedProduct.barcode === 'string' && matchedProduct.barcode.trim()
      ? matchedProduct.barcode.trim()
      : rawBarcode;

  const baselineSourceStock = matchedProduct
    ? Number(
        fromLocation === 'warehouse'
          ? (matchedProduct.warehouseStock ?? 0)
          : (matchedProduct.shopStock ?? 0)
      )
    : null;
  const baselineLedgerId = hasTable(db, 'stock_ledger')
    ? (db.prepare('SELECT COALESCE(MAX(id), 0) AS maxId FROM stock_ledger').get()?.maxId ?? 0)
    : 0;
  const batchNumber =
    typeof payload?.batchNumber === 'string' && payload.batchNumber.trim()
      ? payload.batchNumber.trim().slice(0, 64)
      : null;
  const notes =
    typeof payload?.notes === 'string' && payload.notes.trim()
      ? payload.notes.trim().slice(0, 500)
      : null;

  db.prepare(
    `INSERT OR IGNORE INTO pending_mobile_transfers (
       event_id, device_id, product_id, barcode, from_location, to_location,
       requested_quantity, batch_number, baseline_source_stock, baseline_ledger_id,
       notes, status, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
  ).run(
    event.event_id,
    event.device_id,
    matchedProduct?.id ?? null,
    canonicalBarcode,
    fromLocation,
    toLocation,
    requestedQty,
    batchNumber,
    baselineSourceStock,
    baselineLedgerId,
    notes,
    eventCreatedAt
  );
}

function processProductEditEvent(event, payload, eventCreatedAt) {
  if (!hasTable(db, 'pending_mobile_product_edits')) {
    throw new Error('PRODUCT_EDIT_TABLE_MISSING');
  }
  const rawBarcode = String(payload?.barcode || event.entity_id || '').trim();
  const matchedProduct = resolveProductForMobileEvent(db, {
    productId: payload?.productId,
    barcode: rawBarcode,
  });
  const canonicalBarcode =
    matchedProduct && typeof matchedProduct.barcode === 'string' && matchedProduct.barcode.trim()
      ? matchedProduct.barcode.trim()
      : rawBarcode;

  const { toCents } = require('../money');
  const sellPriceCents =
    payload?.proposedSellPriceCents !== undefined && payload?.proposedSellPriceCents !== null
      ? Math.round(Number(payload.proposedSellPriceCents))
      : payload?.proposedSellPrice !== undefined && payload?.proposedSellPrice !== null
        ? toCents(Number(payload.proposedSellPrice))
        : null;
  const wholesalePriceCents =
    payload?.proposedWholesalePriceCents !== undefined &&
    payload?.proposedWholesalePriceCents !== null
      ? Math.round(Number(payload.proposedWholesalePriceCents))
      : payload?.proposedWholesalePrice !== undefined && payload?.proposedWholesalePrice !== null
        ? toCents(Number(payload.proposedWholesalePrice))
        : null;
  const additionalBarcode =
    typeof payload?.proposedAdditionalBarcode === 'string' &&
    payload.proposedAdditionalBarcode.trim()
      ? payload.proposedAdditionalBarcode.trim().slice(0, 64)
      : null;
  const notes =
    typeof payload?.notes === 'string' && payload.notes.trim()
      ? payload.notes.trim().slice(0, 500)
      : null;

  if (
    (sellPriceCents === null || sellPriceCents <= 0) &&
    (wholesalePriceCents === null || wholesalePriceCents <= 0) &&
    !additionalBarcode
  ) {
    throw new Error('product_edit requires proposed price or additional barcode');
  }

  db.prepare(
    `INSERT OR IGNORE INTO pending_mobile_product_edits (
       event_id, device_id, product_id, barcode,
       proposed_sell_price_cents, proposed_wholesale_price_cents,
       proposed_additional_barcode, notes, status, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
  ).run(
    event.event_id,
    event.device_id,
    matchedProduct?.id ?? null,
    canonicalBarcode,
    sellPriceCents,
    wholesalePriceCents,
    additionalBarcode,
    notes,
    eventCreatedAt
  );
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
  if (imageBase64 && Buffer.byteLength(imageBase64, 'utf8') > 1_572_864) {
    throw new Error('ghost_item imageBase64 exceeds 1.5MB limit');
  }
  const createdAtIso = new Date(eventCreatedAt * 1000).toISOString();
  const cleanEventId =
    typeof event.event_id === 'string' && event.event_id.trim()
      ? event.event_id.trim().slice(0, 128)
      : null;

  if (hasColumn(db, 'ghost_items', 'suggested_name') && hasColumn(db, 'ghost_items', 'event_id')) {
    db.prepare(
      `INSERT OR IGNORE INTO ghost_items (
         barcode, imageBase64, device_id, session_id, notes, suggested_name, suggested_price_cents, counted_quantity, status, createdAt, event_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
    ).run(
      barcode,
      imageBase64,
      event.device_id,
      sessionId,
      notes,
      suggestedName,
      suggestedPriceCents,
      countedQuantity,
      createdAtIso,
      cleanEventId
    );
  } else if (hasColumn(db, 'ghost_items', 'suggested_name')) {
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
    const supersedesEventId =
      typeof payload.supersedesEventId === 'string' && payload.supersedesEventId.trim()
        ? payload.supersedesEventId.trim().slice(0, 128)
        : null;
    if (hasSessionCols) {
      if (supersedesEventId) {
        // Deduplicate in-flight/post-sync rotated replacement counts explicitly marked with
        // supersedesEventId so edited free counts update in place without overwriting independent scans.
        const existingFreePending =
          db
            .prepare(
              `SELECT id FROM pending_mobile_counts
                WHERE session_id IS NULL
                  AND device_id = ?
                  AND event_id = ?
                  AND status = 'pending'
                LIMIT 1`
            )
            .get(event.device_id, supersedesEventId) ||
          db
            .prepare(
              `SELECT id FROM pending_mobile_counts
                WHERE session_id IS NULL
                  AND device_id = ?
                  AND barcode = ?
                  AND COALESCE(location, 'shop') = ?
                  AND status = 'pending'
                ORDER BY id DESC
                LIMIT 1`
            )
            .get(event.device_id, canonicalBarcode, location);
        if (existingFreePending) {
          db.prepare(
            `UPDATE pending_mobile_counts
                SET event_id = ?,
                    counted_quantity = ?,
                    baseline_stock = ?,
                    baseline_ledger_id = ?,
                    scan_mode = ?,
                    raw_barcode = ?,
                    note = COALESCE(?, note),
                    updated_at = ?
              WHERE id = ? AND status = 'pending'`
          ).run(
            event.event_id,
            finalCounted,
            baselineStock,
            baselineLedgerId,
            scanMode,
            rawBarcode,
            note,
            nowSec,
            existingFreePending.id
          );
          return;
        }
      }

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

function processDamageWriteoffEvent(event, payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Invalid damage_writeoff payload: expected object');
  }
  const rawBarcode = String(payload.barcode || event.entity_id || '').trim();
  const matchedProduct = resolveProductForMobileEvent(db, {
    productId: payload.productId ?? payload.product_id,
    barcode: rawBarcode,
  });
  const qty = Number(payload.baseUnitsQty ?? payload.qty ?? payload.quantity);
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new Error(`Invalid damage_writeoff quantity: ${String(qty)}`);
  }
  if (!matchedProduct && !rawBarcode) {
    throw new Error('damage_writeoff requires productId or barcode');
  }
  if (matchedProduct) {
    assertValidQuantityValue(qty, {
      productId: matchedProduct.id,
      isScale: isFractionalUnitType(matchedProduct.unitType) || matchedProduct.isScale === 1,
      unitType: matchedProduct.unitType,
      barcode: matchedProduct.barcode,
      productBarcode: matchedProduct.barcode,
    });
  }
  const location = payload.location === 'warehouse' ? 'warehouse' : 'shop';
  const batchNumber =
    typeof payload.batchNumber === 'string' && payload.batchNumber.trim()
      ? payload.batchNumber.trim().slice(0, 64)
      : null;
  const expiryDate =
    typeof payload.expiryDate === 'string' && payload.expiryDate.trim()
      ? payload.expiryDate.trim().slice(0, 32)
      : null;
  const reason =
    typeof payload.reason === 'string' && payload.reason.trim()
      ? payload.reason.trim().slice(0, 500)
      : 'تالف / منتهي الصلاحية';

  const normalizedPayload = {
    ...payload,
    productId: matchedProduct?.id ?? payload.productId ?? null,
    barcode:
      (matchedProduct?.barcode && String(matchedProduct.barcode).trim()) || rawBarcode || null,
    productName: matchedProduct?.name ?? payload.productName ?? null,
    baseUnitsQty: Number(qty.toFixed(3)),
    location,
    ...(batchNumber ? { batchNumber } : {}),
    ...(expiryDate ? { expiryDate } : {}),
    reason,
  };

  db.prepare(
    `UPDATE sync_events
     SET payload = ?, sync_status = 'pending_approval', error_message = NULL
     WHERE event_id = ?`
  ).run(JSON.stringify(normalizedPayload), event.event_id);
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
        processReceivingEvent(event, payload, eventCreatedAt);
      } else if (event.entity_type === 'transfer') {
        processTransferEvent(event, payload, eventCreatedAt);
      } else if (event.entity_type === 'product_edit') {
        processProductEditEvent(event, payload, eventCreatedAt);
      } else if (event.entity_type === 'damage_writeoff') {
        processDamageWriteoffEvent(event, payload);
        return;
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
    } else if (event.entity_type === 'receiving') {
      emitMobileCountsSocket(
        {
          action: 'ingested',
          eventId: event.event_id,
          deviceId: event.device_id,
        },
        'mobile_po_receipts_updated'
      );
    } else if (event.entity_type === 'transfer') {
      emitMobileCountsSocket(
        {
          action: 'ingested',
          eventId: event.event_id,
          deviceId: event.device_id,
        },
        'mobile_transfers_updated'
      );
    } else if (event.entity_type === 'product_edit') {
      emitMobileCountsSocket(
        {
          action: 'ingested',
          eventId: event.event_id,
          deviceId: event.device_id,
        },
        'mobile_product_edits_updated'
      );
    } else if (event.entity_type === 'damage_writeoff') {
      emitMobileCountsSocket(
        {
          action: 'ingested',
          eventId: event.event_id,
          deviceId: event.device_id,
        },
        'mobile_writeoffs_updated'
      );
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
  productMatchesBarcode,
};
