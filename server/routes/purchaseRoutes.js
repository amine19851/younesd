const express = require('express');
const { requireRole } = require('../middleware/auth');
const router = express.Router();
const dbModule = require('../db');
const { db } = dbModule;
const { isStockLedgerError } = require('../errors/stockLedgerErrors');
const { idem } = require('../services/idempotencyService');
const { extractIdempotencyKey } = require('../idempotency');
const { io } = require('./ioShim');
const { lockDateGuard } = require('../middleware/lockDateGuard');
const { rejectNonWholeDinars } = require('./treasuryRoutes');
const { ceilToDinarCents } = require('../settlementRounding');
const { assertValidQuantityValue, isFractionalUnitType } = require('../checkoutGuards');
const { fromCents, toCents, addCents, subCents, mulCents } = require('../money');
const AppError = require('../errors/AppError');
const { syncProductExpiryBatchesMirror } = require('../services/fefoService');
const {
  computePurchaseCostingAndVariance,
  mergeExpiryBatchesWithLocation,
  reconcileBatchesAfterStockChange,
} = require('../services/costingService');
const {
  emitDocumentsDelta,
  emitLedgerDelta,
  emitSuppliersDelta,
} = require('../services/realtimeDelta');
const crypto = require('crypto');
const { getNowAlgiersStamp } = require('../utils/time');
const { getTodayAlgiers } = require('../services/profitService');
const { sendInternalError } = require('../utils/sendInternalError');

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
    items: Array.isArray(parsedNotes.items) ? parsedNotes.items : [],
    orderNumber: parsedNotes.orderNumber || row.id,
    supplierName: parsedNotes.supplierName || '',
    notesText: parsedNotes.notes ?? (typeof row.notes === 'string' ? row.notes : ''),
  };
}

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

// ==========================================
// POST /api/purchase
// ==========================================
router.post('/purchase', requireRole('admin', 'manager'), lockDateGuard, (req, res) => {
  const { products, items, supplierId, location: defaultLocation } = req.body || {};
  const idempotencyKey = extractIdempotencyKey(req);
  const productsList = products || items;
  if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });
  if (!productsList || !Array.isArray(productsList))
    return res.status(400).json({ error: 'products/items array required' });
  const seenOp = idem.findOp(idempotencyKey);
  if (seenOp)
    return res.json({ success: true, duplicate: true, ...JSON.parse(seenOp.result_payload) });

  try {
    let resultDoc;
    let idMap = {};
    let changedProductIds = [];
    let resolvedDocId = '';
    db.transaction(() => {
      const docId = 'DOC-PUR-' + crypto.randomUUID();
      resolvedDocId = docId;
      const nowStr = getNowAlgiersStamp();
      let totalAmountCents = 0;

      let supplierName = '';
      let supplierObj = null;
      if (supplierId) {
        const supplier = db
          .prepare(
            'SELECT id, name, isArchived, status, balanceCents, creditLimitCents FROM suppliers WHERE id = ?'
          )
          .get(supplierId);
        if (!supplier)
          throw new AppError(`Supplier ${supplierId} not found`, 404, 'SUPPLIER_NOT_FOUND');
        if (supplier.isArchived === 1 || supplier.status === 'archived') {
          throw new AppError(
            `المورد "${supplier.name}" مؤرشف ولا يمكن إنشاء فواتير شراء له`,
            400,
            'SUPPLIER_ARCHIVED'
          );
        }
        supplierName = supplier.name;
        supplierObj = supplier;
      }

      const getProductStmt = db.prepare('SELECT * FROM products WHERE id = ?');
      const updateShopProductStmt = db.prepare(
        'UPDATE products SET buyPrice=?, buyPriceCents=?, shopStock=?, expiryBatches=? WHERE id=?'
      );
      const updateWarehouseProductStmt = db.prepare(
        'UPDATE products SET buyPrice=?, buyPriceCents=?, warehouseStock=?, expiryBatches=? WHERE id=?'
      );
      const purchaseLineItems = [];
      let totalCogsVarianceCents = 0;
      const coveredNegativeItems = [];

      productsList.forEach(p => {
        if (p.buyPrice !== undefined && p.buyPrice !== null && Number(p.buyPrice) < 0) {
          throw new Error('buyPrice cannot be negative');
        }

        const existing = getProductStmt.get(p.productId || p.id);
        if (!existing) throw new Error(`Product ${p.productId || p.id} not found`);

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
          p.location === 'warehouse' || defaultLocation === 'warehouse' ? 'warehouse' : 'shop';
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

        const mergedBatches = mergeExpiryBatchesWithLocation(
          existing.expiryBatches,
          [
            ...(Array.isArray(p.expiryBatches)
              ? p.expiryBatches
              : typeof p.expiryBatches === 'string' && p.expiryBatches.trim()
                ? JSON.parse(p.expiryBatches)
                : []),
            ...(p.batchNumber && p.expiryDate
              ? [
                  {
                    batchNo: p.batchNumber,
                    qty: qtyAdded,
                    expiryDate: p.expiryDate,
                    location: targetLoc,
                  },
                ]
              : []),
          ],
          targetLoc
        );
        const incomingBatches =
          typeof p.expiryBatches === 'string'
            ? JSON.parse(p.expiryBatches || '[]')
            : p.expiryBatches || [];

        const newShopStock = targetLoc === 'shop' ? oldShop + qtyAdded : oldShop;
        const newWarehouseStock =
          targetLoc === 'warehouse' ? oldWarehouse + qtyAdded : oldWarehouse;

        if (targetLoc === 'warehouse') {
          updateWarehouseProductStmt.run(
            wacBuyPrice,
            wacBuyCents,
            newWarehouseStock,
            JSON.stringify(mergedBatches),
            existing.id
          );
        } else {
          updateShopProductStmt.run(
            wacBuyPrice,
            wacBuyCents,
            newShopStock,
            JSON.stringify(mergedBatches),
            existing.id
          );
        }

        if (qtyAdded > 0) {
          dbModule.recordStockLedgerEntry(db, {
            productId: existing.id,
            location: targetLoc,
            qtyChange: qtyAdded,
            valuationRateCents: unitBuyCents,
            voucherType: 'Purchase Receipt',
            voucherRef: docId,
            createdBy: req.user?.username || 'system',
          });
        }

        const batchesToUpsert = [];
        if (p.batchNumber && p.expiryDate) {
          batchesToUpsert.push({
            batchNumber: p.batchNumber,
            expiryDate: p.expiryDate,
            qty: qtyAdded,
            location: targetLoc,
          });
        } else if (Array.isArray(incomingBatches) && incomingBatches.length > 0) {
          for (const b of incomingBatches) {
            if (b && b.batchNo && b.expiryDate && Number(b.qty) > 0) {
              const bLoc =
                b.location === 'warehouse'
                  ? 'warehouse'
                  : b.location === 'shop'
                    ? 'shop'
                    : targetLoc;
              batchesToUpsert.push({
                batchNumber: b.batchNo,
                expiryDate: b.expiryDate,
                qty: Number(b.qty),
                location: bLoc,
              });
            }
          }
        }

        if (batchesToUpsert.length > 0) {
          const upsertBatchStmt = db.prepare(
            `
            INSERT INTO product_batches (id, productId, batchNumber, expiryDate, quantityCents, costCents, createdAt, location)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(productId, batchNumber, location) DO UPDATE SET
              quantityCents = quantityCents + excluded.quantityCents,
              costCents = excluded.costCents,
              expiryDate = excluded.expiryDate
          `
          );
          for (const bItem of batchesToUpsert) {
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
              bItem.location || targetLoc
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

      const discountNum = Number(req.body?.discountAmount ?? req.body?.discount ?? 0) || 0;
      const taxNum = Number(req.body?.taxAmount ?? req.body?.tva ?? 0) || 0;
      const stampDutyNum = Number(req.body?.stampDuty ?? req.body?.timbre ?? 0) || 0;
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

      const itemsSubtotalCents = totalAmountCents;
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
        const allowOverCreditLimit = Boolean(req.body.allowOverCreditLimit);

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

      const candidateActorId = req?.user?.id ?? req?.user?.uid ?? null;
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
        discountCents,
        taxCents,
        stampDutyCents,
        rawTotalCents: rawPayableCents,
        roundedTotalCents,
        roundingVarianceCents,
        items: purchaseLineItems,
        ...(coveredNegativeItems.length > 0
          ? { cogsVarianceCents: totalCogsVarianceCents, coveredNegativeItems }
          : {}),
      };
      const rawSupplierInvoiceId = req.body?.supplierInvoiceId || req.body?.invoiceId || null;
      const rawPurchasePoId = req.body?.poId || req.body?.purchaseOrderId || null;
      const metadata = {
        ...(supplierId ? { supplierId } : {}),
        ...(rawSupplierInvoiceId ? { supplierInvoiceId: String(rawSupplierInvoiceId) } : {}),
        ...(rawPurchasePoId ? { poId: String(rawPurchasePoId) } : {}),
      };

      resultDoc = {
        id: docId,
        type: 'purchase',
        date: nowStr,
        amount: totalAmount,
        amountCents: roundedTotalCents,
        status: 'posted',
        details,
      };

      db.prepare(
        'INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata, cashier_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(
        docId,
        'purchase',
        nowStr,
        totalAmount,
        roundedTotalCents,
        'posted',
        JSON.stringify(details),
        JSON.stringify(metadata),
        verifiedActorId
      );

      if (purchaseLineItems.length > 0) {
        const insertDocItem = db.prepare(
          `INSERT INTO document_items (id, document_id, product_id, quantity, unit_price_cents, total_cents, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        );
        const itemCreatedAt = new Date().toISOString();
        purchaseLineItems.forEach((it, idx) => {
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
        'INSERT INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
      );
      const apDesc = supplierName
        ? `ذمم موردين - ${supplierName} - ${docId}`
        : `ذمم موردين - ${docId}`;

      if (!hasAdjustments) {
        insertLedger.run(
          `LED-${docId}-1`,
          nowStr,
          'Inventory',
          totalAmount,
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
          apDesc,
          docId
        );
      } else {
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
            `تسوية تدوير فاتورة مشتريات - ${docId}`,
            docId
          );
        }
      }

      const cogsVarWholeCents =
        totalCogsVarianceCents === 0
          ? 0
          : Math.sign(totalCogsVarianceCents) *
            Math.round(Math.abs(totalCogsVarianceCents) / 100) *
            100;
      if (cogsVarWholeCents !== 0) {
        const absVarDzd = fromCents(Math.abs(cogsVarWholeCents));
        const varDesc = `تسوية تكلفة مبيعات سالبة - ${docId}`;
        if (cogsVarWholeCents > 0) {
          insertLedger.run(`LED-${docId}-COGSVAR-1`, nowStr, 'COGS', absVarDzd, 0, varDesc, docId);
          insertLedger.run(
            `LED-${docId}-COGSVAR-2`,
            nowStr,
            'Inventory',
            0,
            absVarDzd,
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
            varDesc,
            docId
          );
          insertLedger.run(`LED-${docId}-COGSVAR-2`, nowStr, 'COGS', 0, absVarDzd, varDesc, docId);
        }
      }

      if (supplierId) {
        db.prepare('UPDATE suppliers SET balanceCents = balanceCents + ? WHERE id = ?').run(
          roundedTotalCents,
          supplierId
        );
      }

      idem.record(idempotencyKey, docId);
      idem.recordOp(idempotencyKey, JSON.stringify({ document: resultDoc, idMap }));
    })();

    const uniqueProdIds = [...new Set(changedProductIds)];
    if (uniqueProdIds.length > 0) {
      const placeholders = uniqueProdIds.map(() => '?').join(', ');
      const updatedProducts = db
        .prepare(`SELECT * FROM products WHERE id IN (${placeholders})`)
        .all(...uniqueProdIds);
      if (updatedProducts.length > 0) io.emit('products_delta', updatedProducts);
    }
    emitDocumentsDelta(io, db, [resolvedDocId]);
    emitLedgerDelta(io, db, resolvedDocId);
    if (supplierId) {
      const updatedSup = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(supplierId);
      if (updatedSup) emitSuppliersDelta(io, [updatedSup]);
    }
    res.json({ success: true, document: resultDoc, idMap });
  } catch (error) {
    if (error instanceof AppError) {
      return res.status(error.statusCode).json({
        success: false,
        error: error.message,
        code: error.code,
      });
    }
    if (isStockLedgerError(error)) {
      return res.status(500).json({
        error: 'فشل تسجيل حركة المخزون لفاتورة الشراء؛ تم إلغاء العملية.',
        code: 'LEDGER_WRITE_FAILED',
      });
    }
    if (error && error.code === 'INVALID_QTY') {
      return res.status(400).json({ success: false, code: 'INVALID_QTY', error: 'كمية غير صالحة' });
    }
    if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
      const again = idem.findOp(idempotencyKey);
      if (again)
        return res.json({ success: true, duplicate: true, ...JSON.parse(again.result_payload) });
    }
    sendInternalError(res, error, 'POST /purchase');
  }
});

// ==========================================
// GET /api/purchase-orders
// ==========================================
router.get('/purchase-orders', requireRole('admin', 'manager'), (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 500, 2000);
    const status = (req.query.status || '').toString().trim();
    const supplierId = (req.query.supplierId || '').toString().trim();
    const clauses = [];
    const params = [];
    if (status) {
      clauses.push('status = ?');
      params.push(status);
    }
    if (supplierId) {
      clauses.push('supplierId = ?');
      params.push(supplierId);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db
      .prepare(`SELECT * FROM purchase_orders ${whereSql} ORDER BY date DESC, id DESC LIMIT ?`)
      .all(...params, limit);
    return res.json({ success: true, purchaseOrders: rows.map(parsePoRow) });
  } catch (err) {
    return sendInternalError(res, err, 'GET /purchase-orders', { includeSuccessFalse: true });
  }
});

// ==========================================
// POST /api/purchase-orders
// ==========================================
router.post('/purchase-orders', requireRole('admin', 'manager'), lockDateGuard, (req, res) => {
  const idempotencyKey = extractIdempotencyKey(req);
  if (idempotencyKey) {
    const seen = idem.findOp(idempotencyKey);
    if (seen) {
      return res.json({ success: true, duplicate: true, ...JSON.parse(seen.result_payload) });
    }
  }

  try {
    const body = req.body || {};
    const rawId = body.id ? String(body.id) : '';
    const isOfflineTemp =
      rawId.startsWith('tmp_') || rawId.startsWith('TMP-') || rawId.startsWith('PO-tmp_');
    const finalId = rawId && !isOfflineTemp ? rawId : 'PO-' + crypto.randomUUID();
    const supplierId = String(body.supplierId || '').trim();
    if (!supplierId) {
      return res.status(400).json({ success: false, error: 'supplierId is required' });
    }

    const totalAmountCents =
      typeof body.totalAmountCents === 'number'
        ? Math.round(body.totalAmountCents)
        : toCents(Number(body.totalAmount) || 0);
    const date = String(body.date || getTodayAlgiers());
    const status = String(body.status || 'pending');
    const metaNotes = JSON.stringify({
      orderNumber: body.orderNumber || finalId,
      supplierName: body.supplierName || '',
      items: Array.isArray(body.items) ? body.items : [],
      notes: typeof body.notes === 'string' ? body.notes : '',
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
          body.expectedDelivery || null,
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
          body.expectedDelivery || null,
          metaNotes
        );
      }
      savedPo = parsePoRow(db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(finalId));
      if (idempotencyKey) {
        idem.recordOp(idempotencyKey, JSON.stringify({ purchaseOrder: savedPo, idMap }));
      }
    })();

    io.emit('purchase_orders_updated', { purchaseOrder: savedPo });
    return res.json({ success: true, purchaseOrder: savedPo, idMap });
  } catch (err) {
    if (err.statusCode === 404) {
      return res
        .status(404)
        .json({ success: false, error: 'المورد غير موجود', code: 'SUPPLIER_NOT_FOUND' });
    }
    return sendInternalError(res, err, 'purchaseRoutes SUPPLIER_NOT_FOUND fallback', {
      includeSuccessFalse: true,
    });
  }
});

// ==========================================
// PUT /api/purchase-orders/:id
// ==========================================
router.put('/purchase-orders/:id', requireRole('admin', 'manager'), lockDateGuard, (req, res) => {
  try {
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(id);
    if (!existing) {
      return res.status(404).json({ success: false, error: 'أمر الشراء غير موجود' });
    }
    const prevParsed = parsePoRow(existing);
    const body = req.body || {};
    const status = body.status !== undefined ? String(body.status) : existing.status;
    const totalAmountCents =
      typeof body.totalAmountCents === 'number'
        ? Math.round(body.totalAmountCents)
        : body.totalAmount !== undefined
          ? toCents(Number(body.totalAmount) || 0)
          : existing.totalAmountCents;
    const expectedDelivery =
      body.expectedDelivery !== undefined ? body.expectedDelivery : existing.expectedDelivery;
    const metaNotes = JSON.stringify({
      orderNumber: body.orderNumber ?? prevParsed.orderNumber,
      supplierName: body.supplierName ?? prevParsed.supplierName,
      items: Array.isArray(body.items) ? body.items : prevParsed.items,
      notes: typeof body.notes === 'string' ? body.notes : prevParsed.notesText || '',
    });

    db.prepare(
      `UPDATE purchase_orders
       SET status = ?, totalAmountCents = ?, expectedDelivery = ?, notes = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(status, totalAmountCents, expectedDelivery, metaNotes, id);

    const updated = parsePoRow(db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(id));
    io.emit('purchase_orders_updated', { purchaseOrder: updated });
    return res.json({ success: true, purchaseOrder: updated });
  } catch (err) {
    return sendInternalError(res, err, 'PUT /purchase-orders/:id', { includeSuccessFalse: true });
  }
});

// ==========================================
// GET /api/supplier-invoices
// ==========================================
router.get('/supplier-invoices', requireRole('admin', 'manager'), (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 500, 2000);
    const supplierId = (req.query.supplierId || '').toString().trim();
    const clauses = [];
    const params = [];
    if (supplierId) {
      clauses.push('supplierId = ?');
      params.push(supplierId);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db
      .prepare(`SELECT * FROM supplier_invoices ${whereSql} ORDER BY date DESC, id DESC LIMIT ?`)
      .all(...params, limit);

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

    return res.json({
      success: true,
      supplierInvoices: rows.map(r => formatSupplierInvoiceRow(r, itemsByInv.get(r.id) || [])),
    });
  } catch (err) {
    return sendInternalError(res, err, 'GET /supplier-invoices', { includeSuccessFalse: true });
  }
});

// ==========================================
// POST /api/supplier-invoices
// ==========================================
router.post('/supplier-invoices', requireRole('admin', 'manager'), lockDateGuard, (req, res) => {
  const idempotencyKey = extractIdempotencyKey(req);
  if (idempotencyKey) {
    const seen = idem.findOp(idempotencyKey);
    if (seen) {
      return res.json({ success: true, duplicate: true, ...JSON.parse(seen.result_payload) });
    }
  }

  try {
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
    } = req.body || {};

    if (!supplierId) {
      return res.status(400).json({ success: false, error: 'supplierId is required' });
    }

    const resolvedTotalCents =
      typeof totalAmountCents === 'number'
        ? Math.round(totalAmountCents)
        : toCents(Number(totalAmount) || 0);
    const resolvedPaidCents =
      typeof paidAmountCents === 'number'
        ? Math.round(paidAmountCents)
        : toCents(Number(paidAmount) || 0);
    const resolvedDueCents = Math.max(0, resolvedTotalCents - resolvedPaidCents);

    let savedInvoice;
    db.transaction(() => {
      const supExists = db.prepare('SELECT id FROM suppliers WHERE id = ?').get(String(supplierId));
      if (!supExists) {
        if (req.body?.supplierName) {
          db.prepare(
            'INSERT OR IGNORE INTO suppliers (id, name, status, balanceCents) VALUES (?, ?, ?, 0)'
          ).run(String(supplierId), String(req.body.supplierName), 'active');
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

      const { subtotalAmount, discountAmount, taxAmount, stampDuty } = req.body || {};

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
        .prepare('SELECT id FROM supplier_invoices WHERE id = ?')
        .get(String(id));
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
      if (idempotencyKey) {
        idem.recordOp(idempotencyKey, JSON.stringify({ invoice: savedInvoice }));
      }
    })();

    io.emit('supplier_invoices_updated', { invoice: savedInvoice });
    return res.json({ success: true, invoice: savedInvoice });
  } catch (err) {
    if (err.statusCode === 404) {
      return res
        .status(404)
        .json({ success: false, error: 'المورد غير موجود', code: 'SUPPLIER_NOT_FOUND' });
    }
    return sendInternalError(res, err, 'purchaseRoutes SUPPLIER_NOT_FOUND fallback', {
      includeSuccessFalse: true,
    });
  }
});

// ==========================================
// POST /api/supplier-invoices/:id/payment
// ==========================================
router.post(
  '/supplier-invoices/:id/payment',
  requireRole('admin', 'manager'),
  lockDateGuard,
  (req, res) => {
    const idempotencyKey = extractIdempotencyKey(req);
    if (idempotencyKey) {
      const seen = idem.findOp(idempotencyKey);
      if (seen) {
        return res.json({ success: true, duplicate: true, ...JSON.parse(seen.result_payload) });
      }
    }

    try {
      const invoiceId = String(req.params.id);
      const { allocatedAmount, newPaidAmount } = req.body || {};

      if (
        rejectNonWholeDinars(res, {
          allocatedAmount,
          newPaidAmount,
        })
      ) {
        return;
      }

      let updatedInvoice = null;
      db.transaction(() => {
        const existing = db.prepare('SELECT * FROM supplier_invoices WHERE id = ?').get(invoiceId);
        if (!existing) {
          const err = new Error('SUPPLIER_INVOICE_NOT_FOUND');
          err.statusCode = 404;
          throw err;
        }
        if (existing.status === 'cancelled' || existing.status === 'ملغاة') {
          const err = new Error('لا يمكن تسجيل دفعة على فاتورة مورد ملغاة');
          err.statusCode = 409;
          err.code = 'INVOICE_CANCELLED';
          throw err;
        }

        const totalAmountCents = existing.totalAmountCents || 0;
        const currentPaidCents = existing.paidAmountCents || 0;
        let nextPaidCents;

        if (newPaidAmount !== undefined && newPaidAmount !== null) {
          const parsedNewPaid = Number(newPaidAmount);
          if (!Number.isFinite(parsedNewPaid) || parsedNewPaid < 0) {
            const err = new Error('قيمة المبلغ المدفوع غير صالحة');
            err.statusCode = 400;
            err.code = 'INVALID_AMOUNT';
            throw err;
          }
          nextPaidCents = toCents(parsedNewPaid);
        } else {
          const parsedAllocated = Number(allocatedAmount);
          if (!Number.isFinite(parsedAllocated) || parsedAllocated <= 0) {
            const err = new Error('المبلغ المخصص للسداد يجب أن يكون أكبر من الصفر');
            err.statusCode = 400;
            err.code = 'INVALID_AMOUNT';
            throw err;
          }
          nextPaidCents = currentPaidCents + toCents(parsedAllocated);
        }

        if (nextPaidCents < 0 || nextPaidCents > totalAmountCents) {
          const err = new Error('إجمالي المبلغ المسدد يتجاوز القيمة الإجمالية لفاتورة المورد');
          err.statusCode = 400;
          err.code = 'ALLOCATION_EXCEEDS_INVOICE_TOTAL';
          throw err;
        }

        const nextDueCents = Math.max(0, totalAmountCents - nextPaidCents);
        const resolvedStatus =
          nextDueCents === 0 ? 'مدفوعة' : nextPaidCents > 0 ? 'دفع جزئي' : 'غير مدفوعة';

        db.prepare(
          `UPDATE supplier_invoices
           SET paidAmountCents = ?, dueAmountCents = ?, status = ?, updated_at = datetime('now')
           WHERE id = ?`
        ).run(nextPaidCents, nextDueCents, resolvedStatus, invoiceId);

        const rawUpdated = db
          .prepare('SELECT * FROM supplier_invoices WHERE id = ?')
          .get(invoiceId);
        const invItems = db
          .prepare('SELECT * FROM supplier_invoice_items WHERE invoiceId = ?')
          .all(invoiceId);
        updatedInvoice = formatSupplierInvoiceRow(rawUpdated, invItems);

        if (idempotencyKey) {
          idem.recordOp(idempotencyKey, JSON.stringify({ invoice: updatedInvoice }));
        }
      })();

      io.emit('supplier_invoices_updated', { invoice: updatedInvoice });
      return res.json({ success: true, invoice: updatedInvoice });
    } catch (err) {
      if (String(err.code || '').startsWith('SQLITE_CONSTRAINT') && idempotencyKey) {
        const again = idem.findOp(idempotencyKey);
        if (again) {
          return res.json({ success: true, duplicate: true, ...JSON.parse(again.result_payload) });
        }
      }
      if (err.statusCode) {
        return res.status(err.statusCode).json({
          success: false,
          code: err.code || 'VALIDATION_ERROR',
          error:
            err.message === 'SUPPLIER_INVOICE_NOT_FOUND' ? 'فاتورة المورد غير موجودة' : err.message,
        });
      }
      return sendInternalError(res, err, 'POST /supplier-invoices/:id/payment', {
        includeSuccessFalse: true,
      });
    }
  }
);

module.exports = { router };
