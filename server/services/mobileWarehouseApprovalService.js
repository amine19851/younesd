const dbModule = require('../db');
const AppError = require('../errors/AppError');
const { idem } = require('./idempotencyService');
const { toCents, fromCents, normalizeSalePriceDinars, validatePricing } = require('../money');
const { assertValidQuantityValue, isFractionalUnitType } = require('../checkoutGuards');
const { findProductByBarcode } = require('./mobileCountService');
const { resolveMergedProductId } = require('./productMergeService');
const { productMatchesBarcode } = require('./mobileSyncProcessorService');
const {
  transferBatchesBetweenLocations,
  reconcileBatchesAfterStockChange,
} = require('./costingService');
const { deductBatchFEFO } = require('./fefoService');
const { hasTable, recordInventoryVarianceDocAndLedger } = require('./inventoryAdjustmentLedger');
const { appendFromActor } = require('./auditLog.service');
const {
  isCompositeProductRow,
  isProductDeletedOrArchived,
  mergeProductMetadata,
  assertBarcodesUniqueAcrossProducts,
} = require('./barcodeUniquenessService');
const purchaseService = require('./purchaseService');

function resolveProductForEvent(dbInstance, { productId, barcode }) {
  if (productId !== undefined && productId !== null && productId !== '') {
    const numId = Number(productId);
    if (Number.isInteger(numId) && numId > 0) {
      const resolvedId = resolveMergedProductId(dbInstance, numId);
      const byId = dbInstance.prepare('SELECT * FROM products WHERE id = ?').get(resolvedId);
      if (byId) return byId;
    }
  }
  if (barcode) {
    return findProductByBarcode(dbInstance, barcode);
  }
  return null;
}

function poLineMatchesProduct(pl, prod, item) {
  if (!pl) return false;
  if (prod && pl.productId != null && Number(pl.productId) === Number(prod.id)) return true;
  if (
    item?.productId != null &&
    pl.productId != null &&
    Number(pl.productId) === Number(item.productId)
  ) {
    return true;
  }
  const plBarcode = String(pl.barcode || '').trim();
  if (plBarcode && prod && productMatchesBarcode(prod, plBarcode)) return true;
  if (plBarcode && item?.barcode && plBarcode === String(item.barcode).trim()) return true;
  return false;
}

function safeParseJsonArray(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function safeParseJsonObject(raw) {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) return { ...raw };
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

function formatActorName(actor) {
  if (!actor) return 'admin';
  if (typeof actor === 'string') return actor;
  return actor.username || actor.fullName || (actor.id ? `user_${actor.id}` : 'admin');
}

function listPendingReceipts(dbInstance) {
  if (!hasTable(dbInstance, 'pending_mobile_receipts')) return [];
  const rows = dbInstance
    .prepare(
      `SELECT r.*, d.device_name, po.status AS po_status, po.notes AS po_notes, po.supplierId AS po_supplier_id
       FROM pending_mobile_receipts r
       LEFT JOIN mobile_devices d ON d.device_id = r.device_id
       LEFT JOIN purchase_orders po ON po.id = r.po_id
       WHERE r.status = 'pending'
       ORDER BY r.created_at DESC, r.id DESC`
    )
    .all();

  return rows.map(row => {
    const rawItems = safeParseJsonArray(row.items_json);
    const parsedPo =
      row.po_id && row.po_notes
        ? purchaseService.parsePoRow({
            id: row.po_id,
            status: row.po_status,
            notes: row.po_notes,
            supplierId: row.po_supplier_id,
          })
        : null;
    const poItems = Array.isArray(parsedPo?.items) ? parsedPo.items : [];

    const enrichedItems = rawItems.map(item => {
      const prod = resolveProductForEvent(dbInstance, {
        productId: item.productId,
        barcode: item.barcode || item.rawBarcode,
      });
      const matchedPoLine = poItems.find(pl => poLineMatchesProduct(pl, prod, item));
      const poUnitCostCents = Number(matchedPoLine?.unitCostCents || 0);
      const prodCostCents = prod
        ? Number(prod.buyPriceCents ?? toCents(prod.buyPrice || 0)) || 0
        : 0;
      const derivedUnitCostCents =
        poUnitCostCents > 0 ? poUnitCostCents : prodCostCents > 0 ? prodCostCents : 0;

      return {
        ...item,
        productId: prod?.id ?? item.productId ?? null,
        productName: prod?.name ?? matchedPoLine?.productName ?? item.productName ?? null,
        barcode: prod?.barcode ?? item.barcode ?? null,
        qty: Number(item.baseUnitsQty ?? item.qty ?? item.quantity ?? 0),
        derivedUnitCostCents,
        derivedUnitCost: fromCents(derivedUnitCostCents),
        missingCostWarning: derivedUnitCostCents <= 0,
        orderedQty: matchedPoLine ? Number(matchedPoLine.qty || 0) : null,
        alreadyReceivedQty: matchedPoLine ? Number(matchedPoLine.receivedQty || 0) : null,
        isUnlisted: Boolean(row.po_id && poItems.length > 0 && !matchedPoLine),
      };
    });

    return {
      id: row.id,
      event_id: row.event_id,
      device_id: row.device_id,
      device_name: row.device_name || null,
      po_id: row.po_id || null,
      po_status: row.po_status || null,
      po_order_number: parsedPo?.orderNumber || row.po_id || null,
      supplier_id: row.supplier_id || row.po_supplier_id || null,
      supplier_name: parsedPo?.supplierName || null,
      location: row.location === 'warehouse' ? 'warehouse' : 'shop',
      items: enrichedItems,
      notes: row.notes || null,
      status: row.status,
      created_at: row.created_at,
    };
  });
}

function resolveOverrideForItem(body, item, index, resolvedProd) {
  const overrides = body?.itemOverrides;
  if (!overrides || typeof overrides !== 'object') return {};
  if (Array.isArray(overrides)) {
    return (
      overrides.find(
        o =>
          o &&
          ((resolvedProd && Number(o.productId) === Number(resolvedProd.id)) ||
            (item.barcode && String(o.barcode || '').trim() === String(item.barcode).trim()) ||
            Number(o.index) === index)
      ) || {}
    );
  }
  return (
    overrides[String(index)] ||
    (resolvedProd ? overrides[String(resolvedProd.id)] : null) ||
    (item.barcode ? overrides[String(item.barcode)] : null) ||
    {}
  );
}

function resolveItemUnitCostCents({ override, matchedPoLine, product, allowZeroCost }) {
  const overrideCentsRaw =
    override.unitCostCents !== undefined &&
    override.unitCostCents !== null &&
    override.unitCostCents !== ''
      ? Math.round(Number(override.unitCostCents))
      : override.unitCost !== undefined && override.unitCost !== null && override.unitCost !== ''
        ? toCents(Number(override.unitCost))
        : override.buyPrice !== undefined && override.buyPrice !== null && override.buyPrice !== ''
          ? toCents(Number(override.buyPrice))
          : null;

  if (overrideCentsRaw !== null) {
    if (!Number.isFinite(overrideCentsRaw) || overrideCentsRaw < 0) {
      throw new AppError('تكلفة الشراء المحددة غير صالحة', 400, 'INVALID_COST', 'buyPrice');
    }
    if (overrideCentsRaw > 0) return overrideCentsRaw;
    if (allowZeroCost === true) return 0;
    throw new AppError(
      `يجب تحديد تكلفة شراء موجبة للصنف "${product.name}" أو تفعيل السماح بالتكلفة الصفرية`,
      400,
      'COST_REQUIRED',
      'buyPrice',
      { productId: product.id, barcode: product.barcode, name: product.name }
    );
  }

  const poCostCents = Number(matchedPoLine?.unitCostCents || 0);
  if (Number.isFinite(poCostCents) && poCostCents > 0) {
    return Math.round(poCostCents);
  }

  const existingCostCents = Number(product.buyPriceCents ?? toCents(product.buyPrice || 0)) || 0;
  if (Number.isFinite(existingCostCents) && existingCostCents > 0) {
    return Math.round(existingCostCents);
  }

  if (allowZeroCost === true) {
    return 0;
  }

  throw new AppError(
    `تكلفة الشراء مفقودة للصنف "${product.name}" — يرجى إدخال التكلفة قبل اعتماد الاستلام`,
    400,
    'COST_REQUIRED',
    'buyPrice',
    { productId: product.id, barcode: product.barcode, name: product.name }
  );
}

function approvePendingReceipt({
  db: dbInstance,
  receiptId,
  body = {},
  idempotencyKey,
  actor,
  ip = null,
}) {
  if (!idempotencyKey || !String(idempotencyKey).trim()) {
    throw new AppError('idempotencyKey required', 400, 'IDEMPOTENCY_KEY_REQUIRED');
  }
  const cleanIdemKey = String(idempotencyKey).trim();
  const seen = purchaseService.findIdempotentReplay(cleanIdemKey);
  if (seen) {
    return { ...seen, duplicate: true };
  }

  const actorName = formatActorName(actor);
  let responsePayload = null;

  try {
    dbInstance.transaction(() => {
      const innerSeen = purchaseService.findIdempotentReplay(cleanIdemKey);
      if (innerSeen) {
        responsePayload = { ...innerSeen, duplicate: true };
        return;
      }

      const row = dbInstance
        .prepare('SELECT * FROM pending_mobile_receipts WHERE id = ?')
        .get(receiptId);
      if (!row) {
        throw new AppError('سجل الاستلام المعلق غير موجود', 404, 'RECEIPT_NOT_FOUND');
      }
      if (row.status !== 'pending') {
        throw new AppError(
          `سجل الاستلام تمت معالجته مسبقاً (${row.status})`,
          409,
          'RECEIPT_ALREADY_PROCESSED'
        );
      }

      const defaultLocation =
        body.location === 'warehouse'
          ? 'warehouse'
          : body.location === 'shop'
            ? 'shop'
            : row.location === 'warehouse'
              ? 'warehouse'
              : 'shop';

      const sourceItems =
        Array.isArray(body.items) && body.items.length > 0
          ? body.items
          : safeParseJsonArray(row.items_json);
      if (sourceItems.length === 0) {
        throw new AppError('لا توجد أصناف صالحة في طلب الاستلام', 400, 'INVALID_RECEIPT_ITEMS');
      }

      let poRow = null;
      let parsedPo = null;
      let poItems = [];
      const nonReceivableStatuses = new Set([
        'مستلم',
        'received',
        'ملغي',
        'cancelled',
        'canceled',
        'closed',
        'archived',
      ]);

      if (row.po_id) {
        poRow = dbInstance.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(row.po_id);
        if (!poRow) {
          throw new AppError(`أمر الشراء ${row.po_id} غير موجود`, 404, 'PO_NOT_FOUND');
        }
        const normalizedStatus = String(poRow.status || '')
          .trim()
          .toLowerCase();
        if (
          nonReceivableStatuses.has(normalizedStatus) ||
          nonReceivableStatuses.has(String(poRow.status || '').trim())
        ) {
          throw new AppError(
            `أمر الشراء ${row.po_id} في حالة "${poRow.status}" ولا يقبل استلاماً إضافياً`,
            409,
            'PO_NOT_RECEIVABLE',
            'poId',
            { poId: row.po_id, status: poRow.status }
          );
        }
        parsedPo = purchaseService.parsePoRow(poRow);
        poItems = Array.isArray(parsedPo?.items) ? parsedPo.items.map(it => ({ ...it })) : [];
      }

      const allowZeroCost = body.allowZeroCost === true;
      const allowOverReceipt = body.allowOverReceipt === true;
      const allowUnlistedItems = body.allowUnlistedItems === true;
      const requestedQtyByPoIndex = new Map();
      const purchaseProducts = [];

      sourceItems.forEach((rawItem, idx) => {
        const product = resolveProductForEvent(dbInstance, {
          productId: rawItem.productId ?? rawItem.id,
          barcode: rawItem.barcode ?? rawItem.rawBarcode,
        });
        if (!product) {
          throw new AppError(
            `الصنف غير موجود (${rawItem.barcode || rawItem.productId || idx + 1})`,
            404,
            'PRODUCT_NOT_FOUND'
          );
        }
        if (isProductDeletedOrArchived(product)) {
          throw new AppError(
            `الصنف "${product.name}" محذوف أو مؤرشف ولا يمكن استلامه`,
            400,
            'PRODUCT_NOT_ACTIVE'
          );
        }
        if (isCompositeProductRow(product)) {
          throw new AppError(
            `الصنف "${product.name}" مركب ولا يمكن استلامه كمخزون مباشر`,
            400,
            'COMPOSITE_PRODUCT_NOT_RECEIVABLE'
          );
        }

        const override = resolveOverrideForItem(body, rawItem, idx, product);
        const rawQty =
          override.baseUnitsQty ??
          override.qty ??
          rawItem.baseUnitsQty ??
          rawItem.qty ??
          rawItem.quantity;

        const qtyAdded = assertValidQuantityValue(rawQty, {
          productId: product.id,
          isScale: isFractionalUnitType(product.unitType) || product.isScale === 1,
          unitType: product.unitType,
          barcode: product.barcode,
          productBarcode: product.barcode,
        });

        const itemLoc =
          override.location === 'warehouse' || override.location === 'shop'
            ? override.location
            : rawItem.location === 'warehouse' || rawItem.location === 'shop'
              ? rawItem.location
              : defaultLocation;
        const batchNumber =
          (override.batchNumber ?? override.batchNo ?? rawItem.batchNumber ?? rawItem.batchNo ?? '')
            .toString()
            .trim() || undefined;
        const expiryDate =
          (override.expiryDate ?? rawItem.expiryDate ?? '').toString().trim() || undefined;

        if (
          (expiryDate || batchNumber) &&
          Math.abs(Math.round(qtyAdded * 100) / 100 - qtyAdded) > 1e-6
        ) {
          throw new AppError(
            `كمية الصنف "${product.name}" في نظام الدفعات يجب ألا تتجاوز منزلتين عشريتين`,
            400,
            'BATCH_PRECISION_EXCEEDED'
          );
        }

        let matchedPoIndex = -1;
        if (poItems.length > 0) {
          matchedPoIndex = poItems.findIndex(pl => poLineMatchesProduct(pl, product, rawItem));
          if (matchedPoIndex === -1 && !allowUnlistedItems) {
            throw new AppError(
              `الصنف "${product.name}" غير مدرج في أمر الشراء ${row.po_id}`,
              409,
              'PO_UNLISTED_ITEM',
              'items',
              { poId: row.po_id, productId: product.id, productName: product.name }
            );
          }
          if (matchedPoIndex >= 0) {
            requestedQtyByPoIndex.set(
              matchedPoIndex,
              (requestedQtyByPoIndex.get(matchedPoIndex) || 0) + qtyAdded
            );
          }
        }

        const matchedPoLine = matchedPoIndex >= 0 ? poItems[matchedPoIndex] : null;
        const unitCostCents = resolveItemUnitCostCents({
          override,
          matchedPoLine,
          product,
          allowZeroCost,
        });

        purchaseProducts.push({
          productId: product.id,
          productName: product.name,
          qtyAdded,
          buyPrice: fromCents(unitCostCents),
          unitCostCents,
          location: itemLoc,
          ...(batchNumber ? { batchNumber } : {}),
          ...(expiryDate ? { expiryDate } : {}),
        });
      });

      if (poItems.length > 0 && !allowOverReceipt) {
        for (const [poIdx, addQty] of requestedQtyByPoIndex.entries()) {
          const pl = poItems[poIdx];
          const orderedQty = Number(pl.qty || 0);
          const alreadyReceivedQty = Number(pl.receivedQty || 0);
          if (alreadyReceivedQty + addQty > orderedQty + 1e-6) {
            throw new AppError(
              `الكمية المستلمة (${alreadyReceivedQty + addQty}) تتجاوز الكمية المطلوبة (${orderedQty}) للصنف "${pl.productName || pl.productId}"`,
              409,
              'PO_OVER_RECEIPT',
              'items',
              {
                poId: row.po_id,
                productId: pl.productId,
                orderedQty,
                alreadyReceivedQty,
                requestedQty: addQty,
              }
            );
          }
        }
      }

      const effectiveSupplierId =
        body.supplierId !== undefined &&
        body.supplierId !== null &&
        String(body.supplierId).trim() !== ''
          ? String(body.supplierId).trim()
          : row.supplier_id || poRow?.supplierId || null;

      const totalCostCents = purchaseProducts.reduce(
        (sum, pp) => sum + Math.round((Number(pp.unitCostCents) || 0) * (Number(pp.qtyAdded) || 0)),
        0
      );
      if (totalCostCents > 0 && !effectiveSupplierId) {
        throw new AppError(
          'يجب تحديد المورد قبل اعتماد استلام غير مجاني',
          400,
          'SUPPLIER_REQUIRED_FOR_RECEIPT',
          'supplierId'
        );
      }

      const lockRes = dbInstance
        .prepare(
          `UPDATE pending_mobile_receipts
           SET status = 'approved',
               processed_at = CAST(strftime('%s', 'now') AS INTEGER),
               processed_by = ?
           WHERE id = ? AND status = 'pending'`
        )
        .run(actorName, receiptId);

      if (lockRes.changes === 0) {
        throw new AppError('سجل الاستلام تمت معالجته مسبقاً', 409, 'RECEIPT_ALREADY_PROCESSED');
      }

      const expectedSupInvoiceId =
        effectiveSupplierId && totalCostCents > 0 ? `INV-MOB-${receiptId}` : undefined;

      const purResult = purchaseService.recordPurchaseReceipt({
        body: {
          supplierId: effectiveSupplierId,
          supplierInvoiceId: expectedSupInvoiceId,
          location: defaultLocation,
          poId: row.po_id || undefined,
          products: purchaseProducts,
          notes: row.notes || undefined,
          discountAmount: body.discountAmount,
          taxAmount: body.taxAmount,
          stampDuty: body.stampDuty,
        },
        idempotencyKey: `PUR-${cleanIdemKey}`,
        actor,
        ip,
      });

      const docId = purResult.docId || purResult.document?.id || null;
      dbInstance
        .prepare('UPDATE pending_mobile_receipts SET resulting_document_id = ? WHERE id = ?')
        .run(docId, receiptId);

      let supplierInvoice = null;
      if (
        expectedSupInvoiceId &&
        effectiveSupplierId &&
        dbInstance === dbModule.db &&
        hasTable(dbInstance, 'supplier_invoices') &&
        typeof purchaseService.upsertSupplierInvoice === 'function'
      ) {
        const supRowExists = dbInstance
          .prepare('SELECT 1 FROM suppliers WHERE id = ?')
          .get(String(effectiveSupplierId));
        if (supRowExists) {
          const supInvRes = purchaseService.upsertSupplierInvoice({
            body: {
              id: expectedSupInvoiceId,
              supplierId: String(effectiveSupplierId),
              poId: row.po_id || undefined,
              purchaseDocId: docId || undefined,
              invoiceNumber: row.po_id ? `FAC-${row.po_id}-M${receiptId}` : `FAC-MOB-${receiptId}`,
              totalAmountCents:
                typeof purResult.document?.amountCents === 'number'
                  ? purResult.document.amountCents
                  : totalCostCents,
              paidAmountCents: 0,
              status: 'غير مدفوعة',
              items: purchaseProducts.map(pp => ({
                productId: pp.productId,
                productName: pp.productName || 'صنف',
                qty: pp.qtyAdded,
                unitPrice: pp.buyPrice,
                unitPriceCents: pp.unitCostCents,
              })),
              notes: row.notes || 'استلام هاتف معتمد',
            },
            idempotencyKey: `SUP-INV-MOB-${cleanIdemKey}`,
            actor,
          });
          supplierInvoice = supInvRes?.invoice || supInvRes?.payload?.invoice || null;
        }
      }

      let updatedPo = null;
      if (poRow) {
        for (const [poIdx, addQty] of requestedQtyByPoIndex.entries()) {
          poItems[poIdx].receivedQty = Number(
            (Number(poItems[poIdx].receivedQty || 0) + addQty).toFixed(4)
          );
        }
        const allReceived =
          poItems.length > 0 &&
          poItems.every(it => Number(it.receivedQty || 0) + 1e-6 >= Number(it.qty || 0));
        const nextPoStatus = allReceived ? 'مستلم' : 'استلام جزئي';
        const prevMeta = safeParseJsonObject(poRow.notes);
        const nextMetaNotes = JSON.stringify({
          ...prevMeta,
          orderNumber: prevMeta.orderNumber || parsedPo?.orderNumber || poRow.id,
          supplierName: prevMeta.supplierName || parsedPo?.supplierName || '',
          items: poItems,
        });
        dbInstance
          .prepare(
            "UPDATE purchase_orders SET status = ?, notes = ?, updated_at = datetime('now') WHERE id = ?"
          )
          .run(nextPoStatus, nextMetaNotes, poRow.id);
        updatedPo = purchaseService.parsePoRow(
          dbInstance.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(poRow.id)
        );
      }

      appendFromActor(dbInstance, {
        actor: actorName,
        action: 'MOBILE_RECEIPT_APPROVED',
        entityType: 'pending_mobile_receipt',
        entityId: String(receiptId),
        ip,
        details: {
          poId: row.po_id || null,
          supplierId: effectiveSupplierId,
          location: defaultLocation,
          itemCount: purchaseProducts.length,
          documentId: docId,
          deviceId: row.device_id,
        },
      });

      const updatedReceipt = dbInstance
        .prepare('SELECT * FROM pending_mobile_receipts WHERE id = ?')
        .get(receiptId);

      const storedPayload = {
        success: true,
        receipt: updatedReceipt,
        document: purResult.document,
        purchaseOrder: updatedPo,
        supplierInvoice,
        changedProductIds: purResult.changedProductIds || [],
        supplierId: purResult.supplierId || null,
      };
      idem.recordOp(cleanIdemKey, JSON.stringify(storedPayload));
      responsePayload = { ...storedPayload, duplicate: false };
    })();
  } catch (err) {
    if (String(err?.code || '').startsWith('SQLITE_CONSTRAINT')) {
      const again = purchaseService.findIdempotentReplay(cleanIdemKey);
      if (again) {
        return { ...again, duplicate: true };
      }
    }
    throw err;
  }

  return responsePayload;
}

function rejectPendingReceipt({ db: dbInstance, receiptId, actor, ip = null, reason = null }) {
  const actorName = formatActorName(actor);
  return dbInstance.transaction(() => {
    const existing = dbInstance
      .prepare('SELECT * FROM pending_mobile_receipts WHERE id = ?')
      .get(receiptId);
    if (!existing) {
      throw new AppError('سجل الاستلام المعلق غير موجود', 404, 'RECEIPT_NOT_FOUND');
    }
    if (existing.status !== 'pending') {
      throw new AppError(
        `سجل الاستلام تمت معالجته مسبقاً (${existing.status})`,
        409,
        'RECEIPT_ALREADY_PROCESSED'
      );
    }
    const upd = dbInstance
      .prepare(
        `UPDATE pending_mobile_receipts
         SET status = 'rejected',
             processed_at = CAST(strftime('%s', 'now') AS INTEGER),
             processed_by = ?,
             notes = COALESCE(?, notes)
         WHERE id = ? AND status = 'pending'`
      )
      .run(actorName, reason ? String(reason).slice(0, 500) : null, receiptId);
    if (upd.changes === 0) {
      throw new AppError('سجل الاستلام تمت معالجته مسبقاً', 409, 'RECEIPT_ALREADY_PROCESSED');
    }

    appendFromActor(dbInstance, {
      actor: actorName,
      action: 'MOBILE_RECEIPT_REJECTED',
      entityType: 'pending_mobile_receipt',
      entityId: String(receiptId),
      ip,
      details: {
        poId: existing.po_id || null,
        deviceId: existing.device_id,
        reason: reason || null,
      },
    });
    return { success: true, rejected: true, id: Number(receiptId) };
  })();
}

function listPendingTransfers(dbInstance) {
  if (!hasTable(dbInstance, 'pending_mobile_transfers')) return [];
  const rows = dbInstance
    .prepare(
      `SELECT t.*, d.device_name,
              p.name AS product_name, p.unitType, p.shopStock, p.warehouseStock, p.buyPriceCents, p.buyPrice
       FROM pending_mobile_transfers t
       LEFT JOIN mobile_devices d ON d.device_id = t.device_id
       LEFT JOIN products p ON p.id = t.product_id
       WHERE t.status = 'pending'
       ORDER BY t.created_at DESC, t.id DESC`
    )
    .all();

  const hasBatches = hasTable(dbInstance, 'product_batches');
  const batchesStmt = hasBatches
    ? dbInstance.prepare(
        `SELECT batchNumber, expiryDate, quantityCents, COALESCE(location, 'shop') AS location
         FROM product_batches
         WHERE productId = ? AND COALESCE(location, 'shop') = ? AND quantityCents > 0
         ORDER BY expiryDate ASC`
      )
    : null;

  return rows.map(row => {
    let prod = row.product_name
      ? row
      : resolveProductForEvent(dbInstance, { productId: row.product_id, barcode: row.barcode });
    const shopStock = Number(prod?.shopStock ?? row.shopStock ?? 0);
    const warehouseStock = Number(prod?.warehouseStock ?? row.warehouseStock ?? 0);
    const currentSourceStock = row.from_location === 'warehouse' ? warehouseStock : shopStock;
    const currentTargetStock = row.to_location === 'warehouse' ? warehouseStock : shopStock;
    const pid = prod?.product_id ?? prod?.id ?? row.product_id ?? null;

    return {
      ...row,
      product_id: pid,
      product_name: prod?.name ?? row.product_name ?? null,
      unitType: prod?.unitType ?? row.unitType ?? 'piece',
      shopStock,
      warehouseStock,
      current_source_stock: currentSourceStock,
      current_target_stock: currentTargetStock,
      is_stale_hint: Boolean(
        row.baseline_source_stock !== null &&
        row.baseline_source_stock !== undefined &&
        Math.abs(Number(row.baseline_source_stock) - currentSourceStock) > 1e-6
      ),
      available_batches: pid && batchesStmt ? batchesStmt.all(pid, row.from_location) : [],
    };
  });
}

function approvePendingTransfer({ db: dbInstance, transferId, body = {}, actor, ip = null }) {
  const actorName = formatActorName(actor);
  const idempotencyKey =
    typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
      ? body.idempotencyKey.trim()
      : null;

  if (idempotencyKey) {
    const seen = idem.findOp(idempotencyKey);
    if (seen) {
      try {
        return { ...JSON.parse(seen.result_payload), duplicate: true };
      } catch {
        return { success: true, duplicate: true };
      }
    }
  }

  let out = null;

  dbInstance.transaction(() => {
    if (idempotencyKey) {
      const innerSeen = idem.findOp(idempotencyKey);
      if (innerSeen) {
        try {
          out = { ...JSON.parse(innerSeen.result_payload), duplicate: true };
        } catch {
          out = { success: true, duplicate: true };
        }
        return;
      }
    }
    const row = dbInstance
      .prepare('SELECT * FROM pending_mobile_transfers WHERE id = ?')
      .get(transferId);
    if (!row) {
      throw new AppError('طلب التحويل غير موجود', 404, 'TRANSFER_NOT_FOUND');
    }
    if (row.status !== 'pending') {
      throw new AppError(
        `طلب التحويل تمت معالجته مسبقاً (${row.status})`,
        409,
        'TRANSFER_ALREADY_PROCESSED'
      );
    }

    const product = resolveProductForEvent(dbInstance, {
      productId: row.product_id,
      barcode: row.barcode,
    });
    if (!product) {
      throw new AppError('الصنف المرتبط بطلب التحويل غير موجود', 404, 'PRODUCT_NOT_FOUND');
    }
    if (isProductDeletedOrArchived(product)) {
      throw new AppError(
        `الصنف "${product.name}" محذوف أو مؤرشف ولا يمكن تحويل مخزونه`,
        400,
        'PRODUCT_NOT_ACTIVE'
      );
    }
    if (isCompositeProductRow(product)) {
      throw new AppError(
        `الصنف "${product.name}" مركب ولا يمكن تحويل مخزونه`,
        400,
        'COMPOSITE_PRODUCT_NOT_ALLOWED'
      );
    }

    const rawQty =
      body.quantity !== undefined && body.quantity !== null
        ? body.quantity
        : row.requested_quantity;
    const finalQty = assertValidQuantityValue(rawQty, {
      productId: product.id,
      isScale: isFractionalUnitType(product.unitType) || product.isScale === 1,
      unitType: product.unitType,
      barcode: product.barcode,
      productBarcode: product.barcode,
    });

    const fromLoc = row.from_location === 'warehouse' ? 'warehouse' : 'shop';
    const toLoc = fromLoc === 'warehouse' ? 'shop' : 'warehouse';
    const oldShop = Number(product.shopStock || 0);
    const oldWarehouse = Number(product.warehouseStock || 0);
    const currentSourceStock = fromLoc === 'warehouse' ? oldWarehouse : oldShop;

    const force = body.force === true;
    if (!force) {
      let latestMovement = null;
      if (
        row.baseline_ledger_id !== null &&
        row.baseline_ledger_id !== undefined &&
        hasTable(dbInstance, 'stock_ledger')
      ) {
        latestMovement = dbInstance
          .prepare(
            `SELECT id, voucher_type, voucher_ref, qty_change, posting_date
             FROM stock_ledger
             WHERE product_id = ? AND location = ? AND id > ?
             ORDER BY id DESC
             LIMIT 1`
          )
          .get(product.id, fromLoc, Number(row.baseline_ledger_id));
      }
      const stockDrifted =
        row.baseline_source_stock !== null &&
        row.baseline_source_stock !== undefined &&
        Math.abs(Number(row.baseline_source_stock) - currentSourceStock) > 1e-6;
      if (latestMovement || stockDrifted) {
        throw new AppError(
          `تغير رصيد المصدر (${fromLoc === 'warehouse' ? 'المستودع' : 'المحل'}) بعد إرسال طلب التحويل؛ يرجى المراجعة أو تأكيد التجاوز`,
          409,
          'STALE_TRANSFER_STOCK',
          'quantity',
          {
            location: fromLoc,
            baselineStock: row.baseline_source_stock,
            currentSourceStock,
            latestMovement,
          }
        );
      }
    }

    // NEVER permit negative source stock even when force === true
    if (currentSourceStock - finalQty < -1e-6) {
      throw new AppError(
        `الرصيد المتاح في ${fromLoc === 'warehouse' ? 'المستودع' : 'المحل'} (${currentSourceStock}) غير كافٍ لتحويل ${finalQty}`,
        409,
        'INSUFFICIENT_SOURCE_STOCK',
        'quantity',
        {
          location: fromLoc,
          available: currentSourceStock,
          requested: finalQty,
        }
      );
    }

    const explicitBatch = (body.batchNumber ?? row.batch_number ?? '').toString().trim() || null;
    const hasBatchesInSource =
      hasTable(dbInstance, 'product_batches') &&
      Boolean(
        dbInstance
          .prepare(
            `SELECT 1 FROM product_batches
             WHERE productId = ? AND COALESCE(location, 'shop') = ? AND quantityCents > 0
             LIMIT 1`
          )
          .get(product.id, fromLoc)
      );
    if (
      (explicitBatch || hasBatchesInSource) &&
      Math.abs(Math.round(finalQty * 100) / 100 - finalQty) > 1e-6
    ) {
      throw new AppError(
        'الكمية المحولة لصنف يتتبع الدفعات يجب ألا تتجاوز منزلتين عشريتين',
        400,
        'BATCH_PRECISION_EXCEEDED'
      );
    }

    const lockRes = dbInstance
      .prepare(
        `UPDATE pending_mobile_transfers
         SET status = 'approved',
             requested_quantity = ?,
             processed_at = CAST(strftime('%s', 'now') AS INTEGER),
             processed_by = ?,
             resulting_ledger_ref = ?
         WHERE id = ? AND status = 'pending'`
      )
      .run(finalQty, actorName, `MOB-TRF-${transferId}`, transferId);

    if (lockRes.changes === 0) {
      throw new AppError('طلب التحويل تمت معالجته مسبقاً', 409, 'TRANSFER_ALREADY_PROCESSED');
    }

    const newShop =
      fromLoc === 'shop'
        ? Number((oldShop - finalQty).toFixed(4))
        : Number((oldShop + finalQty).toFixed(4));
    const newWarehouse =
      fromLoc === 'warehouse'
        ? Number((oldWarehouse - finalQty).toFixed(4))
        : Number((oldWarehouse + finalQty).toFixed(4));

    dbInstance
      .prepare(
        "UPDATE products SET shopStock = ?, warehouseStock = ?, updated_at = datetime('now') WHERE id = ?"
      )
      .run(newShop, newWarehouse, product.id);

    transferBatchesBetweenLocations(dbInstance, {
      productId: product.id,
      fromLocation: fromLoc,
      toLocation: toLoc,
      qty: finalQty,
      batchNumber: explicitBatch,
      allowExpired: body.allowExpired === true,
    });

    reconcileBatchesAfterStockChange(dbInstance, {
      productId: product.id,
      newShopStock: newShop,
      newWarehouseStock: newWarehouse,
    });

    const valuationRateCents =
      product.buyPriceCents !== null && product.buyPriceCents !== undefined
        ? Number(product.buyPriceCents)
        : toCents(product.buyPrice || 0);
    const ledgerRef = `MOB-TRF-${transferId}`;

    dbModule.recordStockLedgerEntry(dbInstance, {
      productId: product.id,
      location: fromLoc,
      qtyChange: -finalQty,
      valuationRateCents,
      voucherType: 'Stock Transfer',
      voucherRef: ledgerRef,
      createdBy: actorName,
    });
    dbModule.recordStockLedgerEntry(dbInstance, {
      productId: product.id,
      location: toLoc,
      qtyChange: finalQty,
      valuationRateCents,
      voucherType: 'Stock Transfer',
      voucherRef: ledgerRef,
      createdBy: actorName,
    });

    appendFromActor(dbInstance, {
      actor: actorName,
      action: 'MOBILE_TRANSFER_APPROVED',
      entityType: 'pending_mobile_transfer',
      entityId: String(transferId),
      ip,
      details: {
        productId: product.id,
        fromLocation: fromLoc,
        toLocation: toLoc,
        quantity: finalQty,
        batchNumber: explicitBatch,
        force,
        ledgerRef,
        deviceId: row.device_id,
      },
    });

    const updatedProduct = dbInstance
      .prepare('SELECT * FROM products WHERE id = ?')
      .get(product.id);
    out = {
      success: true,
      approved: true,
      transferId: Number(transferId),
      ledgerRef,
      product: updatedProduct,
    };
    if (idempotencyKey) {
      idem.recordOp(idempotencyKey, JSON.stringify(out));
    }
  })();

  return out;
}

function rejectPendingTransfer({ db: dbInstance, transferId, actor, ip = null, reason = null }) {
  const actorName = formatActorName(actor);
  return dbInstance.transaction(() => {
    const existing = dbInstance
      .prepare('SELECT * FROM pending_mobile_transfers WHERE id = ?')
      .get(transferId);
    if (!existing) {
      throw new AppError('طلب التحويل غير موجود', 404, 'TRANSFER_NOT_FOUND');
    }
    if (existing.status !== 'pending') {
      throw new AppError(
        `طلب التحويل تمت معالجته مسبقاً (${existing.status})`,
        409,
        'TRANSFER_ALREADY_PROCESSED'
      );
    }
    const upd = dbInstance
      .prepare(
        `UPDATE pending_mobile_transfers
         SET status = 'rejected',
             processed_at = CAST(strftime('%s', 'now') AS INTEGER),
             processed_by = ?,
             notes = COALESCE(?, notes)
         WHERE id = ? AND status = 'pending'`
      )
      .run(actorName, reason ? String(reason).slice(0, 500) : null, transferId);
    if (upd.changes === 0) {
      throw new AppError('طلب التحويل تمت معالجته مسبقاً', 409, 'TRANSFER_ALREADY_PROCESSED');
    }

    appendFromActor(dbInstance, {
      actor: actorName,
      action: 'MOBILE_TRANSFER_REJECTED',
      entityType: 'pending_mobile_transfer',
      entityId: String(transferId),
      ip,
      details: {
        productId: existing.product_id,
        barcode: existing.barcode,
        fromLocation: existing.from_location,
        toLocation: existing.to_location,
        requestedQuantity: existing.requested_quantity,
        reason: reason || null,
      },
    });
    return { success: true, rejected: true, id: Number(transferId) };
  })();
}

function listPendingProductEdits(dbInstance) {
  if (!hasTable(dbInstance, 'pending_mobile_product_edits')) return [];
  const rows = dbInstance
    .prepare(
      `SELECT e.*, d.device_name,
              p.name AS product_name, p.buyPriceCents, p.buyPrice,
              p.sellPriceCents AS current_sell_price_cents,
              p.wholesalePriceCents AS current_wholesale_price_cents,
              p.metadata AS product_metadata
       FROM pending_mobile_product_edits e
       LEFT JOIN mobile_devices d ON d.device_id = e.device_id
       LEFT JOIN products p ON p.id = e.product_id
       WHERE e.status = 'pending'
       ORDER BY e.created_at DESC, e.id DESC`
    )
    .all();

  return rows.map(r => ({
    ...r,
    current_buy_price_cents:
      r.buyPriceCents !== null && r.buyPriceCents !== undefined
        ? Number(r.buyPriceCents)
        : toCents(r.buyPrice || 0),
  }));
}

function approvePendingProductEdit({ db: dbInstance, editId, body = {}, actor, ip = null }) {
  const actorName = formatActorName(actor);
  let out = null;

  dbInstance.transaction(() => {
    const row = dbInstance
      .prepare('SELECT * FROM pending_mobile_product_edits WHERE id = ?')
      .get(editId);
    if (!row) {
      throw new AppError('طلب تعديل الصنف غير موجود', 404, 'PRODUCT_EDIT_NOT_FOUND');
    }
    if (row.status !== 'pending') {
      throw new AppError(
        `طلب تعديل الصنف تمت معالجته مسبقاً (${row.status})`,
        409,
        'PRODUCT_EDIT_ALREADY_PROCESSED'
      );
    }

    const product = resolveProductForEvent(dbInstance, {
      productId: row.product_id,
      barcode: row.barcode,
    });
    if (!product) {
      throw new AppError('الصنف المطلوب تعديله غير موجود', 404, 'PRODUCT_NOT_FOUND');
    }
    if (isProductDeletedOrArchived(product)) {
      throw new AppError(
        `الصنف "${product.name}" محذوف أو مؤرشف ولا يمكن تعديله`,
        400,
        'PRODUCT_NOT_ACTIVE'
      );
    }

    const overrideSell =
      body.sellPrice !== undefined && body.sellPrice !== null
        ? Number(body.sellPrice)
        : row.proposed_sell_price_cents !== null && row.proposed_sell_price_cents !== undefined
          ? fromCents(row.proposed_sell_price_cents)
          : undefined;
    const overrideWholesale =
      body.wholesalePrice !== undefined && body.wholesalePrice !== null
        ? Number(body.wholesalePrice)
        : row.proposed_wholesale_price_cents !== null &&
            row.proposed_wholesale_price_cents !== undefined
          ? fromCents(row.proposed_wholesale_price_cents)
          : undefined;

    const normalizedSell =
      overrideSell !== undefined ? normalizeSalePriceDinars(overrideSell) : undefined;
    const normalizedWholesale =
      overrideWholesale !== undefined ? normalizeSalePriceDinars(overrideWholesale) : undefined;

    const buyPriceDinars =
      product.buyPriceCents !== null && product.buyPriceCents !== undefined
        ? fromCents(product.buyPriceCents)
        : Number(product.buyPrice || 0);

    const priceCheck = validatePricing(buyPriceDinars, {
      sellPrice: normalizedSell,
      wholesalePrice: normalizedWholesale,
    });
    if (!priceCheck.valid && body.forcePrice !== true) {
      throw new AppError(
        'سعر البيع يجب أن يكون أكبر من سعر الشراء',
        400,
        priceCheck.code || 'PRICE_BELOW_COST',
        priceCheck.field,
        { salePrice: priceCheck.salePrice, buyPrice: priceCheck.buyPrice }
      );
    }

    const rawAdditional =
      body.additionalBarcode !== undefined
        ? body.additionalBarcode
        : row.proposed_additional_barcode;
    const cleanAdditional =
      typeof rawAdditional === 'string' && rawAdditional.trim() ? rawAdditional.trim() : null;

    let nextMetadata = mergeProductMetadata(product.metadata, undefined);
    if (cleanAdditional) {
      if (cleanAdditional.length > 64) {
        throw new AppError('الباركود البديل يتجاوز الطول المسموح', 400, 'INVALID_BARCODE');
      }
      const prevAdditional = Array.isArray(nextMetadata.additionalBarcodes)
        ? nextMetadata.additionalBarcodes.map(b => String(b || '').trim())
        : [];
      const prevPackBarcodes = Array.isArray(nextMetadata.packTiers)
        ? nextMetadata.packTiers.map(t => String(t?.barcode || '').trim())
        : [];
      if (
        cleanAdditional === String(product.barcode || '').trim() ||
        cleanAdditional === String(product.wholesaleBarcode || '').trim() ||
        prevAdditional.includes(cleanAdditional) ||
        prevPackBarcodes.includes(cleanAdditional)
      ) {
        throw new AppError(
          'الباركود البديل مسجل مسبقاً على نفس الصنف',
          409,
          'DUPLICATE_BARCODE_WITHIN_PRODUCT',
          'additionalBarcode'
        );
      }
      assertBarcodesUniqueAcrossProducts(dbInstance, {
        excludeProductId: product.id,
        barcodes: [{ barcode: cleanAdditional, field: 'additionalBarcodes' }],
      });
      nextMetadata = mergeProductMetadata(product.metadata, {
        additionalBarcodes: [...prevAdditional, cleanAdditional],
      });
    }

    const nextSellPrice =
      normalizedSell !== undefined ? normalizedSell : Number(product.sellPrice || 0);
    const nextSellCents =
      normalizedSell !== undefined
        ? toCents(normalizedSell)
        : Number(product.sellPriceCents ?? toCents(product.sellPrice || 0));
    const nextWholesalePrice =
      normalizedWholesale !== undefined ? normalizedWholesale : product.wholesalePrice;
    const nextWholesaleCents =
      normalizedWholesale !== undefined
        ? toCents(normalizedWholesale)
        : product.wholesalePriceCents;

    const lockRes = dbInstance
      .prepare(
        `UPDATE pending_mobile_product_edits
         SET status = 'approved',
             processed_at = CAST(strftime('%s', 'now') AS INTEGER),
             processed_by = ?
         WHERE id = ? AND status = 'pending'`
      )
      .run(actorName, editId);
    if (lockRes.changes === 0) {
      throw new AppError(
        'طلب تعديل الصنف تمت معالجته مسبقاً',
        409,
        'PRODUCT_EDIT_ALREADY_PROCESSED'
      );
    }

    dbInstance
      .prepare(
        `UPDATE products
         SET sellPrice = ?,
             sellPriceCents = ?,
             wholesalePrice = ?,
             wholesalePriceCents = ?,
             metadata = ?,
             updated_at = datetime('now')
         WHERE id = ?`
      )
      .run(
        nextSellPrice,
        nextSellCents,
        nextWholesalePrice,
        nextWholesaleCents,
        JSON.stringify(nextMetadata),
        product.id
      );

    appendFromActor(dbInstance, {
      actor: actorName,
      action: 'MOBILE_PRODUCT_EDIT_APPROVED',
      entityType: 'pending_mobile_product_edit',
      entityId: String(editId),
      ip,
      details: {
        productId: product.id,
        oldSellPriceCents: product.sellPriceCents,
        newSellPriceCents: nextSellCents,
        oldWholesalePriceCents: product.wholesalePriceCents,
        newWholesalePriceCents: nextWholesaleCents,
        addedBarcode: cleanAdditional,
        deviceId: row.device_id,
      },
    });

    const updatedProduct = dbInstance
      .prepare('SELECT * FROM products WHERE id = ?')
      .get(product.id);
    out = {
      success: true,
      approved: true,
      product: updatedProduct,
    };
  })();

  return out;
}

function rejectPendingProductEdit({ db: dbInstance, editId, actor, ip = null, reason = null }) {
  const actorName = formatActorName(actor);
  return dbInstance.transaction(() => {
    const existing = dbInstance
      .prepare('SELECT * FROM pending_mobile_product_edits WHERE id = ?')
      .get(editId);
    if (!existing) {
      throw new AppError('طلب تعديل الصنف غير موجود', 404, 'PRODUCT_EDIT_NOT_FOUND');
    }
    if (existing.status !== 'pending') {
      throw new AppError(
        `طلب تعديل الصنف تمت معالجته مسبقاً (${existing.status})`,
        409,
        'PRODUCT_EDIT_ALREADY_PROCESSED'
      );
    }
    const upd = dbInstance
      .prepare(
        `UPDATE pending_mobile_product_edits
         SET status = 'rejected',
             processed_at = CAST(strftime('%s', 'now') AS INTEGER),
             processed_by = ?,
             notes = COALESCE(?, notes)
         WHERE id = ? AND status = 'pending'`
      )
      .run(actorName, reason ? String(reason).slice(0, 500) : null, editId);
    if (upd.changes === 0) {
      throw new AppError(
        'طلب تعديل الصنف تمت معالجته مسبقاً',
        409,
        'PRODUCT_EDIT_ALREADY_PROCESSED'
      );
    }

    appendFromActor(dbInstance, {
      actor: actorName,
      action: 'MOBILE_PRODUCT_EDIT_REJECTED',
      entityType: 'pending_mobile_product_edit',
      entityId: String(editId),
      ip,
      details: {
        productId: existing.product_id,
        barcode: existing.barcode,
        proposedSellPriceCents: existing.proposed_sell_price_cents,
        proposedAdditionalBarcode: existing.proposed_additional_barcode,
        reason: reason || null,
      },
    });
    return { success: true, rejected: true, id: Number(editId) };
  })();
}

function listPendingWriteoffs(dbInstance) {
  if (!hasTable(dbInstance, 'sync_events')) return [];
  const rows = dbInstance
    .prepare(
      `SELECT e.event_id, e.device_id, d.device_name, e.entity_id, e.payload, e.created_at, e.sync_status
       FROM sync_events e
       LEFT JOIN mobile_devices d ON d.device_id = e.device_id
       WHERE e.entity_type = 'damage_writeoff' AND e.sync_status = 'pending_approval'
       ORDER BY e.created_at DESC`
    )
    .all();

  return rows.map(row => {
    const payload = safeParseJsonObject(row.payload);
    const prod = resolveProductForEvent(dbInstance, {
      productId: payload.productId ?? payload.product_id,
      barcode: payload.barcode || row.entity_id,
    });
    const location = payload.location === 'warehouse' ? 'warehouse' : 'shop';
    const currentStock = prod
      ? Number(location === 'warehouse' ? prod.warehouseStock || 0 : prod.shopStock || 0)
      : null;
    const unitCostCents = prod ? Number(prod.buyPriceCents ?? toCents(prod.buyPrice || 0)) || 0 : 0;
    const requestedQty = Number(payload.baseUnitsQty ?? payload.qty ?? payload.quantity ?? 0);

    return {
      event_id: row.event_id,
      device_id: row.device_id,
      device_name: row.device_name || null,
      product_id: prod?.id ?? payload.productId ?? null,
      product_name: prod?.name ?? payload.productName ?? null,
      barcode: prod?.barcode ?? payload.barcode ?? row.entity_id ?? null,
      location,
      requested_quantity: requestedQty,
      current_stock: currentStock,
      unit_cost_cents: unitCostCents,
      estimated_loss_cents: Math.round(unitCostCents * requestedQty),
      batch_number: payload.batchNumber || null,
      expiry_date: payload.expiryDate || null,
      reason: payload.reason || 'تالف / منتهي الصلاحية',
      status: 'pending_approval',
      created_at: row.created_at,
    };
  });
}

function approvePendingWriteoff({ db: dbInstance, eventId, body = {}, actor, ip = null }) {
  const actorName = formatActorName(actor);
  const cleanEventId = String(eventId || '').trim();
  if (!cleanEventId) {
    throw new AppError('eventId مطلوب', 400, 'INVALID_WRITEOFF_ID');
  }

  let out = null;

  dbInstance.transaction(() => {
    const row = dbInstance
      .prepare("SELECT * FROM sync_events WHERE event_id = ? AND entity_type = 'damage_writeoff'")
      .get(cleanEventId);
    if (!row) {
      throw new AppError('طلب شطب التالف غير موجود', 404, 'WRITEOFF_NOT_FOUND');
    }
    if (row.sync_status !== 'pending_approval') {
      throw new AppError(
        `طلب الشطب تمت معالجته مسبقاً (${row.sync_status})`,
        409,
        'WRITEOFF_ALREADY_PROCESSED'
      );
    }

    const payload = safeParseJsonObject(row.payload);
    const product = resolveProductForEvent(dbInstance, {
      productId: payload.productId ?? payload.product_id,
      barcode: payload.barcode || row.entity_id,
    });
    if (!product) {
      throw new AppError('الصنف المرتبط بطلب الشطب غير موجود', 404, 'PRODUCT_NOT_FOUND');
    }
    if (isProductDeletedOrArchived(product)) {
      throw new AppError(
        `الصنف "${product.name}" محذوف أو مؤرشف ولا يمكن شطب مخزونه`,
        400,
        'PRODUCT_NOT_ACTIVE'
      );
    }
    if (isCompositeProductRow(product)) {
      throw new AppError(
        `الصنف "${product.name}" مركّب ولا يمكن شطب مخزونه مباشرةً`,
        400,
        'COMPOSITE_PRODUCT_NOT_ALLOWED'
      );
    }

    const location =
      body.location === 'warehouse'
        ? 'warehouse'
        : body.location === 'shop'
          ? 'shop'
          : payload.location === 'warehouse'
            ? 'warehouse'
            : 'shop';

    const rawQty =
      body.quantity !== undefined && body.quantity !== null
        ? body.quantity
        : (payload.baseUnitsQty ?? payload.qty ?? payload.quantity);
    const finalQty = assertValidQuantityValue(rawQty, {
      productId: product.id,
      isScale: isFractionalUnitType(product.unitType) || product.isScale === 1,
      unitType: product.unitType,
      barcode: product.barcode,
      productBarcode: product.barcode,
    });

    const oldShop = Number(product.shopStock || 0);
    const oldWarehouse = Number(product.warehouseStock || 0);
    const currentLocStock = location === 'warehouse' ? oldWarehouse : oldShop;
    if (currentLocStock - finalQty < -1e-6) {
      throw new AppError(
        `الرصيد المتاح في ${location === 'warehouse' ? 'المستودع' : 'المحل'} (${currentLocStock}) غير كافٍ لشطب ${finalQty}`,
        409,
        'INSUFFICIENT_SOURCE_STOCK',
        'quantity',
        { location, available: currentLocStock, requested: finalQty }
      );
    }

    const lockRes = dbInstance
      .prepare(
        `UPDATE sync_events
         SET sync_status = 'approved',
             processed_at = CAST(strftime('%s', 'now') AS INTEGER),
             error_message = NULL
         WHERE event_id = ? AND entity_type = 'damage_writeoff' AND sync_status = 'pending_approval'`
      )
      .run(cleanEventId);
    if (lockRes.changes === 0) {
      throw new AppError('طلب الشطب تمت معالجته مسبقاً', 409, 'WRITEOFF_ALREADY_PROCESSED');
    }

    const newShop = location === 'shop' ? Number((oldShop - finalQty).toFixed(4)) : oldShop;
    const newWarehouse =
      location === 'warehouse' ? Number((oldWarehouse - finalQty).toFixed(4)) : oldWarehouse;
    const nextTotal = newShop + newWarehouse;
    const rawMin = product.minStock;
    const minThreshold =
      rawMin === 0 ? 0 : rawMin != null && Number(rawMin) > 0 ? Number(rawMin) : 10;
    const nextStatus =
      nextTotal <= 0 ? 'out' : minThreshold > 0 && nextTotal <= minThreshold ? 'low' : 'good';

    dbInstance
      .prepare(
        "UPDATE products SET shopStock = ?, warehouseStock = ?, status = ?, updated_at = datetime('now') WHERE id = ?"
      )
      .run(newShop, newWarehouse, nextStatus, product.id);

    const batchNumber = (body.batchNumber ?? payload.batchNumber ?? '').toString().trim() || null;
    deductBatchFEFO(dbInstance, product.id, finalQty, {
      allowExpired: true,
      location,
      batchNumber,
    });
    reconcileBatchesAfterStockChange(dbInstance, {
      productId: product.id,
      newShopStock: newShop,
      newWarehouseStock: newWarehouse,
    });

    const valuationRateCents =
      product.buyPriceCents !== null && product.buyPriceCents !== undefined
        ? Number(product.buyPriceCents)
        : toCents(product.buyPrice || 0);
    const reasonText =
      (typeof body.reason === 'string' && body.reason.trim()) ||
      (typeof payload.reason === 'string' && payload.reason.trim()) ||
      'شطب تالف / منتهي الصلاحية من الهاتف';

    const glRes = recordInventoryVarianceDocAndLedger(dbInstance, {
      qtyDelta: -finalQty,
      unitCostCents: valuationRateCents,
      docPrefix: 'MOB-WOFF',
      voucherType: 'Damaged Stock',
      reference: cleanEventId,
      description: `شطب تالف/منتهي (${product.name}): ${reasonText}`,
      metadata: {
        source: 'Mobile Damage Writeoff',
        eventId: cleanEventId,
        deviceId: row.device_id,
        productId: product.id,
        location,
        batchNumber,
        qty: finalQty,
        reason: reasonText,
      },
      actorId: actor?.id ?? actor?.uid ?? null,
    });

    const voucherRef = glRes?.docId || `MOB-WOFF-${cleanEventId}`;
    dbModule.recordStockLedgerEntry(dbInstance, {
      productId: product.id,
      location,
      qtyChange: -finalQty,
      valuationRateCents,
      voucherType: 'Damaged Stock',
      voucherRef,
      createdBy: actorName,
    });

    appendFromActor(dbInstance, {
      actor: actorName,
      action: 'MOBILE_DAMAGE_WRITEOFF_APPROVED',
      entityType: 'damage_writeoff',
      entityId: cleanEventId,
      ip,
      details: {
        productId: product.id,
        location,
        quantity: finalQty,
        batchNumber,
        reason: reasonText,
        documentId: glRes?.docId || null,
        amountCents: glRes?.amountCents || 0,
        deviceId: row.device_id,
      },
    });

    const updatedProduct = dbInstance
      .prepare('SELECT * FROM products WHERE id = ?')
      .get(product.id);

    out = {
      success: true,
      approved: true,
      eventId: cleanEventId,
      documentId: glRes?.docId || null,
      amountCents: glRes?.amountCents || 0,
      product: updatedProduct,
    };
  })();

  return out;
}

function rejectPendingWriteoff({ db: dbInstance, eventId, actor, ip = null, reason = null }) {
  const actorName = formatActorName(actor);
  const cleanEventId = String(eventId || '').trim();
  return dbInstance.transaction(() => {
    const existing = dbInstance
      .prepare("SELECT * FROM sync_events WHERE event_id = ? AND entity_type = 'damage_writeoff'")
      .get(cleanEventId);
    if (!existing) {
      throw new AppError('طلب شطب التالف غير موجود', 404, 'WRITEOFF_NOT_FOUND');
    }
    if (existing.sync_status !== 'pending_approval') {
      throw new AppError(
        `طلب الشطب تمت معالجته مسبقاً (${existing.sync_status})`,
        409,
        'WRITEOFF_ALREADY_PROCESSED'
      );
    }
    const upd = dbInstance
      .prepare(
        `UPDATE sync_events
         SET sync_status = 'rejected',
             processed_at = CAST(strftime('%s', 'now') AS INTEGER),
             error_message = COALESCE(?, error_message)
         WHERE event_id = ? AND entity_type = 'damage_writeoff' AND sync_status = 'pending_approval'`
      )
      .run(reason ? String(reason).slice(0, 500) : null, cleanEventId);
    if (upd.changes === 0) {
      throw new AppError('طلب الشطب تمت معالجته مسبقاً', 409, 'WRITEOFF_ALREADY_PROCESSED');
    }

    appendFromActor(dbInstance, {
      actor: actorName,
      action: 'MOBILE_DAMAGE_WRITEOFF_REJECTED',
      entityType: 'damage_writeoff',
      entityId: cleanEventId,
      ip,
      details: {
        deviceId: existing.device_id,
        reason: reason || null,
      },
    });

    return { success: true, rejected: true, eventId: cleanEventId };
  })();
}

module.exports = {
  listPendingReceipts,
  approvePendingReceipt,
  rejectPendingReceipt,
  listPendingTransfers,
  approvePendingTransfer,
  rejectPendingTransfer,
  listPendingProductEdits,
  approvePendingProductEdit,
  rejectPendingProductEdit,
  listPendingWriteoffs,
  approvePendingWriteoff,
  rejectPendingWriteoff,
};
