const crypto = require('crypto');
const dbModule = require('../db');
const AppError = require('../errors/AppError');
const { toCents, fromCents } = require('../money');
const { syncProductExpiryBatchesMirror } = require('./fefoService');
const {
  computePurchaseCostingAndVariance,
  reconcileBatchesAfterStockChange,
} = require('./costingService');
const { isCompositeProductRow, isProductDeletedOrArchived } = require('./barcodeUniquenessService');
const { recordInventoryVarianceDocAndLedger, hasTable } = require('./inventoryAdjustmentLedger');
const { appendFromActor } = require('./auditLog.service');

/**
 * Rebuilds products.expiryBatches JSON mirror payload directly from active product_batches rows.
 */
function clampNonNegativeDelta(currentStock, requestedDelta) {
  if (requestedDelta >= 0) return requestedDelta;
  const available = Math.max(0, Number(currentStock || 0));
  if (available <= 0) return 0;
  return -Math.min(available, Math.abs(requestedDelta));
}

function formatProductBatchesMirror(dbInstance, productId) {
  if (!hasTable(dbInstance, 'product_batches')) return [];
  return dbInstance
    .prepare(
      "SELECT batchNumber as batchNo, quantityCents as qtyCents, expiryDate, COALESCE(location, 'shop') as location FROM product_batches WHERE productId = ? AND quantityCents > 0 ORDER BY expiryDate ASC"
    )
    .all(productId)
    .map(b => ({
      batchNo: b.batchNo,
      qty: b.qtyCents / 100,
      expiryDate: b.expiryDate,
      ...(b.location !== 'shop' ? { location: b.location } : {}),
    }));
}

function applyBatchStockAndLedgerVariance(
  dbInstance,
  {
    product,
    deltaShop = 0,
    deltaWarehouse = 0,
    valuationRateCents = 0,
    batchRef,
    actor = 'system',
    actorId = null,
  }
) {
  if (deltaShop !== 0 || deltaWarehouse !== 0) {
    dbInstance
      .prepare(
        'UPDATE products SET shopStock = shopStock + ?, warehouseStock = warehouseStock + ? WHERE id = ?'
      )
      .run(deltaShop, deltaWarehouse, product.id);
  }

  let varianceDoc = null;
  if (deltaShop !== 0 && hasTable(dbInstance, 'stock_ledger')) {
    dbModule.recordStockLedgerEntry(dbInstance, {
      productId: product.id,
      location: 'shop',
      qtyChange: deltaShop,
      valuationRateCents,
      voucherType: 'Manual Adjustment',
      voucherRef: batchRef,
      createdBy: actor,
    });
  }
  if (deltaWarehouse !== 0 && hasTable(dbInstance, 'stock_ledger')) {
    dbModule.recordStockLedgerEntry(dbInstance, {
      productId: product.id,
      location: 'warehouse',
      qtyChange: deltaWarehouse,
      valuationRateCents,
      voucherType: 'Manual Adjustment',
      voucherRef: batchRef,
      createdBy: actor,
    });
  }

  const netQtyDelta = deltaShop + deltaWarehouse;
  if (netQtyDelta !== 0) {
    varianceDoc = recordInventoryVarianceDocAndLedger(dbInstance, {
      qtyDelta: netQtyDelta,
      unitCostCents: valuationRateCents,
      docPrefix: 'DOC-BATCH',
      voucherType: 'Batch Adjustment',
      reference: batchRef,
      description: `تعديل دفعة (${batchRef}) للمنتج: ${product.name}`,
      metadata: { productId: product.id, batchNumber: batchRef, deltaShop, deltaWarehouse },
      actorId,
    });
  }

  return varianceDoc;
}

/**
 * Adds or updates a batch directly while reconciling product stock, stock_ledger, and Inventory GL.
 */
function upsertDirectProductBatch(
  dbInstance,
  {
    productId,
    batchNo,
    expiryDate,
    qtyVal,
    costVal = 0,
    location = 'shop',
    actor = 'system',
    actorId = null,
    ip = null,
  }
) {
  const loc = location === 'warehouse' ? 'warehouse' : 'shop';
  const qtyCents = Math.round(qtyVal * 100);
  const inputCostCents = Math.round((Number.isFinite(costVal) ? costVal : 0) * 100);

  let batches = [];
  let updatedProduct = null;
  let notFound = false;
  let varianceDoc = null;

  dbInstance.transaction(() => {
    const product = dbInstance.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    if (!product) {
      notFound = true;
      return;
    }
    if (isProductDeletedOrArchived(product)) {
      throw new AppError('لا يمكن تعديل دفعات منتج محذوف أو مؤرشف', 400, 'PRODUCT_NOT_ACTIVE');
    }
    if (isCompositeProductRow(product)) {
      throw new AppError(
        'لا يمكن إدارة دفعات صلاحية لمنتج مركّب (تُدار الدفعات على مكوّناته)',
        400,
        'COMPOSITE_PRODUCT_NOT_ALLOWED'
      );
    }

    const existing = dbInstance
      .prepare(
        "SELECT id, quantityCents, costCents FROM product_batches WHERE productId = ? AND batchNumber = ? AND COALESCE(location, 'shop') = ?"
      )
      .get(productId, batchNo, loc);

    const prevQtyCents = existing ? Number(existing.quantityCents || 0) : 0;
    const productCostCents =
      product.buyPriceCents != null
        ? Number(product.buyPriceCents)
        : toCents(product.buyPrice || 0);
    const effectiveCostCents =
      inputCostCents > 0
        ? inputCostCents
        : existing?.costCents > 0
          ? Number(existing.costCents)
          : productCostCents;

    if (existing) {
      dbInstance
        .prepare(
          'UPDATE product_batches SET quantityCents = ?, expiryDate = ?, location = ?, costCents = ? WHERE id = ?'
        )
        .run(qtyCents, expiryDate, loc, effectiveCostCents, existing.id);
    } else {
      const batchId = 'BATCH-' + crypto.randomUUID();
      dbInstance
        .prepare(
          `INSERT INTO product_batches (id, productId, batchNumber, location, expiryDate, quantityCents, costCents, createdAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          batchId,
          productId,
          batchNo,
          loc,
          expiryDate,
          qtyCents,
          effectiveCostCents,
          new Date().toISOString()
        );
    }

    const deltaQty = (qtyCents - prevQtyCents) / 100;
    const rawDeltaShop = loc === 'shop' ? deltaQty : 0;
    const rawDeltaWarehouse = loc === 'warehouse' ? deltaQty : 0;
    const deltaShop = clampNonNegativeDelta(product.shopStock, rawDeltaShop);
    const deltaWarehouse = clampNonNegativeDelta(product.warehouseStock, rawDeltaWarehouse);

    if (deltaQty > 0 && effectiveCostCents > 0 && effectiveCostCents !== productCostCents) {
      const costing = computePurchaseCostingAndVariance({
        existingShopStock: product.shopStock || 0,
        existingWarehouseStock: product.warehouseStock || 0,
        targetLocation: loc,
        existingCostCents: productCostCents,
        addedQty: deltaQty,
        addedCostCents: effectiveCostCents,
      });
      if (costing.wacCostCents > 0 && costing.wacCostCents !== productCostCents) {
        dbInstance
          .prepare('UPDATE products SET buyPrice = ?, buyPriceCents = ? WHERE id = ?')
          .run(fromCents(costing.wacCostCents), costing.wacCostCents, product.id);
      }
    }

    varianceDoc = applyBatchStockAndLedgerVariance(dbInstance, {
      product,
      deltaShop,
      deltaWarehouse,
      valuationRateCents: effectiveCostCents,
      batchRef: batchNo,
      actor,
      actorId,
    });

    reconcileBatchesAfterStockChange(dbInstance, {
      productId: product.id,
      newShopStock: (Number(product.shopStock) || 0) + deltaShop,
      newWarehouseStock: (Number(product.warehouseStock) || 0) + deltaWarehouse,
    });

    appendFromActor(dbInstance, {
      actor,
      action: 'BATCH_UPSERTED',
      entityType: 'product',
      entityId: String(productId),
      ip,
      details: {
        batchNo,
        location: loc,
        qty: qtyVal,
        deltaShop,
        deltaWarehouse,
        varianceDocId: varianceDoc?.docId || null,
      },
    });

    batches = formatProductBatchesMirror(dbInstance, productId);
    syncProductExpiryBatchesMirror(dbInstance, productId);
    updatedProduct = dbInstance.prepare('SELECT * FROM products WHERE id = ?').get(productId);
  })();

  return { notFound, batches, updatedProduct, varianceDoc };
}

/**
 * Deletes a batch directly while deducting its remaining quantity from product stock, stock_ledger, and Inventory GL.
 */
function deleteDirectProductBatch(
  dbInstance,
  { productId, batchNo, targetLocation = null, actor = 'system', actorId = null, ip = null }
) {
  let batches = [];
  let updatedProduct = null;
  let notFound = false;
  let varianceDoc = null;

  dbInstance.transaction(() => {
    const product = dbInstance.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    if (!product) {
      notFound = true;
      return;
    }
    if (isProductDeletedOrArchived(product)) {
      throw new AppError('لا يمكن حذف دفعات منتج محذوف أو مؤرشف', 400, 'PRODUCT_NOT_ACTIVE');
    }
    if (isCompositeProductRow(product)) {
      throw new AppError(
        'لا يمكن إدارة دفعات صلاحية لمنتج مركّب',
        400,
        'COMPOSITE_PRODUCT_NOT_ALLOWED'
      );
    }

    const scopedLoc =
      targetLocation === 'shop' || targetLocation === 'warehouse' ? targetLocation : null;
    const rowsToDelete = scopedLoc
      ? dbInstance
          .prepare(
            "SELECT id, quantityCents, costCents, COALESCE(location, 'shop') as location FROM product_batches WHERE productId = ? AND batchNumber = ? AND COALESCE(location, 'shop') = ?"
          )
          .all(productId, batchNo, scopedLoc)
      : dbInstance
          .prepare(
            "SELECT id, quantityCents, costCents, COALESCE(location, 'shop') as location FROM product_batches WHERE productId = ? AND batchNumber = ?"
          )
          .all(productId, batchNo);

    let removedShopCents = 0;
    let removedWhCents = 0;
    let batchCostCents = 0;
    for (const row of rowsToDelete) {
      const qCents = Number(row.quantityCents || 0);
      if (row.location === 'warehouse') removedWhCents += qCents;
      else removedShopCents += qCents;
      if (batchCostCents <= 0 && Number(row.costCents || 0) > 0) {
        batchCostCents = Number(row.costCents);
      }
    }

    if (scopedLoc) {
      dbInstance
        .prepare(
          "DELETE FROM product_batches WHERE productId = ? AND batchNumber = ? AND COALESCE(location, 'shop') = ?"
        )
        .run(productId, batchNo, scopedLoc);
    } else {
      dbInstance
        .prepare('DELETE FROM product_batches WHERE productId = ? AND batchNumber = ?')
        .run(productId, batchNo);
    }

    const productCostCents =
      product.buyPriceCents != null
        ? Number(product.buyPriceCents)
        : toCents(product.buyPrice || 0);
    const valuationRateCents = batchCostCents > 0 ? batchCostCents : productCostCents;

    const clampedShopDelta = clampNonNegativeDelta(product.shopStock, -(removedShopCents / 100));
    const clampedWhDelta = clampNonNegativeDelta(product.warehouseStock, -(removedWhCents / 100));

    varianceDoc = applyBatchStockAndLedgerVariance(dbInstance, {
      product,
      deltaShop: clampedShopDelta,
      deltaWarehouse: clampedWhDelta,
      valuationRateCents,
      batchRef: batchNo,
      actor,
      actorId,
    });

    appendFromActor(dbInstance, {
      actor,
      action: 'BATCH_DELETED',
      entityType: 'product',
      entityId: String(productId),
      ip,
      details: {
        batchNo,
        location: scopedLoc || 'all',
        deltaShop: clampedShopDelta,
        deltaWarehouse: clampedWhDelta,
        varianceDocId: varianceDoc?.docId || null,
      },
    });

    reconcileBatchesAfterStockChange(dbInstance, {
      productId: product.id,
      newShopStock: (Number(product.shopStock) || 0) + clampedShopDelta,
      newWarehouseStock: (Number(product.warehouseStock) || 0) + clampedWhDelta,
    });

    batches = formatProductBatchesMirror(dbInstance, productId);
    syncProductExpiryBatchesMirror(dbInstance, productId);
    updatedProduct = dbInstance.prepare('SELECT * FROM products WHERE id = ?').get(productId);
  })();

  return { notFound, batches, updatedProduct, varianceDoc };
}

module.exports = {
  upsertDirectProductBatch,
  deleteDirectProductBatch,
};
