const crypto = require('crypto');
const { hasTable, hasColumn } = require('./inventoryAdjustmentLedger');

/**
 * Rebuild products.expiryBatches JSON mirror from live product_batches rows.
 */
function syncProductExpiryBatchesMirror(dbInstance, productId) {
  if (
    !hasTable(dbInstance, 'product_batches') ||
    !hasColumn(dbInstance, 'products', 'expiryBatches')
  ) {
    return [];
  }
  const remainingBatches = dbInstance
    .prepare(
      `SELECT batchNumber as batchNo, quantityCents as qtyCents, expiryDate, COALESCE(location, 'shop') as location
       FROM product_batches
       WHERE productId = ? AND quantityCents > 0
       ORDER BY expiryDate ASC`
    )
    .all(productId)
    .map(b => ({
      batchNo: b.batchNo,
      qty: b.qtyCents / 100,
      expiryDate: b.expiryDate,
      location: b.location,
    }));
  if (hasColumn(dbInstance, 'products', 'updated_at')) {
    dbInstance
      .prepare("UPDATE products SET expiryBatches = ?, updated_at = datetime('now') WHERE id = ?")
      .run(JSON.stringify(remainingBatches), productId);
  } else {
    dbInstance
      .prepare('UPDATE products SET expiryBatches = ? WHERE id = ?')
      .run(JSON.stringify(remainingBatches), productId);
  }
  return remainingBatches;
}

/**
 * Deduct quantity from batches following FEFO (First Expired, First Out).
 * Excludes expired batches unless opts.allowExpired === true.
 * Returns exact allocations array for traceable return/cancellation restoration.
 */
function deductBatchFEFO(dbInstance, productId, qtyToDeduct, opts = {}) {
  const { allowExpired = false, location = null, batchNumber = null } = opts || {};
  const qtyStored = Math.round(Number(qtyToDeduct || 0) * 100);
  if (qtyStored <= 0) return [];
  if (!hasTable(dbInstance, 'product_batches')) return [];

  let remaining = qtyStored;
  const conditions = ['productId = ?', 'quantityCents > 0'];
  const params = [productId];

  if (!allowExpired) {
    conditions.push(`expiryDate >= date('now', 'localtime')`);
  }
  if (location) {
    conditions.push(`COALESCE(location, 'shop') = ?`);
    params.push(location);
  }
  if (batchNumber) {
    conditions.push('batchNumber = ?');
    params.push(batchNumber);
  }

  const batches = dbInstance
    .prepare(
      `SELECT id, batchNumber, quantityCents, expiryDate, costCents, COALESCE(location, 'shop') as location
       FROM product_batches
       WHERE ${conditions.join(' AND ')}
       ORDER BY expiryDate ASC`
    )
    .all(...params);

  const allocations = [];
  const updateQtyStmt = dbInstance.prepare(
    'UPDATE product_batches SET quantityCents = quantityCents - ? WHERE id = ?'
  );

  for (const batch of batches) {
    if (remaining <= 0) break;
    const take = Math.min(batch.quantityCents, remaining);
    if (take > 0) {
      updateQtyStmt.run(take, batch.id);
      remaining -= take;
      allocations.push({
        batchId: batch.id,
        batchNumber: batch.batchNumber,
        expiryDate: batch.expiryDate,
        location: batch.location,
        qtyCents: take,
        costCents: batch.costCents || 0,
      });
    }
  }

  syncProductExpiryBatchesMirror(dbInstance, productId);
  return allocations;
}

/**
 * Restore batch quantities on customer return or invoice cancellation.
 * Tracks priorRestoredQty across consecutive partial returns so earlier batches
 * are skipped once already filled, preventing over-restoration beyond original deductions.
 */
function restoreBatchFEFO(dbInstance, productId, qtyToRestore, allocations = [], opts = {}) {
  const { location = 'shop', priorRestoredQty = 0 } = opts || {};
  let remaining = Math.round(Number(qtyToRestore || 0) * 100);
  if (remaining <= 0) return;
  if (!hasTable(dbInstance, 'product_batches')) return;

  let skipRemaining = Math.max(0, Math.round(Number(priorRestoredQty || 0) * 100));

  const getById = dbInstance.prepare(
    'SELECT id FROM product_batches WHERE id = ? AND productId = ?'
  );
  const getByNum = dbInstance.prepare(
    "SELECT id FROM product_batches WHERE productId = ? AND batchNumber = ? AND COALESCE(location, 'shop') = ?"
  );
  const addQtyById = dbInstance.prepare(
    'UPDATE product_batches SET quantityCents = quantityCents + ? WHERE id = ?'
  );
  const insertBatch = dbInstance.prepare(
    'INSERT INTO product_batches (id, productId, batchNumber, expiryDate, quantityCents, costCents, createdAt, location) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );

  const hasAllocations = Array.isArray(allocations) && allocations.length > 0;
  if (hasAllocations) {
    for (const alloc of allocations) {
      if (remaining <= 0) break;
      const allocQtyCents = Math.round(Number(alloc?.qtyCents || 0));
      if (allocQtyCents <= 0) continue;

      let sliceAvailableCents = allocQtyCents;
      if (skipRemaining > 0) {
        const skipped = Math.min(skipRemaining, sliceAvailableCents);
        skipRemaining -= skipped;
        sliceAvailableCents -= skipped;
      }
      if (sliceAvailableCents <= 0) continue;

      const restoreCents = Math.min(remaining, sliceAvailableCents);
      const loc = alloc.location || location || 'shop';

      const existing =
        (alloc.batchId && getById.get(alloc.batchId, productId)) ||
        (alloc.batchNumber && getByNum.get(productId, alloc.batchNumber, loc));

      if (existing) {
        addQtyById.run(restoreCents, existing.id);
      } else if (alloc.batchNumber && alloc.expiryDate) {
        insertBatch.run(
          alloc.batchId || 'BATCH-' + crypto.randomUUID(),
          productId,
          alloc.batchNumber,
          alloc.expiryDate,
          restoreCents,
          Math.round(Number(alloc.costCents || 0)),
          new Date().toISOString(),
          loc
        );
      } else {
        continue;
      }
      remaining -= restoreCents;
    }
  } else if (remaining > 0) {
    // Fallback only for legacy sales that predated batchAllocations tracking
    // Cap restoration so active batch quantities never exceed positive stock in the location
    const stockCol = location === 'warehouse' ? 'warehouseStock' : 'shopStock';
    const prodRow = dbInstance
      .prepare(`SELECT COALESCE(${stockCol}, 0) AS locStock FROM products WHERE id = ?`)
      .get(productId);
    const locStockCents = prodRow
      ? Math.max(0, Math.round((Number(prodRow.locStock) || 0) * 100))
      : remaining;
    const batchSumRow = dbInstance
      .prepare(
        `SELECT COALESCE(SUM(quantityCents), 0) AS totalCents
         FROM product_batches
         WHERE productId = ? AND COALESCE(location, 'shop') = ? AND quantityCents > 0`
      )
      .get(productId, location);
    const currentBatchCents = Number(batchSumRow?.totalCents || 0);
    const maxRestorableCents = Math.max(0, locStockCents - currentBatchCents);
    const cappedRestoreCents = Math.min(remaining, maxRestorableCents);

    if (cappedRestoreCents > 0) {
      const targetBatch = dbInstance
        .prepare(
          `SELECT id FROM product_batches
           WHERE productId = ? AND COALESCE(location, 'shop') = ?
           ORDER BY CASE WHEN quantityCents > 0 THEN 0 ELSE 1 END ASC,
                    CASE WHEN expiryDate >= date('now', 'localtime') THEN 0 ELSE 1 END ASC,
                    expiryDate ASC
           LIMIT 1`
        )
        .get(productId, location);
      if (targetBatch) {
        addQtyById.run(cappedRestoreCents, targetBatch.id);
      }
    }
  }

  syncProductExpiryBatchesMirror(dbInstance, productId);
}

module.exports = {
  deductBatchFEFO,
  restoreBatchFEFO,
  syncProductExpiryBatchesMirror,
};
