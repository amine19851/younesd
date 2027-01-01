const crypto = require('crypto');
const dbModule = require('../db');
const { db } = dbModule;
const { idem } = require('./idempotencyService');
const { ceilToDinarCents } = require('../settlementRounding');
const { assertValidQuantityValue, isFractionalUnitType } = require('../checkoutGuards');
const {
  fromCents,
  toCents,
  addCents,
  subCents,
  mulCents,
  normalizeSalePriceDinars,
} = require('../money');
const AppError = require('../errors/AppError');
const { syncProductExpiryBatchesMirror } = require('./fefoService');
const {
  computePurchaseCostingAndVariance,
  mergeExpiryBatchesWithLocation,
  reconcileBatchesAfterStockChange,
} = require('./costingService');
const { getNowAlgiersStamp } = require('../utils/time');
const { getTodayAlgiers } = require('./profitService');
const { appendFromActor } = require('./auditLog.service');
const {
  assertBarcodesUniqueAcrossProducts,
  isCompositeProductRow,
  isProductDeletedOrArchived,
} = require('./barcodeUniquenessService');

/**
 * Normalizes PO items stored in purchase_orders.notes JSON across legacy desktop and server callers.
 */
function normalizePurchaseOrderItems(rawItems) {
  if (!Array.isArray(rawItems)) return [];
  return rawItems
    .filter(item => item && typeof item === 'object')
    .map(item => {
      const productId = item.productId ?? item.id ?? null;
      const productName = String(item.productName ?? item.name ?? '').trim();
      const qty = Number(item.qty ?? item.quantity ?? 0) || 0;
      const receivedQty = Math.max(0, Number(item.receivedQty ?? item.received_qty ?? 0) || 0);
      const unitCostCents =
        typeof item.unitCostCents === 'number' && Number.isFinite(item.unitCostCents)
          ? Math.round(item.unitCostCents)
          : typeof item.unitPriceCents === 'number' && Number.isFinite(item.unitPriceCents)
            ? Math.round(item.unitPriceCents)
            : toCents(Number(item.unitPrice ?? item.unitCost ?? item.buyPrice ?? 0) || 0);
      const batchNo =
        item.batchNo !== undefined && item.batchNo !== null && String(item.batchNo).trim()
          ? String(item.batchNo).trim()
          : item.batchNumber !== undefined &&
              item.batchNumber !== null &&
              String(item.batchNumber).trim()
            ? String(item.batchNumber).trim()
            : null;
      const expiryDate =
        item.expiryDate !== undefined && item.expiryDate !== null && String(item.expiryDate).trim()
          ? String(item.expiryDate).trim()
          : null;
      return {
        ...item,
        productId,
        id: item.id ?? productId,
        productName,
        qty,
        receivedQty,
        remainingQty: Math.max(0, Number((qty - receivedQty).toFixed(4))),
        unitCostCents,
        unitPrice: fromCents(unitCostCents),
        ...(batchNo ? { batchNo } : {}),
        ...(expiryDate ? { expiryDate } : {}),
      };
    });
}

/**
 * Parses a purchase_orders DB row into the API/client response shape.
 */
function parsePoRow(row) {
  if (!row) return null;
  let parsedNotes = {};
  if (typeof row.notes === 'string' && row.notes.trim().startsWith('{')) {
    try {
      parsedNotes = JSON.parse(row.notes);
    } catch {
      parsedNotes = { notes: row.notes };
    }
  } else if (row.notes) {
    parsedNotes = { notes: row.notes };
  }
  return {
    ...row,
    totalAmount: typeof row.totalAmountCents === 'number' ? fromCents(row.totalAmountCents) : 0,
    items: normalizePurchaseOrderItems(parsedNotes.items),
    orderNumber: parsedNotes.orderNumber || row.id,
    supplierName: parsedNotes.supplierName || '',
    notesText: parsedNotes.notes ?? (typeof row.notes === 'string' ? row.notes : ''),
  };
}

/**
 * Formats a supplier_invoices DB row with embedded metadata and line items.
 */
function formatSupplierInvoiceRow(row, items = []) {
  if (!row) return null;
  let meta = {};
  if (typeof row.notes === 'string' && row.notes.trim().startsWith('{')) {
    try {
      meta = JSON.parse(row.notes);
    } catch {
      meta = {};
    }
  }
  return {
    ...row,
    invoiceNumber: meta.invoiceNumber || row.id,
    poId: meta.poId || row.purchaseOrderId || undefined,
    dueDate: meta.dueDate || undefined,
    ...(typeof meta.subtotalAmount === 'number' ? { subtotalAmount: meta.subtotalAmount } : {}),
    ...(typeof meta.discountAmount === 'number' ? { discountAmount: meta.discountAmount } : {}),
    ...(typeof meta.taxAmount === 'number' ? { taxAmount: meta.taxAmount } : {}),
    ...(typeof meta.stampDuty === 'number' ? { stampDuty: meta.stampDuty } : {}),
    totalAmount: fromCents(row.totalAmountCents || 0),
    paidAmount: fromCents(row.paidAmountCents || 0),
    dueAmount: fromCents(row.dueAmountCents || 0),
    items,
  };
}

/**
 * Looks up a previously recorded idempotent operation payload by key.
 */
function findIdempotentReplay(idempotencyKey) {
  if (!idempotencyKey) return null;
  const seen = idem.findOp(idempotencyKey);
  return seen ? JSON.parse(seen.result_payload) : null;
}

function resolveActiveSupplier(supplierId) {
  if (!supplierId) {
    return { supplierName: '', supplierObj: null };
  }
  const supplier = db
    .prepare(
      'SELECT id, name, isArchived, status, balanceCents, creditLimitCents FROM suppliers WHERE id = ?'
    )
    .get(supplierId);
  if (!supplier) {
    throw new AppError(`Supplier ${supplierId} not found`, 404, 'SUPPLIER_NOT_FOUND');
  }
  if (supplier.isArchived === 1 || supplier.status === 'archived') {
    throw new AppError(
      `المورد "${supplier.name}" مؤرشف ولا يمكن إنشاء فواتير شراء له`,
      400,
      'SUPPLIER_ARCHIVED'
    );
  }
  return { supplierName: supplier.name, supplierObj: supplier };
}

function applyPurchaseLineItems(
  productsList,
  { docId, defaultLocation, createdBy, actorRole = 'admin' }
) {
  const getProductStmt = db.prepare('SELECT * FROM products WHERE id = ?');
  const updateShopProductStmt = db.prepare(
    "UPDATE products SET buyPrice=?, buyPriceCents=?, sellPrice=?, sellPriceCents=?, barcode=?, shopStock=?, expiryBatches=?, status=?, updated_at=datetime('now') WHERE id=?"
  );
  const updateWarehouseProductStmt = db.prepare(
    "UPDATE products SET buyPrice=?, buyPriceCents=?, sellPrice=?, sellPriceCents=?, barcode=?, warehouseStock=?, expiryBatches=?, status=?, updated_at=datetime('now') WHERE id=?"
  );

  let totalAmountCents = 0;
  const purchaseLineItems = [];
  let totalCogsVarianceCents = 0;
  const coveredNegativeItems = [];
  const changedProductIds = [];

  productsList.forEach(p => {
    if (p.buyPrice !== undefined && p.buyPrice !== null && Number(p.buyPrice) < 0) {
      throw new AppError('buyPrice cannot be negative', 400, 'INVALID_COST');
    }

    const existing = getProductStmt.get(p.productId || p.id);
    if (!existing) {
      throw new AppError(`Product ${p.productId || p.id} not found`, 404, 'PRODUCT_NOT_FOUND');
    }
    if (isProductDeletedOrArchived(existing)) {
      throw new AppError(
        `المنتج "${existing.name}" محذوف أو مؤرشف ولا يمكن استلامه`,
        400,
        'PRODUCT_NOT_ACTIVE'
      );
    }
    if (isCompositeProductRow(existing)) {
      throw new AppError(
        `المنتج "${existing.name}" مركب ولا يمكن شراؤه كمخزون مباشر`,
        400,
        'COMPOSITE_PRODUCT_NOT_RECEIVABLE'
      );
    }

    const qtyAdded = assertValidQuantityValue(p.qtyAdded || 0, {
      productId: p.productId || p.id,
      isScale:
        p.isScale === true || isFractionalUnitType(existing.unitType) || existing.isScale === 1,
      unitType: existing.unitType,
      barcode: p.barcode || existing.barcode,
    });
    const existingBuyCents =
      typeof existing.buyPriceCents === 'number'
        ? existing.buyPriceCents
        : toCents(existing.buyPrice || 0);
    const hasExplicitBuyPrice =
      p.buyPrice !== undefined && p.buyPrice !== null && Number.isFinite(Number(p.buyPrice));
    const unitBuyCents = hasExplicitBuyPrice ? toCents(Number(p.buyPrice)) : existingBuyCents;
    const targetLoc =
      p.location === 'shop' || p.location === 'warehouse'
        ? p.location
        : defaultLocation === 'warehouse'
          ? 'warehouse'
          : 'shop';
    const oldShop = Number(existing.shopStock) || 0;
    const oldWarehouse = Number(existing.warehouseStock) || 0;
    const costing =
      qtyAdded > 0
        ? computePurchaseCostingAndVariance({
            existingShopStock: oldShop,
            existingWarehouseStock: oldWarehouse,
            targetLocation: targetLoc,
            existingCostCents: existingBuyCents,
            addedQty: qtyAdded,
            addedCostCents: unitBuyCents,
          })
        : {
            wacCostCents: unitBuyCents,
            coveredNegativeQty: 0,
            surplusQty: 0,
            cogsVarianceCents: 0,
          };
    const wacBuyCents = hasExplicitBuyPrice ? costing.wacCostCents : existingBuyCents;
    const wacBuyPrice = fromCents(wacBuyCents);
    const lineTotalCents = mulCents(unitBuyCents, qtyAdded);
    totalAmountCents = addCents(totalAmountCents, lineTotalCents);

    if (costing.coveredNegativeQty > 0) {
      totalCogsVarianceCents += costing.cogsVarianceCents;
      coveredNegativeItems.push({
        productId: existing.id,
        name: existing.name,
        location: targetLoc,
        coveredQty: costing.coveredNegativeQty,
        previousCostCents: existingBuyCents,
        newCostCents: unitBuyCents,
        cogsVarianceCents: costing.cogsVarianceCents,
      });
    }

    const incomingBatches =
      typeof p.expiryBatches === 'string'
        ? JSON.parse(p.expiryBatches || '[]')
        : Array.isArray(p.expiryBatches)
          ? p.expiryBatches
          : [];
    const incomingBatchQtyTotal = incomingBatches.reduce(
      (sum, b) => sum + (b && b.expiryDate && Number(b.qty) > 0 ? Number(b.qty) : 0),
      0
    );
    const directBatchRemainderQty =
      incomingBatchQtyTotal > 0
        ? Math.max(0, Number((qtyAdded - incomingBatchQtyTotal).toFixed(4)))
        : qtyAdded;
    const directBatchNo =
      directBatchRemainderQty > 0
        ? (p.batchNumber ?? p.batchNo ?? '').toString().trim() ||
          (p.expiryDate
            ? `LOT-${String(p.expiryDate).replace(/-/g, '')}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`
            : '')
        : '';

    const directBatchList =
      directBatchNo && p.expiryDate && directBatchRemainderQty > 0
        ? [
            {
              batchNo: directBatchNo,
              qty: directBatchRemainderQty,
              expiryDate: p.expiryDate,
              location: targetLoc,
            },
          ]
        : [];

    const mergedBatches = mergeExpiryBatchesWithLocation(
      existing.expiryBatches,
      [...incomingBatches, ...directBatchList],
      targetLoc
    );

    const newShopStock = targetLoc === 'shop' ? oldShop + qtyAdded : oldShop;
    const newWarehouseStock = targetLoc === 'warehouse' ? oldWarehouse + qtyAdded : oldWarehouse;
    const nextTotalStock = newShopStock + newWarehouseStock;
    const minThreshold =
      existing.minStock != null && existing.minStock > 0 ? existing.minStock : 10;
    const nextStatus =
      nextTotalStock <= 0 ? 'out' : nextTotalStock <= minThreshold ? 'low' : 'good';

    let nextSellPrice = existing.sellPrice ?? 0;
    let nextSellPriceCents =
      typeof existing.sellPriceCents === 'number'
        ? existing.sellPriceCents
        : toCents(existing.sellPrice || 0);
    const rawNewSell = p.sellPrice ?? p.newSellPrice;
    if (
      rawNewSell !== undefined &&
      rawNewSell !== null &&
      rawNewSell !== '' &&
      Number(rawNewSell) > 0
    ) {
      const normalizedSell = Number(normalizeSalePriceDinars(rawNewSell));
      if (Number.isFinite(normalizedSell) && normalizedSell > 0) {
        const candidateSellCents = toCents(normalizedSell);
        if (candidateSellCents <= wacBuyCents) {
          if (!p.forcePrice) {
            throw new AppError(
              'سعر البيع يجب أن يكون أكبر من تكلفة الشراء',
              400,
              'PRICE_BELOW_COST'
            );
          }
          if (actorRole && actorRole !== 'admin' && actorRole !== 'owner') {
            throw new AppError(
              'البيع بأقل من سعر التكلفة محصور بصلاحية المالك (admin) فقط.',
              403,
              'FORCE_PRICE_ADMIN_ONLY'
            );
          }
        }
        nextSellPrice = normalizedSell;
        nextSellPriceCents = candidateSellCents;
      }
    }

    let nextBarcode = existing.barcode ?? '';
    const candidateBarcode = typeof p.barcode === 'string' ? p.barcode.trim() : '';
    if (!String(existing.barcode || '').trim() && candidateBarcode) {
      assertBarcodesUniqueAcrossProducts(db, {
        excludeProductId: existing.id,
        barcodes: [candidateBarcode],
      });
      nextBarcode = candidateBarcode;
    }

    if (targetLoc === 'warehouse') {
      updateWarehouseProductStmt.run(
        wacBuyPrice,
        wacBuyCents,
        nextSellPrice,
        nextSellPriceCents,
        nextBarcode,
        newWarehouseStock,
        JSON.stringify(mergedBatches),
        nextStatus,
        existing.id
      );
    } else {
      updateShopProductStmt.run(
        wacBuyPrice,
        wacBuyCents,
        nextSellPrice,
        nextSellPriceCents,
        nextBarcode,
        newShopStock,
        JSON.stringify(mergedBatches),
        nextStatus,
        existing.id
      );
    }

    if (qtyAdded > 0) {
      // Keep dbModule.recordStockLedgerEntry call non-destructured so tests can spy/monkeypatch on dbModule.
      dbModule.recordStockLedgerEntry(db, {
        productId: existing.id,
        location: targetLoc,
        qtyChange: qtyAdded,
        valuationRateCents: unitBuyCents,
        voucherType: 'Purchase Receipt',
        voucherRef: docId,
        createdBy,
      });
    }

    const batchesToUpsert = [];
    if (directBatchNo && p.expiryDate && directBatchRemainderQty > 0) {
      batchesToUpsert.push({
        batchNumber: directBatchNo,
        expiryDate: String(p.expiryDate).trim(),
        qty: directBatchRemainderQty,
        location: targetLoc,
      });
    }
    if (Array.isArray(incomingBatches) && incomingBatches.length > 0) {
      for (const b of incomingBatches) {
        if (b && b.expiryDate && Number(b.qty) > 0) {
          const bNo =
            (b.batchNo ?? b.batchNumber ?? '').toString().trim() ||
            `LOT-${String(b.expiryDate).replace(/-/g, '')}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`;
          const bLoc =
            b.location === 'warehouse' ? 'warehouse' : b.location === 'shop' ? 'shop' : targetLoc;
          batchesToUpsert.push({
            batchNumber: bNo,
            expiryDate: String(b.expiryDate).trim(),
            qty: Number(b.qty),
            location: bLoc,
          });
        }
      }
    }

    if (batchesToUpsert.length > 0) {
      const checkExistingBatchStmt = db.prepare(
        "SELECT id, expiryDate FROM product_batches WHERE productId = ? AND batchNumber = ? AND COALESCE(location, 'shop') = ?"
      );
      const upsertBatchStmt = db.prepare(
        `
        INSERT INTO product_batches (id, productId, batchNumber, expiryDate, quantityCents, costCents, createdAt, location)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(productId, batchNumber, location) DO UPDATE SET
          quantityCents = quantityCents + excluded.quantityCents,
          costCents = excluded.costCents
      `
      );
      for (const bItem of batchesToUpsert) {
        if (Math.abs(Math.round(bItem.qty * 100) / 100 - bItem.qty) > 1e-6) {
          throw new AppError(
            `كمية الدفعة "${bItem.batchNumber}" يجب ألا تتجاوز منزلتين عشريتين`,
            400,
            'BATCH_PRECISION_EXCEEDED'
          );
        }
        const bLoc = bItem.location || targetLoc;
        const existingBatch = checkExistingBatchStmt.get(existing.id, bItem.batchNumber, bLoc);
        if (existingBatch && String(existingBatch.expiryDate || '') !== String(bItem.expiryDate)) {
          throw new AppError(
            `الدفعة "${bItem.batchNumber}" مسجلة مسبقاً بتاريخ صلاحية مختلف (${existingBatch.expiryDate}) عن (${bItem.expiryDate})`,
            409,
            'BATCH_EXPIRY_CONFLICT',
            'expiryDate',
            {
              batchNumber: bItem.batchNumber,
              existingExpiryDate: existingBatch.expiryDate,
              requestedExpiryDate: bItem.expiryDate,
            }
          );
        }
        const batchId = 'BATCH-' + crypto.randomUUID();
        const qtyStored = Math.round(bItem.qty * 100);
        upsertBatchStmt.run(
          batchId,
          existing.id,
          bItem.batchNumber,
          bItem.expiryDate,
          qtyStored,
          unitBuyCents,
          new Date().toISOString(),
          bLoc
        );
      }

      try {
        syncProductExpiryBatchesMirror(db, existing.id);
      } catch (mirrorErr) {
        // Non-fatal if table doesn't exist
        if (!String(mirrorErr?.message || '').includes('no such table')) {
          throw mirrorErr;
        }
      }
    }

    reconcileBatchesAfterStockChange(db, {
      productId: existing.id,
      newShopStock,
      newWarehouseStock,
    });

    changedProductIds.push(existing.id);
    purchaseLineItems.push({
      productId: existing.id,
      name: existing.name,
      qty: qtyAdded,
      unitCostCents: unitBuyCents,
      lineTotalCents,
      location: targetLoc,
    });
  });

  return {
    totalAmountCents,
    purchaseLineItems,
    totalCogsVarianceCents,
    coveredNegativeItems,
    changedProductIds,
  };
}

function validateAndComputeInvoiceTotals(body, itemsSubtotalCents, supplierObj) {
  const discountNum = Number(body?.discountAmount ?? body?.discount ?? 0) || 0;
  const taxNum = Number(body?.taxAmount ?? body?.tva ?? 0) || 0;
  const stampDutyNum = Number(body?.stampDuty ?? body?.timbre ?? 0) || 0;
  if (
    !Number.isFinite(discountNum) ||
    discountNum < 0 ||
    !Number.isFinite(taxNum) ||
    taxNum < 0 ||
    !Number.isFinite(stampDutyNum) ||
    stampDutyNum < 0
  ) {
    throw new AppError(
      'قيم الخصم والضريبة والطابع الجبائي يجب أن تكون أرقاماً غير سالبة',
      400,
      'INVALID_INVOICE_ADJUSTMENTS'
    );
  }

  const discountCents = toCents(discountNum);
  const taxCents = toCents(taxNum);
  const stampDutyCents = toCents(stampDutyNum);
  const hasAdjustments = discountCents > 0 || taxCents > 0 || stampDutyCents > 0;
  const rawPayableCents = Math.max(
    0,
    subCents(addCents(itemsSubtotalCents, taxCents, stampDutyCents), discountCents)
  );

  const roundedTotalCents = ceilToDinarCents(rawPayableCents);
  const totalAmount = fromCents(roundedTotalCents);
  const roundingVarianceCents = roundedTotalCents - rawPayableCents;

  if (supplierObj) {
    const currentBalanceCents = supplierObj.balanceCents ?? 0;
    const creditLimitCents = supplierObj.creditLimitCents;
    const newBalanceCents = currentBalanceCents + roundedTotalCents;
    const allowOverCreditLimit = Boolean(body?.allowOverCreditLimit);

    if (
      creditLimitCents !== undefined &&
      creditLimitCents !== null &&
      newBalanceCents > creditLimitCents &&
      !allowOverCreditLimit
    ) {
      throw new AppError(
        `تجاوز الحد الائتماني للمورد "${supplierObj.name}". الرصيد الحالي: ${fromCents(currentBalanceCents)} دج، الفاتورة: ${fromCents(roundedTotalCents)} دج، المجموع: ${fromCents(newBalanceCents)} دج، الحد المسموح: ${fromCents(creditLimitCents)} دج`,
        400,
        'SUPPLIER_CREDIT_LIMIT_EXCEEDED'
      );
    }
  }

  return {
    discountCents,
    taxCents,
    stampDutyCents,
    hasAdjustments,
    rawPayableCents,
    roundedTotalCents,
    totalAmount,
    roundingVarianceCents,
  };
}

function postPurchaseLedgerEntries(
  insertLedger,
  {
    docId,
    nowStr,
    supplierName,
    hasAdjustments,
    totalAmount,
    itemsSubtotalCents,
    taxCents,
    stampDutyCents,
    discountCents,
    roundedTotalCents,
  }
) {
  const apDesc = supplierName ? `ذمم موردين - ${supplierName} - ${docId}` : `ذمم موردين - ${docId}`;

  if (!hasAdjustments) {
    insertLedger.run(
      `LED-${docId}-1`,
      nowStr,
      'Inventory',
      totalAmount,
      0,
      roundedTotalCents,
      0,
      `وصل استلام مشتريات - ${docId}`,
      docId
    );
    insertLedger.run(
      `LED-${docId}-2`,
      nowStr,
      'AccountsPayable',
      0,
      totalAmount,
      0,
      roundedTotalCents,
      apDesc,
      docId
    );
    return;
  }

  const invLedgerCents = Math.round(itemsSubtotalCents / 100) * 100;
  const taxLedgerCents = Math.round(taxCents / 100) * 100;
  const stampLedgerCents = Math.round(stampDutyCents / 100) * 100;
  const discLedgerCents = Math.round(discountCents / 100) * 100;
  const apCreditCents = roundedTotalCents;

  let seq = 1;
  if (invLedgerCents > 0) {
    insertLedger.run(
      `LED-${docId}-${seq++}`,
      nowStr,
      'Inventory',
      fromCents(invLedgerCents),
      0,
      invLedgerCents,
      0,
      `وصل استلام مشتريات - ${docId}`,
      docId
    );
  }
  if (taxLedgerCents > 0) {
    insertLedger.run(
      `LED-${docId}-${seq++}`,
      nowStr,
      'TaxPayable',
      fromCents(taxLedgerCents),
      0,
      taxLedgerCents,
      0,
      `ضريبة TVA مشتريات - ${docId}`,
      docId
    );
  }
  if (stampLedgerCents > 0) {
    insertLedger.run(
      `LED-${docId}-${seq++}`,
      nowStr,
      'StampDuty',
      fromCents(stampLedgerCents),
      0,
      stampLedgerCents,
      0,
      `طابع جبائي مشتريات - ${docId}`,
      docId
    );
  }
  if (discLedgerCents > 0) {
    insertLedger.run(
      `LED-${docId}-${seq++}`,
      nowStr,
      'PurchaseDiscounts',
      0,
      fromCents(discLedgerCents),
      0,
      discLedgerCents,
      `خصم تجاري مكتسب - ${docId}`,
      docId
    );
  }

  insertLedger.run(
    `LED-${docId}-${seq++}`,
    nowStr,
    'AccountsPayable',
    0,
    fromCents(apCreditCents),
    0,
    apCreditCents,
    apDesc,
    docId
  );

  const totalDebitsCents = invLedgerCents + taxLedgerCents + stampLedgerCents;
  const totalCreditsCents = apCreditCents + discLedgerCents;
  const ledgerRoundingDiffCents = totalCreditsCents - totalDebitsCents;
  if (ledgerRoundingDiffCents !== 0) {
    insertLedger.run(
      `LED-${docId}-${seq++}`,
      nowStr,
      'rounding_adjustment',
      ledgerRoundingDiffCents > 0 ? fromCents(ledgerRoundingDiffCents) : 0,
      ledgerRoundingDiffCents < 0 ? fromCents(-ledgerRoundingDiffCents) : 0,
      ledgerRoundingDiffCents > 0 ? ledgerRoundingDiffCents : 0,
      ledgerRoundingDiffCents < 0 ? -ledgerRoundingDiffCents : 0,
      `تسوية تدوير فاتورة مشتريات - ${docId}`,
      docId
    );
  }
}

function postCogsVarianceLedgerEntries(insertLedger, { docId, nowStr, totalCogsVarianceCents }) {
  const cogsVarWholeCents =
    totalCogsVarianceCents === 0
      ? 0
      : Math.sign(totalCogsVarianceCents) *
        Math.round(Math.abs(totalCogsVarianceCents) / 100) *
        100;
  if (cogsVarWholeCents === 0) return;

  const absVarCents = Math.abs(cogsVarWholeCents);
  const absVarDzd = fromCents(absVarCents);
  const varDesc = `تسوية تكلفة مبيعات سالبة - ${docId}`;
  if (cogsVarWholeCents > 0) {
    insertLedger.run(
      `LED-${docId}-COGSVAR-1`,
      nowStr,
      'COGS',
      absVarDzd,
      0,
      absVarCents,
      0,
      varDesc,
      docId
    );
    insertLedger.run(
      `LED-${docId}-COGSVAR-2`,
      nowStr,
      'Inventory',
      0,
      absVarDzd,
      0,
      absVarCents,
      varDesc,
      docId
    );
  } else {
    insertLedger.run(
      `LED-${docId}-COGSVAR-1`,
      nowStr,
      'Inventory',
      absVarDzd,
      0,
      absVarCents,
      0,
      varDesc,
      docId
    );
    insertLedger.run(
      `LED-${docId}-COGSVAR-2`,
      nowStr,
      'COGS',
      0,
      absVarDzd,
      0,
      absVarCents,
      varDesc,
      docId
    );
  }
}

/**
 * Records a purchase receipt atomically: updates product stock & WAC, stock_ledger,
 * FEFO batches, accounting ledger entries, supplier balance, and idempotency log.
 */
function recordPurchaseReceipt({ body, idempotencyKey, actor, ip = null }) {
  const safeBody = body || {};
  const { products, items, supplierId, location: defaultLocation } = safeBody;
  const productsList = products || items;
  if (!idempotencyKey) {
    throw new AppError('idempotencyKey required', 400, 'IDEMPOTENCY_KEY_REQUIRED');
  }
  if (!productsList || !Array.isArray(productsList)) {
    throw new AppError('products/items array required', 400, 'INVALID_PRODUCTS_LIST');
  }

  const seenOp = findIdempotentReplay(idempotencyKey);
  if (seenOp) {
    return {
      duplicate: true,
      payload: seenOp,
      changedProductIds: [],
      docId: null,
      supplierId: null,
    };
  }

  let resultDoc;
  const idMap = {};
  let changedProductIds = [];
  let resolvedDocId = '';

  try {
    db.transaction(() => {
      const docId = 'DOC-PUR-' + crypto.randomUUID();
      resolvedDocId = docId;
      const nowStr = getNowAlgiersStamp();

      const { supplierName, supplierObj } = resolveActiveSupplier(supplierId);
      const rawActorRole = actor?.role;
      const normalizedActorRole = String(
        typeof rawActorRole === 'string' ? rawActorRole : rawActorRole?.name || 'admin'
      )
        .trim()
        .toLowerCase();
      const lineResult = applyPurchaseLineItems(productsList, {
        docId,
        defaultLocation,
        createdBy: actor?.username || 'system',
        actorRole: normalizedActorRole,
      });
      changedProductIds = lineResult.changedProductIds;

      const itemsSubtotalCents = lineResult.totalAmountCents;
      const totals = validateAndComputeInvoiceTotals(safeBody, itemsSubtotalCents, supplierObj);

      const candidateActorId = actor?.id ?? actor?.uid ?? null;
      const verifiedActorId =
        candidateActorId !== null &&
        candidateActorId !== undefined &&
        db.prepare('SELECT 1 FROM users WHERE id = ?').get(candidateActorId)
          ? candidateActorId
          : null;

      const details = {
        source: 'Server-Authoritative Purchase',
        itemsCount: productsList.length,
        subtotalCents: itemsSubtotalCents,
        discountCents: totals.discountCents,
        taxCents: totals.taxCents,
        stampDutyCents: totals.stampDutyCents,
        rawTotalCents: totals.rawPayableCents,
        roundedTotalCents: totals.roundedTotalCents,
        roundingVarianceCents: totals.roundingVarianceCents,
        items: lineResult.purchaseLineItems,
        ...(lineResult.coveredNegativeItems.length > 0
          ? {
              cogsVarianceCents: lineResult.totalCogsVarianceCents,
              coveredNegativeItems: lineResult.coveredNegativeItems,
            }
          : {}),
      };
      const rawSupplierInvoiceId = safeBody.supplierInvoiceId || safeBody.invoiceId || null;
      const rawPurchasePoId = safeBody.poId || safeBody.purchaseOrderId || null;
      const metadata = {
        ...(supplierId ? { supplierId } : {}),
        ...(rawSupplierInvoiceId ? { supplierInvoiceId: String(rawSupplierInvoiceId) } : {}),
        ...(rawPurchasePoId ? { poId: String(rawPurchasePoId) } : {}),
      };

      resultDoc = {
        id: docId,
        type: 'purchase',
        date: nowStr,
        amount: totals.totalAmount,
        amountCents: totals.roundedTotalCents,
        status: 'posted',
        details,
      };

      db.prepare(
        'INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata, cashier_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(
        docId,
        'purchase',
        nowStr,
        totals.totalAmount,
        totals.roundedTotalCents,
        'posted',
        JSON.stringify(details),
        JSON.stringify(metadata),
        verifiedActorId
      );

      if (lineResult.purchaseLineItems.length > 0) {
        const insertDocItem = db.prepare(
          `INSERT INTO document_items (id, document_id, product_id, quantity, unit_price_cents, total_cents, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        );
        const itemCreatedAt = new Date().toISOString();
        lineResult.purchaseLineItems.forEach((it, idx) => {
          insertDocItem.run(
            `ITEM-${docId}-${idx + 1}`,
            docId,
            it.productId,
            it.qty,
            it.unitCostCents,
            it.lineTotalCents,
            itemCreatedAt
          );
        });
      }

      const insertLedger = db.prepare(
        'INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      postPurchaseLedgerEntries(insertLedger, {
        docId,
        nowStr,
        supplierName,
        hasAdjustments: totals.hasAdjustments,
        totalAmount: totals.totalAmount,
        itemsSubtotalCents,
        taxCents: totals.taxCents,
        stampDutyCents: totals.stampDutyCents,
        discountCents: totals.discountCents,
        roundedTotalCents: totals.roundedTotalCents,
      });

      postCogsVarianceLedgerEntries(insertLedger, {
        docId,
        nowStr,
        totalCogsVarianceCents: lineResult.totalCogsVarianceCents,
      });

      if (supplierId) {
        db.prepare('UPDATE suppliers SET balanceCents = balanceCents + ? WHERE id = ?').run(
          totals.roundedTotalCents,
          supplierId
        );
      }

      appendFromActor(db, {
        actor: actor?.username || actor?.fullName || 'system',
        action: 'PURCHASE_CREATED',
        entityType: 'document',
        entityId: docId,
        ip: ip || null,
        details: {
          supplierId: supplierId || null,
          supplierName: supplierName || null,
          totalCents: totals.roundedTotalCents,
          itemCount: lineResult.purchaseLineItems.length,
        },
      });

      idem.record(idempotencyKey, docId);
      idem.recordOp(idempotencyKey, JSON.stringify({ document: resultDoc, idMap }));
    })();
  } catch (error) {
    if (String(error?.code || '').startsWith('SQLITE_CONSTRAINT')) {
      const again = findIdempotentReplay(idempotencyKey);
      if (again) {
        return {
          duplicate: true,
          payload: again,
          changedProductIds: [],
          docId: null,
          supplierId: null,
        };
      }
    }
    throw error;
  }

  return {
    duplicate: false,
    document: resultDoc,
    idMap,
    changedProductIds: [...new Set(changedProductIds)],
    docId: resolvedDocId,
    supplierId: supplierId || null,
  };
}

/**
 * Lists purchase orders filtered optionally by status and supplierId.
 */
function listPurchaseOrders({ limit, status, supplierId, excludeStatuses } = {}) {
  const resolvedLimit = Math.min(Number(limit) || 500, 2000);
  const resolvedStatus = (status || '').toString().trim();
  const resolvedSupplierId = (supplierId || '').toString().trim();
  const clauses = [];
  const params = [];
  if (resolvedStatus) {
    clauses.push('status = ?');
    params.push(resolvedStatus);
  }
  if (Array.isArray(excludeStatuses) && excludeStatuses.length > 0) {
    const cleanExcluded = excludeStatuses
      .map(s =>
        String(s || '')
          .trim()
          .toLowerCase()
      )
      .filter(Boolean);
    if (cleanExcluded.length > 0) {
      const ph = cleanExcluded.map(() => '?').join(', ');
      clauses.push(`LOWER(TRIM(COALESCE(status, ''))) NOT IN (${ph})`);
      params.push(...cleanExcluded);
    }
  }
  if (resolvedSupplierId) {
    clauses.push('supplierId = ?');
    params.push(resolvedSupplierId);
  }
  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(`SELECT * FROM purchase_orders ${whereSql} ORDER BY date DESC, id DESC LIMIT ?`)
    .all(...params, resolvedLimit);
  return rows.map(parsePoRow);
}

/**
 * Creates or updates a purchase order atomically with offline temp ID normalization.
 */
function upsertPurchaseOrder({ body, idempotencyKey, actor = null, ip = null }) {
  const seen = findIdempotentReplay(idempotencyKey);
  if (seen) {
    return { duplicate: true, payload: seen };
  }

  const safeBody = body || {};
  const rawId = safeBody.id ? String(safeBody.id) : '';
  const isOfflineTemp =
    rawId.startsWith('tmp_') || rawId.startsWith('TMP-') || rawId.startsWith('PO-tmp_');
  const finalId = rawId && !isOfflineTemp ? rawId : 'PO-' + crypto.randomUUID();
  const supplierId = String(safeBody.supplierId || '').trim();
  if (!supplierId) {
    const err = new Error('supplierId is required');
    err.statusCode = 400;
    throw err;
  }

  const totalAmountCents =
    typeof safeBody.totalAmountCents === 'number'
      ? Math.round(safeBody.totalAmountCents)
      : toCents(Number(safeBody.totalAmount) || 0);
  const date = String(safeBody.date || getTodayAlgiers());
  const status = String(safeBody.status || 'pending');
  const normalizedItems = normalizePurchaseOrderItems(safeBody.items);
  const metaNotes = JSON.stringify({
    orderNumber: safeBody.orderNumber || finalId,
    supplierName: safeBody.supplierName || '',
    items: normalizedItems,
    notes: typeof safeBody.notes === 'string' ? safeBody.notes : '',
  });

  const idMap = {};
  if (isOfflineTemp && rawId) idMap[rawId] = finalId;

  let savedPo = null;
  db.transaction(() => {
    const supExists = db.prepare('SELECT id FROM suppliers WHERE id = ?').get(supplierId);
    if (!supExists) {
      const err = new Error('SUPPLIER_NOT_FOUND');
      err.statusCode = 404;
      throw err;
    }

    const existing = db.prepare('SELECT id FROM purchase_orders WHERE id = ?').get(finalId);
    if (existing) {
      db.prepare(
        `UPDATE purchase_orders
         SET supplierId = ?, date = ?, status = ?, totalAmountCents = ?, expectedDelivery = ?, notes = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        supplierId,
        date,
        status,
        totalAmountCents,
        safeBody.expectedDelivery || null,
        metaNotes,
        finalId
      );
    } else {
      db.prepare(
        `INSERT INTO purchase_orders
          (id, supplierId, date, status, totalAmountCents, expectedDelivery, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        finalId,
        supplierId,
        date,
        status,
        totalAmountCents,
        safeBody.expectedDelivery || null,
        metaNotes
      );
    }
    savedPo = parsePoRow(db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(finalId));
    appendFromActor(db, {
      actor: actor?.username || actor?.fullName || 'system',
      action: existing ? 'PURCHASE_ORDER_UPDATED' : 'PURCHASE_ORDER_CREATED',
      entityType: 'purchase_order',
      entityId: finalId,
      ip: ip || null,
      details: {
        supplierId,
        status,
        totalAmountCents,
        itemCount: normalizedItems.length,
      },
    });
    if (idempotencyKey) {
      idem.recordOp(idempotencyKey, JSON.stringify({ purchaseOrder: savedPo, idMap }));
    }
  })();

  return { duplicate: false, purchaseOrder: savedPo, idMap };
}

/**
 * Updates an existing purchase order by ID, returning null if not found.
 */
function updatePurchaseOrder({ id, body, actor = null, ip = null }) {
  const poId = String(id);
  const existing = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(poId);
  if (!existing) {
    return null;
  }
  const prevParsed = parsePoRow(existing);
  const safeBody = body || {};
  const status = safeBody.status !== undefined ? String(safeBody.status) : existing.status;
  const totalAmountCents =
    typeof safeBody.totalAmountCents === 'number'
      ? Math.round(safeBody.totalAmountCents)
      : safeBody.totalAmount !== undefined
        ? toCents(Number(safeBody.totalAmount) || 0)
        : existing.totalAmountCents;
  const expectedDelivery =
    safeBody.expectedDelivery !== undefined ? safeBody.expectedDelivery : existing.expectedDelivery;
  const normalizedItems = Array.isArray(safeBody.items)
    ? normalizePurchaseOrderItems(safeBody.items)
    : prevParsed.items;
  const metaNotes = JSON.stringify({
    orderNumber: safeBody.orderNumber ?? prevParsed.orderNumber,
    supplierName: safeBody.supplierName ?? prevParsed.supplierName,
    items: normalizedItems,
    notes: typeof safeBody.notes === 'string' ? safeBody.notes : prevParsed.notesText || '',
  });

  let updatedRow = null;
  db.transaction(() => {
    db.prepare(
      `UPDATE purchase_orders
       SET status = ?, totalAmountCents = ?, expectedDelivery = ?, notes = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(status, totalAmountCents, expectedDelivery, metaNotes, poId);
    appendFromActor(db, {
      actor: actor?.username || actor?.fullName || 'system',
      action: 'PURCHASE_ORDER_UPDATED',
      entityType: 'purchase_order',
      entityId: poId,
      ip: ip || null,
      details: {
        supplierId: existing.supplierId,
        previousStatus: existing.status,
        status,
        totalAmountCents,
        itemCount: normalizedItems.length,
      },
    });
    updatedRow = parsePoRow(db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(poId));
  })();

  return updatedRow;
}

/**
 * Lists supplier invoices filtered optionally by supplierId, with line items attached.
 */
function listSupplierInvoices({ limit, supplierId } = {}) {
  const resolvedLimit = Math.min(Number(limit) || 500, 2000);
  const resolvedSupplierId = (supplierId || '').toString().trim();
  const clauses = [];
  const params = [];
  if (resolvedSupplierId) {
    clauses.push('supplierId = ?');
    params.push(resolvedSupplierId);
  }
  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(`SELECT * FROM supplier_invoices ${whereSql} ORDER BY date DESC, id DESC LIMIT ?`)
    .all(...params, resolvedLimit);

  const itemsByInv = new Map();
  if (rows.length > 0) {
    const ids = rows.map(r => r.id);
    const placeholders = ids.map(() => '?').join(', ');
    const itemRows = db
      .prepare(`SELECT * FROM supplier_invoice_items WHERE invoiceId IN (${placeholders})`)
      .all(...ids);
    for (const item of itemRows) {
      if (!itemsByInv.has(item.invoiceId)) itemsByInv.set(item.invoiceId, []);
      itemsByInv.get(item.invoiceId).push({
        ...item,
        unitPrice: fromCents(item.unitPriceCents || 0),
        lineTotal: fromCents(item.lineTotalCents || 0),
      });
    }
  }

  return rows.map(r => formatSupplierInvoiceRow(r, itemsByInv.get(r.id) || []));
}

/**
 * Creates or updates a supplier invoice atomically and links purchase documents when provided.
 */
function upsertSupplierInvoice({ body, idempotencyKey, actor = null }) {
  const seen = findIdempotentReplay(idempotencyKey);
  if (seen) {
    return { duplicate: true, payload: seen };
  }

  const safeBody = body || {};
  const {
    id = 'INV-' + crypto.randomUUID(),
    supplierId,
    poId,
    purchaseOrderId,
    purchaseDocId,
    invoiceNumber,
    date = getNowAlgiersStamp(true),
    dueDate,
    totalAmount = 0,
    totalAmountCents,
    paidAmount = 0,
    paidAmountCents,
    status = 'غير مدفوعة',
    items = [],
    notes = '',
  } = safeBody;

  if (!supplierId) {
    const err = new Error('supplierId is required');
    err.statusCode = 400;
    throw err;
  }

  const rawTotalCents =
    typeof totalAmountCents === 'number'
      ? Math.round(totalAmountCents)
      : toCents(Number(totalAmount) || 0);
  const resolvedTotalCents = ceilToDinarCents(Math.max(0, rawTotalCents));
  const rawPaidCents =
    typeof paidAmountCents === 'number'
      ? Math.round(paidAmountCents)
      : toCents(Number(paidAmount) || 0);
  const resolvedPaidCents = Math.min(
    resolvedTotalCents,
    ceilToDinarCents(Math.max(0, rawPaidCents))
  );
  const resolvedDueCents = Math.max(0, resolvedTotalCents - resolvedPaidCents);

  let savedInvoice;
  db.transaction(() => {
    const supExists = db.prepare('SELECT id FROM suppliers WHERE id = ?').get(String(supplierId));
    if (!supExists) {
      if (safeBody.supplierName) {
        db.prepare(
          'INSERT OR IGNORE INTO suppliers (id, name, status, balanceCents) VALUES (?, ?, ?, 0)'
        ).run(String(supplierId), String(safeBody.supplierName), 'active');
      } else {
        const err = new Error('SUPPLIER_NOT_FOUND');
        err.statusCode = 404;
        throw err;
      }
    }

    const rawPoId = poId || purchaseOrderId || null;
    let validPoId = null;
    if (rawPoId) {
      const poExists = db
        .prepare('SELECT id FROM purchase_orders WHERE id = ?')
        .get(String(rawPoId));
      if (poExists) validPoId = String(rawPoId);
    }

    const { subtotalAmount, discountAmount, taxAmount, stampDuty } = safeBody;

    const metaNotes = JSON.stringify({
      invoiceNumber: invoiceNumber || id,
      poId: rawPoId,
      ...(purchaseDocId ? { purchaseDocId: String(purchaseDocId) } : {}),
      dueDate: dueDate || null,
      ...(subtotalAmount !== undefined ? { subtotalAmount: Number(subtotalAmount) || 0 } : {}),
      ...(discountAmount !== undefined ? { discountAmount: Number(discountAmount) || 0 } : {}),
      ...(taxAmount !== undefined ? { taxAmount: Number(taxAmount) || 0 } : {}),
      ...(stampDuty !== undefined ? { stampDuty: Number(stampDuty) || 0 } : {}),
      notes: notes || '',
    });

    if (purchaseDocId) {
      db.prepare(
        `UPDATE documents
         SET metadata = json_set(COALESCE(metadata, '{}'), '$.supplierInvoiceId', ?)
         WHERE id = ? AND type = 'purchase'`
      ).run(String(id), String(purchaseDocId));
    } else if (rawPoId) {
      db.prepare(
        `UPDATE documents
         SET metadata = json_set(COALESCE(metadata, '{}'), '$.supplierInvoiceId', ?)
         WHERE type = 'purchase' AND json_extract(metadata, '$.poId') = ? AND json_extract(metadata, '$.supplierInvoiceId') IS NULL`
      ).run(String(id), String(rawPoId));
    }

    const existingInv = db
      .prepare('SELECT id, purchaseOrderId, status FROM supplier_invoices WHERE id = ?')
      .get(String(id));
    const statusNorm = String(status || '')
      .trim()
      .toLowerCase();
    if (
      existingInv &&
      (statusNorm === 'cancelled' || statusNorm === 'ملغاة' || statusNorm === 'ملغي')
    ) {
      const linkedPurchase = db
        .prepare(
          `SELECT id FROM documents
           WHERE type = 'purchase'
             AND (json_extract(metadata, '$.supplierInvoiceId') = ?
                  OR (? IS NOT NULL AND json_extract(metadata, '$.poId') = ?))
           LIMIT 1`
        )
        .get(String(id), existingInv.purchaseOrderId || null, existingInv.purchaseOrderId || null);
      if (linkedPurchase) {
        throw new AppError(
          'لا يمكن إلغاء فاتورة مورد مرتبطة باستلام مخزني معتمد؛ يرجى تسجيل مرتجع مورد رسمي لعكس المخزون والدين',
          409,
          'SUPPLIER_INVOICE_CANCEL_REQUIRES_RETURN'
        );
      }
    }
    if (existingInv) {
      db.prepare(
        `UPDATE supplier_invoices
         SET supplierId = ?, purchaseOrderId = ?, date = ?, status = ?,
             totalAmountCents = ?, paidAmountCents = ?, dueAmountCents = ?, notes = ?,
             updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        String(supplierId),
        validPoId,
        String(date),
        String(status),
        resolvedTotalCents,
        resolvedPaidCents,
        resolvedDueCents,
        metaNotes,
        String(id)
      );
    } else {
      db.prepare(
        `INSERT INTO supplier_invoices
          (id, supplierId, purchaseOrderId, date, status, totalAmountCents, paidAmountCents, dueAmountCents, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        String(id),
        String(supplierId),
        validPoId,
        String(date),
        String(status),
        resolvedTotalCents,
        resolvedPaidCents,
        resolvedDueCents,
        metaNotes
      );
    }

    if (Array.isArray(items) && items.length > 0) {
      db.prepare('DELETE FROM supplier_invoice_items WHERE invoiceId = ?').run(String(id));
      const insertItem = db.prepare(
        `INSERT INTO supplier_invoice_items
          (id, invoiceId, productId, productName, quantity, unitPriceCents, discountCents, lineTotalCents)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const it of items) {
        const qty = Number(it.qty ?? it.quantity ?? 1) || 1;
        const unitCents =
          typeof it.unitPriceCents === 'number'
            ? Math.round(it.unitPriceCents)
            : toCents(Number(it.unitPrice ?? it.buyPrice ?? 0) || 0);
        const discCents = typeof it.discountCents === 'number' ? Math.round(it.discountCents) : 0;
        const lineCents = Math.max(0, Math.round(qty * unitCents) - discCents);
        const numericProdId = Number(it.productId ?? it.id);
        const validProdId =
          Number.isInteger(numericProdId) && numericProdId > 0 ? numericProdId : null;
        insertItem.run(
          'SII-' + crypto.randomUUID(),
          String(id),
          validProdId,
          String(it.productName || it.name || 'صنف'),
          qty,
          unitCents,
          discCents,
          lineCents
        );
      }
    }

    const rawInv = db.prepare('SELECT * FROM supplier_invoices WHERE id = ?').get(String(id));
    const invItems = db
      .prepare('SELECT * FROM supplier_invoice_items WHERE invoiceId = ?')
      .all(String(id));
    savedInvoice = formatSupplierInvoiceRow(rawInv, invItems);
    const actorName = actor?.username || actor?.fullName || 'system';
    const actorRole = typeof actor?.role === 'string' ? actor.role : actor?.role?.name || null;
    appendFromActor(db, {
      actor: actorName,
      actorId: actor?.id ?? actor?.uid ?? null,
      actorRole,
      action: existingInv ? 'SUPPLIER_INVOICE_UPDATED' : 'SUPPLIER_INVOICE_CREATED',
      entityType: 'supplier_invoice',
      entityId: String(id),
      details: {
        supplierId: String(supplierId),
        totalAmountCents: resolvedTotalCents,
        paidAmountCents: resolvedPaidCents,
        dueAmountCents: resolvedDueCents,
        idempotencyKey: idempotencyKey || null,
      },
    });
    if (idempotencyKey) {
      idem.recordOp(idempotencyKey, JSON.stringify({ invoice: savedInvoice }));
    }
  })();

  return { duplicate: false, invoice: savedInvoice };
}

/**
 * Atomically settles a supplier invoice inside an active DB transaction using a conditional UPDATE
 * so paidAmountCents never exceeds totalAmountCents and fractional totals normalize in-place.
 */
function settleSupplierInvoiceRowInTx(
  dbInstance,
  { invoiceId, supplierId = null, allocatedAmount, allocatedAmountCents, newPaidAmount }
) {
  const resolvedInvoiceId = String(invoiceId);
  const existing = dbInstance
    .prepare('SELECT * FROM supplier_invoices WHERE id = ?')
    .get(resolvedInvoiceId);
  if (!existing) {
    const err = new Error('SUPPLIER_INVOICE_NOT_FOUND');
    err.statusCode = 404;
    err.code = 'SUPPLIER_INVOICE_NOT_FOUND';
    throw err;
  }
  if (supplierId && String(existing.supplierId) !== String(supplierId)) {
    const err = new Error('SUPPLIER_INVOICE_NOT_FOUND');
    err.statusCode = 404;
    err.code = 'SUPPLIER_INVOICE_NOT_FOUND';
    throw err;
  }
  if (existing.status === 'cancelled' || existing.status === 'ملغاة') {
    const err = new Error('لا يمكن تسجيل دفعة على فاتورة مورد ملغاة');
    err.statusCode = 409;
    err.code = 'INVOICE_CANCELLED';
    throw err;
  }

  const rawTotalCents = Math.max(0, Number(existing.totalAmountCents || 0));
  const normalizedTotalCents = ceilToDinarCents(rawTotalCents);
  const roundingDeltaCents = normalizedTotalCents - rawTotalCents;
  const currentPaidCents = Math.max(0, Number(existing.paidAmountCents || 0));

  let payDeltaCents;
  let requestedCents;
  if (newPaidAmount !== undefined && newPaidAmount !== null) {
    const parsedNewPaid = Number(newPaidAmount);
    if (!Number.isFinite(parsedNewPaid) || parsedNewPaid < 0) {
      const err = new Error('قيمة المبلغ المدفوع غير صالحة');
      err.statusCode = 400;
      err.code = 'INVALID_AMOUNT';
      throw err;
    }
    const targetPaidCents = toCents(parsedNewPaid);
    payDeltaCents = targetPaidCents - currentPaidCents;
    if (payDeltaCents <= 0) {
      const err = new Error('لا يمكن إنقاص المبلغ المدفوع أو تسجيل دفعة بصفر');
      err.statusCode = 400;
      err.code = 'INVALID_AMOUNT';
      throw err;
    }
    requestedCents = targetPaidCents;
  } else {
    const resolvedAllocCents =
      allocatedAmountCents !== undefined && allocatedAmountCents !== null
        ? Number(allocatedAmountCents)
        : allocatedAmount !== undefined && allocatedAmount !== null
          ? toCents(Number(allocatedAmount))
          : NaN;
    if (!Number.isInteger(resolvedAllocCents) || resolvedAllocCents <= 0) {
      const err = new Error('المبلغ المخصص للسداد يجب أن يكون أكبر من الصفر');
      err.statusCode = 400;
      err.code = 'INVALID_AMOUNT';
      throw err;
    }
    payDeltaCents = resolvedAllocCents;
    requestedCents = resolvedAllocCents;
  }

  let nextNotes = existing.notes;
  if (roundingDeltaCents !== 0) {
    let notesObj = {};
    if (typeof existing.notes === 'string' && existing.notes.trim().startsWith('{')) {
      try {
        notesObj = JSON.parse(existing.notes);
      } catch {
        notesObj = { rawNotes: existing.notes };
      }
    } else if (existing.notes) {
      notesObj = { rawNotes: existing.notes };
    }
    notesObj.originalTotalAmountCents = notesObj.originalTotalAmountCents ?? rawTotalCents;
    notesObj.roundingAdjustmentCents = addCents(
      Number(notesObj.roundingAdjustmentCents || 0),
      roundingDeltaCents
    );
    nextNotes = JSON.stringify(notesObj);
  }

  // Conditional atomic UPDATE: rejects over-settlement if balance moved concurrently or exceeds normalized total
  const updateResult = dbInstance
    .prepare(
      `UPDATE supplier_invoices
       SET totalAmountCents = ?,
           paidAmountCents = paidAmountCents + ?,
           dueAmountCents = MAX(0, ? - (paidAmountCents + ?)),
           status = CASE
             WHEN (? - (paidAmountCents + ?)) <= 0 THEN 'مدفوعة'
             WHEN (paidAmountCents + ?) > 0 THEN 'دفع جزئي'
             ELSE 'غير مدفوعة'
           END,
           notes = ?,
           updated_at = datetime('now')
       WHERE id = ?
         AND status NOT IN ('cancelled', 'ملغاة')
         AND (paidAmountCents + ?) >= 0
         AND (paidAmountCents + ?) <= ?`
    )
    .run(
      normalizedTotalCents,
      payDeltaCents,
      normalizedTotalCents,
      payDeltaCents,
      normalizedTotalCents,
      payDeltaCents,
      payDeltaCents,
      nextNotes,
      resolvedInvoiceId,
      payDeltaCents,
      payDeltaCents,
      normalizedTotalCents
    );

  if (updateResult.changes === 0) {
    const outstandingCents = Math.max(0, normalizedTotalCents - currentPaidCents);
    const err = new Error(
      `المبلغ المطلوب سداده (${fromCents(requestedCents)} دج) يتجاوز المتبقي على فاتورة المورد (${fromCents(outstandingCents)} دج)`
    );
    err.statusCode = 409;
    err.code = 'SUPPLIER_PAYMENT_EXCEEDS_BALANCE';
    err.outstandingCents = outstandingCents;
    err.requestedCents = requestedCents;
    throw err;
  }

  const rawUpdated = dbInstance
    .prepare('SELECT * FROM supplier_invoices WHERE id = ?')
    .get(resolvedInvoiceId);
  const invItems = dbInstance
    .prepare('SELECT * FROM supplier_invoice_items WHERE invoiceId = ?')
    .all(resolvedInvoiceId);
  return {
    invoice: formatSupplierInvoiceRow(rawUpdated, invItems),
    rawUpdated,
    roundingDeltaCents,
    payDeltaCents,
  };
}

/**
 * Records a payment or paid-amount override against a supplier invoice atomically.
 */
function recordSupplierInvoicePayment({ invoiceId, body, idempotencyKey, actor }) {
  const seen = findIdempotentReplay(idempotencyKey);
  if (seen) {
    return { duplicate: true, payload: seen };
  }

  const { allocatedAmount, allocatedAmountCents, newPaidAmount, paymentMethod } = body || {};
  let updatedInvoice = null;
  let paymentDocId = null;

  try {
    db.transaction(() => {
      const innerSeen = findIdempotentReplay(idempotencyKey);
      if (innerSeen) {
        updatedInvoice = innerSeen.invoice;
        paymentDocId = innerSeen.paymentDocId || null;
        return;
      }
      const res = settleSupplierInvoiceRowInTx(db, {
        invoiceId,
        allocatedAmount,
        allocatedAmountCents,
        newPaidAmount,
      });
      updatedInvoice = res.invoice;

      if (res.payDeltaCents > 0) {
        const supplierId = res.rawUpdated?.supplierId || updatedInvoice?.supplierId || null;
        if (supplierId) {
          db.prepare(
            `UPDATE suppliers
             SET balanceCents = MAX(0, balanceCents - ?),
                 updated_at = datetime('now')
             WHERE id = ?`
          ).run(res.payDeltaCents, supplierId);
        }

        const methodNorm = String(paymentMethod || 'cash')
          .trim()
          .toLowerCase();
        const creditAccount =
          methodNorm === 'safe'
            ? 'Safe'
            : ['bank', 'card', 'check', 'cheque', 'baridimob', 'transfer'].includes(methodNorm)
              ? 'Bank'
              : 'Cash';
        const nowStr = getNowAlgiersStamp();
        paymentDocId = 'DOC-SPAY-' + crypto.randomUUID();
        const payDzd = fromCents(res.payDeltaCents);
        const paymentMeta = {
          supplierId,
          invoiceId: updatedInvoice?.id ?? invoiceId,
          paymentMethod: methodNorm,
        };

        if (creditAccount === 'Cash') {
          const shiftLookupId = actor?.id ?? actor?.uid ?? null;
          const shiftsRepo = new (require('../repositories/shifts.repository').ShiftsRepository)(
            db
          );
          const shift = shiftLookupId
            ? shiftsRepo.findOpenShiftForCashier(shiftLookupId)
            : undefined;
          if (shift) {
            const recon = shiftsRepo.getShiftReconciliation(shift.id);
            const availableCashCents = Math.max(0, Number(recon?.expectedCashCents || 0));
            if (res.payDeltaCents > availableCashCents) {
              throw new AppError(
                `الرصيد النقدي المتاح في درج الوردية (${fromCents(availableCashCents)} دج) لا يكفي لصرف دفعة فاتورة المورد (${fromCents(res.payDeltaCents)} دج)`,
                409,
                'INSUFFICIENT_CASH_FLOAT',
                undefined,
                {
                  availableCashCents,
                  requestedCents: res.payDeltaCents,
                  availableCash: fromCents(availableCashCents),
                  requested: fromCents(res.payDeltaCents),
                }
              );
            }
            paymentMeta.shiftId = shift.id;
          }
        }

        db.prepare(
          `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata, idempotencyKey)
           VALUES (?, 'payment', ?, ?, ?, 'posted', ?, ?, ?)`
        ).run(
          paymentDocId,
          nowStr,
          payDzd,
          res.payDeltaCents,
          JSON.stringify({
            source: 'Supplier Invoice Payment',
            supplierId,
            invoiceId: updatedInvoice?.id ?? invoiceId,
            amountCents: res.payDeltaCents,
            paymentMethod: methodNorm,
          }),
          JSON.stringify(paymentMeta),
          idempotencyKey || null
        );

        const insertLedger = db.prepare(
          `INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        const desc = `سداد فاتورة مورد ${updatedInvoice?.id ?? invoiceId}`;
        const apDebitCents = Math.max(0, res.payDeltaCents - Math.max(0, res.roundingDeltaCents));
        insertLedger.run(
          `LED-${paymentDocId}-1`,
          nowStr,
          'AccountsPayable',
          Math.round(apDebitCents / 100),
          0,
          apDebitCents,
          0,
          desc,
          paymentDocId
        );
        if (res.roundingDeltaCents > 0) {
          insertLedger.run(
            `LED-${paymentDocId}-RND`,
            nowStr,
            'rounding_adjustment',
            Math.round(res.roundingDeltaCents / 100),
            0,
            res.roundingDeltaCents,
            0,
            `تسوية تدوير فاتورة مورد ${updatedInvoice?.id ?? invoiceId}`,
            paymentDocId
          );
        }
        insertLedger.run(
          `LED-${paymentDocId}-2`,
          nowStr,
          creditAccount,
          0,
          Math.round(res.payDeltaCents / 100),
          0,
          res.payDeltaCents,
          desc,
          paymentDocId
        );
      }

      const actorRole = typeof actor?.role === 'string' ? actor.role : actor?.role?.name || null;
      appendFromActor(db, {
        actor: actor?.username || actor?.fullName || 'system',
        actorId: actor?.id ?? actor?.uid ?? null,
        actorRole,
        action: 'SUPPLIER_INVOICE_PAYMENT',
        entityType: 'supplier_invoice',
        entityId: updatedInvoice?.id ?? invoiceId,
        details: {
          paymentDocId,
          payDeltaCents: res.payDeltaCents,
          roundingDeltaCents: res.roundingDeltaCents,
          paidAmountCents: updatedInvoice?.paidAmountCents ?? null,
          status: updatedInvoice?.status ?? null,
        },
      });

      if (idempotencyKey) {
        idem.recordOp(idempotencyKey, JSON.stringify({ invoice: updatedInvoice, paymentDocId }));
      }
    })();
  } catch (err) {
    if (String(err?.code || '').startsWith('SQLITE_CONSTRAINT') && idempotencyKey) {
      const again = findIdempotentReplay(idempotencyKey);
      if (again) {
        return { duplicate: true, payload: again };
      }
    }
    throw err;
  }

  return { duplicate: false, invoice: updatedInvoice, paymentDocId };
}

module.exports = {
  parsePoRow,
  normalizePurchaseOrderItems,
  formatSupplierInvoiceRow,
  findIdempotentReplay,
  recordPurchaseReceipt,
  listPurchaseOrders,
  upsertPurchaseOrder,
  updatePurchaseOrder,
  listSupplierInvoices,
  upsertSupplierInvoice,
  settleSupplierInvoiceRowInTx,
  recordSupplierInvoicePayment,
};
