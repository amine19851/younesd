const express = require('express');
const crypto = require('crypto');
const { requireRole } = require('../middleware/auth');
const router = express.Router();
const dbModule = require('../db');
const { db } = dbModule;
const { isStockLedgerError } = require('../errors/stockLedgerErrors');
const AppError = require('../errors/AppError');
const {
  isCompositeProductRow,
  isProductDeletedOrArchived,
} = require('../services/barcodeUniquenessService');
const { logAudit } = require('../services/auditService');
const { appendFromActor } = require('../services/auditLog.service');
const { io } = require('./ioShim');
const { ceilToDinarCents } = require('../settlementRounding');
const { assertValidQuantityValue, isFractionalUnitType } = require('../checkoutGuards');
const { requireCents, toCents, fromCents, mulCents } = require('../money');
const { lockDateGuard } = require('../middleware/lockDateGuard');
const {
  computePurchaseCostingAndVariance,
  transferBatchesBetweenLocations,
  reconcileBatchesAfterStockChange,
} = require('../services/costingService');
const {
  deductBatchFEFO,
  restoreBatchFEFO,
  syncProductExpiryBatchesMirror,
} = require('../services/fefoService');
const {
  recordInventoryVarianceDocAndLedger,
  hasTable,
  hasColumn,
  resolveExistingUserId,
} = require('../services/inventoryAdjustmentLedger');
const { emitDocumentsDelta, emitLedgerDelta } = require('../services/realtimeDelta');
const { getNowAlgiersStamp } = require('../utils/time');
const { sendInternalError } = require('../utils/sendInternalError');

function recordInventoryVarianceLedger(
  dbInstance,
  { wholeDinarValueDiffCents, valueDiff, docRef, nowStr, descSuffix = '', actorId = null }
) {
  if (!valueDiff) return;
  const absValue = Math.abs(valueDiff);
  const absValueCents = Math.abs(wholeDinarValueDiffCents);
  const suffix = descSuffix ? ` (${descSuffix})` : '';
  const ledPrefix = `LED-${crypto.randomUUID()}`;

  if (docRef && hasTable(dbInstance, 'documents')) {
    const detailsObj = {
      source: descSuffix || 'Inventory Adjustment',
      reference: docRef,
      amount: absValue,
      amountCents: absValueCents,
      direction: valueDiff > 0 ? 'increase' : 'decrease',
    };
    const metaObj = { voucherType: descSuffix || 'Inventory Adjustment' };
    if (
      hasColumn(dbInstance, 'documents', 'cashier_user_id') &&
      hasColumn(dbInstance, 'documents', 'amountCents')
    ) {
      const verifiedActorId = resolveExistingUserId(dbInstance, actorId);
      dbInstance
        .prepare(
          `INSERT OR IGNORE INTO documents (id, type, date, amount, amountCents, status, details, metadata, cashier_user_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          docRef,
          'adjustment',
          nowStr,
          absValue,
          absValueCents,
          'posted',
          JSON.stringify(detailsObj),
          JSON.stringify(metaObj),
          verifiedActorId
        );
    }
  }

  const insertLedger = dbInstance.prepare(
    'INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );

  if (valueDiff < 0) {
    insertLedger.run(
      `${ledPrefix}-SHR`,
      nowStr,
      'Inventory Shrinkage',
      absValue,
      0,
      absValueCents,
      0,
      `تسوية نقص مخزون${suffix}`,
      docRef
    );
    insertLedger.run(
      `${ledPrefix}-INV`,
      nowStr,
      'Inventory',
      0,
      absValue,
      0,
      absValueCents,
      `تسوية نقص مخزون${suffix}`,
      docRef
    );
  } else {
    insertLedger.run(
      `${ledPrefix}-INV`,
      nowStr,
      'Inventory',
      absValue,
      0,
      absValueCents,
      0,
      `تسوية زيادة مخزون${suffix}`,
      docRef
    );
    insertLedger.run(
      `${ledPrefix}-GAIN`,
      nowStr,
      'Inventory Gain',
      0,
      absValue,
      0,
      absValueCents,
      `تسوية زيادة مخزون${suffix}`,
      docRef
    );
  }
}

// ==========================================
// POST /api/inventory/pack-unpack
// ==========================================
router.post(
  '/inventory/pack-unpack',
  requireRole('admin', 'manager'),
  lockDateGuard,
  (req, res) => {
    try {
      const {
        productId,
        targetProductId,
        sourceQty,
        targetQty,
        sourceLocation = 'shop',
        targetLocation = 'shop',
        shopStock,
        warehouseStock,
        shopDelta,
        warehouseDelta,
        batchNumber,
        allowExpired,
        voucherType: requestedVoucherType,
        reason: packReason,
        idempotencyKey: bodyIdemKey,
      } = req.body || {};
      const idempotencyKey = bodyIdemKey || req.headers['idempotency-key'];
      if (!productId) {
        return res.status(400).json({ success: false, error: 'productId is required' });
      }

      const isTwoSkuConversion =
        targetProductId !== undefined &&
        targetProductId !== null &&
        String(targetProductId) !== String(productId);
      const hasDeltaMode = shopDelta !== undefined || warehouseDelta !== undefined;
      const dShopInput = shopDelta !== undefined ? Number(shopDelta) : 0;
      const dWarehouseInput = warehouseDelta !== undefined ? Number(warehouseDelta) : 0;
      const absShopInput = Number(shopStock);
      const absWarehouseInput = Number(warehouseStock);

      if (isTwoSkuConversion) {
        const sQty = Number(sourceQty);
        const tQty = Number(targetQty);
        if (!Number.isFinite(sQty) || sQty <= 0 || !Number.isFinite(tQty) || tQty <= 0) {
          return res.status(400).json({
            success: false,
            error: 'sourceQty and targetQty must be positive numbers',
          });
        }
      } else if (hasDeltaMode) {
        if (!Number.isFinite(dShopInput) || !Number.isFinite(dWarehouseInput)) {
          return res.status(400).json({
            success: false,
            error: 'shopDelta and warehouseDelta must be valid numbers',
          });
        }
      } else if (
        !Number.isFinite(absShopInput) ||
        absShopInput < 0 ||
        !Number.isFinite(absWarehouseInput) ||
        absWarehouseInput < 0
      ) {
        return res.status(400).json({
          success: false,
          error: 'shopStock and warehouseStock must be non-negative numbers',
        });
      }

      let updatedProduct;
      let updatedTargetProduct = null;
      let isDuplicate = false;
      let varianceDocId = null;
      db.transaction(() => {
        const packKey = idempotencyKey ? `PACK:${idempotencyKey}` : null;
        if (packKey && hasTable(db, 'idempotency_keys')) {
          const existingPack = db
            .prepare('SELECT document_id FROM idempotency_keys WHERE key = ?')
            .get(packKey);
          if (existingPack) {
            isDuplicate = true;
            updatedProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
            if (isTwoSkuConversion) {
              updatedTargetProduct = db
                .prepare('SELECT * FROM products WHERE id = ?')
                .get(targetProductId);
            }
            return;
          }
        }

        if (isTwoSkuConversion) {
          const srcLoc = sourceLocation === 'warehouse' ? 'warehouse' : 'shop';
          const dstLoc = targetLocation === 'warehouse' ? 'warehouse' : 'shop';
          const srcProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
          const dstProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(targetProductId);
          if (!srcProduct || !dstProduct) {
            const err = new Error('Source or target product not found');
            err.statusCode = 404;
            throw err;
          }
          if (isProductDeletedOrArchived(srcProduct) || isProductDeletedOrArchived(dstProduct)) {
            throw new AppError(
              'لا يمكن تحويل مخزون منتج محذوف أو مؤرشف',
              400,
              'PRODUCT_NOT_ACTIVE'
            );
          }
          if (isCompositeProductRow(srcProduct) || isCompositeProductRow(dstProduct)) {
            throw new AppError(
              'لا يمكن تحويل مخزون منتج مركب في هذا المسار',
              400,
              'COMPOSITE_PRODUCT_NOT_ALLOWED'
            );
          }
          const srcQtyNum = assertValidQuantityValue(sourceQty, {
            productId: srcProduct.id,
            isScale: isFractionalUnitType(srcProduct.unitType) || srcProduct.isScale === 1,
            unitType: srcProduct.unitType,
            barcode: srcProduct.barcode,
          });
          const dstQtyNum = assertValidQuantityValue(targetQty, {
            productId: dstProduct.id,
            isScale: isFractionalUnitType(dstProduct.unitType) || dstProduct.isScale === 1,
            unitType: dstProduct.unitType,
            barcode: dstProduct.barcode,
          });
          const oldSrcShop = srcProduct.shopStock || 0;
          const oldSrcWh = srcProduct.warehouseStock || 0;
          const newSrcShop = srcLoc === 'shop' ? oldSrcShop - srcQtyNum : oldSrcShop;
          const newSrcWh = srcLoc === 'warehouse' ? oldSrcWh - srcQtyNum : oldSrcWh;
          if (newSrcShop < 0 || newSrcWh < 0) {
            const err = new Error('Insufficient source product stock for conversion');
            err.statusCode = 400;
            throw err;
          }
          const oldDstShop = dstProduct.shopStock || 0;
          const oldDstWh = dstProduct.warehouseStock || 0;
          const newDstShop = dstLoc === 'shop' ? oldDstShop + dstQtyNum : oldDstShop;
          const newDstWh = dstLoc === 'warehouse' ? oldDstWh + dstQtyNum : oldDstWh;

          const srcCostCents = srcProduct.buyPriceCents ?? toCents(srcProduct.buyPrice || 0);
          const oldDstCostCents = dstProduct.buyPriceCents ?? toCents(dstProduct.buyPrice || 0);
          const srcTotalValueCents = mulCents(srcCostCents, srcQtyNum);
          const derivedUnitCostCents =
            dstQtyNum > 0 && srcTotalValueCents > 0
              ? Math.round(srcTotalValueCents / dstQtyNum)
              : oldDstCostCents;

          const dstCosting = computePurchaseCostingAndVariance({
            existingShopStock: oldDstShop,
            existingWarehouseStock: oldDstWh,
            targetLocation: dstLoc,
            existingCostCents: oldDstCostCents,
            addedQty: dstQtyNum,
            addedCostCents: derivedUnitCostCents,
          });
          const nextDstBuyCents =
            derivedUnitCostCents > 0 ? dstCosting.wacCostCents : oldDstCostCents;
          const nextDstBuyPrice = fromCents(nextDstBuyCents);

          db.prepare('UPDATE products SET shopStock = ?, warehouseStock = ? WHERE id = ?').run(
            newSrcShop,
            newSrcWh,
            srcProduct.id
          );
          db.prepare(
            'UPDATE products SET shopStock = ?, warehouseStock = ?, buyPrice = ?, buyPriceCents = ? WHERE id = ?'
          ).run(newDstShop, newDstWh, nextDstBuyPrice, nextDstBuyCents, dstProduct.id);

          // Transfer FEFO batches from source SKU to unpacked target SKU when tracked
          if (hasTable(db, 'product_batches')) {
            const srcBatchRow = db
              .prepare(
                "SELECT COALESCE(SUM(quantityCents), 0) AS totalCents FROM product_batches WHERE productId = ? AND COALESCE(location, 'shop') = ? AND quantityCents > 0"
              )
              .get(srcProduct.id, srcLoc);
            const srcBatchAvail = Number(srcBatchRow?.totalCents || 0) / 100;
            if (srcBatchAvail > 0) {
              const takeBatchQty = Math.min(srcQtyNum, srcBatchAvail);
              const allowExp = allowExpired === true;
              if (!allowExp) {
                const validSrcRow = db
                  .prepare(
                    "SELECT COALESCE(SUM(quantityCents), 0) AS totalCents FROM product_batches WHERE productId = ? AND COALESCE(location, 'shop') = ? AND quantityCents > 0 AND expiryDate >= date('now', 'localtime')"
                  )
                  .get(srcProduct.id, srcLoc);
                const validSrcAvail = Number(validSrcRow?.totalCents || 0) / 100;
                if (validSrcAvail + 1e-6 < takeBatchQty) {
                  const expErr = new AppError(
                    'لا يمكن تفكيك دفعات منتهية الصلاحية دون تأكيد صريح (allowExpired)',
                    409,
                    'EXPIRED_BATCH_TRANSFER_BLOCKED'
                  );
                  expErr.status = 409;
                  throw expErr;
                }
              }
              const deductedAllocs = deductBatchFEFO(db, srcProduct.id, takeBatchQty, {
                allowExpired: allowExp,
                location: srcLoc,
                batchNumber:
                  typeof batchNumber === 'string' && batchNumber.trim() ? batchNumber.trim() : null,
              });
              if (Array.isArray(deductedAllocs) && deductedAllocs.length > 0) {
                const ratio = dstQtyNum / srcQtyNum;
                const mappedAllocs = deductedAllocs.map(a => ({
                  ...a,
                  batchId: null,
                  location: dstLoc,
                  qtyCents: Math.max(1, Math.round(Number(a.qtyCents || 0) * ratio)),
                  costCents: derivedUnitCostCents,
                }));
                const mappedTotalQty =
                  mappedAllocs.reduce((sum, a) => sum + Number(a.qtyCents || 0), 0) / 100;
                restoreBatchFEFO(db, dstProduct.id, mappedTotalQty, mappedAllocs, {
                  location: dstLoc,
                });
                syncProductExpiryBatchesMirror(db, dstProduct.id);
              }
            }
          }

          reconcileBatchesAfterStockChange(db, {
            productId: srcProduct.id,
            newShopStock: newSrcShop,
            newWarehouseStock: newSrcWh,
          });
          syncProductExpiryBatchesMirror(db, srcProduct.id);

          const oldDstValCents = mulCents(oldDstCostCents, oldDstShop + oldDstWh);
          const newDstValCents = mulCents(nextDstBuyCents, newDstShop + newDstWh);
          const rawValueVarianceCents = newDstValCents - oldDstValCents - srcTotalValueCents;
          const convDocRef = idempotencyKey
            ? `CONV-${idempotencyKey}`
            : `CONV-${crypto.randomUUID().slice(0, 8)}`;

          const varianceDoc =
            Math.abs(rawValueVarianceCents) >= 100
              ? recordInventoryVarianceDocAndLedger(db, {
                  rawValueCents: rawValueVarianceCents,
                  docPrefix: 'DOC-INV-PACK',
                  voucherType: 'Stock Transfer',
                  reference: convDocRef,
                  description: `تحويل مخزون بين صنفين: ${srcProduct.name} -> ${dstProduct.name}`,
                  metadata: {
                    sourceProductId: srcProduct.id,
                    targetProductId: dstProduct.id,
                    sourceQty: srcQtyNum,
                    targetQty: dstQtyNum,
                    derivedUnitCostCents,
                  },
                  actorId: req.user?.id ?? null,
                })
              : null;
          const effectiveRef = varianceDoc?.docId || convDocRef;
          if (varianceDoc?.docId) varianceDocId = varianceDoc.docId;

          dbModule.recordStockLedgerEntry(db, {
            productId: srcProduct.id,
            location: srcLoc,
            qtyChange: -srcQtyNum,
            valuationRateCents: srcCostCents,
            voucherType: 'Stock Transfer',
            voucherRef: effectiveRef,
            createdBy: req.user?.username || 'system',
          });
          dbModule.recordStockLedgerEntry(db, {
            productId: dstProduct.id,
            location: dstLoc,
            qtyChange: dstQtyNum,
            valuationRateCents: derivedUnitCostCents,
            voucherType: 'Stock Transfer',
            voucherRef: effectiveRef,
            createdBy: req.user?.username || 'system',
          });

          if (packKey && hasTable(db, 'idempotency_keys')) {
            db.prepare(
              'INSERT OR IGNORE INTO idempotency_keys (key, document_id) VALUES (?, ?)'
            ).run(packKey, String(productId));
          }

          logAudit(
            req.user?.username || 'system',
            'STOCK_PACK_UNPACK_CONVERT',
            'product',
            String(srcProduct.id),
            {
              targetProductId: dstProduct.id,
              sourceQty: srcQtyNum,
              targetQty: dstQtyNum,
              sourceLocation: srcLoc,
              targetLocation: dstLoc,
            },
            req.ip
          );

          appendFromActor(db, {
            actor: req.user?.username || req.user?.fullName || String(req.user?.id ?? 'system'),
            action: 'STOCK_PACK_UNPACK_CONVERT',
            entityType: 'product',
            entityId: String(srcProduct.id),
            ip: req.ip,
            details: {
              targetProductId: dstProduct.id,
              sourceQty: srcQtyNum,
              targetQty: dstQtyNum,
              sourceLocation: srcLoc,
              targetLocation: dstLoc,
              varianceDocId: varianceDocId || null,
            },
          });

          updatedProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(srcProduct.id);
          updatedTargetProduct = db
            .prepare('SELECT * FROM products WHERE id = ?')
            .get(dstProduct.id);
          return;
        }

        const oldProduct = db
          .prepare(
            'SELECT id, name, barcode, unitType, status, metadata, shopStock, warehouseStock, buyPrice, buyPriceCents FROM products WHERE id = ?'
          )
          .get(productId);
        if (!oldProduct) {
          const err = new Error(`Product ${productId} not found`);
          err.statusCode = 404;
          throw err;
        }
        if (isProductDeletedOrArchived(oldProduct)) {
          throw new AppError(
            'لا يمكن تعديل أو تحويل مخزون منتج محذوف أو مؤرشف',
            400,
            'PRODUCT_NOT_ACTIVE'
          );
        }
        if (isCompositeProductRow(oldProduct)) {
          throw new AppError(
            'لا يمكن إجراء تفكيك/تحويل على منتج مركب',
            400,
            'COMPOSITE_PRODUCT_NOT_ALLOWED'
          );
        }

        const oldShop = oldProduct.shopStock || 0;
        const oldWarehouse = oldProduct.warehouseStock || 0;
        const newShop = hasDeltaMode ? oldShop + dShopInput : absShopInput;
        const newWarehouse = hasDeltaMode ? oldWarehouse + dWarehouseInput : absWarehouseInput;

        const shopInvalid = newShop < 0 && (!hasDeltaMode || dShopInput < 0);
        const warehouseInvalid = newWarehouse < 0 && (!hasDeltaMode || dWarehouseInput < 0);
        if (shopInvalid || warehouseInvalid) {
          const err = new Error('shopStock and warehouseStock must be non-negative numbers');
          err.statusCode = 400;
          throw err;
        }

        const shopDiff = newShop - oldShop;
        const warehouseDiff = newWarehouse - oldWarehouse;
        if (Math.abs(shopDiff) > 1e-6) {
          assertValidQuantityValue(Math.abs(shopDiff), {
            productId: oldProduct.id,
            isScale: isFractionalUnitType(oldProduct.unitType),
            unitType: oldProduct.unitType,
            barcode: oldProduct.barcode,
          });
        }
        if (Math.abs(warehouseDiff) > 1e-6) {
          assertValidQuantityValue(Math.abs(warehouseDiff), {
            productId: oldProduct.id,
            isScale: isFractionalUnitType(oldProduct.unitType),
            unitType: oldProduct.unitType,
            barcode: oldProduct.barcode,
          });
        }

        if (hasDeltaMode) {
          db.prepare(
            'UPDATE products SET shopStock = shopStock + ?, warehouseStock = warehouseStock + ? WHERE id = ?'
          ).run(shopDiff, warehouseDiff, productId);
        } else {
          db.prepare('UPDATE products SET shopStock = ?, warehouseStock = ? WHERE id = ?').run(
            newShop,
            newWarehouse,
            productId
          );
        }

        if (shopDiff > 0 && warehouseDiff < 0) {
          transferBatchesBetweenLocations(db, {
            productId: oldProduct.id,
            fromLocation: 'warehouse',
            toLocation: 'shop',
            qty: Math.min(shopDiff, Math.abs(warehouseDiff)),
            batchNumber:
              typeof batchNumber === 'string' && batchNumber.trim() ? batchNumber.trim() : null,
            allowExpired: allowExpired === true,
          });
        } else if (warehouseDiff > 0 && shopDiff < 0) {
          transferBatchesBetweenLocations(db, {
            productId: oldProduct.id,
            fromLocation: 'shop',
            toLocation: 'warehouse',
            qty: Math.min(warehouseDiff, Math.abs(shopDiff)),
            batchNumber:
              typeof batchNumber === 'string' && batchNumber.trim() ? batchNumber.trim() : null,
            allowExpired: allowExpired === true,
          });
        }
        reconcileBatchesAfterStockChange(db, {
          productId: oldProduct.id,
          newShopStock: newShop,
          newWarehouseStock: newWarehouse,
        });

        const unitCostCents = oldProduct.buyPriceCents ?? toCents(oldProduct.buyPrice || 0);
        const docRef = idempotencyKey ? `TRF-${idempotencyKey}` : 'Pack/Unpack';
        const voucherType =
          requestedVoucherType === 'Stock Transfer' ? 'Stock Transfer' : 'Manual Adjustment';
        const netQtyDiff = shopDiff + warehouseDiff;
        const varianceDoc =
          netQtyDiff !== 0
            ? recordInventoryVarianceDocAndLedger(db, {
                qtyDelta: netQtyDiff,
                unitCostCents,
                docPrefix: 'DOC-INV-PACK',
                voucherType,
                reference: docRef,
                description: 'تفكيك أو تجميع المخزون',
                metadata: { productId: oldProduct.id, shopDiff, warehouseDiff },
                actorId: req.user?.id ?? null,
              })
            : null;
        const effectiveVoucherRef = varianceDoc?.docId || docRef;
        if (varianceDoc?.docId) varianceDocId = varianceDoc.docId;

        if (shopDiff !== 0) {
          dbModule.recordStockLedgerEntry(db, {
            productId: oldProduct.id,
            location: 'shop',
            qtyChange: shopDiff,
            valuationRateCents: unitCostCents,
            voucherType,
            voucherRef: effectiveVoucherRef,
            createdBy: req.user?.username || 'system',
          });
        }
        if (warehouseDiff !== 0) {
          dbModule.recordStockLedgerEntry(db, {
            productId: oldProduct.id,
            location: 'warehouse',
            qtyChange: warehouseDiff,
            valuationRateCents: unitCostCents,
            voucherType,
            voucherRef: effectiveVoucherRef,
            createdBy: req.user?.username || 'system',
          });
        }

        if ((shopDiff !== 0 || warehouseDiff !== 0) && hasTable(db, 'inventory_adjustments')) {
          const rawPackValCents = mulCents(unitCostCents, netQtyDiff);
          const wholePackValCents =
            rawPackValCents === 0
              ? 0
              : Math.sign(rawPackValCents) * ceilToDinarCents(Math.abs(rawPackValCents));
          db.prepare(
            `INSERT INTO inventory_adjustments
             (productId, oldShop, oldWarehouse, countedShop, countedWarehouse, diffShop, diffWarehouse, valueDiff, valueDiffCents, reason, created_by, sessionId, idempotencyKey)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
          ).run(
            oldProduct.id,
            oldShop,
            oldWarehouse,
            newShop,
            newWarehouse,
            shopDiff,
            warehouseDiff,
            fromCents(wholePackValCents),
            wholePackValCents,
            packReason || 'تحويل / تفكيك مخزون',
            req.user?.username || 'system',
            null,
            idempotencyKey ? `PACK-${idempotencyKey}` : `PACK-${crypto.randomUUID()}`
          );
        }

        if (packKey && hasTable(db, 'idempotency_keys')) {
          db.prepare('INSERT OR IGNORE INTO idempotency_keys (key, document_id) VALUES (?, ?)').run(
            packKey,
            String(productId)
          );
        }

        logAudit(
          req.user?.username || 'system',
          'STOCK_PACK_UNPACK',
          'product',
          String(productId),
          {
            oldShop: oldProduct.shopStock,
            newShop,
            oldWarehouse: oldProduct.warehouseStock,
            newWarehouse,
            shopDiff,
            warehouseDiff,
          },
          req.ip
        );

        appendFromActor(db, {
          actor: req.user?.username || req.user?.fullName || String(req.user?.id ?? 'system'),
          action: 'STOCK_PACK_UNPACK',
          entityType: 'product',
          entityId: String(productId),
          ip: req.ip,
          details: {
            oldShop: oldProduct.shopStock,
            newShop,
            oldWarehouse: oldProduct.warehouseStock,
            newWarehouse,
            shopDiff,
            warehouseDiff,
            varianceDocId: varianceDocId || null,
          },
        });

        updatedProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
      })();
      if (!isDuplicate && updatedProduct) {
        const deltaProds = updatedTargetProduct
          ? [updatedProduct, updatedTargetProduct]
          : [updatedProduct];
        io.emit('products_delta', deltaProds);
        io.emit('stock_ledger_updated', true);
        if (varianceDocId) {
          try {
            emitDocumentsDelta(io, db, [varianceDocId]);
            emitLedgerDelta(io, db, varianceDocId);
          } catch {
            // ignore in minimal DB schemas
          }
        }
      }
      res.json({
        success: true,
        duplicate: isDuplicate,
        product: updatedProduct,
        ...(updatedTargetProduct ? { targetProduct: updatedTargetProduct } : {}),
      });
    } catch (error) {
      if (error instanceof AppError) {
        return res.status(error.statusCode).json({
          success: false,
          error: error.message,
          ...(error.code ? { code: error.code } : {}),
          ...(error.details ? { details: error.details } : {}),
        });
      }
      const errStatus = error?.statusCode || error?.status;
      if (errStatus === 400 || errStatus === 404 || errStatus === 409) {
        return res.status(errStatus).json({
          success: false,
          error: error.message,
          ...(error.code ? { code: error.code } : {}),
        });
      }
      if (isStockLedgerError(error)) {
        return res.status(500).json({
          error: 'فشل تسجيل حركة تفكيك أو تجميع البضاعة في الدفتر.',
          code: 'LEDGER_WRITE_FAILED',
        });
      }
      sendInternalError(res, error, 'POST /inventory/pack-unpack');
    }
  }
);

// ==========================================
// POST /api/inventory/adjust
// ==========================================
router.post('/inventory/adjust', requireRole('admin', 'manager'), lockDateGuard, (req, res) => {
  const idempotencyKey = req.body?.idempotencyKey || req.headers['idempotency-key'];
  try {
    const {
      productId,
      countedShop,
      countedWarehouse,
      baseShop,
      baseWarehouse,
      force,
      reason,
      sessionId,
    } = req.body || {};
    const created_by = req.user?.username || 'unknown';

    if (!productId || !idempotencyKey)
      return res.status(400).json({ error: 'productId and idempotencyKey are required' });

    const tx = db.transaction(() => {
      const existing = db
        .prepare('SELECT * FROM inventory_adjustments WHERE idempotencyKey = ?')
        .get(idempotencyKey);
      if (existing) {
        return { duplicate: true, adjustment: existing };
      }

      const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
      if (!product) {
        const err = new Error('product not found');
        err.statusCode = 404;
        throw err;
      }
      if (isProductDeletedOrArchived(product)) {
        throw new AppError('لا يمكن تسوية رصيد منتج محذوف أو مؤرشف', 400, 'PRODUCT_NOT_ACTIVE');
      }
      if (isCompositeProductRow(product)) {
        throw new AppError(
          'لا يمكن تعديل رصيد منتج مركّب مباشرةً (يُدار المخزون على مكوّناته)',
          400,
          'COMPOSITE_PRODUCT_NOT_ALLOWED'
        );
      }

      const oldShop = product.shopStock || 0;
      const oldWarehouse = product.warehouseStock || 0;
      if (force !== true) {
        const shopConflict =
          baseShop !== undefined &&
          baseShop !== null &&
          Math.abs(oldShop - Number(baseShop)) > 1e-6;
        const warehouseConflict =
          baseWarehouse !== undefined &&
          baseWarehouse !== null &&
          Math.abs(oldWarehouse - Number(baseWarehouse)) > 1e-6;
        if (shopConflict || warehouseConflict) {
          const err = new Error('تغير رصيد المنتج منذ بدء الجرد؛ يرجى المراجعة أو تأكيد التجاوز');
          err.statusCode = 409;
          err.code = 'CONCURRENT_STOCK_CHANGE';
          err.conflict = {
            productId: product.id,
            oldShop,
            oldWarehouse,
            baseShop: baseShop ?? null,
            baseWarehouse: baseWarehouse ?? null,
          };
          throw err;
        }
      }
      const isScaleProduct =
        req.body.isScale === true ||
        isFractionalUnitType(product.unitType) ||
        product.isScale === 1 ||
        product.barcode === '999999999' ||
        (product.barcode && product.barcode.startsWith('99'));

      let newShop = oldShop;
      if (countedShop !== undefined && countedShop !== null) {
        const v = Number(countedShop);
        if (v === 0) {
          newShop = 0;
        } else {
          newShop = assertValidQuantityValue(v, {
            productId,
            isScale: isScaleProduct,
            unitType: product.unitType,
            barcode: product.barcode,
            productBarcode: product.barcode,
          });
        }
      }

      let newWarehouse = oldWarehouse;
      if (countedWarehouse !== undefined && countedWarehouse !== null) {
        const v = Number(countedWarehouse);
        if (v === 0) {
          newWarehouse = 0;
        } else {
          newWarehouse = assertValidQuantityValue(v, {
            productId,
            isScale: isScaleProduct,
            unitType: product.unitType,
            barcode: product.barcode,
            productBarcode: product.barcode,
          });
        }
      }

      const diffShop = newShop - oldShop;
      const diffWarehouse = newWarehouse - oldWarehouse;
      if (product.buyPriceCents == null) {
        product.buyPriceCents = product.buyPrice != null ? toCents(product.buyPrice) : 0;
      }
      const unitCost = requireCents(product, 'buyPriceCents', 'سعر الشراء');

      const qtyDiff = diffShop + diffWarehouse;
      const rawValueDiffCents = mulCents(unitCost, qtyDiff);
      const wholeDinarValueDiffCents =
        rawValueDiffCents === 0
          ? 0
          : Math.sign(rawValueDiffCents) * ceilToDinarCents(Math.abs(rawValueDiffCents));
      const valueDiff = fromCents(wholeDinarValueDiffCents);

      db.prepare('UPDATE products SET shopStock = ?, warehouseStock = ? WHERE id = ?').run(
        newShop,
        newWarehouse,
        productId
      );
      reconcileBatchesAfterStockChange(db, {
        productId: product.id,
        newShopStock: newShop,
        newWarehouseStock: newWarehouse,
      });

      const info = db
        .prepare(
          `INSERT INTO inventory_adjustments
        (productId, oldShop, oldWarehouse, countedShop, countedWarehouse, diffShop, diffWarehouse, valueDiff, valueDiffCents, reason, created_by, sessionId, idempotencyKey)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
        )
        .run(
          productId,
          oldShop,
          oldWarehouse,
          newShop,
          newWarehouse,
          diffShop,
          diffWarehouse,
          valueDiff,
          wholeDinarValueDiffCents,
          reason || '',
          created_by || '',
          sessionId || null,
          idempotencyKey
        );

      const adjId = info.lastInsertRowid;
      const docRef = `ADJ-${idempotencyKey}`;
      const nowStr = getNowAlgiersStamp();

      if (diffShop !== 0) {
        dbModule.recordStockLedgerEntry(db, {
          productId: product.id,
          location: 'shop',
          qtyChange: diffShop,
          valuationRateCents: unitCost,
          voucherType: 'Manual Adjustment',
          voucherRef: docRef,
          createdBy: created_by,
        });
      }
      if (diffWarehouse !== 0) {
        dbModule.recordStockLedgerEntry(db, {
          productId: product.id,
          location: 'warehouse',
          qtyChange: diffWarehouse,
          valuationRateCents: unitCost,
          voucherType: 'Manual Adjustment',
          voucherRef: docRef,
          createdBy: created_by,
        });
      }

      recordInventoryVarianceLedger(db, {
        wholeDinarValueDiffCents,
        valueDiff,
        docRef,
        nowStr,
        actorId: req.user?.id ?? req.user?.uid ?? null,
      });

      logAudit(
        req.user ? req.user.username : created_by,
        'STOCK_ADJUSTMENT',
        'product',
        productId,
        {
          oldShop,
          newShop,
          oldWarehouse,
          newWarehouse,
          reason,
        },
        req.ip
      );

      appendFromActor(db, {
        actor: req.user ? req.user.username : created_by,
        action: 'STOCK_ADJUSTMENT',
        entityType: 'product',
        entityId: productId,
        ip: req.ip,
        details: {
          oldShop,
          newShop,
          oldWarehouse,
          newWarehouse,
          valueDiffCents: wholeDinarValueDiffCents,
          reason,
          docRef,
        },
      });

      return { duplicate: false, adjId, docRef };
    });

    const txResult = tx();
    if (txResult.duplicate) {
      return res.json({ ok: true, duplicate: true, adjustment: txResult.adjustment });
    }
    const adjustment = db
      .prepare('SELECT * FROM inventory_adjustments WHERE id = ?')
      .get(txResult.adjId);
    const updatedProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);

    io.emit('products_delta', updatedProduct ? [updatedProduct] : []);
    io.emit('stock_ledger_updated', true);
    if (txResult.docRef) {
      try {
        emitDocumentsDelta(io, db, [txResult.docRef]);
      } catch {
        // ignore if no adjustment doc was created (0 value variance)
      }
      emitLedgerDelta(io, db, txResult.docRef);
    }

    res.json({ ok: true, success: true, duplicate: false, adjustment, product: updatedProduct });
  } catch (e) {
    if (e instanceof AppError) {
      return res.status(e.statusCode).json({
        success: false,
        code: e.code || 'VALIDATION_ERROR',
        error: e.message,
      });
    }
    if (e && e.statusCode === 404) {
      return res.status(404).json({ error: 'product not found' });
    }
    if (e && e.statusCode === 409) {
      return res.status(409).json({
        success: false,
        code: e.code || 'CONCURRENT_STOCK_CHANGE',
        error: e.message,
        ...(e.conflict ? { conflict: e.conflict } : {}),
      });
    }
    if (isStockLedgerError(e)) {
      return res.status(500).json({
        error: 'فشل تسجيل تسوية المخزون في دفتر المخزون.',
        code: 'LEDGER_WRITE_FAILED',
      });
    }
    if (e && e.code === 'INVALID_QTY') {
      return res.status(400).json({ success: false, code: 'INVALID_QTY', error: 'كمية غير صالحة' });
    }
    if (String(e.code || '').startsWith('SQLITE_CONSTRAINT')) {
      const existing = db
        .prepare('SELECT * FROM inventory_adjustments WHERE idempotencyKey = ?')
        .get(idempotencyKey);
      if (existing) return res.json({ ok: true, duplicate: true, adjustment: existing });
    }
    console.error('[inventory/adjust]', e);
    res.status(500).json({ error: 'adjust failed' });
  }
});

// GET /api/inventory/adjustments
router.get('/inventory/adjustments', requireRole('admin', 'manager'), (req, res) => {
  try {
    const since = (req.query.since || '').toString();
    const rows = since
      ? db
          .prepare(
            'SELECT * FROM inventory_adjustments WHERE created_at > ? ORDER BY created_at DESC'
          )
          .all(since)
      : db.prepare('SELECT * FROM inventory_adjustments ORDER BY created_at DESC LIMIT 200').all();
    rows.forEach(r => {
      if (r.valueDiffCents == null) {
        r.valueDiffCents = r.valueDiff != null ? toCents(r.valueDiff) : 0;
      }
    });
    const totalValueDiff = rows.reduce(
      (s, r) => s + fromCents(requireCents(r, 'valueDiffCents', 'فارق القيمة')),
      0
    );
    res.json({ count: rows.length, totalValueDiff, adjustments: rows });
  } catch (e) {
    console.error('[inventory/adjustments]', e);
    res.status(500).json({ error: 'report failed' });
  }
});

// GET /api/inventory/ledger
router.get('/inventory/ledger', requireRole('admin', 'manager'), (req, res) => {
  try {
    const rawLimit = req.query.limit !== undefined ? Number(req.query.limit) : 1000;
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 2000) : 1000;
    const rawOffset = req.query.offset !== undefined ? Number(req.query.offset) : 0;
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;
    const loc = typeof req.query.location === 'string' ? req.query.location.trim() : '';
    const vType = typeof req.query.voucherType === 'string' ? req.query.voucherType.trim() : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';

    const clauses = [];
    const params = [];
    if (loc === 'shop' || loc === 'warehouse') {
      clauses.push('sl.location = ?');
      params.push(loc);
    }
    if (vType) {
      clauses.push('sl.voucher_type = ?');
      params.push(vType);
    }
    if (q) {
      const escaped = q.replace(/[\\%_]/g, '\\$&');
      const like = `%${escaped}%`;
      clauses.push(
        "(p.name LIKE ? ESCAPE '\\' OR p.barcode LIKE ? ESCAPE '\\' OR sl.voucher_ref LIKE ? ESCAPE '\\')"
      );
      params.push(like, like, like);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db
      .prepare(
        `
      SELECT sl.*, p.name as productName, p.barcode as productBarcode
      FROM stock_ledger sl
      JOIN products p ON sl.product_id = p.id
      ${whereSql}
      ORDER BY sl.posting_date DESC, sl.id DESC
      LIMIT ? OFFSET ?
    `
      )
      .all(...params, limit, offset);
    res.json(rows);
  } catch (err) {
    sendInternalError(res, err, 'GET /inventory/ledger');
  }
});

// POST /api/inventory/reconcile
router.post('/inventory/reconcile', requireRole('admin', 'manager'), lockDateGuard, (req, res) => {
  try {
    const {
      reconciliationItems,
      sessionId: reqSessionId,
      reason: reqReason,
      force,
      idempotencyKey: bodyIdemKey,
    } = req.body || {};
    const idempotencyKey = bodyIdemKey || req.headers['idempotency-key'];
    if (!Array.isArray(reconciliationItems)) {
      return res.status(400).json({ error: 'reconciliationItems must be an array' });
    }

    const sessionId = reqSessionId || `BULK-${crypto.randomUUID().slice(0, 8)}`;
    const createdBy = req.user?.username || 'system';
    const nowStr = getNowAlgiersStamp();
    const updatedProducts = [];
    let isDuplicate = false;
    let resolvedSessionId = sessionId;
    let adjustedCount = 0;

    db.transaction(() => {
      const recKey = idempotencyKey ? `REC:${idempotencyKey}` : null;
      if (recKey && hasTable(db, 'idempotency_keys')) {
        const existingRec = db
          .prepare('SELECT document_id FROM idempotency_keys WHERE key = ?')
          .get(recKey);
        if (existingRec) {
          isDuplicate = true;
          resolvedSessionId = existingRec.document_id || sessionId;
          return;
        }
      }

      const getProduct = db.prepare(
        'SELECT id, unitType, barcode, shopStock, warehouseStock, buyPrice, buyPriceCents, status, metadata FROM products WHERE id=?'
      );
      const updateProduct = db.prepare(
        'UPDATE products SET shopStock=?, warehouseStock=? WHERE id=?'
      );
      const insertAdjustment = db.prepare(
        `INSERT INTO inventory_adjustments
          (productId, oldShop, oldWarehouse, countedShop, countedWarehouse, diffShop, diffWarehouse, valueDiff, valueDiffCents, reason, created_by, sessionId, idempotencyKey)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
      );

      const conflicts = [];
      if (force !== true) {
        for (const item of reconciliationItems) {
          const prodRow = getProduct.get(item.productId);
          if (!prodRow) continue;
          const curShop = prodRow.shopStock || 0;
          const curWh = prodRow.warehouseStock || 0;
          const shopChanged =
            item.baseShop !== undefined &&
            item.baseShop !== null &&
            Math.abs(curShop - Number(item.baseShop)) > 1e-6;
          const whChanged =
            item.baseWarehouse !== undefined &&
            item.baseWarehouse !== null &&
            Math.abs(curWh - Number(item.baseWarehouse)) > 1e-6;
          if (shopChanged || whChanged) {
            conflicts.push({
              productId: prodRow.id,
              currentShop: curShop,
              currentWarehouse: curWh,
              baseShop: item.baseShop ?? null,
              baseWarehouse: item.baseWarehouse ?? null,
            });
          }
        }
        if (conflicts.length > 0) {
          const conflictErr = new Error('تعارض جرد: تغيرت أرصدة بعض المنتجات منذ بدء الجرد');
          conflictErr.statusCode = 409;
          conflictErr.code = 'CONCURRENT_STOCK_CHANGE';
          conflictErr.conflicts = conflicts;
          throw conflictErr;
        }
      }

      reconciliationItems.forEach((item, idx) => {
        const p = getProduct.get(item.productId);
        if (p) {
          if (isProductDeletedOrArchived(p)) {
            throw new AppError('لا يمكن جرد منتج محذوف أو مؤرشف', 400, 'PRODUCT_NOT_ACTIVE');
          }
          if (isCompositeProductRow(p)) {
            throw new AppError(
              'لا يمكن جرد منتج مركّب مباشرةً (يُدار المخزون على مكوّناته)',
              400,
              'COMPOSITE_PRODUCT_NOT_ALLOWED'
            );
          }
          const isScaleProd =
            isFractionalUnitType(p.unitType) ||
            p.barcode === '999999999' ||
            (p.barcode && String(p.barcode).startsWith('99'));
          const oldShop = p.shopStock || 0;
          const oldWarehouse = p.warehouseStock || 0;

          let newShop = oldShop;
          if (item.shopStock !== undefined) {
            const rawShop = Number(item.shopStock);
            if (!Number.isFinite(rawShop) || rawShop < 0) {
              const err = new Error('Stock quantities must be non-negative numbers');
              err.statusCode = 400;
              throw err;
            }
            newShop =
              rawShop === 0
                ? 0
                : assertValidQuantityValue(rawShop, {
                    productId: p.id,
                    isScale: isScaleProd,
                    unitType: p.unitType,
                    barcode: p.barcode,
                  });
          }

          let newWarehouse = oldWarehouse;
          if (item.warehouseStock !== undefined) {
            const rawWh = Number(item.warehouseStock);
            if (!Number.isFinite(rawWh) || rawWh < 0) {
              const err = new Error('Stock quantities must be non-negative numbers');
              err.statusCode = 400;
              throw err;
            }
            newWarehouse =
              rawWh === 0
                ? 0
                : assertValidQuantityValue(rawWh, {
                    productId: p.id,
                    isScale: isScaleProd,
                    unitType: p.unitType,
                    barcode: p.barcode,
                  });
          }

          const shopDiff = newShop - oldShop;
          const warehouseDiff = newWarehouse - oldWarehouse;
          const unitCostCents = p.buyPriceCents ?? toCents(p.buyPrice || 0);
          const docRef = `REC-${sessionId}-${p.id}`;

          if (shopDiff !== 0) {
            dbModule.recordStockLedgerEntry(db, {
              productId: p.id,
              location: 'shop',
              qtyChange: shopDiff,
              valuationRateCents: unitCostCents,
              voucherType: 'Stock Reconciliation',
              voucherRef: docRef,
              createdBy,
            });
          }
          if (warehouseDiff !== 0) {
            dbModule.recordStockLedgerEntry(db, {
              productId: p.id,
              location: 'warehouse',
              qtyChange: warehouseDiff,
              valuationRateCents: unitCostCents,
              voucherType: 'Stock Reconciliation',
              voucherRef: docRef,
              createdBy,
            });
          }

          updateProduct.run(newShop, newWarehouse, item.productId);
          reconcileBatchesAfterStockChange(db, {
            productId: p.id,
            newShopStock: newShop,
            newWarehouseStock: newWarehouse,
          });

          if (shopDiff !== 0 || warehouseDiff !== 0) {
            adjustedCount += 1;
            const qtyDiff = shopDiff + warehouseDiff;
            const rawValueDiffCents = mulCents(unitCostCents, qtyDiff);
            const wholeDinarValueDiffCents =
              rawValueDiffCents === 0
                ? 0
                : Math.sign(rawValueDiffCents) * ceilToDinarCents(Math.abs(rawValueDiffCents));
            const valueDiff = fromCents(wholeDinarValueDiffCents);

            insertAdjustment.run(
              p.id,
              oldShop,
              oldWarehouse,
              newShop,
              newWarehouse,
              shopDiff,
              warehouseDiff,
              valueDiff,
              wholeDinarValueDiffCents,
              item.reason || reqReason || 'جرد جماعي',
              createdBy,
              sessionId,
              idempotencyKey
                ? `${idempotencyKey}:${p.id}:${idx}`
                : `${docRef}-${idx}-${crypto.randomUUID().slice(0, 6)}`
            );

            recordInventoryVarianceLedger(db, {
              wholeDinarValueDiffCents,
              valueDiff,
              docRef,
              nowStr,
              descSuffix: 'جرد جماعي',
              actorId: req.user?.id ?? req.user?.uid ?? null,
            });

            logAudit(
              createdBy,
              'STOCK_RECONCILIATION',
              'product',
              String(p.id),
              { oldShop, newShop, oldWarehouse, newWarehouse, sessionId },
              req.ip
            );
          }

          const updated = db.prepare('SELECT * FROM products WHERE id = ?').get(p.id);
          if (updated) updatedProducts.push(updated);
        }
      });

      if (recKey && hasTable(db, 'idempotency_keys')) {
        db.prepare('INSERT OR IGNORE INTO idempotency_keys (key, document_id) VALUES (?, ?)').run(
          recKey,
          sessionId
        );
      }

      if (adjustedCount > 0) {
        appendFromActor(db, {
          actor: createdBy,
          action: 'STOCK_RECONCILIATION',
          entityType: 'inventory_reconciliation',
          entityId: sessionId,
          ip: req.ip,
          details: {
            sessionId,
            itemCount: updatedProducts.length,
            adjustedCount,
          },
        });
      }
    })();

    if (!isDuplicate) {
      io.emit('products_delta', updatedProducts);
      io.emit('stock_ledger_updated', true);
      if (resolvedSessionId) {
        const recRows = db
          .prepare('SELECT * FROM ledger WHERE documentRef LIKE ? ORDER BY date DESC LIMIT 200')
          .all(`REC-${resolvedSessionId}-%`);
        if (recRows.length > 0) emitLedgerDelta(io, recRows);
        const docIds = Array.from(new Set(recRows.map(r => r.documentRef).filter(Boolean)));
        if (docIds.length > 0) {
          try {
            emitDocumentsDelta(io, db, docIds);
          } catch {
            // ignore in minimal DB schemas
          }
        }
      }
    }
    res.json({
      success: true,
      duplicate: isDuplicate,
      sessionId: resolvedSessionId,
      products: updatedProducts,
    });
  } catch (err) {
    if (err instanceof AppError) {
      return res.status(err.statusCode).json({
        success: false,
        code: err.code || 'VALIDATION_ERROR',
        error: err.message,
      });
    }
    if (err && (err.statusCode === 400 || err.code === 'INVALID_QTY')) {
      return res.status(400).json({
        success: false,
        ...(err.code ? { code: err.code } : {}),
        error: err.message,
      });
    }
    if (err && err.statusCode === 409) {
      return res.status(409).json({
        success: false,
        code: err.code || 'CONCURRENT_STOCK_CHANGE',
        error: err.message,
        conflicts: err.conflicts || [],
      });
    }
    if (isStockLedgerError(err)) {
      return res.status(500).json({
        error: 'فشل تسجيل مطابقة المخزون في الدفتر.',
        code: 'LEDGER_WRITE_FAILED',
      });
    }
    sendInternalError(res, err, 'POST /inventory/reconcile');
  }
});

// GET /api/inventory/valuation
router.get('/inventory/valuation', requireRole('admin', 'manager'), (req, res) => {
  try {
    const products = db
      .prepare(
        `SELECT id, name, category, shopStock, warehouseStock, buyPrice, buyPriceCents, sellPrice, sellPriceCents
         FROM products
         WHERE (status IS NULL OR (status != 'deleted' AND status != 'archived'))
           AND (metadata IS NULL OR COALESCE(json_extract(metadata, '$.isComposite'), 0) NOT IN (1, 'true'))`
      )
      .all();

    let totalValueCents = 0;
    let totalRetailValueCents = 0;
    let totalQty = 0;
    let negativeLiabilityCents = 0;
    const categoryBreakdownCents = {};

    products.forEach(p => {
      const shopQty = Number(p.shopStock || 0);
      const whQty = Number(p.warehouseStock || 0);
      const qty = Math.max(0, shopQty) + Math.max(0, whQty);
      const negQty = Math.abs(Math.min(0, shopQty)) + Math.abs(Math.min(0, whQty));
      if (p.buyPriceCents == null) {
        p.buyPriceCents = p.buyPrice != null ? toCents(p.buyPrice) : 0;
      }
      if (p.sellPriceCents == null) {
        p.sellPriceCents = p.sellPrice != null ? toCents(p.sellPrice) : 0;
      }
      const buyRateCents = requireCents(p, 'buyPriceCents', 'سعر الشراء');
      const sellRateCents = requireCents(p, 'sellPriceCents', 'سعر البيع');
      const valueCents = mulCents(buyRateCents, qty);
      const retailCents = mulCents(sellRateCents, qty);
      if (negQty > 0) {
        negativeLiabilityCents += mulCents(buyRateCents, negQty);
      }
      totalValueCents += valueCents;
      totalRetailValueCents += retailCents;
      totalQty += qty;

      const cat = p.category || 'غير مصنف';
      if (!categoryBreakdownCents[cat]) {
        categoryBreakdownCents[cat] = { qty: 0, valueCents: 0, retailCents: 0 };
      }
      categoryBreakdownCents[cat].qty += qty;
      categoryBreakdownCents[cat].valueCents += valueCents;
      categoryBreakdownCents[cat].retailCents += retailCents;
    });

    const categoryBreakdown = {};
    for (const [cat, stats] of Object.entries(categoryBreakdownCents)) {
      categoryBreakdown[cat] = {
        qty: stats.qty,
        value: fromCents(stats.valueCents),
        retailValue: fromCents(stats.retailCents),
        profit: fromCents(stats.retailCents - stats.valueCents),
      };
    }

    const totalValue = fromCents(totalValueCents);
    const totalRetailValue = fromCents(totalRetailValueCents);
    const expectedProfit = fromCents(totalRetailValueCents - totalValueCents);
    const marginPercent =
      totalRetailValueCents > 0
        ? Math.round(((totalRetailValueCents - totalValueCents) / totalRetailValueCents) * 10000) /
          100
        : 0;

    res.json({
      totalValue,
      totalRetailValue,
      expectedProfit,
      marginPercent,
      totalQty,
      negativeLiabilityCents,
      negativeLiability: fromCents(negativeLiabilityCents),
      categoryBreakdown,
    });
  } catch (err) {
    sendInternalError(res, err, 'GET /inventory/valuation');
  }
});

// GET /api/inventory/sessions
router.get('/inventory/sessions', requireRole('admin', 'manager'), (req, res) => {
  try {
    const { from, to, user } = req.query;
    let sql = `SELECT sessionId, created_by,
          MIN(created_at) AS started_at,
          COUNT(*) AS itemCount,
          SUM(COALESCE(valueDiffCents, 0)) AS totalValueDiffCents
        FROM inventory_adjustments
        WHERE sessionId IS NOT NULL`;
    const params = [];
    if (from) {
      sql += ' AND created_at >= ?';
      params.push(from.toString());
    }
    if (to) {
      sql += ' AND created_at <= ?';
      params.push(to.toString());
    }
    if (user) {
      sql += ' AND created_by = ?';
      params.push(user.toString());
    }
    sql += ' GROUP BY sessionId, created_by ORDER BY started_at DESC LIMIT 500';
    const sessions = db
      .prepare(sql)
      .all(...params)
      .map(s => ({
        ...s,
        totalValueDiff: fromCents(s.totalValueDiffCents || 0),
      }));
    sessions.forEach(s => {
      delete s.totalValueDiffCents;
    });
    res.json({ count: sessions.length, sessions });
  } catch (e) {
    console.error('[inventory/sessions]', e);
    res.status(500).json({ error: 'sessions failed' });
  }
});

// GET /api/inventory/sessions/:id
router.get('/inventory/sessions/:id', requireRole('admin', 'manager'), (req, res) => {
  try {
    const rows = db
      .prepare(
        `SELECT a.*, p.name AS productName
        FROM inventory_adjustments a
        LEFT JOIN products p ON p.id = a.productId
        WHERE a.sessionId = ? ORDER BY a.created_at ASC`
      )
      .all(req.params.id);
    rows.forEach(r => {
      if (r.valueDiffCents == null) {
        r.valueDiffCents = r.valueDiff != null ? toCents(r.valueDiff) : 0;
      }
    });
    const totalValueDiff = rows.reduce(
      (s, r) => s + fromCents(requireCents(r, 'valueDiffCents', 'فارق القيمة')),
      0
    );
    res.json({ sessionId: req.params.id, count: rows.length, totalValueDiff, adjustments: rows });
  } catch (e) {
    console.error('[inventory/session detail]', e);
    res.status(500).json({ error: 'session detail failed' });
  }
});

// GET /api/inventory/low-stock
router.get('/inventory/low-stock', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const rows = db
      .prepare(
        `SELECT id, name, barcode, category, shopStock, warehouseStock,
          CASE WHEN minStock IS NOT NULL AND minStock > 0 THEN minStock ELSE 10 END AS minStock,
          (COALESCE(shopStock,0) + COALESCE(warehouseStock,0)) AS totalStock,
          MAX(0, (CASE WHEN minStock IS NOT NULL AND minStock > 0 THEN minStock ELSE 10 END) - (COALESCE(shopStock,0) + COALESCE(warehouseStock,0))) AS deficit
        FROM products
        WHERE (status IS NULL OR (status != 'deleted' AND status != 'archived'))
          AND (metadata IS NULL OR COALESCE(json_extract(metadata, '$.isComposite'), 0) NOT IN (1, 'true'))
          AND (minStock IS NULL OR minStock != 0)
          AND (COALESCE(shopStock,0) + COALESCE(warehouseStock,0)) <= CASE
            WHEN minStock IS NOT NULL AND minStock > 0 THEN minStock
            ELSE 10
          END
        ORDER BY deficit DESC, totalStock ASC`
      )
      .all();
    res.json({ count: rows.length, products: rows });
  } catch (e) {
    console.error('[inventory/low-stock]', e);
    res.status(500).json({ error: 'low-stock failed' });
  }
});

module.exports = { router };
