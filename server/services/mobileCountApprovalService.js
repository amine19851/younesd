const crypto = require('crypto');
const { hasTable, hasColumn } = require('./inventoryAdjustmentLedger');
const { detectStaleMobileCount } = require('./mobileCountService');
const { deductBatchFEFO, restoreBatchFEFO } = require('./fefoService');
const { reconcileBatchesAfterStockChange } = require('./costingService');
const { isCompositeProductRow, isProductDeletedOrArchived } = require('./barcodeUniquenessService');
const { assertValidQuantityValue, isFractionalUnitType } = require('../checkoutGuards');
const { getNowAlgiersStamp } = require('../utils/time');
const { toCents, fromCents, mulCents } = require('../money');
const { ceilToDinarCents } = require('../settlementRounding');

/**
 * Shared atomic helper to approve one pending mobile count (shop or warehouse),
 * update FEFO batches, stock_ledger, inventory_adjustments, documents, and balanced ledger entries.
 * Must be invoked inside an active `db.transaction(...)`.
 */
function applyApprovedMobileCount({
  db,
  countRow,
  product,
  actor = 'admin',
  forceApprove = false,
  resolutionMode = null,
  countedQuantityOverride,
  sourceLabel = 'Mobile Count Approval',
}) {
  if (isProductDeletedOrArchived(product)) {
    const err = new Error(`الصنف "${product.name}" محذوف أو مؤرشف ولا يمكن اعتماد جرده`);
    err.statusCode = 400;
    throw err;
  }
  if (isCompositeProductRow(product)) {
    const err = new Error(`الصنف "${product.name}" مركّب ولا يمكن جرده مباشرةً`);
    err.statusCode = 400;
    throw err;
  }

  const normalizedMode =
    resolutionMode === 'variance' || resolutionMode === 'overwrite' ? resolutionMode : null;
  const staleCheck = detectStaleMobileCount(db, countRow, product);
  if (!forceApprove && !normalizedMode && staleCheck.stale) {
    return { ok: false, stale: true, staleCheck };
  }

  let finalCountedQty = Number(countRow.counted_quantity);
  if (countedQuantityOverride !== undefined && countedQuantityOverride !== null) {
    const parsedOverride = Number(countedQuantityOverride);
    if (!Number.isFinite(parsedOverride) || parsedOverride < 0) {
      const err = new Error('Invalid countedQuantity override');
      err.statusCode = 400;
      throw err;
    }
    if (parsedOverride > 0) {
      assertValidQuantityValue(parsedOverride, {
        productId: product.id,
        isScale: isFractionalUnitType(product.unitType) || product.isScale === 1,
        unitType: product.unitType,
        barcode: product.barcode,
        productBarcode: product.barcode,
      });
    }
    finalCountedQty = parsedOverride;
  }

  const location = countRow.location === 'warehouse' ? 'warehouse' : 'shop';
  const oldShop = Number(product.shopStock || 0);
  const oldWarehouse = Number(product.warehouseStock || 0);
  const currentLocationStock = location === 'warehouse' ? oldWarehouse : oldShop;

  // Owner Decision 1: `variance` mode preserves concurrent POS sales by applying net counted variance onto current stock
  let appliedQty = finalCountedQty;
  if (normalizedMode === 'variance') {
    const effectiveBaseline =
      staleCheck.historicalBaseline !== null && staleCheck.historicalBaseline !== undefined
        ? Number(staleCheck.historicalBaseline)
        : staleCheck.baselineStock !== null && staleCheck.baselineStock !== undefined
          ? Number(staleCheck.baselineStock)
          : currentLocationStock;
    const netVariance = finalCountedQty - effectiveBaseline;
    appliedQty = Math.max(0, Number((currentLocationStock + netVariance).toFixed(3)));
  }

  const updateRes = db
    .prepare(
      `UPDATE pending_mobile_counts
       SET status = 'approved', counted_quantity = ?, processed_at = CAST(strftime('%s', 'now') AS INTEGER)
       WHERE id = ? AND status = 'pending'`
    )
    .run(appliedQty, countRow.id);

  if (updateRes.changes === 0) {
    return { ok: false, alreadyProcessed: true };
  }

  const newShop = location === 'shop' ? appliedQty : oldShop;
  const newWarehouse = location === 'warehouse' ? appliedQty : oldWarehouse;
  const diffShop = newShop - oldShop;
  const diffWarehouse = newWarehouse - oldWarehouse;
  const locationDiff = location === 'warehouse' ? diffWarehouse : diffShop;
  const nextTotal = newShop + newWarehouse;
  const rawMin = product.minStock;
  const minThreshold =
    rawMin === 0 ? 0 : rawMin != null && Number(rawMin) > 0 ? Number(rawMin) : 10;
  const newStatus =
    nextTotal <= 0 ? 'out' : minThreshold > 0 && nextTotal <= minThreshold ? 'low' : 'good';

  db.prepare(
    "UPDATE products SET shopStock = ?, warehouseStock = ?, status = ?, updated_at = datetime('now') WHERE id = ?"
  ).run(newShop, newWarehouse, newStatus, product.id);

  if (locationDiff > 0) {
    restoreBatchFEFO(db, product.id, locationDiff, [], { location });
  } else if (locationDiff < 0) {
    deductBatchFEFO(db, product.id, Math.abs(locationDiff), {
      allowExpired: true,
      location,
    });
  }
  reconcileBatchesAfterStockChange(db, {
    productId: product.id,
    newShopStock: newShop,
    newWarehouseStock: newWarehouse,
  });

  if (locationDiff !== 0) {
    const dbModule = require('../db');
    const nowStr = getNowAlgiersStamp();
    const docRef = `MOB-COUNT-${countRow.id}`;
    const valuationRateCents =
      product.buyPriceCents != null ? product.buyPriceCents : toCents(product.buyPrice || 0);
    const rawValueDiffCents = mulCents(valuationRateCents, locationDiff);
    const wholeDinarValueDiffCents =
      rawValueDiffCents === 0
        ? 0
        : Math.sign(rawValueDiffCents) * ceilToDinarCents(Math.abs(rawValueDiffCents));
    const valueDiff = fromCents(wholeDinarValueDiffCents);
    const sessionId =
      typeof countRow.session_id === 'string' && countRow.session_id.trim()
        ? countRow.session_id.trim()
        : `MOB-SESSION-${countRow.device_id}`;

    if (hasTable(db, 'inventory_adjustments')) {
      const reasonPrefix =
        sourceLabel === 'Mobile Bulk Count Approval' ? 'جرد هاتف جماعي' : 'جرد هاتف';
      db.prepare(
        `INSERT INTO inventory_adjustments
          (productId, oldShop, oldWarehouse, countedShop, countedWarehouse, diffShop, diffWarehouse, valueDiff, valueDiffCents, reason, created_by, sessionId, idempotencyKey)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
      ).run(
        product.id,
        oldShop,
        oldWarehouse,
        newShop,
        newWarehouse,
        diffShop,
        diffWarehouse,
        valueDiff,
        wholeDinarValueDiffCents,
        `${reasonPrefix} (${location === 'warehouse' ? 'المستودع' : 'المحل'} - ${countRow.device_id})`,
        actor || 'admin',
        sessionId,
        docRef
      );
    }

    if (typeof dbModule.recordStockLedgerEntry === 'function') {
      dbModule.recordStockLedgerEntry(db, {
        productId: product.id,
        location,
        qtyChange: locationDiff,
        valuationRateCents,
        voucherType: 'Stock Reconciliation',
        voucherRef: docRef,
        createdBy: actor || 'admin',
      });
    }

    if (valueDiff !== 0) {
      const absValue = Math.abs(valueDiff);
      const absValueCents = Math.abs(wholeDinarValueDiffCents);
      const ledUid = crypto.randomUUID();

      if (hasTable(db, 'documents')) {
        const docDetails = JSON.stringify({
          source: sourceLabel,
          location,
          sessionId,
          productId: product.id,
          deviceId: countRow.device_id,
          oldShop,
          oldWarehouse,
          counted: appliedQty,
          rawCounted: finalCountedQty,
          ...(normalizedMode ? { resolutionMode: normalizedMode } : {}),
          diff: locationDiff,
          direction: valueDiff > 0 ? 'increase' : 'decrease',
        });
        const docMeta = JSON.stringify({
          voucherType: 'Stock Reconciliation',
          productId: product.id,
          mobileCountId: Number(countRow.id),
          location,
          sessionId,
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

      const insertLedger = db.prepare(
        'INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      if (valueDiff < 0) {
        insertLedger.run(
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
        insertLedger.run(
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
        insertLedger.run(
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
        insertLedger.run(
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

  return {
    ok: true,
    countId: Number(countRow.id),
    productId: product.id,
    location,
    countedQuantity: appliedQty,
    rawCountedQuantity: finalCountedQty,
    resolutionMode: normalizedMode || (forceApprove ? 'overwrite' : 'exact'),
    diff: locationDiff,
  };
}

module.exports = {
  applyApprovedMobileCount,
};
