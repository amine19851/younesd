const AppError = require('../errors/AppError');
const { allocateDiscountCents } = require('../discountAllocation');
const { formatAlgiersDateKey, parseSaleTimestampUtc } = require('../utils/time');
const { addCents, subCents, mulCents, readMoneyCents, readJsonMoneyCents } = require('../money');
const { safeJsonParse } = require('../routes/posRouteHelpers');

const QUICK_RETURN_DEFAULT_SINGLE_DZD = 2000;
const QUICK_RETURN_DEFAULT_DAILY_DZD = 6000;
const QUICK_RETURN_HARD_CAP_DZD = 50000;
const QUICK_RETURN_UNLIMITED_SENTINEL = -1;

function getReturnPolicySettings(dbInstance) {
  const rows = dbInstance
    .prepare(
      "SELECT key, value FROM settings WHERE key IN ('returnWindowHours', 'quickReturnMaxCashDzd')"
    )
    .all();
  let returnWindowHours = 24;
  let configuredMaxCashDzd = 0;
  for (const r of rows) {
    if (r.key === 'returnWindowHours') {
      const parsed = Number(r.value);
      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 8760) {
        returnWindowHours = parsed;
      }
    } else if (r.key === 'quickReturnMaxCashDzd') {
      const parsed = Number(r.value);
      if (Number.isInteger(parsed) && (parsed === QUICK_RETURN_UNLIMITED_SENTINEL || parsed >= 0)) {
        configuredMaxCashDzd = parsed;
      }
    }
  }
  const isSoftCeilingDisabled = configuredMaxCashDzd === QUICK_RETURN_UNLIMITED_SENTINEL;
  const quickReturnMaxCashDzd = isSoftCeilingDisabled
    ? QUICK_RETURN_HARD_CAP_DZD
    : configuredMaxCashDzd > 0
      ? configuredMaxCashDzd
      : QUICK_RETURN_DEFAULT_SINGLE_DZD;
  const quickReturnDailyMaxCashDzd = isSoftCeilingDisabled
    ? null
    : configuredMaxCashDzd > 0
      ? Math.max(QUICK_RETURN_DEFAULT_DAILY_DZD, configuredMaxCashDzd)
      : QUICK_RETURN_DEFAULT_DAILY_DZD;

  return {
    returnWindowHours,
    quickReturnMaxCashDzd,
    quickReturnDailyMaxCashDzd,
    hardCapCashDzd: QUICK_RETURN_HARD_CAP_DZD,
    isSoftCeilingDisabled,
  };
}

function getQuickCashReturnedTodayCents(dbInstance, verifiedActorId, dayBounds) {
  const sql =
    verifiedActorId !== null
      ? `SELECT date, amount, amountCents, metadata
         FROM documents
         WHERE type = 'return' AND cashier_user_id = ? AND status = 'posted'
           AND date >= ? AND date <= ?`
      : `SELECT date, amount, amountCents, metadata
         FROM documents
         WHERE type = 'return' AND cashier_user_id IS NULL AND status = 'posted'
           AND date >= ? AND date <= ?`;
  const params =
    verifiedActorId !== null
      ? [verifiedActorId, dayBounds.queryStartStamp, dayBounds.queryEndStamp]
      : [dayBounds.queryStartStamp, dayBounds.queryEndStamp];
  const rows = dbInstance.prepare(sql).all(...params);
  let totalCents = 0;
  for (const row of rows) {
    const tsMs = parseSaleTimestampUtc(row.date);
    if (!Number.isFinite(tsMs) || formatAlgiersDateKey(new Date(tsMs)) !== dayBounds.dayStr) {
      continue;
    }
    const meta = safeJsonParse(row.metadata, {});
    if (meta.refundMethod !== 'cash') continue;
    totalCents = addCents(
      totalCents,
      Math.max(0, readMoneyCents(row, 'amountCents', 'amount') || 0)
    );
  }
  return totalCents;
}

function computeOriginalSalePaidSummary(origDoc, origItems, origParsed, origMeta) {
  const origDocTotalCents = Math.max(0, readMoneyCents(origDoc, 'amountCents', 'amount') || 0);
  const origDiscountCents = readJsonMoneyCents(origParsed, 'discountCents', 'discount');
  const origPromoDiscountCents = readJsonMoneyCents(
    origParsed,
    'promotionDiscountCents',
    'promotionDiscount'
  );
  const combinedOrigDiscountCents =
    origDiscountCents > 0 ? origDiscountCents : origPromoDiscountCents;

  const lineRawTotals = [];
  const lineHasExplicitEffective = [];
  const lineEntries = [];
  for (const origIt of origItems) {
    const pid = String(origIt?.id ?? origIt?.productId ?? '').trim();
    const q = Math.abs(Number(origIt?.qty ?? origIt?.quantity) || 0);
    const lineUnitCents = Math.max(0, readJsonMoneyCents(origIt, 'priceCents', 'price') || 0);
    const rawSub = mulCents(lineUnitCents, q);
    const hasEff =
      origIt?.effectiveLineTotalCents !== undefined && origIt?.effectiveLineTotalCents !== null;
    const effCents = hasEff
      ? Math.max(0, Math.round(Number(origIt.effectiveLineTotalCents)))
      : rawSub;
    const hasExplicitPaid = origIt?.paidCents !== undefined || origIt?.paid !== undefined;
    const explicitPaidCents = hasExplicitPaid
      ? Math.max(0, readJsonMoneyCents(origIt, 'paidCents', 'paid') || 0)
      : null;

    lineRawTotals.push(rawSub);
    lineHasExplicitEffective.push(hasEff);
    lineEntries.push({
      pid,
      q,
      lineUnitCents,
      rawSub,
      effCents,
      hasEff,
      hasExplicitPaid,
      explicitPaidCents,
    });
  }

  // Allocate order-level discount cleanly in integer cents when items lack effectiveLineTotalCents
  const needsDiscountAlloc = lineEntries.some(e => !e.hasEff) && combinedOrigDiscountCents > 0;
  const allocatedDiscounts = needsDiscountAlloc
    ? allocateDiscountCents(
        lineRawTotals,
        Math.min(
          combinedOrigDiscountCents,
          lineRawTotals.reduce((a, b) => addCents(a, b), 0)
        )
      )
    : new Array(lineEntries.length).fill(0);

  let invoicedTotals = lineEntries.map((e, i) =>
    e.hasEff ? e.effCents : subCents(e.rawSub, allocatedDiscounts[i] || 0)
  );
  const sumInvoiced = invoicedTotals.reduce((a, b) => addCents(a, b), 0);
  if (
    origDocTotalCents > 0 &&
    sumInvoiced > origDocTotalCents &&
    !lineEntries.some(e => e.hasEff)
  ) {
    invoicedTotals = allocateDiscountCents(invoicedTotals, origDocTotalCents);
  }

  const hasAmountPaidField =
    origParsed.amountPaidCents !== undefined || origParsed.amountPaid !== undefined;
  const hasUsedCreditField =
    origParsed.usedCreditBalanceCents !== undefined || origParsed.usedCreditBalance !== undefined;
  const hasNewDebtField = origParsed.newDebtCents !== undefined || origParsed.newDebt !== undefined;
  const hasAnyExplicitLinePaid = lineEntries.some(e => e.hasExplicitPaid);
  const isCreditPaymentMethod =
    origParsed.paymentMethod === 'credit' || origMeta.paymentMethod === 'credit';

  let origPaidTotalCents = origDocTotalCents;
  if (hasAmountPaidField || hasUsedCreditField) {
    const tenderedCents = Math.max(
      0,
      readJsonMoneyCents(origParsed, 'amountPaidCents', 'amountPaid') || 0
    );
    const usedCredCents = Math.max(
      0,
      readJsonMoneyCents(origParsed, 'usedCreditBalanceCents', 'usedCreditBalance') || 0
    );
    origPaidTotalCents = Math.min(origDocTotalCents, addCents(tenderedCents, usedCredCents));
  } else if (hasNewDebtField) {
    const newDebtCents = Math.max(
      0,
      readJsonMoneyCents(origParsed, 'newDebtCents', 'newDebt') || 0
    );
    origPaidTotalCents = Math.max(0, subCents(origDocTotalCents, newDebtCents));
  } else if (hasAnyExplicitLinePaid) {
    const sumExplicit = lineEntries.reduce(
      (acc, e, i) =>
        addCents(acc, e.hasExplicitPaid ? Math.min(invoicedTotals[i], e.explicitPaidCents) : 0),
      0
    );
    origPaidTotalCents = Math.min(origDocTotalCents, sumExplicit);
  } else if (isCreditPaymentMethod) {
    origPaidTotalCents = 0;
  }

  // Allocate origPaidTotalCents across items cleanly with integer cents
  let linePaidTotals;
  if (hasAnyExplicitLinePaid) {
    let explicitSum = 0;
    const unspecifiedIndices = [];
    const unspecifiedInvoiced = [];
    linePaidTotals = lineEntries.map((e, i) => {
      if (e.hasExplicitPaid) {
        const capped = Math.min(invoicedTotals[i], e.explicitPaidCents);
        explicitSum = addCents(explicitSum, capped);
        return capped;
      }
      unspecifiedIndices.push(i);
      unspecifiedInvoiced.push(invoicedTotals[i]);
      return 0;
    });
    const remainingToAlloc = Math.max(0, subCents(origPaidTotalCents, explicitSum));
    const unspecSum = unspecifiedInvoiced.reduce((a, b) => addCents(a, b), 0);
    if (unspecifiedIndices.length > 0 && remainingToAlloc > 0 && unspecSum > 0) {
      const allocParts = allocateDiscountCents(
        unspecifiedInvoiced,
        Math.min(remainingToAlloc, unspecSum)
      );
      unspecifiedIndices.forEach((lineIdx, k) => {
        linePaidTotals[lineIdx] = allocParts[k] || 0;
      });
    }
  } else {
    const invoicedSumForAlloc = invoicedTotals.reduce((a, b) => addCents(a, b), 0);
    if (origPaidTotalCents <= 0 || invoicedSumForAlloc <= 0) {
      linePaidTotals = new Array(lineEntries.length).fill(0);
    } else if (origPaidTotalCents >= invoicedSumForAlloc) {
      linePaidTotals = invoicedTotals.slice();
    } else {
      linePaidTotals = allocateDiscountCents(invoicedTotals, origPaidTotalCents);
    }
  }

  const origSoldByProd = new Map();
  const origMaxPriceCentsByProd = new Map();
  const origInvoicedByProdCents = new Map();
  const origPaidByProdCents = new Map();

  lineEntries.forEach((e, idx) => {
    if (!e.pid || e.q <= 0) return;
    const invLine = invoicedTotals[idx] || 0;
    const paidLine = linePaidTotals[idx] || 0;
    origSoldByProd.set(e.pid, (origSoldByProd.get(e.pid) || 0) + e.q);
    origInvoicedByProdCents.set(e.pid, addCents(origInvoicedByProdCents.get(e.pid) || 0, invLine));
    origPaidByProdCents.set(e.pid, addCents(origPaidByProdCents.get(e.pid) || 0, paidLine));

    const effectiveUnitCents = Math.min(e.lineUnitCents, Math.floor(invLine / e.q));
    const prevMax = origMaxPriceCentsByProd.get(e.pid) ?? 0;
    if (effectiveUnitCents > prevMax) {
      origMaxPriceCentsByProd.set(e.pid, effectiveUnitCents);
    }
  });

  return {
    origDocTotalCents,
    origPaidTotalCents,
    origSoldByProd,
    origMaxPriceCentsByProd,
    origInvoicedByProdCents,
    origPaidByProdCents,
  };
}

function getPriorReturnTotalsByType(priorRows) {
  let priorTotalRefundedCents = 0;
  let priorCashBankRefundedCents = 0;
  let priorCreditRefundedCents = 0;
  const priorReturnedByProd = new Map();
  const priorTotalByProdCents = new Map();
  const priorCashBankByProdCents = new Map();

  for (const pr of priorRows) {
    const docCents = Math.max(0, readMoneyCents(pr, 'amountCents', 'amount') || 0);
    const prMeta = safeJsonParse(pr.metadata, {});
    const prMethod = String(prMeta.refundMethod || 'cash')
      .trim()
      .toLowerCase();
    const isCredit = prMethod === 'credit';
    const isExchange = prMethod === 'exchange';

    priorTotalRefundedCents = addCents(priorTotalRefundedCents, docCents);
    if (isCredit) {
      priorCreditRefundedCents = addCents(priorCreditRefundedCents, docCents);
    } else if (!isExchange) {
      priorCashBankRefundedCents = addCents(priorCashBankRefundedCents, docCents);
    }

    const pd = safeJsonParse(pr.details, {});
    const pItems = Array.isArray(pd.items) ? pd.items : [];
    for (const pit of pItems) {
      const pid = String(pit?.productId ?? '').trim();
      if (!pid) continue;
      const pq = Math.abs(Number(pit?.returnQty) || 0);
      if (pq > 0) {
        priorReturnedByProd.set(pid, (priorReturnedByProd.get(pid) || 0) + pq);
      }
      const pRefCents = Math.max(0, readJsonMoneyCents(pit, 'lineRefundCents', 'lineRefund') || 0);
      if (pRefCents > 0) {
        priorTotalByProdCents.set(pid, addCents(priorTotalByProdCents.get(pid) || 0, pRefCents));
        if (!isCredit && !isExchange) {
          priorCashBankByProdCents.set(
            pid,
            addCents(priorCashBankByProdCents.get(pid) || 0, pRefCents)
          );
        }
      }
    }
  }

  return {
    priorTotalRefundedCents,
    priorCashBankRefundedCents,
    priorCreditRefundedCents,
    priorReturnedByProd,
    priorTotalByProdCents,
    priorCashBankByProdCents,
  };
}

function computeRemainingRefundableCents({
  origDocTotalCents,
  origPaidTotalCents,
  totalRefundedCents,
  cashBankRefundedCents,
}) {
  const remainingPaidCents = Math.max(0, subCents(origPaidTotalCents, cashBankRefundedCents));
  const remainingInvoicedCents = Math.max(0, subCents(origDocTotalCents, totalRefundedCents));
  return Math.min(remainingPaidCents, remainingInvoicedCents);
}

function validateLinkedReturnPaidAndCredit({
  requestedRefundType,
  requestedTotalCents,
  requestedByProdCents,
  origDocTotalCents,
  origPaidTotalCents,
  origPaidByProdCents,
  priorTotalRefundedCents,
  priorCashBankRefundedCents,
  priorCreditRefundedCents,
  priorCashBankByProdCents,
  customerCurDebtCents,
  hasCustomer,
  hasScaleLine,
  scaleByProd,
}) {
  const remainingInvoicePaidCents = Math.max(
    0,
    subCents(origPaidTotalCents, priorCashBankRefundedCents)
  );
  const remainingInvoiceTotalCents = Math.max(
    0,
    subCents(origDocTotalCents, priorTotalRefundedCents)
  );
  const effectiveInvoicePaidCap = Math.min(remainingInvoicePaidCents, remainingInvoiceTotalCents);

  // Sum of per-line paid amounts available for returned items
  let paidCoveredTotalCents = 0;
  for (const [pid, reqProdCents] of requestedByProdCents.entries()) {
    const origProdPaidCents = origPaidByProdCents.get(pid) || 0;
    const priorProdCashCents = priorCashBankByProdCents.get(pid) || 0;
    const remainingProdPaidCents = Math.max(0, subCents(origProdPaidCents, priorProdCashCents));
    paidCoveredTotalCents = addCents(
      paidCoveredTotalCents,
      Math.min(reqProdCents, remainingProdPaidCents)
    );
  }
  paidCoveredTotalCents = Math.min(paidCoveredTotalCents, effectiveInvoicePaidCap);

  if (requestedRefundType === 'exchange') {
    return { paidCoveredTotalCents, effectiveInvoicePaidCap };
  }

  if (requestedRefundType === 'cash' || requestedRefundType === 'bank') {
    for (const [pid, reqProdCents] of requestedByProdCents.entries()) {
      const origProdPaidCents = origPaidByProdCents.get(pid) || 0;
      const priorProdCashCents = priorCashBankByProdCents.get(pid) || 0;
      const remainingProdPaidCents = Math.max(0, subCents(origProdPaidCents, priorProdCashCents));
      const prodSlack = scaleByProd?.get(pid) && remainingProdPaidCents > 0 ? 500 : 0;
      if (reqProdCents > remainingProdPaidCents + prodSlack) {
        throw new AppError(
          'لا يمكن رد مبلغ نقدي أو بنكي يتجاوز المبلغ المدفوع فعلياً لهذا الصنف',
          409,
          'REFUND_EXCEEDS_PAID',
          undefined,
          {
            paidAmountCents: origProdPaidCents,
            requestedRefundCents: reqProdCents,
            remainingRefundableCents: remainingProdPaidCents,
            suggestedRefundCents: Math.floor(remainingProdPaidCents / 100) * 100,
          }
        );
      }
    }

    const invoiceSlack = hasScaleLine && effectiveInvoicePaidCap > 0 ? 500 : 0;
    if (requestedTotalCents > effectiveInvoicePaidCap + invoiceSlack) {
      throw new AppError(
        'لا يمكن رد مبلغ نقدي أو بنكي يتجاوز إجمالي المبلغ المدفوع في الفاتورة الأصلية',
        409,
        'REFUND_EXCEEDS_PAID',
        undefined,
        {
          paidAmountCents: origPaidTotalCents,
          requestedRefundCents: requestedTotalCents,
          remainingRefundableCents: effectiveInvoicePaidCap,
          suggestedRefundCents: Math.floor(effectiveInvoicePaidCap / 100) * 100,
        }
      );
    }
    return { paidCoveredTotalCents, effectiveInvoicePaidCap };
  }

  // Credit note rule (Decision Lock #9): unpaid debt must NOT be convertible into store credit
  const origUnpaidCents = Math.max(0, subCents(origDocTotalCents, origPaidTotalCents));
  const remainingUnpaidInvoiceCents = Math.max(
    0,
    subCents(origUnpaidCents, priorCreditRefundedCents)
  );
  const allowedDebtOffsetCents = hasCustomer
    ? Math.min(Math.max(0, customerCurDebtCents || 0), remainingUnpaidInvoiceCents)
    : 0;
  const maxCreditAllowedCents = addCents(paidCoveredTotalCents, allowedDebtOffsetCents);
  if (requestedTotalCents > maxCreditAllowedCents) {
    throw new AppError(
      'قيمة الإشعار الدائن تتجاوز الرصيد المدفوع والدين القائم المستحق؛ لا يمكن تحويل دين غير مسدد إلى رصيد متجر',
      409,
      'REFUND_EXCEEDS_PAID',
      undefined,
      {
        paidAmountCents: paidCoveredTotalCents,
        requestedRefundCents: requestedTotalCents,
        remainingRefundableCents: maxCreditAllowedCents,
      }
    );
  }
  return { paidCoveredTotalCents, effectiveInvoicePaidCap };
}

function getRemainingRefundableForDocId(dbInstance, originalDocId) {
  if (!originalDocId) return undefined;
  const origDoc = dbInstance
    .prepare('SELECT * FROM documents WHERE id = ? AND type = ?')
    .get(originalDocId, 'sale');
  if (!origDoc) return undefined;
  const origMeta = safeJsonParse(origDoc.metadata, {});
  const origParsed = safeJsonParse(origDoc.details, {});
  const origItems = Array.isArray(origParsed) ? origParsed : origParsed.cart || [];
  const { origDocTotalCents, origPaidTotalCents } = computeOriginalSalePaidSummary(
    origDoc,
    origItems,
    origParsed,
    origMeta
  );
  const priorRows = dbInstance
    .prepare(
      "SELECT status, amount, amountCents, details, metadata FROM documents WHERE type = 'return' AND status NOT IN ('cancelled', 'ملغاة') AND json_valid(details) = 1 AND json_extract(details, '$.originalDocId') = ?"
    )
    .all(originalDocId);
  const { priorTotalRefundedCents, priorCashBankRefundedCents } =
    getPriorReturnTotalsByType(priorRows);
  return computeRemainingRefundableCents({
    origDocTotalCents,
    origPaidTotalCents,
    totalRefundedCents: priorTotalRefundedCents,
    cashBankRefundedCents: priorCashBankRefundedCents,
  });
}

module.exports = {
  getReturnPolicySettings,
  getQuickCashReturnedTodayCents,
  computeOriginalSalePaidSummary,
  getPriorReturnTotalsByType,
  computeRemainingRefundableCents,
  validateLinkedReturnPaidAndCredit,
  getRemainingRefundableForDocId,
};
