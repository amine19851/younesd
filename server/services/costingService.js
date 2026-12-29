const AppError = require('../errors/AppError');
const {
  syncProductExpiryBatchesMirror,
  deductBatchFEFO,
  restoreBatchFEFO,
} = require('./fefoService');
const { hasTable } = require('./inventoryAdjustmentLedger');

function parseBatchesList(raw) {
  if (!raw) return [];
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return Array.isArray(raw) ? raw : [];
}

/**
 * Weighted Average Cost (WAC) in integer cents.
 */
function computeWeightedAverageCostCents({
  existingQty,
  existingCostCents,
  addedQty,
  addedCostCents,
}) {
  const curQty = Math.max(0, Number(existingQty) || 0);
  const addQty = Number(addedQty) || 0;
  const curCost = Math.max(0, Math.round(Number(existingCostCents) || 0));
  const addCost = Math.max(0, Math.round(Number(addedCostCents) || 0));
  if (addQty <= 0) return curCost;
  if (curQty <= 0) return addCost;
  return Math.round((curQty * curCost + addQty * addCost) / (curQty + addQty));
}

/**
 * Merges incoming expiry batches into existing batches, keyed by (batchNo, location)
 * and adding quantities instead of overwriting existing batch quantities.
 */
function mergeExpiryBatchesWithLocation(existingRaw, incomingRaw, defaultLoc = 'shop') {
  const merged = parseBatchesList(existingRaw).map(b => ({
    ...b,
    location:
      b?.location === 'warehouse' ? 'warehouse' : b?.location === 'shop' ? 'shop' : defaultLoc,
  }));
  const incoming = parseBatchesList(incomingRaw);

  for (const b of incoming) {
    if (!b || !b.batchNo || !b.expiryDate) continue;
    const bLoc =
      b.location === 'warehouse' ? 'warehouse' : b.location === 'shop' ? 'shop' : defaultLoc;
    const addQty = Number(b.qty) || 0;
    const idx = merged.findIndex(
      mb => mb.batchNo === b.batchNo && (mb.location || defaultLoc) === bLoc
    );
    if (idx >= 0) {
      merged[idx] = {
        ...merged[idx],
        qty: (Number(merged[idx].qty) || 0) + addQty,
        expiryDate: b.expiryDate || merged[idx].expiryDate,
        location: bLoc,
      };
    } else {
      merged.push({
        ...b,
        qty: addQty,
        location: bLoc,
      });
    }
  }

  return merged;
}

/**
 * Transfers FEFO batch quantities between 'shop' and 'warehouse' without inventing batches
 * for products that do not track expiryBatches.
 */
function transferBatchesBetweenLocations(
  dbInstance,
  { productId, fromLocation, toLocation, qty, batchNumber = null, allowExpired = false }
) {
  const transferQty = Number(qty) || 0;
  if (transferQty <= 0 || fromLocation === toLocation || !hasTable(dbInstance, 'product_batches')) {
    return { transferredQty: 0, allocations: [] };
  }

  const cleanBatch =
    typeof batchNumber === 'string' && batchNumber.trim() ? batchNumber.trim() : null;
  const reqCents = Math.round(transferQty * 100);

  if (cleanBatch) {
    const expiryClause = allowExpired ? '' : "AND expiryDate >= date('now', 'localtime')";
    const batchRow = dbInstance
      .prepare(
        `SELECT COALESCE(SUM(quantityCents), 0) AS totalCents
         FROM product_batches
         WHERE productId = ? AND COALESCE(location, 'shop') = ? AND batchNumber = ? ${expiryClause} AND quantityCents > 0`
      )
      .get(productId, fromLocation, cleanBatch);
    const batchAvailableCents = Number(batchRow?.totalCents || 0);
    if (batchAvailableCents < reqCents) {
      throw new AppError(
        `الكمية المتاحة في الدفعة "${cleanBatch}" بالمصدر (${batchAvailableCents / 100}) غير كافية لتحويل ${transferQty}`,
        409,
        'INSUFFICIENT_BATCH_STOCK',
        'batchNumber',
        { batchNumber: cleanBatch, available: batchAvailableCents / 100, requested: transferQty }
      );
    }
    const batchAllocs = deductBatchFEFO(dbInstance, productId, transferQty, {
      allowExpired,
      location: fromLocation,
      batchNumber: cleanBatch,
    });
    if (Array.isArray(batchAllocs) && batchAllocs.length > 0) {
      restoreBatchFEFO(
        dbInstance,
        productId,
        transferQty,
        batchAllocs.map(a => ({ ...a, batchId: null, location: toLocation })),
        { location: toLocation }
      );
    }
    syncProductExpiryBatchesMirror(dbInstance, productId);
    return { transferredQty: transferQty, allocations: batchAllocs };
  }

  const validRow = dbInstance
    .prepare(
      `SELECT COALESCE(SUM(quantityCents), 0) as totalCents
       FROM product_batches
       WHERE productId = ? AND COALESCE(location, 'shop') = ? AND quantityCents > 0 AND expiryDate >= date('now', 'localtime')`
    )
    .get(productId, fromLocation);
  const validAvailableCents = Number(validRow?.totalCents || 0);

  if (!allowExpired) {
    const expiredRow = dbInstance
      .prepare(
        `SELECT COALESCE(SUM(quantityCents), 0) as totalCents
         FROM product_batches
         WHERE productId = ? AND COALESCE(location, 'shop') = ? AND quantityCents > 0 AND expiryDate < date('now', 'localtime')`
      )
      .get(productId, fromLocation);
    const expiredAvailableCents = Number(expiredRow?.totalCents || 0);
    const reqCents = Math.round(transferQty * 100);
    if (expiredAvailableCents > 0 && validAvailableCents < reqCents) {
      const err = new AppError(
        'لا يمكن تحويل دفعات منتهية الصلاحية دون تأكيد صريح (allowExpired)',
        409,
        'EXPIRED_BATCH_TRANSFER_BLOCKED'
      );
      err.status = 409;
      throw err;
    }
  }

  let remainingQty = transferQty;
  const allAllocs = [];

  if (validAvailableCents > 0) {
    const takeValidQty = Math.min(remainingQty, validAvailableCents / 100);
    const validAllocs = deductBatchFEFO(dbInstance, productId, takeValidQty, {
      allowExpired: false,
      location: fromLocation,
    });
    if (Array.isArray(validAllocs) && validAllocs.length > 0) {
      const movedValidCents = validAllocs.reduce((sum, a) => sum + Number(a.qtyCents || 0), 0);
      allAllocs.push(...validAllocs);
      remainingQty = Math.max(0, Number((remainingQty - movedValidCents / 100).toFixed(4)));
    }
  }

  if (allowExpired && remainingQty > 1e-6) {
    const expRow = dbInstance
      .prepare(
        `SELECT COALESCE(SUM(quantityCents), 0) as totalCents
         FROM product_batches
         WHERE productId = ? AND COALESCE(location, 'shop') = ? AND quantityCents > 0`
      )
      .get(productId, fromLocation);
    const expAvailableCents = Number(expRow?.totalCents || 0);
    if (expAvailableCents > 0) {
      const takeExpQty = Math.min(remainingQty, expAvailableCents / 100);
      const expAllocs = deductBatchFEFO(dbInstance, productId, takeExpQty, {
        allowExpired: true,
        location: fromLocation,
      });
      if (Array.isArray(expAllocs) && expAllocs.length > 0) {
        allAllocs.push(...expAllocs);
      }
    }
  }

  const totalMovedQty = allAllocs.reduce((sum, a) => sum + Number(a.qtyCents || 0), 0) / 100;
  if (allAllocs.length > 0 && totalMovedQty > 0) {
    restoreBatchFEFO(
      dbInstance,
      productId,
      totalMovedQty,
      allAllocs.map(a => ({ ...a, batchId: null, location: toLocation })),
      { location: toLocation }
    );
  }
  syncProductExpiryBatchesMirror(dbInstance, productId);
  return { transferredQty: totalMovedQty, allocations: allAllocs };
}

/**
 * Ensures active product_batches totals per location do not exceed adjusted/reconciled product stock.
 */
function reconcileBatchesAfterStockChange(
  dbInstance,
  { productId, newShopStock, newWarehouseStock }
) {
  if (!hasTable(dbInstance, 'product_batches')) return;

  const targets = [
    { loc: 'shop', stock: Math.max(0, Number(newShopStock) || 0) },
    { loc: 'warehouse', stock: Math.max(0, Number(newWarehouseStock) || 0) },
  ];

  let touched = false;
  for (const { loc, stock } of targets) {
    const row = dbInstance
      .prepare(
        `SELECT COALESCE(SUM(quantityCents), 0) as totalCents
         FROM product_batches
         WHERE productId = ? AND COALESCE(location, 'shop') = ? AND quantityCents > 0`
      )
      .get(productId, loc);
    const totalBatchCents = Number(row?.totalCents || 0);
    const targetCents = Math.round(stock * 100);

    if (totalBatchCents > targetCents) {
      const excessQty = (totalBatchCents - targetCents) / 100;
      deductBatchFEFO(dbInstance, productId, excessQty, {
        allowExpired: true,
        location: loc,
      });
      touched = true;
    }
  }

  if (touched) {
    syncProductExpiryBatchesMirror(dbInstance, productId);
  }
}

/**
 * Computes WAC and COGS Variance (in integer cents) when receiving stock into a location
 * that may currently have negative stock, while preserving positive on-hand cost in the
 * opposite location.
 */
function computePurchaseCostingAndVariance({
  existingShopStock = 0,
  existingWarehouseStock = 0,
  targetLocation = 'shop',
  existingCostCents = 0,
  addedQty = 0,
  addedCostCents = 0,
}) {
  const oldShop = Number(existingShopStock) || 0;
  const oldWh = Number(existingWarehouseStock) || 0;
  const loc = targetLocation === 'warehouse' ? 'warehouse' : 'shop';
  const oldLocStock = loc === 'warehouse' ? oldWh : oldShop;
  const otherLocStock = loc === 'warehouse' ? oldShop : oldWh;
  const netOldStock = oldShop + oldWh;
  const addQty = Number(addedQty) || 0;
  const curCost = Math.max(0, Math.round(Number(existingCostCents) || 0));
  const addCost = Math.max(0, Math.round(Number(addedCostCents) || 0));
  const existingPositiveOnHandQty = Math.max(0, oldShop) + Math.max(0, oldWh);

  if (addQty <= 0) {
    return {
      wacCostCents: curCost,
      coveredNegativeQty: 0,
      surplusQty: 0,
      cogsVarianceCents: 0,
      existingPositiveOnHandQty,
    };
  }

  // When receiving into a non-negative location while the opposite location holds negative stock,
  // reconcile against net cross-location stock so WAC and Inventory GL stay 100% aligned after transfers.
  const isCrossLocationDeficit = oldLocStock >= 0 && otherLocStock < 0;
  const coveredNegativeQty =
    oldLocStock < 0
      ? Math.min(addQty, Math.abs(oldLocStock))
      : isCrossLocationDeficit && netOldStock < 0
        ? Math.min(addQty, Math.abs(netOldStock))
        : 0;
  const surplusQty = Math.max(0, addQty - coveredNegativeQty);
  const newLocStock = oldLocStock + addQty;
  const cogsVarianceCents =
    coveredNegativeQty > 0 ? Math.round((addCost - curCost) * coveredNegativeQty) : 0;
  const effectiveExistingQtyForWac = isCrossLocationDeficit
    ? Math.max(0, netOldStock)
    : existingPositiveOnHandQty;

  let wacCostCents;
  if (effectiveExistingQtyForWac > 0 && surplusQty > 0) {
    wacCostCents = computeWeightedAverageCostCents({
      existingQty: effectiveExistingQtyForWac,
      existingCostCents: curCost,
      addedQty: surplusQty,
      addedCostCents: addCost,
    });
  } else if (effectiveExistingQtyForWac > 0 && surplusQty === 0) {
    // Entire incoming quantity covered the negative location; opposite location retains its cost
    wacCostCents = curCost;
  } else if (surplusQty > 0) {
    wacCostCents = addCost;
  } else if ((oldLocStock < 0 ? newLocStock < 0 : netOldStock + addQty < 0) && curCost > 0) {
    // Still negative after partial coverage; preserve historical cost so subsequent covering
    // purchase computes the remaining COGS variance with zero GL drift
    wacCostCents = curCost;
  } else {
    // Exact coverage to 0, or zero-cost oversold SKU receiving its first real cost
    wacCostCents = addCost;
  }

  return {
    wacCostCents,
    coveredNegativeQty,
    surplusQty,
    cogsVarianceCents,
    existingPositiveOnHandQty,
  };
}

module.exports = {
  computeWeightedAverageCostCents,
  computePurchaseCostingAndVariance,
  mergeExpiryBatchesWithLocation,
  transferBatchesBetweenLocations,
  reconcileBatchesAfterStockChange,
};
