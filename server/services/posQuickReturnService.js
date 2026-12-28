const crypto = require('crypto');
const EPS = 1e-6;
const AppError = require('../errors/AppError');
const {
  ceilToDinarCents,
  settleTotalCents,
  allocateWholeDinarLineTotals,
} = require('../settlementRounding');
const { allocateDiscountCents } = require('../discountAllocation');
const { assertValidQty, isFractionalUnitType } = require('../checkoutGuards');
const { restoreBatchFEFO } = require('./fefoService');
const {
  formatAlgiersStampFromDate,
  formatAlgiersDateKey,
  getAlgiersDayBounds,
  parseSaleTimestampUtc,
} = require('../utils/time');
const dbModule = require('../db');
const { isStockLedgerError } = require('../errors/stockLedgerErrors');
const { sendInternalError } = require('../utils/sendInternalError');
const { logAudit } = require('./auditService');
const { appendFromActor } = require('./auditLog.service');
const { assertDistinctApprover } = require('./approvalPolicy.service');
const { hasColumn } = require('./inventoryAdjustmentLedger');
const {
  toCents,
  fromCents,
  addCents,
  subCents,
  mulCents,
  requireCents,
  readMoneyCents,
} = require('../money');
const { emitDocumentsDelta, emitLedgerDelta, emitCustomersDelta } = require('./realtimeDelta');
const { ShiftsRepository } = require('../repositories/shifts.repository');
const { preloadCartProducts } = require('./posService');
const { reverseLoyaltyOnReturn } = require('./loyaltyAndPromoService');
const {
  getTaxPolicy,
  resolveLineTaxRatePct,
  calculateExclusiveOrderTaxCents,
  finalizeOrderTaxCents,
} = require('./taxService');
const {
  safeJsonParse,
  parseDocJsonFields,
  enforceVoidPinPolicy,
} = require('../routes/posRouteHelpers');
const {
  getReturnPolicySettings,
  getQuickCashReturnedTodayCents,
  computeOriginalSalePaidSummary,
  getPriorReturnTotalsByType,
  computeRemainingRefundableCents,
  validateLinkedReturnPaidAndCredit,
  getRemainingRefundableForDocId,
} = require('./posReturnsPolicyService');

async function executeQuickReturn({ db, io, broadcastLiveTicker, req, res }) {
  const {
    cart,
    customerId,
    refundMethod: rawRefundMethod,
    paymentMethod,
    reason,
    originalDocId,
    idempotencyKey,
    clientDocId,
    globalDiscount,
    globalDiscountCents,
  } = req.body || {};

  if (!idempotencyKey) {
    return res.status(400).json({ error: 'idempotencyKey required' });
  }
  if (!Array.isArray(cart) || cart.length === 0) {
    return res.status(400).json({ error: 'cart items array required' });
  }

  const pinCheck = await enforceVoidPinPolicy(db, req.body);
  if (!pinCheck.ok) {
    return res.status(pinCheck.status).json({
      success: false,
      code: pinCheck.code,
      error: pinCheck.error,
    });
  }
  const actorRole = typeof req.user?.role === 'string' ? req.user.role : req.user?.role?.name || '';
  const isPrivilegedReturn =
    actorRole === 'admin' ||
    actorRole === 'manager' ||
    actorRole === 'owner' ||
    pinCheck.supervisorVerified === true;

  const seen = db.prepare('SELECT id FROM documents WHERE idempotencyKey = ?').get(idempotencyKey);
  if (seen) {
    const dupDoc = parseDocJsonFields(
      db.prepare('SELECT * FROM documents WHERE id = ?').get(seen.id)
    );
    const dupIdMap =
      clientDocId && typeof clientDocId === 'string' && clientDocId !== dupDoc?.id
        ? { [clientDocId]: dupDoc.id }
        : undefined;
    const dupOrigId = dupDoc?.details?.originalDocId || originalDocId;
    const remRefundable = getRemainingRefundableForDocId(db, dupOrigId);
    return res.json({
      success: true,
      duplicate: true,
      document: dupDoc,
      ...(dupIdMap ? { idMap: dupIdMap } : {}),
      ...(remRefundable !== undefined ? { remainingRefundableCents: remRefundable } : {}),
    });
  }

  try {
    let resultDoc;
    let updatedProducts = [];
    let responseRemainingRefundableCents;
    let roundingAdjustmentCents = 0;
    let requestedRefundCentsBeforeAdjustment = 0;

    db.transaction(() => {
      const docId = 'DOC-RET-' + crypto.randomUUID();
      const nowDate = new Date();
      const nowStr = formatAlgiersStampFromDate(nowDate, true);
      const todayStr = formatAlgiersDateKey(nowDate);
      const algiersDayBounds = getAlgiersDayBounds(nowDate);
      const taxPolicy = getTaxPolicy(db);
      const {
        returnWindowHours,
        quickReturnMaxCashDzd,
        quickReturnDailyMaxCashDzd,
        hardCapCashDzd,
        isSoftCeilingDisabled,
      } = getReturnPolicySettings(db);

      const candidateActorId = req?.user?.id ?? req?.user?.uid ?? null;
      const actorUserRow =
        candidateActorId !== null && candidateActorId !== undefined
          ? db
              .prepare('SELECT id, full_name, username FROM users WHERE id = ?')
              .get(candidateActorId)
          : null;
      const verifiedActorId = actorUserRow ? actorUserRow.id : null;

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
      let quickApproval = null;
      if (originalDocId) {
        const origDoc = db
          .prepare('SELECT * FROM documents WHERE id = ? AND type = ?')
          .get(originalDocId, 'sale');
        if (!origDoc) {
          throw new AppError('فاتورة البيع الأصلية غير موجودة', 404, 'ORIGINAL_INVOICE_NOT_FOUND');
        }
        if (origDoc.status === 'cancelled') {
          throw new AppError('لا يمكن الإرجاع من فاتورة بيع ملغاة', 400, 'INVOICE_CANCELLED');
        }

        const origMeta = safeJsonParse(origDoc.metadata, {});

        // P1-6: a cashier may not refund a sale they created (manager/admin exempt).
        quickApproval = assertDistinctApprover({
          actor: req.user,
          creatorId: origDoc.cashier_user_id ?? origMeta?.userId ?? null,
          action: 'cash refund',
        });
        const rawDate = origDoc.date || origDoc.createdAt;
        const saleDate = parseSaleTimestampUtc(rawDate);
        const windowMs = returnWindowHours * 60 * 60 * 1000;
        if (isNaN(saleDate) || saleDate <= 0 || Date.now() - saleDate > windowMs) {
          throw new AppError(
            `انتهت مدة سماح الإرجاع (${returnWindowHours} ساعة)`,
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
      const updateStock = db.prepare('UPDATE products SET shopStock = shopStock + ? WHERE id = ?');
      const updateDailySalesReturn = db.prepare(
        'UPDATE product_daily_sales SET qty = MAX(0, qty - ?) WHERE productId = ? AND date = ?'
      );

      let subtotalCents = 0;
      let totalCogsCents = 0;
      const parsedLines = [];
      const returnProductCache = preloadCartProducts(db, cart);

      for (const item of cart) {
        let prod = returnProductCache.getProductForItem(item);
        if (!prod) prod = getProduct.get(item.id);
        if (!prod && item.barcode) {
          prod = db.prepare('SELECT * FROM products WHERE barcode = ? LIMIT 1').get(item.barcode);
        }
        if (!prod) throw new AppError(`Product ${item.id} not found`, 404, 'PRODUCT_NOT_FOUND');

        const qty = assertValidQty({
          ...item,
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
        const prodMeta = safeJsonParse(prod.metadata, {});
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
        const catalogSellCents = requireCents(prod, 'sellPriceCents', `منتج ${prod.name}`);
        const maxCatalogCents = Math.max(
          catalogSellCents,
          Number(prod.creditPriceCents || 0),
          Number(prod.wholesalePriceCents || 0),
          Number(prod.semiWholesalePriceCents || 0),
          ...packTierPricesCents
        );
        let lineSellCents = catalogSellCents;
        let matchedPackPriceApplied = false;
        if (
          item.packBarcode &&
          Array.isArray(prodMeta.packTiers) &&
          prodMeta.packTiers.length > 0
        ) {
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
          lineSellCents =
            item.priceCents !== undefined ? Number(item.priceCents) : toCents(item.price);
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
        if (!isScaleItem && !isPrivilegedReturn && lineSellCents > maxCatalogCents) {
          throw new AppError(
            'سعر المرتجع يتجاوز السعر المسجل ويتطلب موافقة المشرف',
            403,
            'RETURN_PRICE_EXCEEDS_CATALOG'
          );
        }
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

        subtotalCents = addCents(subtotalCents, mulCents(lineSellCents, qty));
        totalCogsCents = addCents(totalCogsCents, mulCents(lineBuyCents, qty));
        parsedLines.push({
          prod,
          meta: prodMeta,
          qty,
          lineSellCents,
          lineBuyCents,
          isScaleItem,
          taxRatePct,
        });
      }

      const discountCents =
        globalDiscountCents !== undefined
          ? Number(globalDiscountCents)
          : toCents(globalDiscount || 0);
      if (
        !Number.isSafeInteger(discountCents) ||
        discountCents < 0 ||
        discountCents > subtotalCents
      ) {
        throw new AppError('Invalid return discount amount', 400, 'INVALID_DISCOUNT');
      }
      const hasScaleLine = parsedLines.some(l => l.isScaleItem);
      if (!hasScaleLine && discountCents % 100 !== 0) {
        throw new AppError(
          'قيمة الخصم يجب أن تكون بالدينار الصحيح',
          400,
          'NON_WHOLE_DINAR_NOT_ALLOWED'
        );
      }

      const netBeforeRoundCents = subCents(subtotalCents, discountCents);
      const lineSubtotals = parsedLines.map(l => mulCents(l.lineSellCents, l.qty));
      const lineDiscounts = allocateDiscountCents(lineSubtotals, discountCents);
      const discountedTotals = lineSubtotals.map((s, i) => subCents(s, lineDiscounts[i]));
      const shouldApplyExclusiveTax =
        taxPolicy.tvaEnabled &&
        taxPolicy.tvaMode === 'exclusive' &&
        (!originalDocId || (linkedOrigTvaEnabled && linkedOrigTvaMode === 'exclusive'));
      const exclusiveTaxResult = shouldApplyExclusiveTax
        ? calculateExclusiveOrderTaxCents(
            parsedLines.map((l, idx) => ({
              taxRatePct: l.taxRatePct,
              discountedLineTotalCents: discountedTotals[idx] ?? 0,
            })),
            taxPolicy
          )
        : { addedTaxCents: 0 };
      const preSettlementRefundCents = shouldApplyExclusiveTax
        ? addCents(netBeforeRoundCents, exclusiveTaxResult.addedTaxCents)
        : netBeforeRoundCents;

      const settlement = settleTotalCents(preSettlementRefundCents);
      let refundAmountCents = settlement.settledTotalCents;

      const scaleByProd = new Map();
      const requestedByProdDiscountedCents = new Map();
      parsedLines.forEach((l, idx) => {
        const pid = String(l.prod.id);
        requestedByProdDiscountedCents.set(
          pid,
          addCents(requestedByProdDiscountedCents.get(pid) || 0, discountedTotals[idx] ?? 0)
        );
        if (l.isScaleItem) scaleByProd.set(pid, true);
      });

      // 8a: Invoiced cap checks FIRST (compat, unchanged)
      if (linkedOrigInvoicedByProd) {
        for (const [pid, reqCents] of requestedByProdDiscountedCents.entries()) {
          const origInvProdCents = linkedOrigInvoicedByProd.get(pid) || 0;
          const priorProdCents = linkedPriorInvoicedCentsByProd?.get(pid) || 0;
          const remainingProdCents = Math.max(0, subCents(origInvProdCents, priorProdCents));
          const prodSlack = scaleByProd.get(pid) ? 500 : 0;
          if (origInvProdCents > 0 && reqCents > remainingProdCents + prodSlack) {
            throw new AppError(
              'قيمة إرجاع الصنف تتجاوز المبلغ المتبقي القابل للاسترداد في الفاتورة الأصلية',
              400,
              'REFUND_EXCEEDS_ORIGINAL_INVOICE'
            );
          }
        }
      }

      if (originalDocId && linkedOrigTotalCents > 0) {
        const remainingInvoiceRefundableCents = Math.max(
          0,
          subCents(linkedOrigTotalCents, linkedPriorRefundedCents)
        );
        if (refundAmountCents > remainingInvoiceRefundableCents) {
          if (remainingInvoiceRefundableCents <= 0) {
            throw new AppError(
              'إجمالي المبلغ المسترد يتجاوز قيمة الفاتورة الأصلية',
              400,
              'REFUND_EXCEEDS_ORIGINAL_INVOICE'
            );
          }
          if (hasScaleLine && refundAmountCents - remainingInvoiceRefundableCents <= 500) {
            const clampedWholeCents = Math.floor(remainingInvoiceRefundableCents / 100) * 100;
            if (clampedWholeCents <= 0) {
              throw new AppError(
                'إجمالي المبلغ المسترد يتجاوز قيمة الفاتورة الأصلية',
                400,
                'REFUND_EXCEEDS_ORIGINAL_INVOICE'
              );
            }
            requestedRefundCentsBeforeAdjustment = refundAmountCents;
            roundingAdjustmentCents = subCents(refundAmountCents, clampedWholeCents);
            refundAmountCents = clampedWholeCents;
          } else {
            throw new AppError(
              'إجمالي المبلغ المسترد يتجاوز قيمة الفاتورة الأصلية',
              400,
              'REFUND_EXCEEDS_ORIGINAL_INVOICE'
            );
          }
        }
      }

      const ledgerCogsCents = ceilToDinarCents(totalCogsCents);

      const allocatedRefunds = allocateWholeDinarLineTotals(discountedTotals, refundAmountCents);
      let taxAmountCents = finalizeOrderTaxCents({
        realCart: parsedLines.map(l => ({ taxRatePct: l.taxRatePct })),
        discountedLineTotalsCents: allocatedRefunds,
        settledTotalCents: refundAmountCents,
        exclusiveAddedTaxCents: exclusiveTaxResult.addedTaxCents,
        policy: taxPolicy,
      });

      const requestedMethodRaw = String(rawRefundMethod || paymentMethod || 'cash')
        .trim()
        .toLowerCase();
      const requestedRefundType =
        requestedMethodRaw === 'exchange'
          ? 'exchange'
          : requestedMethodRaw === 'credit'
            ? 'credit'
            : requestedMethodRaw === 'card' ||
                requestedMethodRaw === 'bank' ||
                requestedMethodRaw === 'baridimob'
              ? 'bank'
              : 'cash';

      let forcedCreditOverride = false;
      const hasExplicitCustomerId =
        customerId !== null && customerId !== undefined && String(customerId).trim() !== '';
      let effectiveCustomerId = hasExplicitCustomerId ? customerId : (linkedOrigCustomerId ?? null);
      let customerRow = null;
      let customerCurDebtCents = 0;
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
        }
      }

      let paidCoveredTotalCents = refundAmountCents;
      if (originalDocId) {
        const requestedByProdCents = new Map();
        parsedLines.forEach((l, idx) => {
          const pid = String(l.prod.id);
          requestedByProdCents.set(
            pid,
            addCents(requestedByProdCents.get(pid) || 0, allocatedRefunds[idx] ?? 0)
          );
        });
        const paidValidation = validateLinkedReturnPaidAndCredit({
          requestedRefundType,
          requestedTotalCents: refundAmountCents,
          requestedByProdCents,
          origDocTotalCents: linkedOrigTotalCents,
          origPaidTotalCents: linkedOrigPaidTotalCents,
          origPaidByProdCents: linkedOrigPaidCentsByProd,
          priorTotalRefundedCents: linkedPriorRefundedCents,
          priorCashBankRefundedCents: linkedPriorCashBankRefundedCents,
          priorCreditRefundedCents: linkedPriorCreditRefundedCents,
          priorCashBankByProdCents: linkedPriorCashBankByProd,
          customerCurDebtCents,
          hasCustomer: Boolean(customerRow),
          hasScaleLine,
          scaleByProd,
        });
        paidCoveredTotalCents = paidValidation.paidCoveredTotalCents;

        if (
          hasScaleLine &&
          (requestedRefundType === 'cash' || requestedRefundType === 'bank') &&
          refundAmountCents > paidValidation.effectiveInvoicePaidCap
        ) {
          // No silent clamping: a cash/bank refund above the actually-paid amount is rejected as a whole.
          const suggestedRefundCents =
            Math.floor(paidValidation.effectiveInvoicePaidCap / 100) * 100;
          throw new AppError(
            'المبلغ المطلوب يتجاوز ما دُفع فعلاً على هذه الفاتورة الأصلية',
            409,
            'REFUND_EXCEEDS_PAID',
            undefined,
            {
              paidAmountCents: linkedOrigPaidTotalCents,
              requestedRefundCents: refundAmountCents,
              remainingRefundableCents: paidValidation.effectiveInvoicePaidCap,
              suggestedRefundCents,
            }
          );
        }
      }

      let refundMethod;
      let exchangeValueCents = 0;
      if (requestedRefundType === 'exchange') {
        refundMethod = 'exchange';
        exchangeValueCents = refundAmountCents;
        refundAmountCents = 0;
        taxAmountCents = 0;
      } else if (requestedRefundType !== 'credit' && customerRow && customerCurDebtCents > 0) {
        forcedCreditOverride = true;
        refundMethod = 'credit';
      } else {
        refundMethod =
          requestedRefundType === 'credit'
            ? 'credit'
            : requestedRefundType === 'bank'
              ? 'bank'
              : 'cash';
      }

      let supervisorOverrideMeta = null;
      if (refundMethod === 'cash') {
        const hardCapCents = toCents(hardCapCashDzd);
        if (refundAmountCents > hardCapCents) {
          throw new AppError(
            `قيمة المرتجع النقدي تتجاوز السقف المطلق للمرتجع السريع (${hardCapCashDzd} دج)؛ يرجى استخدام مرتجع الفواتير الرسمي (/api/returns) المخصص للمدير أو المالك فقط`,
            403,
            'QUICK_RETURN_LIMIT_EXCEEDED',
            undefined,
            {
              limit: hardCapCashDzd,
              limitCents: hardCapCents,
              remaining: hardCapCashDzd,
              remainingCents: hardCapCents,
              hardCap: true,
            }
          );
        }

        if (!isSoftCeilingDisabled) {
          const singleLimitCents = toCents(quickReturnMaxCashDzd);
          const dailyLimitCents = toCents(quickReturnDailyMaxCashDzd);
          const todayCashReturnedCents = getQuickCashReturnedTodayCents(
            db,
            verifiedActorId,
            algiersDayBounds
          );
          const remainingDailyCents = Math.max(
            0,
            subCents(dailyLimitCents, todayCashReturnedCents)
          );
          const singleExceeded = refundAmountCents > singleLimitCents;
          const dailyExceeded =
            addCents(todayCashReturnedCents, refundAmountCents) > dailyLimitCents;

          if (singleExceeded || dailyExceeded) {
            if (!isPrivilegedReturn) {
              if (singleExceeded) {
                const remainingSingleCents = Math.min(singleLimitCents, remainingDailyCents);
                throw new AppError(
                  `قيمة المرتجع النقدي تتجاوز الحد المسموح للكاشير (${quickReturnMaxCashDzd} دج) وتتطلب موافقة المشرف`,
                  403,
                  'QUICK_RETURN_LIMIT_EXCEEDED',
                  undefined,
                  {
                    limit: quickReturnMaxCashDzd,
                    limitCents: singleLimitCents,
                    remaining: fromCents(remainingSingleCents),
                    remainingCents: remainingSingleCents,
                  }
                );
              }
              throw new AppError(
                `تجاوزت السقف اليومي للمرتجعات النقدية السريعة للكاشير (${quickReturnDailyMaxCashDzd} دج)؛ المتبقي ${fromCents(remainingDailyCents)} دج فقط`,
                403,
                'QUICK_RETURN_DAILY_LIMIT_EXCEEDED',
                undefined,
                {
                  limit: quickReturnDailyMaxCashDzd,
                  limitCents: dailyLimitCents,
                  remaining: fromCents(remainingDailyCents),
                  remainingCents: remainingDailyCents,
                }
              );
            }

            const liftedCeilings = [];
            if (singleExceeded) liftedCeilings.push('single');
            if (dailyExceeded) liftedCeilings.push('daily');
            const approvedById = pinCheck.supervisor
              ? pinCheck.supervisor.id
              : (verifiedActorId ?? req.user?.id ?? req.user?.uid ?? null);
            const approvedByName = pinCheck.supervisor
              ? pinCheck.supervisor.fullName
              : actorUserRow?.full_name || req.user?.username || actorRole || 'supervisor';
            supervisorOverrideMeta = {
              approvedById,
              approvedByName,
              approvedAt: nowStr,
              overrideAmountCents: refundAmountCents,
              overrideAmount: fromCents(refundAmountCents),
              liftedCeilings,
              supervisorOverride: {
                approvedById,
                approvedByName,
                approvedAt: nowStr,
                amountCents: refundAmountCents,
                amount: fromCents(refundAmountCents),
                liftedCeilings,
                mode: pinCheck.supervisor ? 'pin' : 'role',
              },
            };
          }
        }
      }

      const shiftLookupId = verifiedActorId ?? candidateActorId;
      const shiftRepo = new ShiftsRepository(db);
      const shift = shiftLookupId ? shiftRepo.findOpenShiftForCashier(shiftLookupId) : undefined;

      if (refundMethod === 'cash' && refundAmountCents > 0 && shift) {
        const recon = shiftRepo.getShiftReconciliation(shift.id);
        const availableCashCents = Math.max(0, Number(recon?.expectedCashCents || 0));
        if (refundAmountCents > availableCashCents) {
          throw new AppError(
            `الرصيد النقدي المتاح في درج الوردية (${fromCents(availableCashCents)} دج) لا يكفي للرد النقدي (${fromCents(refundAmountCents)} دج) — سجّل تغذية صندوق (F7) أولاً أو اختر الإرجاع لرصيد الزبون/البنك`,
            409,
            'INSUFFICIENT_CASH_FLOAT',
            undefined,
            {
              availableCashCents,
              requestedCents: refundAmountCents,
              availableCash: fromCents(availableCashCents),
              requested: fromCents(refundAmountCents),
            }
          );
        }
      }

      const returnDetails = [];
      parsedLines.forEach((line, idx) => {
        const { prod, qty, lineBuyCents } = line;
        const rawLineValCents = allocatedRefunds[idx] ?? 0;
        const lineRefundCents = refundMethod === 'exchange' ? 0 : rawLineValCents;
        const lineCogsCents = mulCents(lineBuyCents, qty);

        const meta = safeJsonParse(prod.metadata, {});
        const isComposite = meta.isComposite === true && Array.isArray(meta.components);
        const isVirtualMiscNoStock =
          String(prod.barcode || '').trim() === '999999999' &&
          Number(prod.shopStock || 0) <= 0 &&
          lineBuyCents === 0;

        if (isComposite) {
          updateDailySalesReturn.run(qty, prod.id, todayStr);
          meta.components.forEach(comp => {
            const subProd = getProduct.get(comp.productId);
            if (!subProd) {
              throw new AppError(`Composite component ${comp.productId} not found`, 404);
            }
            const compQty = comp.quantity * qty;
            updateStock.run(compQty, subProd.id);
            restoreBatchFEFO(db, subProd.id, compQty, [], { location: 'shop' });
            const subBuyCents = subProd.buyPriceCents ?? Math.round((subProd.buyPrice || 0) * 100);
            dbModule.recordStockLedgerEntry(db, {
              productId: subProd.id,
              location: 'shop',
              qtyChange: compQty,
              valuationRateCents: subBuyCents,
              voucherType: 'Sales Return - Composite Component',
              voucherRef: docId,
              createdBy: req.user?.username || 'system',
            });
            const updatedSub = getProduct.get(subProd.id);
            if (updatedSub) updatedProducts.push(updatedSub);
          });
        } else if (isVirtualMiscNoStock) {
          updateDailySalesReturn.run(qty, prod.id, todayStr);
        } else {
          updateStock.run(qty, prod.id);
          restoreBatchFEFO(db, prod.id, qty, [], { location: 'shop' });
          updateDailySalesReturn.run(qty, prod.id, todayStr);
          dbModule.recordStockLedgerEntry(db, {
            productId: prod.id,
            location: 'shop',
            qtyChange: qty,
            valuationRateCents: lineBuyCents,
            voucherType: 'Sales Return',
            voucherRef: docId,
            createdBy: req.user?.username || 'system',
          });
          const updatedProd = getProduct.get(prod.id);
          if (updatedProd) updatedProducts.push(updatedProd);
        }

        returnDetails.push({
          productId: prod.id,
          name: prod.name,
          returnQty: qty,
          refundPrice: fromCents(qty > 0 ? Math.round(lineRefundCents / qty) : 0),
          cost: fromCents(lineBuyCents),
          lineRefund: fromCents(lineRefundCents),
          lineCogs: fromCents(lineCogsCents),
          lineRefundCents,
          lineCogsCents,
          ...(refundMethod === 'exchange' ? { exchangeValueCents: rawLineValCents } : {}),
        });
      });

      if (originalDocId) {
        responseRemainingRefundableCents = computeRemainingRefundableCents({
          origDocTotalCents: linkedOrigTotalCents,
          origPaidTotalCents: linkedOrigPaidTotalCents,
          totalRefundedCents: addCents(linkedPriorRefundedCents, refundAmountCents),
          cashBankRefundedCents: addCents(
            linkedPriorCashBankRefundedCents,
            refundMethod !== 'credit' && refundMethod !== 'exchange' ? refundAmountCents : 0
          ),
        });
      }

      const refundAmount = fromCents(refundAmountCents);
      const safeRetTaxCents = Math.max(0, Math.min(refundAmountCents, taxAmountCents));
      const netSalesReturnCents = subCents(refundAmountCents, safeRetTaxCents);
      const cogsAmount = fromCents(ledgerCogsCents);
      const ledUid = crypto.randomUUID();
      const insertLedger = db.prepare(
        'INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      const creditAccount =
        refundMethod === 'credit'
          ? 'AccountsReceivable'
          : requestedRefundType === 'bank' || paymentMethod === 'card'
            ? 'Bank'
            : 'Cash';
      if (refundMethod !== 'exchange' && refundAmountCents > 0) {
        if (netSalesReturnCents > 0) {
          insertLedger.run(
            `LED-${ledUid}-SR`,
            nowStr,
            'SalesRevenue',
            fromCents(netSalesReturnCents),
            0,
            netSalesReturnCents,
            0,
            'إرجاع مبيعات (نقطة البيع)',
            docId
          );
        }
        if (safeRetTaxCents > 0) {
          insertLedger.run(
            `LED-${ledUid}-TAX`,
            nowStr,
            'TaxPayable',
            fromCents(safeRetTaxCents),
            0,
            safeRetTaxCents,
            0,
            'عكس ضريبة القيمة المضافة للمرتجع (TVA)',
            docId
          );
        }
        insertLedger.run(
          `LED-${ledUid}-CR`,
          nowStr,
          creditAccount,
          0,
          refundAmount,
          0,
          refundAmountCents,
          `إرجاع مبيعات (${creditAccount})`,
          docId
        );
      }
      if (ledgerCogsCents > 0) {
        insertLedger.run(
          `LED-${ledUid}-INV`,
          nowStr,
          'Inventory',
          cogsAmount,
          0,
          ledgerCogsCents,
          0,
          'تكلفة إرجاع مبيعات',
          docId
        );
        insertLedger.run(
          `LED-${ledUid}-COGS`,
          nowStr,
          'COGS',
          0,
          cogsAmount,
          0,
          ledgerCogsCents,
          'تكلفة إرجاع مبيعات',
          docId
        );
      }

      const docDetails = {
        source: 'POS Quick Return',
        ...(originalDocId ? { originalDocId } : {}),
        reason: reason || 'مرتجع سريع من نقطة البيع',
        items: returnDetails,
        subtotalCents,
        subtotal: fromCents(subtotalCents),
        discountCents,
        ...(refundMethod === 'exchange' ? { exchangeValueCents } : {}),
        tvaEnabled: taxPolicy.tvaEnabled,
        ...(taxPolicy.tvaEnabled
          ? {
              tvaMode: taxPolicy.tvaMode,
              taxPercent: taxPolicy.taxPercent,
              taxAmountCents: safeRetTaxCents,
              taxAmount: fromCents(safeRetTaxCents),
            }
          : {}),
      };
      const returnMetadata = {
        refundMethod,
        ...(roundingAdjustmentCents > 0
          ? {
              roundingAdjustmentCents,
              roundingAdjustment: fromCents(roundingAdjustmentCents),
              requestedRefundCents: requestedRefundCentsBeforeAdjustment,
            }
          : {}),
        ...(forcedCreditOverride ? { forcedCreditOverride: true } : {}),
        ...(effectiveCustomerId ? { customerId: Number(effectiveCustomerId) } : {}),
        ...(creditAccount === 'Cash' && shift ? { shiftId: shift.id } : {}),
        ...(supervisorOverrideMeta || {}),
      };

      resultDoc = {
        id: docId,
        type: 'return',
        date: nowStr,
        amount: refundAmount,
        amountCents: refundAmountCents,
        status: 'posted',
        details: docDetails,
        metadata: returnMetadata,
        ...(clientDocId && typeof clientDocId === 'string' ? { clientDocId } : {}),
      };

      const stampApproverId = hasColumn(db, 'documents', 'approver_id');
      db.prepare(
        `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata, idempotencyKey, cashier_user_id${
          stampApproverId ? ', approver_id' : ''
        }) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?${stampApproverId ? ', ?' : ''})`
      ).run(
        docId,
        'return',
        nowStr,
        refundAmount,
        refundAmountCents,
        'posted',
        JSON.stringify(docDetails),
        JSON.stringify(returnMetadata),
        idempotencyKey,
        verifiedActorId,
        ...(stampApproverId ? [verifiedActorId] : [])
      );

      const insertDocItem = db.prepare(
        `INSERT INTO document_items (id, document_id, product_id, quantity, unit_price_cents, total_cents, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      const itemCreatedAt = new Date().toISOString();
      returnDetails.forEach((d, idx) => {
        insertDocItem.run(
          `ITEM-${docId}-${idx + 1}`,
          docId,
          d.productId,
          -d.returnQty,
          d.returnQty > 0 ? Math.round(d.lineRefundCents / d.returnQty) : 0,
          -d.lineRefundCents,
          itemCreatedAt
        );
      });

      if (customerRow && refundMethod !== 'exchange') {
        const curLtvCents = readMoneyCents(customerRow, 'lifetimeValueCents', 'lifetimeValue');
        const nextLtvCents = Math.max(0, curLtvCents - refundAmountCents);
        if (refundMethod === 'credit') {
          const curDebt = readMoneyCents(customerRow, 'currentDebtCents', 'currentDebt');
          const curCred = readMoneyCents(customerRow, 'creditBalanceCents', 'creditBalance');
          const debtDed = Math.min(refundAmountCents, curDebt);
          const rawExcess = refundAmountCents - debtDed;
          const excess = originalDocId
            ? Math.min(Math.max(0, paidCoveredTotalCents), Math.max(0, rawExcess))
            : rawExcess;
          const newDebt = curDebt - debtDed;
          const newCred = curCred + excess;
          db.prepare(
            `UPDATE customers SET currentDebtCents = ?, currentDebt = ?, creditBalanceCents = ?, creditBalance = ?, lifetimeValue = ?, lifetimeValueCents = ? WHERE id = ?`
          ).run(
            newDebt,
            fromCents(newDebt),
            newCred,
            fromCents(newCred),
            fromCents(nextLtvCents),
            nextLtvCents,
            effectiveCustomerId
          );
        } else {
          db.prepare(
            'UPDATE customers SET lifetimeValue = ?, lifetimeValueCents = ? WHERE id = ?'
          ).run(fromCents(nextLtvCents), nextLtvCents, effectiveCustomerId);
        }

        reverseLoyaltyOnReturn(db, {
          customerId: effectiveCustomerId,
          returnDocId: docId,
          originalDocId: null,
          refundAmountCents,
          origTotalCents: refundAmountCents,
        });
      }

      if (supervisorOverrideMeta) {
        logAudit(
          supervisorOverrideMeta.approvedByName || (req.user ? req.user.username : 'system'),
          'QUICK_RETURN_SUPERVISOR_OVERRIDE',
          'document',
          docId,
          {
            approvedById: supervisorOverrideMeta.approvedById,
            approvedByName: supervisorOverrideMeta.approvedByName,
            approvedAt: supervisorOverrideMeta.approvedAt,
            amount: supervisorOverrideMeta.overrideAmount,
            amountCents: supervisorOverrideMeta.overrideAmountCents,
            liftedCeilings: supervisorOverrideMeta.liftedCeilings,
            ceilingLifted: supervisorOverrideMeta.liftedCeilings.join('+'),
            cashierId: verifiedActorId,
          },
          req.ip
        );
      }

      logAudit(
        req.user ? req.user.username : 'system',
        'RETURN_QUICK',
        'document',
        docId,
        {
          amount: refundAmount,
          items: returnDetails.map(i => ({ id: i.productId, qty: i.returnQty })),
          // P1-6: who approved this reversal, and who created the sale it reverses.
          approverId: quickApproval ? (quickApproval.approverId ?? null) : null,
          creatorId: quickApproval ? (quickApproval.creatorId ?? null) : null,
          approverPrivileged: Boolean(quickApproval && quickApproval.exempt),
        },
        req.ip
      );

      appendFromActor(db, {
        actor: req.user?.username || req.user?.fullName || 'system',
        action: 'RETURN_QUICK',
        entityType: 'document',
        entityId: docId,
        ip: req.ip,
        details: {
          originalDocId: originalDocId || null,
          refundAmount,
          refundMethod: refundMethod || null,
          items: returnDetails.map(i => ({ id: i.productId, qty: i.returnQty })),
          approverId: quickApproval ? (quickApproval.approverId ?? null) : null,
          creatorId: quickApproval ? (quickApproval.creatorId ?? null) : null,
          approverPrivileged: Boolean(quickApproval && quickApproval.exempt),
        },
      });
    })();

    if (updatedProducts.length > 0) io.emit('products_delta', updatedProducts);
    if (resultDoc?.metadata?.customerId) {
      const custRow = db
        .prepare('SELECT * FROM customers WHERE id = ?')
        .get(resultDoc.metadata.customerId);
      if (custRow) emitCustomersDelta(io, [custRow]);
    }
    if (resultDoc?.id) {
      emitDocumentsDelta(io, [resultDoc]);
      emitLedgerDelta(io, db, resultDoc.id);
    }
    if (typeof broadcastLiveTicker === 'function') broadcastLiveTicker();

    const idMap =
      clientDocId && typeof clientDocId === 'string' && clientDocId !== resultDoc.id
        ? { [clientDocId]: resultDoc.id }
        : undefined;
    return res.json({
      success: true,
      document: resultDoc,
      products: updatedProducts,
      ...(idMap ? { idMap } : {}),
      ...(responseRemainingRefundableCents !== undefined
        ? { remainingRefundableCents: responseRemainingRefundableCents }
        : {}),
      ...(resultDoc?.metadata?.roundingAdjustmentCents > 0
        ? {
            roundingAdjustmentCents: resultDoc.metadata.roundingAdjustmentCents,
            roundingAdjustment: resultDoc.metadata.roundingAdjustment,
            requestedRefundCents: resultDoc.metadata.requestedRefundCents,
          }
        : {}),
    });
  } catch (error) {
    if (error && error.code === 'SELF_APPROVAL_FORBIDDEN') {
      return res.status(403).json({
        success: false,
        code: 'SELF_APPROVAL_FORBIDDEN',
        error: error.message,
      });
    }
    if (isStockLedgerError(error)) {
      return res.status(500).json({
        error: 'فشل تسجيل حركة المخزون للمرتجع السريع.',
        code: 'LEDGER_WRITE_FAILED',
      });
    }
    if (error instanceof AppError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        error: error.message,
        ...(error.details && typeof error.details === 'object' ? error.details : {}),
      });
    }
    if (error && error.code === 'INVALID_QTY') {
      return res.status(400).json({ success: false, code: 'INVALID_QTY', error: error.message });
    }
    if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
      const again = db
        .prepare('SELECT id FROM documents WHERE idempotencyKey = ?')
        .get(idempotencyKey);
      if (again) {
        const dupDoc = parseDocJsonFields(
          db.prepare('SELECT * FROM documents WHERE id = ?').get(again.id)
        );
        const remRefundable = getRemainingRefundableForDocId(
          db,
          dupDoc?.details?.originalDocId || originalDocId
        );
        return res.json({
          success: true,
          duplicate: true,
          document: dupDoc,
          ...(remRefundable !== undefined ? { remainingRefundableCents: remRefundable } : {}),
        });
      }
    }
    return sendInternalError(res, error, 'Quick Return Error', { includeSuccessFalse: true });
  }
}

module.exports = { executeQuickReturn };
