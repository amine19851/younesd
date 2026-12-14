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
function transferBatchesBetweenLocations(dbInstance, { productId, fromLocation, toLocation, qty }) {
  const transferQty = Number(qty) || 0;
  if (transferQty <= 0 || fromLocation === toLocation || !hasTable(dbInstance, 'product_batches')) {
    return;
  }

  const row = dbInstance
    .prepare(
      `SELECT COALESCE(SUM(quantityCents), 0) as totalCents
       FROM product_batches
       WHERE productId = ? AND COALESCE(location, 'shop') = ? AND quantityCents > 0`
    )
    .get(productId, fromLocation);

  const availableCents = Number(row?.totalCents || 0);
  if (availableCents <= 0) return;

  const moveQty = Math.min(transferQty, availableCents / 100);
  const allocs = deductBatchFEFO(dbInstance, productId, moveQty, {
    allowExpired: true,
    location: fromLocation,
  });

  if (Array.isArray(allocs) && allocs.length > 0) {
    restoreBatchFEFO(
      dbInstance,
      productId,
      moveQty,
      allocs.map(a => ({ ...a, batchId: null, location: toLocation })),
      { location: toLocation }
    );
  }
  syncProductExpiryBatchesMirror(dbInstance, productId);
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

  const coveredNegativeQty = oldLocStock < 0 ? Math.min(addQty, Math.abs(oldLocStock)) : 0;
  const surplusQty = Math.max(0, addQty - coveredNegativeQty);
  const newLocStock = oldLocStock + addQty;
  const cogsVarianceCents =
    coveredNegativeQty > 0 ? Math.round((addCost - curCost) * coveredNegativeQty) : 0;

  let wacCostCents;
  if (existingPositiveOnHandQty > 0 && surplusQty > 0) {
    wacCostCents = computeWeightedAverageCostCents({
      existingQty: existingPositiveOnHandQty,
      existingCostCents: curCost,
      addedQty: surplusQty,
      addedCostCents: addCost,
    });
  } else if (existingPositiveOnHandQty > 0 && surplusQty === 0) {
    // Entire incoming quantity covered the negative location; opposite location retains its cost
    wacCostCents = curCost;
  } else if (surplusQty > 0) {
    wacCostCents = addCost;
  } else if (newLocStock < 0 && curCost > 0) {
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
