const crypto = require('crypto');
const EPS = 1e-6;
const AppError = require('../errors/AppError');
const {
  toCents,
  fromCents,
  addCents,
  subCents,
  mulCents,
  requireCents,
  readMoneyCents,
} = require('../money');
const {
  settleTotalCents,
  allocateWholeDinarLineTotals,
  ceilToDinarCents,
} = require('../settlementRounding');
const { allocateDiscountCents } = require('../discountAllocation');
const {
  assertValidQty,
  isFractionalUnitType,
  evaluateLineStock,
  InsufficientStockError,
} = require('../checkoutGuards');
const { postLedgerEntry } = require('./ledger.service');
const { restoreBatchFEFO, deductBatchFEFO } = require('./fefoService');
const {
  getNegativeStockPolicy,
  evaluateNegativeStockPermission,
} = require('./negativeStockPolicyService');
const { preloadCartProducts } = require('./posService');
const { ShiftsRepository } = require('../repositories/shifts.repository');
const { assertDistinctApprover } = require('./approvalPolicy.service');
const { hasColumn } = require('./inventoryAdjustmentLedger');
const { logAudit } = require('./auditService');
const { appendFromActor } = require('./auditLog.service');
const { emitDocumentsDelta, emitLedgerDelta, emitCustomersDelta } = require('./realtimeDelta');
const {
  getTaxPolicy,
  resolveLineTaxRatePct,
  calculateExclusiveOrderTaxCents,
  finalizeOrderTaxCents,
} = require('./taxService');
const checkoutLogic = require('../checkoutLogic');
const {
  getLoyaltyPolicy,
  calculateEarnedPoints,
  recordLoyaltyLedgerEntry,
  reverseLoyaltyOnReturn,
} = require('./loyaltyAndPromoService');
const {
  formatAlgiersStampFromDate,
  formatAlgiersDateKey,
  getAlgiersDayBounds,
  parseSaleTimestampUtc,
} = require('../utils/time');
const {
  safeJsonParse,
  parseDocJsonFields,
  enforceVoidPinPolicy,
} = require('../routes/posRouteHelpers');
const dbModule = require('../db');

function resolveReturnLineSellCents(item, prod, prodMeta, isScaleItem, isPrivileged) {
  const catalogSellCents = requireCents(prod, 'sellPriceCents', `منتج ${prod.name}`);
  const packTierPricesCents = Array.isArray(prodMeta.packTiers)
    ? prodMeta.packTiers
        .map(t =>
          typeof t?.unitPriceCents === 'number' && t.unitPriceCents > 0
            ? t.unitPriceCents
            : typeof t?.unitPrice === 'number' && t.unitPrice > 0
              ? toCents(t.unitPrice)
              : 0
        )
        .filter(c => c > 0)
    : [];
  const maxCatalogCents = Math.max(
    catalogSellCents,
    Number(prod.creditPriceCents || 0),
    Number(prod.wholesalePriceCents || 0),
    Number(prod.semiWholesalePriceCents || 0),
    ...packTierPricesCents
  );

  let lineSellCents = catalogSellCents;
  let matchedPackPriceApplied = false;
  if (item.packBarcode && Array.isArray(prodMeta.packTiers) && prodMeta.packTiers.length > 0) {
    const matchedPack = prodMeta.packTiers.find(t => t && t.barcode === item.packBarcode);
    if (matchedPack) {
      const packCents =
        typeof matchedPack.unitPriceCents === 'number' && matchedPack.unitPriceCents > 0
          ? matchedPack.unitPriceCents
          : typeof matchedPack.unitPrice === 'number' && matchedPack.unitPrice > 0
            ? toCents(matchedPack.unitPrice)
            : 0;
      if (packCents > 0) {
        lineSellCents = packCents;
        matchedPackPriceApplied = true;
      }
    }
  }
  if (!matchedPackPriceApplied) {
    if (item.isWholesale && Number(prod.wholesalePriceCents || 0) > 0) {
      lineSellCents = Number(prod.wholesalePriceCents);
    } else if (item.isSemiWholesale && Number(prod.semiWholesalePriceCents || 0) > 0) {
      lineSellCents = Number(prod.semiWholesalePriceCents);
    }
  }
  if (item.priceCents !== undefined || item.price !== undefined) {
    lineSellCents = item.priceCents !== undefined ? Number(item.priceCents) : toCents(item.price);
  }
  if (!Number.isSafeInteger(lineSellCents) || lineSellCents <= 0) {
    throw new AppError('سعر المرتجع غير صالح', 400, 'INVALID_RETURN_PRICE');
  }
  if (!isScaleItem && lineSellCents % 100 !== 0) {
    throw new AppError(
      'أسعار الوحدات يجب أن تكون بالدينار الصحيح',
      400,
      'NON_WHOLE_DINAR_NOT_ALLOWED'
    );
  }
  if (!isScaleItem && !isPrivileged && lineSellCents > maxCatalogCents) {
    throw new AppError(
      'سعر المرتجع يتجاوز السعر المسجل ويتطلب موافقة المشرف',
      403,
      'RETURN_PRICE_EXCEEDS_CATALOG'
    );
  }
  return lineSellCents;
}

function resolveSaleLineSellCents(item, prod, prodMeta, isScaleItem, isPrivileged, lineBuyCents) {
  const catalogSellCents = requireCents(prod, 'sellPriceCents', `منتج ${prod.name}`);
  let unitCents = catalogSellCents;

  let matchedPackPriceApplied = false;
  if (item.packBarcode && Array.isArray(prodMeta.packTiers) && prodMeta.packTiers.length > 0) {
    const matchedPack = prodMeta.packTiers.find(t => t && t.barcode === item.packBarcode);
    if (matchedPack) {
      const packCents =
        typeof matchedPack.unitPriceCents === 'number' && matchedPack.unitPriceCents > 0
          ? matchedPack.unitPriceCents
          : typeof matchedPack.unitPrice === 'number' && matchedPack.unitPrice > 0
            ? toCents(matchedPack.unitPrice)
            : 0;
      if (packCents > 0) {
        unitCents = packCents;
        matchedPackPriceApplied = true;
      }
    }
  }
  if (!matchedPackPriceApplied) {
    if (item.isWholesale && Number(prod.wholesalePriceCents || 0) > 0) {
      unitCents = Number(prod.wholesalePriceCents);
    } else if (item.isSemiWholesale && Number(prod.semiWholesalePriceCents || 0) > 0) {
      unitCents = Number(prod.semiWholesalePriceCents);
    }
  }

  if (
    (item.isManualPrice || isScaleItem || String(prod.barcode || '') === '999999999') &&
    (item.priceCents !== undefined || item.price !== undefined)
  ) {
    unitCents = item.priceCents !== undefined ? Number(item.priceCents) : toCents(item.price);
  }

  if (!Number.isSafeInteger(unitCents) || unitCents <= 0) {
    throw new AppError('سعر البيع البديل غير صالح', 400, 'INVALID_SALE_PRICE');
  }
  if (!isScaleItem && unitCents % 100 !== 0) {
    throw new AppError(
      'أسعار الوحدات يجب أن تكون بالدينار الصحيح',
      400,
      'NON_WHOLE_DINAR_NOT_ALLOWED'
    );
  }
  if (item.isManualPrice && !isPrivileged && lineBuyCents > 0 && unitCents < lineBuyCents) {
    const err = new AppError(`سعر "${prod.name}" أقل من سعر الشراء`, 403, 'PRICE_BELOW_COST');
    err.productId = prod.id;
    err.productName = prod.name;
    err.customPriceCents = unitCents;
    err.buyCostCents = lineBuyCents;
    throw err;
  }
  return unitCents;
}

/**
 * Executes a unified atomic POS Exchange (Return leg + Replacement Sale leg)
 * inside a single SQLite transaction linked by `exchangeGroupId` and settled
 * through a zero-sum `ExchangeClearing` account so both documents balance
 * independently and Z-Report reflects only the true net cash movement.
 */
async function executePosExchange(payload, ctx) {
  const { db, req, io, broadcastLiveTicker, helpers } = ctx;
  const {
    getReturnPolicySettings,
    getQuickCashReturnedTodayCents,
    computeOriginalSalePaidSummary,
    getPriorReturnTotalsByType,
    validateLinkedReturnPaidAndCredit,
  } = helpers;

  const {
    returnCart,
    saleCart,
    originalDocId = null,
    customerId = null,
    paymentMethod: rawPaymentMethod = 'cash',
    refundMethod: rawRefundMethod = null,
    amountPaid,
    amountPaidCents: rawAmountPaidCents,
    cardPaid,
    cardPaidCents: rawCardPaidCents,
    addChangeToCredit = false,
    globalDiscount = 0,
    globalDiscountCents: rawGlobalDiscountCents,
    reason,
    idempotencyKey,
    allowOverCreditLimit = false,
  } = payload || {};

  const cleanIdemKey = typeof idempotencyKey === 'string' ? idempotencyKey.trim() : '';
  if (!cleanIdemKey) {
    throw new AppError('idempotencyKey required', 400, 'VALIDATION_ERROR');
  }
  if (!Array.isArray(returnCart) || returnCart.length === 0) {
    throw new AppError('returnCart items array required', 400, 'VALIDATION_ERROR');
  }
  if (!Array.isArray(saleCart) || saleCart.length === 0) {
    throw new AppError('saleCart items array required', 400, 'VALIDATION_ERROR');
  }

  const retIdemKey = `${cleanIdemKey}:RET`;

  const respondDuplicateExchange = () => {
    const existingSale = db
      .prepare('SELECT * FROM documents WHERE idempotencyKey = ?')
      .get(cleanIdemKey);
    const existingRet = db
      .prepare('SELECT * FROM documents WHERE idempotencyKey = ?')
      .get(retIdemKey);
    if (!existingSale && !existingRet) return null;
    const saleDocument = parseDocJsonFields(existingSale);
    const returnDocument = parseDocJsonFields(existingRet);
    const exGroup =
      saleDocument?.metadata?.exchangeGroupId || returnDocument?.metadata?.exchangeGroupId || null;
    const retTotal = Math.abs(readMoneyCents(returnDocument || {}, 'amountCents', 'amount') || 0);
    const salTotal = Math.abs(readMoneyCents(saleDocument || {}, 'amountCents', 'amount') || 0);
    return {
      success: true,
      duplicate: true,
      exchangeGroupId: exGroup,
      returnDocument,
      saleDocument,
      returnTotalCents: retTotal,
      saleTotalCents: salTotal,
      clearingCents: Math.min(retTotal, salTotal),
      netDiffCents: subCents(salTotal, retTotal),
    };
  };

  const dupEarly = respondDuplicateExchange();
  if (dupEarly) return dupEarly;

  const pinCheck = await enforceVoidPinPolicy(db, payload);
  if (!pinCheck.ok) {
    throw new AppError(pinCheck.error, pinCheck.status, pinCheck.code);
  }

  const actorRole =
    typeof req?.user?.role === 'string' ? req.user.role : req?.user?.role?.name || '';
  const isPrivileged =
    actorRole === 'admin' ||
    actorRole === 'manager' ||
    actorRole === 'owner' ||
    pinCheck.supervisorVerified === true;

  const resolvedAmountPaidCents =
    rawAmountPaidCents !== undefined && rawAmountPaidCents !== null
      ? Math.round(Number(rawAmountPaidCents))
      : amountPaid !== undefined && amountPaid !== null
        ? toCents(amountPaid)
        : undefined;
  const resolvedCardPaidCents =
    rawCardPaidCents !== undefined && rawCardPaidCents !== null
      ? Math.round(Number(rawCardPaidCents))
      : cardPaid !== undefined && cardPaid !== null
        ? toCents(cardPaid)
        : 0;
  const resolvedGlobalDiscountCents =
    rawGlobalDiscountCents !== undefined && rawGlobalDiscountCents !== null
      ? Math.round(Number(rawGlobalDiscountCents))
      : toCents(globalDiscount || 0);

  if (
    (resolvedAmountPaidCents !== undefined &&
      (!Number.isSafeInteger(resolvedAmountPaidCents) ||
        resolvedAmountPaidCents < 0 ||
        resolvedAmountPaidCents % 100 !== 0)) ||
    !Number.isSafeInteger(resolvedCardPaidCents) ||
    resolvedCardPaidCents < 0 ||
    resolvedCardPaidCents % 100 !== 0 ||
    !Number.isSafeInteger(resolvedGlobalDiscountCents) ||
    resolvedGlobalDiscountCents < 0 ||
    resolvedGlobalDiscountCents % 100 !== 0
  ) {
    throw new AppError('المبالغ المالية يجب أن تكون بالدينار الصحيح', 400, 'NON_WHOLE_DINARS');
  }

  let returnDocument = null;
  let saleDocument = null;
  let exchangeGroupId = null;
  let clearingCents = 0;
  let netDiffCents = 0;
  let returnTotalCents = 0;
  let saleTotalCents = 0;
  let effectiveRefundMethod = null;
  let forcedCreditOverride = false;
  let changeDueCents = 0;
  let touchedProductIds = new Set();
  let effectiveCustomerId = null;

  try {
    db.transaction(() => {
      exchangeGroupId = `EXG-${crypto.randomUUID()}`;
      const retDocId = `DOC-RET-${crypto.randomUUID()}`;
      const salDocId = `DOC-SAL-${crypto.randomUUID()}`;
      const nowDate = new Date();
      const nowStr = formatAlgiersStampFromDate(nowDate, true);
      const todayStr = formatAlgiersDateKey(nowDate);
      const algiersDayBounds = getAlgiersDayBounds(nowDate);
      const taxPolicy = getTaxPolicy(db);
      const returnPolicy = getReturnPolicySettings(db);
      const negativeStockPolicy = getNegativeStockPolicy(db);

      const candidateActorId = req?.user?.id ?? req?.user?.uid ?? null;
      const actorUserRow =
        candidateActorId !== null && candidateActorId !== undefined
          ? db
              .prepare('SELECT id, full_name, username FROM users WHERE id = ?')
              .get(candidateActorId)
          : null;
      const verifiedActorId = actorUserRow ? actorUserRow.id : null;
      const shiftLookupId = verifiedActorId ?? candidateActorId;
      const shift = shiftLookupId
        ? new ShiftsRepository(db).findOpenShiftForCashier(shiftLookupId)
        : undefined;

      // ── Optional originalDocId validation ──
      let linkedOrigSoldByProd = null;
      let linkedOrigMaxPriceCentsByProd = null;
      let linkedOrigInvoicedByProd = null;
      let linkedOrigPaidCentsByProd = null;
      let linkedPriorReturnedByProd = null;
      let linkedPriorInvoicedCentsByProd = null;
      let linkedPriorCashBankByProd = null;
      let linkedOrigCustomerId = null;
      let linkedOrigTotalCents = 0;
      let linkedOrigPaidTotalCents = 0;
      let linkedPriorRefundedCents = 0;
      let linkedPriorCashBankRefundedCents = 0;
      let linkedPriorCreditRefundedCents = 0;
      let linkedOrigTvaEnabled = false;
      let linkedOrigTvaMode = null;
      let exchangeApproval = null;

      if (originalDocId) {
        const origDoc = db
          .prepare('SELECT * FROM documents WHERE id = ? AND type = ?')
          .get(originalDocId, 'sale');
        if (!origDoc) {
          throw new AppError('فاتورة البيع الأصلية غير موجودة', 404, 'ORIGINAL_INVOICE_NOT_FOUND');
        }
        if (origDoc.status === 'cancelled') {
          throw new AppError('لا يمكن الاستبدال من فاتورة بيع ملغاة', 400, 'INVOICE_CANCELLED');
        }
        const origMeta = safeJsonParse(origDoc.metadata, {});
        const approverActor = pinCheck.supervisor || req?.user;
        exchangeApproval = assertDistinctApprover({
          actor: approverActor,
          creatorId: origDoc.cashier_user_id ?? origMeta?.userId ?? null,
          action: 'exchange return',
        });

        const saleDate = parseSaleTimestampUtc(origDoc.date || origDoc.createdAt);
        const windowMs = returnPolicy.returnWindowHours * 60 * 60 * 1000;
        if (isNaN(saleDate) || saleDate <= 0 || Date.now() - saleDate > windowMs) {
          throw new AppError(
            `انتهت مدة سماح الإرجاع والاستبدال (${returnPolicy.returnWindowHours} ساعة)`,
            400,
            'RETURN_PERIOD_EXPIRED'
          );
        }

        linkedOrigCustomerId = origMeta.customerId ?? null;
        const origParsed = safeJsonParse(origDoc.details, {});
        linkedOrigTvaEnabled = origParsed.tvaEnabled === true;
        linkedOrigTvaMode = origParsed.tvaMode || null;
        const origItems = Array.isArray(origParsed) ? origParsed : origParsed.cart || [];

        const paidSummary = computeOriginalSalePaidSummary(
          origDoc,
          origItems,
          origParsed,
          origMeta
        );
        linkedOrigTotalCents = paidSummary.origDocTotalCents;
        linkedOrigPaidTotalCents = paidSummary.origPaidTotalCents;
        linkedOrigSoldByProd = paidSummary.origSoldByProd;
        linkedOrigMaxPriceCentsByProd = paidSummary.origMaxPriceCentsByProd;
        linkedOrigInvoicedByProd = paidSummary.origInvoicedByProdCents;
        linkedOrigPaidCentsByProd = paidSummary.origPaidByProdCents;

        const priorRows = db
          .prepare(
            "SELECT status, amount, amountCents, details, metadata FROM documents WHERE type = 'return' AND status NOT IN ('cancelled', 'ملغاة') AND json_valid(details) = 1 AND json_extract(details, '$.originalDocId') = ?"
          )
          .all(originalDocId);
        const priorSummary = getPriorReturnTotalsByType(priorRows);
        linkedPriorRefundedCents = priorSummary.priorTotalRefundedCents;
        linkedPriorCashBankRefundedCents = priorSummary.priorCashBankRefundedCents;
        linkedPriorCreditRefundedCents = priorSummary.priorCreditRefundedCents;
        linkedPriorReturnedByProd = priorSummary.priorReturnedByProd;
        linkedPriorInvoicedCentsByProd = priorSummary.priorTotalByProdCents;
        linkedPriorCashBankByProd = priorSummary.priorCashBankByProdCents;
      }

      const getProduct = db.prepare('SELECT * FROM products WHERE id = ?');
      const getProductByBarcode = db.prepare('SELECT * FROM products WHERE barcode = ? LIMIT 1');
      const addStockStmt = db.prepare('UPDATE products SET shopStock = shopStock + ? WHERE id = ?');
      const subStockStmt = db.prepare('UPDATE products SET shopStock = shopStock - ? WHERE id = ?');
      const decDailySalesStmt = db.prepare(
        'UPDATE product_daily_sales SET qty = MAX(0, qty - ?) WHERE productId = ? AND date = ?'
      );
      const incDailySalesStmt = db.prepare(`
        INSERT INTO product_daily_sales (productId, date, qty) VALUES (?, ?, ?)
        ON CONFLICT(productId, date) DO UPDATE SET qty = qty + excluded.qty
      `);

      const cache = preloadCartProducts(db, [...returnCart, ...saleCart]);
      const resolveProd = item => {
        let p = cache.getProductForItem(item);
        if (!p && item.id !== undefined && item.id !== null) p = getProduct.get(item.id);
        if (!p && item.productId !== undefined && item.productId !== null) {
          p = getProduct.get(item.productId);
        }
        if (!p && item.barcode) p = getProductByBarcode.get(item.barcode);
        return p ? getProduct.get(p.id) : null;
      };

      // ==========================================
      // STEP A: RETURN LEG (Restore Stock & FEFO)
      // ==========================================
      let retSubtotalCents = 0;
      let retTotalCogsCents = 0;
      const parsedReturnLines = [];
      const retScaleByProd = new Map();

      for (const item of returnCart) {
        const prod = resolveProd(item);
        if (!prod) {
          throw new AppError(
            `المنتج المرتجع (${item.id ?? item.productId ?? item.barcode}) غير موجود`,
            404,
            'PRODUCT_NOT_FOUND'
          );
        }
        const qty = assertValidQty({
          ...item,
          qty: Math.abs(Number(item.qty ?? item.quantity ?? 0)),
          productBarcode: prod.barcode,
          unitType: item.unitType ?? prod.unitType,
          isScaleProd: prod.isScale === 1,
        });
        if (linkedOrigSoldByProd) {
          const pidKey = String(prod.id);
          const soldQty = linkedOrigSoldByProd.get(pidKey) || 0;
          const prevRetQty = linkedPriorReturnedByProd?.get(pidKey) || 0;
          if (soldQty <= 0) {
            throw new AppError(
              `المنتج "${prod.name}" غير موجود في الفاتورة الأصلية`,
              400,
              'ITEM_NOT_IN_ORIGINAL_SALE'
            );
          }
          if (prevRetQty + qty > soldQty + EPS) {
            throw new AppError(
              `الكمية المرتجعة للمنتج "${prod.name}" تتجاوز الكمية المتبقية في الفاتورة الأصلية`,
              400,
              'RETURN_QTY_EXCEEDS_ORIGINAL'
            );
          }
          linkedPriorReturnedByProd.set(pidKey, prevRetQty + qty);
        }

        const isScaleItem =
          item.isScale === true || isFractionalUnitType(prod.unitType) || prod.isScale === 1;
        if (isScaleItem) retScaleByProd.set(String(prod.id), true);
        const prodMeta = safeJsonParse(prod.metadata, {});
        const lineSellCents = resolveReturnLineSellCents(
          item,
          prod,
          prodMeta,
          isScaleItem,
          isPrivileged
        );
        if (linkedOrigMaxPriceCentsByProd) {
          const origCapCents = linkedOrigMaxPriceCentsByProd.get(String(prod.id));
          if (origCapCents > 0 && lineSellCents > origCapCents) {
            throw new AppError(
              `سعر إرجاع "${prod.name}" يتجاوز السعر الفعلي المدفوع في الفاتورة الأصلية`,
              400,
              'RETURN_PRICE_EXCEEDS_ORIGINAL'
            );
          }
        }
        const lineBuyCents = requireCents(prod, 'buyPriceCents', `منتج ${prod.name}`);
        const taxRatePct = resolveLineTaxRatePct(prodMeta, taxPolicy);

        retSubtotalCents = addCents(retSubtotalCents, mulCents(lineSellCents, qty));
        retTotalCogsCents = addCents(retTotalCogsCents, mulCents(lineBuyCents, qty));
        parsedReturnLines.push({
          prod,
          meta: prodMeta,
          qty,
          lineSellCents,
          lineBuyCents,
          isScaleItem,
          taxRatePct,
        });
      }

      const retLineSubtotals = parsedReturnLines.map(l => mulCents(l.lineSellCents, l.qty));
      const shouldApplyRetExclusiveTax =
        taxPolicy.tvaEnabled &&
        taxPolicy.tvaMode === 'exclusive' &&
        (!originalDocId || (linkedOrigTvaEnabled && linkedOrigTvaMode === 'exclusive'));
      const retExclusiveTax = shouldApplyRetExclusiveTax
        ? calculateExclusiveOrderTaxCents(
            parsedReturnLines.map((l, idx) => ({
              taxRatePct: l.taxRatePct,
              discountedLineTotalCents: retLineSubtotals[idx] ?? 0,
            })),
            taxPolicy
          )
        : { addedTaxCents: 0 };
      const retPreSettledCents = shouldApplyRetExclusiveTax
        ? addCents(retSubtotalCents, retExclusiveTax.addedTaxCents)
        : retSubtotalCents;
      returnTotalCents = settleTotalCents(retPreSettledCents).settledTotalCents;

      const retHasScaleLine = parsedReturnLines.some(l => l.isScaleItem);
      if (originalDocId && linkedOrigTotalCents > 0) {
        const remainingInvoiceRefundableCents = Math.max(
          0,
          subCents(linkedOrigTotalCents, linkedPriorRefundedCents)
        );
        if (returnTotalCents > remainingInvoiceRefundableCents + (retHasScaleLine ? 500 : 0)) {
          throw new AppError(
            'قيمة المرتجع في الاستبدال تتجاوز المتبقي القابل للاسترداد في الفاتورة الأصلية',
            400,
            'REFUND_EXCEEDS_ORIGINAL_INVOICE'
          );
        }
        if (returnTotalCents > remainingInvoiceRefundableCents) {
          returnTotalCents = Math.floor(remainingInvoiceRefundableCents / 100) * 100;
        }
      }

      const retAllocatedLines = allocateWholeDinarLineTotals(retLineSubtotals, returnTotalCents);
      const retTaxCents = Math.max(
        0,
        Math.min(
          returnTotalCents,
          finalizeOrderTaxCents({
            realCart: parsedReturnLines.map(l => ({ taxRatePct: l.taxRatePct })),
            discountedLineTotalsCents: retAllocatedLines,
            settledTotalCents: returnTotalCents,
            exclusiveAddedTaxCents: retExclusiveTax.addedTaxCents,
            policy: taxPolicy,
          })
        )
      );
      const retLedgerCogsCents = ceilToDinarCents(retTotalCogsCents);

      if (linkedOrigInvoicedByProd) {
        const reqByProd = new Map();
        parsedReturnLines.forEach((l, idx) => {
          const pid = String(l.prod.id);
          reqByProd.set(pid, addCents(reqByProd.get(pid) || 0, retAllocatedLines[idx] ?? 0));
        });
        for (const [pid, reqCents] of reqByProd.entries()) {
          const origInv = linkedOrigInvoicedByProd.get(pid) || 0;
          const priorProd = linkedPriorInvoicedCentsByProd?.get(pid) || 0;
          const rem = Math.max(0, subCents(origInv, priorProd));
          if (origInv > 0 && reqCents > rem + (retScaleByProd.get(pid) ? 500 : 0)) {
            throw new AppError(
              'قيمة إرجاع الصنف تتجاوز المبلغ المتبقي القابل للاسترداد في الفاتورة الأصلية',
              400,
              'REFUND_EXCEEDS_ORIGINAL_INVOICE'
            );
          }
        }
      }

      // Restore stock for return leg BEFORE checking replacement sale stock
      const returnDetailsItems = [];
      parsedReturnLines.forEach((line, idx) => {
        const { prod, meta, qty, lineBuyCents } = line;
        const lineRefundCents = retAllocatedLines[idx] ?? 0;
        const lineCogsCents = mulCents(lineBuyCents, qty);
        const isComposite = meta.isComposite === true && Array.isArray(meta.components);
        const isVirtualMiscNoStock =
          String(prod.barcode || '').trim() === '999999999' &&
          Number(prod.shopStock || 0) <= 0 &&
          lineBuyCents === 0;

        if (isComposite) {
          decDailySalesStmt.run(qty, prod.id, todayStr);
          meta.components.forEach(comp => {
            const subProd = getProduct.get(comp.productId);
            if (!subProd) {
              throw new AppError(`Composite component ${comp.productId} not found`, 404);
            }
            const compQty = comp.quantity * qty;
            addStockStmt.run(compQty, subProd.id);
            restoreBatchFEFO(db, subProd.id, compQty, [], { location: 'shop' });
            const subBuyCents = subProd.buyPriceCents ?? Math.round((subProd.buyPrice || 0) * 100);
            dbModule.recordStockLedgerEntry(db, {
              productId: subProd.id,
              location: 'shop',
              qtyChange: compQty,
              valuationRateCents: subBuyCents,
              voucherType: 'Sales Return - Composite Component',
              voucherRef: retDocId,
              createdBy: req?.user?.username || 'system',
            });
            touchedProductIds.add(subProd.id);
          });
        } else if (isVirtualMiscNoStock) {
          decDailySalesStmt.run(qty, prod.id, todayStr);
        } else {
          addStockStmt.run(qty, prod.id);
          restoreBatchFEFO(db, prod.id, qty, [], { location: 'shop' });
          decDailySalesStmt.run(qty, prod.id, todayStr);
          dbModule.recordStockLedgerEntry(db, {
            productId: prod.id,
            location: 'shop',
            qtyChange: qty,
            valuationRateCents: lineBuyCents,
            voucherType: 'Sales Return',
            voucherRef: retDocId,
            createdBy: req?.user?.username || 'system',
          });
          touchedProductIds.add(prod.id);
        }

        returnDetailsItems.push({
          productId: prod.id,
          name: prod.name,
          returnQty: qty,
          refundPrice: fromCents(qty > 0 ? Math.round(lineRefundCents / qty) : 0),
          cost: fromCents(lineBuyCents),
          lineRefund: fromCents(lineRefundCents),
          lineCogs: fromCents(lineCogsCents),
          lineRefundCents,
          lineCogsCents,
        });
      });

      // ==========================================
      // STEP B: REPLACEMENT SALE LEG (Deduct Stock & FEFO)
      // ==========================================
      let salSubtotalCents = 0;
      let salTotalCogsCents = 0;
      const parsedSaleLines = [];

      for (const item of saleCart) {
        const prod = resolveProd(item);
        if (!prod) {
          throw new AppError(
            `المنتج البديل (${item.id ?? item.productId ?? item.barcode}) غير موجود`,
            404,
            'PRODUCT_NOT_FOUND'
          );
        }
        const qty = assertValidQty({
          ...item,
          qty: Math.abs(Number(item.qty ?? item.quantity ?? 0)),
          productBarcode: prod.barcode,
          unitType: item.unitType ?? prod.unitType,
          isScaleProd: prod.isScale === 1,
        });
        const isScaleItem =
          item.isScale === true || isFractionalUnitType(prod.unitType) || prod.isScale === 1;
        const prodMeta = safeJsonParse(prod.metadata, {});
        const lineBuyCents = requireCents(prod, 'buyPriceCents', `منتج ${prod.name}`);
        const lineSellCents = resolveSaleLineSellCents(
          item,
          prod,
          prodMeta,
          isScaleItem,
          isPrivileged,
          lineBuyCents
        );
        const taxRatePct = resolveLineTaxRatePct(prodMeta, taxPolicy);

        salSubtotalCents = addCents(salSubtotalCents, mulCents(lineSellCents, qty));
        salTotalCogsCents = addCents(salTotalCogsCents, mulCents(lineBuyCents, qty));
        parsedSaleLines.push({
          prod,
          meta: prodMeta,
          qty,
          lineSellCents,
          lineBuyCents,
          isScaleItem,
          taxRatePct,
        });
      }

      if (resolvedGlobalDiscountCents > salSubtotalCents) {
        throw new AppError('قيمة الخصم تتجاوز مجموع السلع البديلة', 400, 'INVALID_DISCOUNT');
      }
      const salLineSubtotals = parsedSaleLines.map(l => mulCents(l.lineSellCents, l.qty));
      const salLineDiscounts = allocateDiscountCents(salLineSubtotals, resolvedGlobalDiscountCents);
      const salDiscountedTotals = salLineSubtotals.map((s, i) =>
        subCents(s, salLineDiscounts[i] || 0)
      );
      const salNetBeforeTaxCents = subCents(salSubtotalCents, resolvedGlobalDiscountCents);
      const shouldApplySalExclusiveTax = taxPolicy.tvaEnabled && taxPolicy.tvaMode === 'exclusive';
      const salExclusiveTax = shouldApplySalExclusiveTax
        ? calculateExclusiveOrderTaxCents(
            parsedSaleLines.map((l, idx) => ({
              taxRatePct: l.taxRatePct,
              discountedLineTotalCents: salDiscountedTotals[idx] ?? 0,
            })),
            taxPolicy
          )
        : { addedTaxCents: 0 };
      const salPreSettledCents = shouldApplySalExclusiveTax
        ? addCents(salNetBeforeTaxCents, salExclusiveTax.addedTaxCents)
        : salNetBeforeTaxCents;
      saleTotalCents = settleTotalCents(salPreSettledCents).settledTotalCents;

      const salAllocatedLines = allocateWholeDinarLineTotals(salDiscountedTotals, saleTotalCents);
      const salTaxCents = Math.max(
        0,
        Math.min(
          saleTotalCents,
          finalizeOrderTaxCents({
            realCart: parsedSaleLines.map(l => ({ taxRatePct: l.taxRatePct })),
            discountedLineTotalsCents: salAllocatedLines,
            settledTotalCents: saleTotalCents,
            exclusiveAddedTaxCents: salExclusiveTax.addedTaxCents,
            policy: taxPolicy,
          })
        )
      );
      const salLedgerCogsCents = ceilToDinarCents(salTotalCogsCents);

      // Deduct stock & FEFO for replacement sale leg
      const realSaleCart = [];
      parsedSaleLines.forEach((line, idx) => {
        const { prod: initialProd, meta, qty, lineSellCents, lineBuyCents } = line;
        const freshProd = getProduct.get(initialProd.id) || initialProd;
        const isComposite = meta.isComposite === true && Array.isArray(meta.components);
        const isMiscOpenItem = String(freshProd.barcode || '').trim() === '999999999';
        const isVirtualMiscNoStock =
          isMiscOpenItem && Number(freshProd.shopStock || 0) <= 0 && lineBuyCents === 0;
        let fefoBatches = [];

        if (isComposite) {
          incDailySalesStmt.run(freshProd.id, todayStr, qty);
          meta.components.forEach(comp => {
            const subProd = getProduct.get(comp.productId);
            if (!subProd) {
              throw new AppError(`Composite component ${comp.productId} not found`, 404);
            }
            const compQty = comp.quantity * qty;
            const stockEval = evaluateLineStock(subProd, compQty);
            if (stockEval.isOversold) {
              const perm = evaluateNegativeStockPermission(db, {
                product: subProd,
                before: stockEval.before,
                after: stockEval.after,
                requested: compQty,
                policy: negativeStockPolicy,
                productDisplayName: subProd.name,
              });
              if (!perm.allowed) {
                if (perm.code === 'INSUFFICIENT_STOCK') {
                  throw new InsufficientStockError({
                    productId: subProd.id,
                    productName: subProd.name,
                    available: stockEval.before,
                    requested: compQty,
                  });
                }
                throw new AppError(
                  perm.error || 'غير مسموح بالبيع بالسالب لهذا المكون',
                  perm.statusCode || 409,
                  perm.code
                );
              }
              if (negativeStockPolicy.requirePin && !pinCheck.supervisorVerified) {
                throw new AppError(
                  'يتطلب البيع بالسالب رمز المشرف (PIN)',
                  403,
                  'NEGATIVE_STOCK_PIN_REQUIRED'
                );
              }
            }
            subStockStmt.run(compQty, subProd.id);
            deductBatchFEFO(db, subProd.id, compQty, { location: 'shop' });
            const subBuyCents = subProd.buyPriceCents ?? Math.round((subProd.buyPrice || 0) * 100);
            dbModule.recordStockLedgerEntry(db, {
              productId: subProd.id,
              location: 'shop',
              qtyChange: -compQty,
              valuationRateCents: subBuyCents,
              voucherType: 'Sales Invoice - Composite Component',
              voucherRef: salDocId,
              createdBy: req?.user?.username || 'system',
            });
            touchedProductIds.add(subProd.id);
          });
        } else if (isVirtualMiscNoStock) {
          incDailySalesStmt.run(freshProd.id, todayStr, qty);
        } else {
          if (!isMiscOpenItem) {
            const stockEval = evaluateLineStock(freshProd, qty);
            if (stockEval.isOversold) {
              const perm = evaluateNegativeStockPermission(db, {
                product: freshProd,
                before: stockEval.before,
                after: stockEval.after,
                requested: qty,
                policy: negativeStockPolicy,
                productDisplayName: freshProd.name,
              });
              if (!perm.allowed) {
                if (perm.code === 'INSUFFICIENT_STOCK') {
                  throw new InsufficientStockError({
                    productId: freshProd.id,
                    productName: freshProd.name,
                    available: stockEval.before,
                    requested: qty,
                  });
                }
                throw new AppError(
                  perm.error || 'غير مسموح بالبيع بالسالب لهذا المنتج',
                  perm.statusCode || 409,
                  perm.code
                );
              }
              if (negativeStockPolicy.requirePin && !pinCheck.supervisorVerified) {
                throw new AppError(
                  'يتطلب البيع بالسالب رمز المشرف (PIN)',
                  403,
                  'NEGATIVE_STOCK_PIN_REQUIRED'
                );
              }
            }
          }
          subStockStmt.run(qty, freshProd.id);
          const deducted = deductBatchFEFO(db, freshProd.id, qty, { location: 'shop' });
          if (Array.isArray(deducted?.deductedBatches)) {
            fefoBatches = deducted.deductedBatches;
          }
          incDailySalesStmt.run(freshProd.id, todayStr, qty);
          dbModule.recordStockLedgerEntry(db, {
            productId: freshProd.id,
            location: 'shop',
            qtyChange: -qty,
            valuationRateCents: lineBuyCents,
            voucherType: 'Sales Invoice',
            voucherRef: salDocId,
            createdBy: req?.user?.username || 'system',
          });
          touchedProductIds.add(freshProd.id);
        }

        const effectiveLineTotalCents = salAllocatedLines[idx] ?? 0;
        realSaleCart.push({
          id: freshProd.id,
          name: freshProd.name,
          barcode: freshProd.barcode || undefined,
          qty,
          price: fromCents(lineSellCents),
          priceCents: lineSellCents,
          cost: fromCents(lineBuyCents),
          costCents: lineBuyCents,
          effectiveLineTotalCents,
          ...(fefoBatches.length > 0 ? { fefoBatches } : {}),
        });
      });

      // ==========================================
      // STEP C: EXCHANGE CLEARING & NET SETTLEMENT
      // ==========================================
      clearingCents = Math.min(returnTotalCents, saleTotalCents);
      netDiffCents = subCents(saleTotalCents, returnTotalCents);

      const hasExplicitCustomerId =
        customerId !== null && customerId !== undefined && String(customerId).trim() !== '';
      effectiveCustomerId = hasExplicitCustomerId ? customerId : (linkedOrigCustomerId ?? null);
      let customerRow = null;
      let customerCurDebtCents = 0;
      let customerCurCreditCents = 0;
      if (
        effectiveCustomerId !== null &&
        effectiveCustomerId !== undefined &&
        String(effectiveCustomerId).trim() !== ''
      ) {
        customerRow = db.prepare('SELECT * FROM customers WHERE id = ?').get(effectiveCustomerId);
        if (!customerRow) {
          if (hasExplicitCustomerId) {
            throw new AppError(
              'الزبون المحدد غير موجود في قاعدة البيانات',
              404,
              'CUSTOMER_NOT_FOUND'
            );
          }
          effectiveCustomerId = null;
        } else {
          customerCurDebtCents = readMoneyCents(customerRow, 'currentDebtCents', 'currentDebt');
          customerCurCreditCents = readMoneyCents(
            customerRow,
            'creditBalanceCents',
            'creditBalance'
          );
        }
      }

      const retLedgerLines = [];
      const salLedgerLines = [];
      const netRetRevenueCents = subCents(returnTotalCents, retTaxCents);
      const netSalRevenueCents = subCents(saleTotalCents, salTaxCents);

      // Base revenue & tax lines on both legs
      if (netRetRevenueCents > 0) {
        retLedgerLines.push({
          account: 'SalesRevenue',
          debitCents: netRetRevenueCents,
          creditCents: 0,
          description: 'إرجاع مبيعات ضمن استبدال موحّد',
          documentRef: retDocId,
        });
      }
      if (retTaxCents > 0) {
        retLedgerLines.push({
          account: 'TaxPayable',
          debitCents: retTaxCents,
          creditCents: 0,
          description: 'عكس ضريبة القيمة المضافة للاستبدال (TVA)',
          documentRef: retDocId,
        });
      }
      if (netSalRevenueCents > 0) {
        salLedgerLines.push({
          account: 'SalesRevenue',
          debitCents: 0,
          creditCents: netSalRevenueCents,
          description: 'بيع بديل ضمن استبدال موحّد',
          documentRef: salDocId,
        });
      }
      if (salTaxCents > 0) {
        salLedgerLines.push({
          account: 'TaxPayable',
          debitCents: 0,
          creditCents: salTaxCents,
          description: 'ضريبة القيمة المضافة للبيع البديل (TVA)',
          documentRef: salDocId,
        });
      }

      // Clearing bridge lines (zero-sum across the pair)
      if (clearingCents > 0) {
        retLedgerLines.push({
          account: 'ExchangeClearing',
          debitCents: 0,
          creditCents: clearingCents,
          description: `تسوية استبدال موحّد (${exchangeGroupId})`,
          documentRef: retDocId,
        });
        salLedgerLines.push({
          account: 'ExchangeClearing',
          debitCents: clearingCents,
          creditCents: 0,
          description: `تسوية استبدال موحّد (${exchangeGroupId})`,
          documentRef: salDocId,
        });
      }

      let salCashKeptCents = 0;
      let salBankPaidCents = 0;
      let salNewDebtCents = 0;
      let salUsedCreditCents = 0;
      let salMarkupCents = 0;
      let salSurplusToCreditCents = 0;
      let salAmountPaidForReturnSummaryCents = clearingCents;
      let retCashPaidOutCents = 0;
      let retBankPaidOutCents = 0;
      let retCreditAppliedCents = 0;
      let retMetadataRefundMethod = 'exchange';
      let authoritativeCreditMarkupPct = 0;
      try {
        const markupRow = db
          .prepare('SELECT value FROM settings WHERE key = ?')
          .get('creditMarkupPct');
        if (markupRow && markupRow.value !== null && markupRow.value !== undefined) {
          const parsedMarkup = Number(markupRow.value);
          if (Number.isFinite(parsedMarkup) && parsedMarkup > 0) {
            authoritativeCreditMarkupPct = parsedMarkup;
          }
        }
      } catch {
        authoritativeCreditMarkupPct = 0;
      }
      const loyaltyPolicy = getLoyaltyPolicy(db);
      let loyaltyEarnedPoints = 0;

      if (netDiffCents > 0) {
        // Customer owes difference: netPayableCents = netDiffCents
        const netPayableCents = netDiffCents;
        const payMethodNorm = String(rawPaymentMethod || 'cash')
          .trim()
          .toLowerCase();

        if (payMethodNorm === 'credit' && !customerRow) {
          throw new AppError(
            'تسجيل فرق الاستبدال كدين آجل يتطلب اختيار زبون',
            400,
            'CUSTOMER_REQUIRED'
          );
        }

        let cashIn = 0;
        let cardIn = 0;
        let effectivePaidCents = 0;
        let checkoutCalcMethod = 'cash';

        if (payMethodNorm === 'card' || payMethodNorm === 'bank') {
          cardIn = netPayableCents;
          effectivePaidCents = netPayableCents;
          checkoutCalcMethod = 'cash';
        } else if (payMethodNorm === 'credit') {
          cashIn = Math.max(0, resolvedAmountPaidCents ?? 0);
          effectivePaidCents = cashIn;
          checkoutCalcMethod = 'credit';
        } else if (payMethodNorm === 'split') {
          cashIn = Math.max(0, resolvedAmountPaidCents ?? 0);
          cardIn = Math.max(0, resolvedCardPaidCents);
          if (cardIn > netPayableCents) {
            throw new AppError(
              'مبلغ البطاقة يتجاوز فرق الاستبدال المستحق',
              400,
              'CARD_PAYMENT_EXCEEDS_TOTAL'
            );
          }
          effectivePaidCents = addCents(cashIn, cardIn);
          checkoutCalcMethod = 'split';
        } else {
          // cash
          cashIn =
            resolvedAmountPaidCents !== undefined ? resolvedAmountPaidCents : netPayableCents;
          effectivePaidCents = cashIn;
          checkoutCalcMethod = 'cash';
        }

        if (!customerRow && effectivePaidCents < netPayableCents) {
          const err = new AppError(
            payMethodNorm === 'split'
              ? 'المبلغ المستلم أقل من فرق الاستبدال؛ اختر زبوناً لتسجيل المتبقي كدين'
              : 'المبلغ النقدي المستلم أقل من فرق الاستبدال المطلوب',
            400,
            'UNDERPAID_ANONYMOUS'
          );
          err.shortfall = fromCents(subCents(netPayableCents, effectivePaidCents));
          throw err;
        }

        const calcCents = checkoutLogic.calculateCheckout({
          cartTotal: netPayableCents,
          amountPaid: effectivePaidCents,
          hasCustomer: Boolean(customerRow),
          paymentMethod: checkoutCalcMethod,
          creditMarkupPct: authoritativeCreditMarkupPct,
          customerDebt: customerCurDebtCents,
          customerCreditBalance: customerCurCreditCents,
          isReturn: false,
        });

        salMarkupCents = calcCents.markupAmount;
        salUsedCreditCents = calcCents.usedCreditBalance;
        salNewDebtCents = calcCents.newDebtFromSale;
        salBankPaidCents = cardIn;

        if (effectivePaidCents > calcCents.effectiveTotal) {
          const rawOverpay = subCents(effectivePaidCents, calcCents.effectiveTotal);
          if (customerRow && (checkoutCalcMethod === 'credit' || addChangeToCredit)) {
            salSurplusToCreditCents = rawOverpay;
            changeDueCents = 0;
            salCashKeptCents = cashIn;
          } else {
            changeDueCents = rawOverpay;
            salCashKeptCents = Math.max(0, subCents(cashIn, changeDueCents));
          }
        } else {
          changeDueCents = 0;
          salSurplusToCreditCents = 0;
          salCashKeptCents = cashIn;
        }

        if (salMarkupCents > 0) {
          saleTotalCents = addCents(saleTotalCents, salMarkupCents);
          netDiffCents = addCents(netDiffCents, salMarkupCents);
        }

        // Blacklist & credit limit enforcement on new debt
        if (salNewDebtCents > 0 && customerRow) {
          if (customerRow.blacklist) {
            throw new AppError(
              'لا يمكن البيع بالدين لزبون مدرج في القائمة السوداء',
              403,
              'CUSTOMER_BLACKLISTED'
            );
          }
          const creditLimitCents =
            customerRow.creditLimitCents != null
              ? Number(customerRow.creditLimitCents)
              : toCents(customerRow.creditLimit || 0);
          const projectedDebtCents = calcCents.finalDebt;
          if (
            creditLimitCents > 0 &&
            projectedDebtCents > creditLimitCents &&
            !(allowOverCreditLimit && isPrivileged)
          ) {
            const err = new AppError(
              'تجاوز الزبون الحد الائتماني المسموح به في فرق الاستبدال',
              403,
              'CREDIT_LIMIT_EXCEEDED'
            );
            err.creditLimit = fromCents(creditLimitCents);
            err.projectedDebt = fromCents(projectedDebtCents);
            throw err;
          }
        }

        if (salMarkupCents > 0) {
          salLedgerLines.push({
            account: 'SalesRevenue',
            debitCents: 0,
            creditCents: salMarkupCents,
            description: 'هامش بيع آجل على فرق الاستبدال',
            documentRef: salDocId,
          });
        }
        if (salCashKeptCents > 0) {
          salLedgerLines.push({
            account: 'Cash',
            debitCents: salCashKeptCents,
            creditCents: 0,
            description: 'قبض فرق الاستبدال نقداً',
            documentRef: salDocId,
          });
        }
        if (salBankPaidCents > 0) {
          salLedgerLines.push({
            account: 'Bank',
            debitCents: salBankPaidCents,
            creditCents: 0,
            description: 'قبض فرق الاستبدال بالبطاقة/البنك',
            documentRef: salDocId,
          });
        }
        if (salUsedCreditCents > 0) {
          salLedgerLines.push({
            account: 'AccountsReceivable',
            debitCents: salUsedCreditCents,
            creditCents: 0,
            description: 'خصم من رصيد الزبون في الاستبدال',
            documentRef: salDocId,
          });
        }
        if (salNewDebtCents > 0) {
          salLedgerLines.push({
            account: 'AccountsReceivable',
            debitCents: salNewDebtCents,
            creditCents: 0,
            description: 'فرق استبدال مسجّل كدين آجل على الزبون',
            documentRef: salDocId,
          });
        }
        if (salSurplusToCreditCents > 0) {
          salLedgerLines.push({
            account: 'AccountsReceivable',
            debitCents: 0,
            creditCents: salSurplusToCreditCents,
            description: 'تحويل فائض الصرف في الاستبدال لرصيد الزبون',
            documentRef: salDocId,
          });
        }

        salAmountPaidForReturnSummaryCents = addCents(
          clearingCents,
          subCents(salCashKeptCents, salSurplusToCreditCents),
          salBankPaidCents,
          salUsedCreditCents
        );

        if (customerRow) {
          const curLtv = readMoneyCents(customerRow, 'lifetimeValueCents', 'lifetimeValue');
          const nextCredit = Math.max(
            0,
            customerCurCreditCents -
              salUsedCreditCents +
              Math.max(0, salSurplusToCreditCents - customerCurDebtCents)
          );
          const nextDebt =
            Math.max(0, customerCurDebtCents - salSurplusToCreditCents) + salNewDebtCents;
          const nextLtv = addCents(curLtv, calcCents.effectiveTotal);
          db.prepare(
            `UPDATE customers SET currentDebtCents = ?, currentDebt = ?, creditBalanceCents = ?, creditBalance = ?, lifetimeValueCents = ?, lifetimeValue = ? WHERE id = ?`
          ).run(
            nextDebt,
            fromCents(nextDebt),
            nextCredit,
            fromCents(nextCredit),
            nextLtv,
            fromCents(nextLtv),
            effectiveCustomerId
          );

          loyaltyEarnedPoints = calculateEarnedPoints(calcCents.effectiveTotal, loyaltyPolicy);
          if (loyaltyEarnedPoints > 0) {
            recordLoyaltyLedgerEntry(db, {
              customerId: effectiveCustomerId,
              documentId: salDocId,
              pointsDelta: loyaltyEarnedPoints,
              reason: 'sale_earn',
              idempotencyKey: `earn:${salDocId}`,
            });
          }
        }
      } else if (netDiffCents < 0) {
        // Store refunds difference to customer: netRefundDueCents = |netDiffCents|
        const netRefundDueCents = Math.abs(netDiffCents);
        const requestedRefRaw = String(rawRefundMethod || rawPaymentMethod || 'cash')
          .trim()
          .toLowerCase();
        const requestedRefundType =
          requestedRefRaw === 'credit'
            ? 'credit'
            : requestedRefRaw === 'card' ||
                requestedRefRaw === 'bank' ||
                requestedRefRaw === 'baridimob'
              ? 'bank'
              : 'cash';

        let paidCoveredForDiffCents = netRefundDueCents;
        if (originalDocId) {
          const requestedByProdCents = new Map();
          parsedReturnLines.forEach((l, idx) => {
            const pid = String(l.prod.id);
            requestedByProdCents.set(
              pid,
              addCents(requestedByProdCents.get(pid) || 0, retAllocatedLines[idx] ?? 0)
            );
          });
          // Validate that the net cash/bank payout does not exceed the paid portion of the original invoice
          const paidVal = validateLinkedReturnPaidAndCredit({
            requestedRefundType,
            requestedTotalCents: netRefundDueCents,
            requestedByProdCents: new Map(), // invoice-level paid cap for net refund diff
            origDocTotalCents: linkedOrigTotalCents,
            origPaidTotalCents: linkedOrigPaidTotalCents,
            origPaidByProdCents: linkedOrigPaidCentsByProd,
            priorTotalRefundedCents: linkedPriorRefundedCents,
            priorCashBankRefundedCents: linkedPriorCashBankRefundedCents,
            priorCreditRefundedCents: linkedPriorCreditRefundedCents,
            priorCashBankByProdCents: linkedPriorCashBankByProd,
            customerCurDebtCents,
            hasCustomer: Boolean(customerRow),
            hasScaleLine: retHasScaleLine,
            scaleByProd: retScaleByProd,
          });
          paidCoveredForDiffCents = Math.min(netRefundDueCents, paidVal.effectiveInvoicePaidCap);
        }

        if (requestedRefundType !== 'credit' && customerRow && customerCurDebtCents > 0) {
          forcedCreditOverride = true;
          effectiveRefundMethod = 'credit';
        } else {
          effectiveRefundMethod = requestedRefundType;
        }
        retMetadataRefundMethod = effectiveRefundMethod;

        if (effectiveRefundMethod === 'credit' && !customerRow) {
          throw new AppError(
            'إضافة فرق الاستبدال لحساب الزبون يتطلب اختيار زبون',
            400,
            'CUSTOMER_REQUIRED'
          );
        }

        if (effectiveRefundMethod === 'cash') {
          const hardCapCents = toCents(returnPolicy.hardCapCashDzd);
          if (netRefundDueCents > hardCapCents) {
            throw new AppError(
              `فرق الاسترداد النقدي يتجاوز السقف المطلق (${returnPolicy.hardCapCashDzd} دج)`,
              403,
              'QUICK_RETURN_LIMIT_EXCEEDED'
            );
          }
          if (!returnPolicy.isSoftCeilingDisabled && !isPrivileged) {
            const singleLimitCents = toCents(returnPolicy.quickReturnMaxCashDzd);
            const dailyLimitCents = toCents(returnPolicy.quickReturnDailyMaxCashDzd);
            const todayCashReturnedCents = getQuickCashReturnedTodayCents(
              db,
              verifiedActorId,
              algiersDayBounds
            );
            if (netRefundDueCents > singleLimitCents) {
              throw new AppError(
                `فرق الاسترداد النقدي يتجاوز الحد المسموح للكاشير (${returnPolicy.quickReturnMaxCashDzd} دج) ويتطلب رمز المشرف`,
                403,
                'QUICK_RETURN_LIMIT_EXCEEDED'
              );
            }
            if (addCents(todayCashReturnedCents, netRefundDueCents) > dailyLimitCents) {
              throw new AppError(
                `تجاوزت السقف اليومي للمرتجعات النقدية السريعة للكاشير (${returnPolicy.quickReturnDailyMaxCashDzd} دج)`,
                403,
                'QUICK_RETURN_DAILY_LIMIT_EXCEEDED'
              );
            }
          }
          retCashPaidOutCents = netRefundDueCents;
          if (retCashPaidOutCents > 0 && shift) {
            const recon = new ShiftsRepository(db).getShiftReconciliation(shift.id);
            const availableCashCents = Math.max(0, Number(recon?.expectedCashCents || 0));
            if (retCashPaidOutCents > availableCashCents) {
              throw new AppError(
                `الرصيد النقدي المتاح في درج الوردية (${fromCents(availableCashCents)} دج) لا يكفي لرد فرق الاستبدال نقداً (${fromCents(retCashPaidOutCents)} دج) — سجّل تغذية صندوق (F7) أولاً أو اختر الإضافة لرصيد الزبون`,
                409,
                'INSUFFICIENT_CASH_FLOAT',
                undefined,
                {
                  availableCashCents,
                  requestedCents: retCashPaidOutCents,
                  availableCash: fromCents(availableCashCents),
                  requested: fromCents(retCashPaidOutCents),
                }
              );
            }
          }
          retLedgerLines.push({
            account: 'Cash',
            debitCents: 0,
            creditCents: retCashPaidOutCents,
            description: 'رد فرق الاستبدال نقداً للزبون',
            documentRef: retDocId,
          });
        } else if (effectiveRefundMethod === 'bank') {
          retBankPaidOutCents = netRefundDueCents;
          retLedgerLines.push({
            account: 'Bank',
            debitCents: 0,
            creditCents: retBankPaidOutCents,
            description: 'رد فرق الاستبدال بنكياً/بالبطاقة للزبون',
            documentRef: retDocId,
          });
        } else {
          retCreditAppliedCents = netRefundDueCents;
          retLedgerLines.push({
            account: 'AccountsReceivable',
            debitCents: 0,
            creditCents: retCreditAppliedCents,
            description: 'إضافة فرق الاستبدال لرصيد/خصم دين الزبون',
            documentRef: retDocId,
          });
        }

        if (customerRow) {
          const curLtv = readMoneyCents(customerRow, 'lifetimeValueCents', 'lifetimeValue');
          const nextLtv = Math.max(0, subCents(curLtv, netRefundDueCents));
          if (effectiveRefundMethod === 'credit') {
            const debtDed = Math.min(netRefundDueCents, customerCurDebtCents);
            const rawExcess = subCents(netRefundDueCents, debtDed);
            const excess = originalDocId
              ? Math.min(Math.max(0, paidCoveredForDiffCents), Math.max(0, rawExcess))
              : rawExcess;
            const nextDebt = subCents(customerCurDebtCents, debtDed);
            const nextCred = addCents(customerCurCreditCents, excess);
            db.prepare(
              `UPDATE customers SET currentDebtCents = ?, currentDebt = ?, creditBalanceCents = ?, creditBalance = ?, lifetimeValueCents = ?, lifetimeValue = ? WHERE id = ?`
            ).run(
              nextDebt,
              fromCents(nextDebt),
              nextCred,
              fromCents(nextCred),
              nextLtv,
              fromCents(nextLtv),
              effectiveCustomerId
            );
          } else {
            db.prepare(
              'UPDATE customers SET lifetimeValueCents = ?, lifetimeValue = ? WHERE id = ?'
            ).run(nextLtv, fromCents(nextLtv), effectiveCustomerId);
          }

          reverseLoyaltyOnReturn(db, {
            customerId: effectiveCustomerId,
            returnDocId: retDocId,
            originalDocId: originalDocId || null,
            refundAmountCents: netRefundDueCents,
            origTotalCents: linkedOrigTotalCents > 0 ? linkedOrigTotalCents : netRefundDueCents,
          });
        }
      }

      // COGS & Inventory ledger lines on both legs
      if (retLedgerCogsCents > 0) {
        retLedgerLines.push(
          {
            account: 'Inventory',
            debitCents: retLedgerCogsCents,
            creditCents: 0,
            description: 'تكلفة بضاعة مرتجعة ضمن استبدال موحّد',
            documentRef: retDocId,
          },
          {
            account: 'COGS',
            debitCents: 0,
            creditCents: retLedgerCogsCents,
            description: 'عكس تكلفة البضاعة المرتجعة ضمن استبدال موحّد',
            documentRef: retDocId,
          }
        );
      }
      if (salLedgerCogsCents > 0) {
        salLedgerLines.push(
          {
            account: 'COGS',
            debitCents: salLedgerCogsCents,
            creditCents: 0,
            description: 'تكلفة البضاعة البديلة ضمن استبدال موحّد',
            documentRef: salDocId,
          },
          {
            account: 'Inventory',
            debitCents: 0,
            creditCents: salLedgerCogsCents,
            description: 'خصم مخزون البضاعة البديلة ضمن استبدال موحّد',
            documentRef: salDocId,
          }
        );
      }

      // Post balanced entries via ledger.service (guaranteed whole-dinar CHECK safe + exact cents balance!)
      if (retLedgerLines.length > 0) {
        postLedgerEntry(db, retLedgerLines, nowStr);
      }
      if (salLedgerLines.length > 0) {
        postLedgerEntry(db, salLedgerLines, nowStr);
      }

      // Insert both documents & document_items atomically
      const retDetailsObj = {
        source: 'POS Unified Exchange',
        exchangeGroupId,
        pairedDocId: salDocId,
        ...(originalDocId ? { originalDocId } : {}),
        reason: reason || 'استبدال موحّد من نقطة البيع',
        items: returnDetailsItems,
        subtotalCents: retSubtotalCents,
        subtotal: fromCents(retSubtotalCents),
        clearingCents,
        netDiffCents,
        tvaEnabled: taxPolicy.tvaEnabled,
        ...(taxPolicy.tvaEnabled
          ? {
              tvaMode: taxPolicy.tvaMode,
              taxPercent: taxPolicy.taxPercent,
              taxAmountCents: retTaxCents,
              taxAmount: fromCents(retTaxCents),
            }
          : {}),
      };
      const retMetaObj = {
        exchangeGroupId,
        pairedDocId: salDocId,
        isExchange: true,
        refundMethod: retMetadataRefundMethod,
        ...(forcedCreditOverride ? { forcedCreditOverride: true } : {}),
        ...(effectiveCustomerId ? { customerId: Number(effectiveCustomerId) } : {}),
        ...(retCashPaidOutCents > 0 && shift ? { shiftId: shift.id } : {}),
      };

      const salDetailsObj = {
        source: 'POS Unified Exchange',
        exchangeGroupId,
        pairedDocId: retDocId,
        cart: realSaleCart,
        subtotalCents: salSubtotalCents,
        discountCents: resolvedGlobalDiscountCents,
        effectiveTotalCents: saleTotalCents,
        exchangeCreditAppliedCents: clearingCents,
        amountPaidCents: salAmountPaidForReturnSummaryCents,
        cardPaidCents: salBankPaidCents,
        usedCreditBalanceCents: salUsedCreditCents,
        markupAmountCents: salMarkupCents,
        markupPct: authoritativeCreditMarkupPct,
        loyaltyEarnedPoints,
        newDebtCents: salNewDebtCents,
        netDiffCents,
        paymentMethod: netDiffCents > 0 ? String(rawPaymentMethod || 'cash') : 'exchange',
        tvaEnabled: taxPolicy.tvaEnabled,
        ...(taxPolicy.tvaEnabled
          ? {
              tvaMode: taxPolicy.tvaMode,
              taxPercent: taxPolicy.taxPercent,
              taxAmountCents: salTaxCents,
              taxAmount: fromCents(salTaxCents),
            }
          : {}),
      };
      const salMetaObj = {
        exchangeGroupId,
        pairedDocId: retDocId,
        isExchange: true,
        ...(effectiveCustomerId ? { customerId: Number(effectiveCustomerId) } : {}),
        ...(shift && (salCashKeptCents > 0 || netDiffCents >= 0) ? { shiftId: shift.id } : {}),
      };

      const stampApproverId = hasColumn(db, 'documents', 'approver_id');
      const approverIdToStamp = pinCheck.supervisor?.id ?? verifiedActorId;

      db.prepare(
        `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata, idempotencyKey, cashier_user_id${
          stampApproverId ? ', approver_id' : ''
        }) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?${stampApproverId ? ', ?' : ''})`
      ).run(
        retDocId,
        'return',
        nowStr,
        fromCents(returnTotalCents),
        returnTotalCents,
        'posted',
        JSON.stringify(retDetailsObj),
        JSON.stringify(retMetaObj),
        retIdemKey,
        verifiedActorId,
        ...(stampApproverId ? [approverIdToStamp] : [])
      );

      db.prepare(
        `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata, idempotencyKey, cashier_user_id${
          stampApproverId ? ', approver_id' : ''
        }) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?${stampApproverId ? ', ?' : ''})`
      ).run(
        salDocId,
        'sale',
        nowStr,
        fromCents(saleTotalCents),
        saleTotalCents,
        'posted',
        JSON.stringify(salDetailsObj),
        JSON.stringify(salMetaObj),
        cleanIdemKey,
        verifiedActorId,
        ...(stampApproverId ? [approverIdToStamp] : [])
      );

      const insertDocItem = db.prepare(
        `INSERT INTO document_items (id, document_id, product_id, quantity, unit_price_cents, total_cents, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      const itemCreatedAt = new Date().toISOString();
      returnDetailsItems.forEach((d, idx) => {
        insertDocItem.run(
          `ITEM-${retDocId}-${idx + 1}`,
          retDocId,
          d.productId,
          -d.returnQty,
          d.returnQty > 0 ? Math.round(d.lineRefundCents / d.returnQty) : 0,
          -d.lineRefundCents,
          itemCreatedAt
        );
      });
      realSaleCart.forEach((l, idx) => {
        insertDocItem.run(
          `ITEM-${salDocId}-${idx + 1}`,
          salDocId,
          l.id,
          l.qty,
          l.priceCents,
          l.effectiveLineTotalCents,
          itemCreatedAt
        );
      });

      returnDocument = {
        id: retDocId,
        type: 'return',
        date: nowStr,
        amount: fromCents(returnTotalCents),
        amountCents: returnTotalCents,
        status: 'posted',
        details: retDetailsObj,
        metadata: retMetaObj,
      };
      saleDocument = {
        id: salDocId,
        type: 'sale',
        date: nowStr,
        amount: fromCents(saleTotalCents),
        amountCents: saleTotalCents,
        status: 'posted',
        details: salDetailsObj,
        metadata: salMetaObj,
      };

      logAudit(
        req?.user?.username || 'system',
        'POS_EXCHANGE',
        'document',
        salDocId,
        {
          exchangeGroupId,
          returnDocId: retDocId,
          saleDocId: salDocId,
          returnTotalCents,
          saleTotalCents,
          clearingCents,
          netDiffCents,
          originalDocId: originalDocId || null,
          approverId: exchangeApproval?.approverId ?? approverIdToStamp ?? null,
        },
        req?.ip || null
      );

      appendFromActor(db, {
        actor: req?.user?.username || req?.user?.fullName || 'system',
        action: 'POS_EXCHANGE_COMPLETED',
        entityType: 'document',
        entityId: salDocId,
        ip: req?.ip || null,
        details: {
          exchangeGroupId,
          returnDocId: retDocId,
          saleDocId: salDocId,
          returnTotalCents,
          saleTotalCents,
          clearingCents,
          netDiffCents,
          originalDocId: originalDocId || null,
          refundMethod: effectiveRefundMethod,
        },
      });
    })();
  } catch (error) {
    if (String(error?.code || '').startsWith('SQLITE_CONSTRAINT')) {
      const dupAfterRace = respondDuplicateExchange();
      if (dupAfterRace) return dupAfterRace;
    }
    throw error;
  }

  // Emit realtime deltas post-commit
  const updatedProducts = Array.from(touchedProductIds)
    .map(pid => db.prepare('SELECT * FROM products WHERE id = ?').get(pid))
    .filter(Boolean);
  if (updatedProducts.length > 0 && io) {
    io.emit('products_delta', updatedProducts);
  }
  let updatedCustomerForResponse = null;
  if (effectiveCustomerId) {
    const freshCust = db.prepare('SELECT * FROM customers WHERE id = ?').get(effectiveCustomerId);
    if (freshCust) {
      updatedCustomerForResponse = freshCust;
      if (io) emitCustomersDelta(io, [freshCust]);
    }
  }
  if (io && returnDocument && saleDocument) {
    emitDocumentsDelta(io, [returnDocument, saleDocument]);
    emitLedgerDelta(io, db, returnDocument.id);
    emitLedgerDelta(io, db, saleDocument.id);
  }
  if (typeof broadcastLiveTicker === 'function') {
    broadcastLiveTicker();
  }

  return {
    success: true,
    exchangeGroupId,
    returnDocument,
    saleDocument,
    products: updatedProducts,
    ...(updatedCustomerForResponse ? { customer: updatedCustomerForResponse } : {}),
    returnTotalCents,
    saleTotalCents,
    clearingCents,
    netDiffCents,
    changeDueCents,
    forcedCreditOverride,
    refundMethod: effectiveRefundMethod,
  };
}

module.exports = {
  executePosExchange,
};
