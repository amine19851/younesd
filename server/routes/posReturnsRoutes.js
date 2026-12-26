const express = require('express');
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
const { restoreBatchFEFO } = require('../services/fefoService');
const {
  resolveSaleCompositeComponents,
  buildExpectedReturnStockByProduct,
} = require('../services/compositeReturnService');
const { getTodayAlgiers } = require('../services/profitService');
const {
  getNowAlgiersStamp,
  formatAlgiersStampFromDate,
  formatAlgiersDateKey,
  getAlgiersDayBounds,
  parseSaleTimestampUtc,
} = require('../utils/time');
const dbModule = require('../db');
const { isStockLedgerError } = require('../errors/stockLedgerErrors');
const { requireRole } = require('../middleware/auth');
const {
  validateReturn,
  validateQuickReturn,
  validatePosExchange,
} = require('../middleware/validate');
const { executePosExchange } = require('../services/posExchangeService');
const { sendInternalError } = require('../utils/sendInternalError');
const { lockDateGuard } = require('../middleware/lockDateGuard');
const { logAudit } = require('../services/auditService');
const { appendFromActor } = require('../services/auditLog.service');
const { assertDistinctApprover } = require('../services/approvalPolicy.service');
const { hasColumn } = require('../services/inventoryAdjustmentLedger');
const {
  toCents,
  fromCents,
  addCents,
  subCents,
  mulCents,
  requireCents,
  readMoneyCents,
  readJsonMoneyCents,
} = require('../money');
const { asyncHandler } = require('../middleware/asyncHandler');
const {
  emitDocumentsDelta,
  emitLedgerDelta,
  emitCustomersDelta,
} = require('../services/realtimeDelta');
const { ShiftsRepository } = require('../repositories/shifts.repository');
const { preloadCartProducts } = require('../services/posService');
const { reverseLoyaltyOnReturn } = require('../services/loyaltyAndPromoService');
const {
  getTaxPolicy,
  resolveLineTaxRatePct,
  calculateExclusiveOrderTaxCents,
  finalizeOrderTaxCents,
  calculateProportionalReturnTaxCents,
} = require('../services/taxService');
const { safeJsonParse, parseDocJsonFields, enforceVoidPinPolicy } = require('./posRouteHelpers');
const { verifySupervisorPin } = require('../services/auth.service');
const { postLedgerEntry } = require('../services/ledger.service');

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

function createPosReturnsRouter({ db, io, broadcastLiveTicker }) {
  const router = express.Router();

  // ==========================================
  // ↩️ إرجاع فاتورة مبيعات (Invoice-linked Return)
  // ==========================================
  router.post(
    '/returns',
    requireRole('admin', 'manager', 'cashier'),
    lockDateGuard,
    validateReturn,
    asyncHandler(async (req, res) => {
      let {
        originalDocId,
        items,
        refundMethod,
        paymentMethod,
        reason,
        idempotencyKey,
        restockDisposition,
      } = req.body;
      if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });
      if (!originalDocId) return res.status(400).json({ error: 'originalDocId required' });
      if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: 'items array required' });
      }

      const actorRole =
        typeof req.user?.role === 'string'
          ? req.user.role.trim().toLowerCase()
          : String(req.user?.role?.name || '')
              .trim()
              .toLowerCase();
      const isActorPrivileged = actorRole === 'admin' || actorRole === 'manager';
      let verifiedSupervisor = null;
      const suppliedPin = req.body?.supervisorPin || req.body?.pin;

      if (!isActorPrivileged) {
        const pinRes = await verifySupervisorPin(db, suppliedPin);
        if (!pinRes.ok) {
          if (pinRes.code === 'VOID_PIN_REQUIRED') {
            return res.status(403).json({
              success: false,
              code: 'VOID_PIN_REQUIRED',
              error: 'يتطلب المرتجع الرسمي من حساب الكاشير إدخال رمز المشرف (PIN)',
            });
          }
          return res.status(401).json({
            success: false,
            code: 'INVALID_SUPERVISOR_PIN',
            error: 'رمز المشرف غير صحيح',
          });
        }
        verifiedSupervisor = { ...pinRes.supervisor, role: 'manager' };
      } else if (typeof suppliedPin === 'string' && suppliedPin.trim()) {
        const pinRes = await verifySupervisorPin(db, suppliedPin);
        if (pinRes.ok) {
          verifiedSupervisor = { ...pinRes.supervisor, role: 'manager' };
        }
      }

      const rawDisp =
        typeof restockDisposition === 'string' ? restockDisposition.trim().toLowerCase() : '';
      const reasonNorm = String(reason || '')
        .trim()
        .toLowerCase();
      const resolvedDisposition =
        rawDisp === 'restock' || rawDisp === 'damaged'
          ? rawDisp
          : reasonNorm === 'damaged' || reasonNorm === 'expired'
            ? 'damaged'
            : 'restock';

      const seen = db
        .prepare('SELECT id FROM documents WHERE idempotencyKey = ?')
        .get(idempotencyKey);
      if (seen) return respondDuplicate(seen.id);

      function respondDuplicate(docId) {
        const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(docId);
        if (doc && typeof doc.details === 'string') {
          try {
            doc.details = JSON.parse(doc.details);
          } catch (error) {
            console.warn('respondDuplicate JSON parse error (details):', error);
          }
        }
        const remRefundable = getRemainingRefundableForDocId(
          db,
          doc?.details?.originalDocId || originalDocId
        );
        return res.json({
          success: true,
          duplicate: true,
          document: doc,
          ...(remRefundable !== undefined ? { remainingRefundableCents: remRefundable } : {}),
        });
      }

      try {
        let resultDoc;
        let updatedProducts = [];
        let responseRemainingRefundableCents = 0;

        db.transaction(() => {
          const origDoc = db
            .prepare('SELECT * FROM documents WHERE id = ? AND type = ?')
            .get(originalDocId, 'sale');
          if (!origDoc) throw new Error('Original sale document not found or invalid');

          if (origDoc.status === 'cancelled') {
            const err = new Error('Cannot return items from a cancelled invoice');
            err.code = 'INVOICE_CANCELLED';
            throw err;
          }

          const origMetadata = safeJsonParse(origDoc.metadata, {});

          // P1-6: whoever created the sale cannot approve its own refund. The guard
          // runs before the first write, so a rejection leaves no partial row.
          const approval = assertDistinctApprover({
            actor: verifiedSupervisor || req.user,
            creatorId: origDoc.cashier_user_id ?? origMetadata?.userId ?? null,
            action: 'cash refund',
          });

          const { returnWindowHours } = getReturnPolicySettings(db);
          const rawDate = origDoc.date || origDoc.createdAt;
          const saleDate = parseSaleTimestampUtc(rawDate);
          const now = Date.now();
          const windowMs = returnWindowHours * 60 * 60 * 1000;
          if (isNaN(saleDate) || saleDate <= 0 || now - saleDate > windowMs) {
            const err = new Error(
              `Return period expired: returns are only allowed within ${returnWindowHours} hours of purchase`
            );
            err.code = 'RETURN_PERIOD_EXPIRED';
            throw err;
          }

          const requestedMethodRaw = String(refundMethod || paymentMethod || 'cash')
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
          let targetCustomer = null;
          let customerCurDebtCents = 0;
          if (origMetadata.customerId && refundMethod !== 'exchange') {
            targetCustomer = db
              .prepare(
                'SELECT currentDebt, currentDebtCents, creditBalance, creditBalanceCents FROM customers WHERE id = ?'
              )
              .get(origMetadata.customerId);
            customerCurDebtCents = targetCustomer
              ? readMoneyCents(targetCustomer, 'currentDebtCents', 'currentDebt')
              : 0;
          }
          const _parsed = safeJsonParse(origDoc.details, {});
          const origItems = Array.isArray(_parsed) ? _parsed : _parsed.cart || [];
          const origPaidSummary = computeOriginalSalePaidSummary(
            origDoc,
            origItems,
            _parsed,
            origMetadata
          );

          let refundAmountCents = 0;
          let cogsAmountCents = 0;

          const returnDetails = [];
          const stockUpdates = [];

          const requestedQtyByProduct = new Map();
          items.forEach(reqItem => {
            const { productId, returnQty } = reqItem;
            if (!productId || typeof returnQty !== 'number' || returnQty <= 0) {
              throw new Error('Invalid return item format');
            }
            const prodKey = String(productId);
            requestedQtyByProduct.set(
              prodKey,
              (requestedQtyByProduct.get(prodKey) || 0) + returnQty
            );
          });

          const priorReturnDocs = db
            .prepare(
              "SELECT id, status, amount, amountCents, details, metadata FROM documents WHERE type = 'return' AND json_valid(details) = 1 AND json_extract(details, '$.originalDocId') = ?"
            )
            .all(originalDocId);
          const priorReturnedByProduct = new Map();
          let priorRefundedAmountCents = 0;
          const activePriorReturns = [];
          let recordedPriorLineCogsCents = 0;
          let hasAmbiguousPriorReturn = false;
          const getRetLedgerAllStmt = db.prepare(
            'SELECT account, debit, credit, debitCents, creditCents FROM ledger WHERE documentRef = ?'
          );
          const getRetStockAllStmt = db.prepare(
            'SELECT product_id, location, qty_change FROM stock_ledger WHERE voucher_ref = ?'
          );
          const getProdForStockCheckStmt = db.prepare('SELECT * FROM products WHERE id = ?');

          for (const r of priorReturnDocs) {
            let d;
            try {
              d = JSON.parse(r.details || '{}');
            } catch (error) {
              if (String(r.details || '').includes(originalDocId)) {
                hasAmbiguousPriorReturn = true;
              }
              console.warn('priorReturns JSON parse error (details):', error);
              continue;
            }
            if (!d || d.originalDocId !== originalDocId) continue;

            if (!Array.isArray(d.items) || d.items.length === 0) {
              hasAmbiguousPriorReturn = true;
              if (r.status !== 'cancelled' && r.status !== 'ملغاة') {
                priorRefundedAmountCents += Math.max(
                  0,
                  readMoneyCents(r, 'amountCents', 'amount') || 0
                );
              }
              continue;
            }

            const docItemQtyByProduct = new Map();
            let docRefundCents = 0;
            let docLineCogsCents = 0;
            let docItemsValid = true;

            d.items.forEach(it => {
              const qtyNum = Number(it?.returnQty);
              if (!it || !it.productId || !Number.isFinite(qtyNum) || qtyNum <= 0) {
                docItemsValid = false;
                return;
              }
              const k = String(it.productId);
              docItemQtyByProduct.set(k, (docItemQtyByProduct.get(k) || 0) + qtyNum);

              if (
                (it.lineCogsCents === undefined && it.lineCogs === undefined) ||
                (it.lineRefundCents === undefined && it.lineRefund === undefined)
              ) {
                docItemsValid = false;
                return;
              }
              const itCogsCents = readJsonMoneyCents(it, 'lineCogsCents', 'lineCogs');
              const itRefundCents = readJsonMoneyCents(it, 'lineRefundCents', 'lineRefund');
              if (
                !Number.isFinite(itCogsCents) ||
                itCogsCents < 0 ||
                !Number.isFinite(itRefundCents) ||
                itRefundCents < 0
              ) {
                docItemsValid = false;
                return;
              }
              docLineCogsCents += itCogsCents;
              docRefundCents += itRefundCents;
            });

            const isCancelledStatus = r.status === 'cancelled' || r.status === 'ملغاة';
            if (isCancelledStatus) {
              const headerRefundCents = readMoneyCents(r, 'amountCents', 'amount');
              let reversalProven =
                docItemsValid &&
                Number.isFinite(headerRefundCents) &&
                headerRefundCents === docRefundCents;
              const rMeta = safeJsonParse(r.metadata, {});
              if (rMeta.refundMethod === 'credit' && origMetadata.customerId) {
                reversalProven = false;
              }
              if (reversalProven) {
                const rLedger = getRetLedgerAllStmt.all(r.id);
                if ((docRefundCents > 0 || docLineCogsCents > 0) && rLedger.length === 0) {
                  reversalProven = false;
                }
                const acctTotals = new Map();
                for (const row of rLedger) {
                  const dCents = readMoneyCents(row, 'debitCents', 'debit');
                  const cCents = readMoneyCents(row, 'creditCents', 'credit');
                  if (
                    !Number.isFinite(dCents) ||
                    !Number.isFinite(cCents) ||
                    dCents < 0 ||
                    cCents < 0
                  ) {
                    reversalProven = false;
                    break;
                  }
                  const cur = acctTotals.get(row.account) || { debitCents: 0, creditCents: 0 };
                  cur.debitCents += dCents;
                  cur.creditCents += cCents;
                  acctTotals.set(row.account, cur);
                }
                for (const [, totals] of acctTotals.entries()) {
                  if (totals.debitCents !== totals.creditCents) {
                    reversalProven = false;
                    break;
                  }
                }
                if (docRefundCents > 0) {
                  const sr = acctTotals.get('SalesRevenue');
                  const tax = acctTotals.get('TaxPayable');
                  const cash = acctTotals.get('Cash');
                  const ar = acctTotals.get('AccountsReceivable');
                  const bank = acctTotals.get('Bank');
                  const exg = acctTotals.get('ExchangeClearing');
                  const settle = cash || ar || bank || exg;
                  const srPlusTaxDebit = (sr?.debitCents || 0) + (tax?.debitCents || 0);
                  if (
                    srPlusTaxDebit !== docRefundCents ||
                    !settle ||
                    settle.creditCents !== docRefundCents
                  ) {
                    reversalProven = false;
                  }
                }
                const cogsT = acctTotals.get('COGS');
                const invT = acctTotals.get('Inventory') || acctTotals.get('scrap_expense');
                if (Boolean(cogsT) !== Boolean(invT)) {
                  reversalProven = false;
                } else if (docLineCogsCents > 0 && (!cogsT || !invT || cogsT.creditCents <= 0)) {
                  reversalProven = false;
                } else if (
                  cogsT &&
                  invT &&
                  (cogsT.creditCents !== invT.debitCents ||
                    cogsT.creditCents > ceilToDinarCents(docLineCogsCents))
                ) {
                  reversalProven = false;
                }

                const rStock = getRetStockAllStmt.all(r.id);
                if (rStock.length === 0) {
                  reversalProven = false;
                } else {
                  const stockByProd = new Map();
                  for (const sRow of rStock) {
                    const q = Number(sRow.qty_change);
                    if (!Number.isFinite(q) || sRow.location !== 'shop') {
                      reversalProven = false;
                      break;
                    }
                    const pk = String(sRow.product_id);
                    const curS = stockByProd.get(pk) || { posQty: 0, netQty: 0 };
                    if (q > 0) curS.posQty += q;
                    curS.netQty += q;
                    stockByProd.set(pk, curS);
                  }
                  const expectedStockByProd = buildExpectedReturnStockByProduct(db, {
                    origDocId: originalDocId,
                    origItems,
                    returnItems: d.items,
                    getProductStmt: getProdForStockCheckStmt,
                  });
                  if (stockByProd.size !== expectedStockByProd.size) {
                    reversalProven = false;
                  }
                  for (const [pk, expectedQty] of expectedStockByProd.entries()) {
                    const st = stockByProd.get(pk);
                    if (
                      !st ||
                      Math.abs(st.posQty - expectedQty) > EPS ||
                      Math.abs(st.netQty) > EPS
                    ) {
                      reversalProven = false;
                      break;
                    }
                  }
                }
              }

              if (!reversalProven) {
                hasAmbiguousPriorReturn = true;
                priorRefundedAmountCents += Math.max(
                  0,
                  readMoneyCents(r, 'amountCents', 'amount') || 0
                );
                for (const [pk, q] of docItemQtyByProduct.entries()) {
                  priorReturnedByProduct.set(pk, (priorReturnedByProduct.get(pk) || 0) + q);
                }
              }
              continue;
            }

            priorRefundedAmountCents += Math.max(
              0,
              readMoneyCents(r, 'amountCents', 'amount') || 0
            );

            for (const [pk, q] of docItemQtyByProduct.entries()) {
              priorReturnedByProduct.set(pk, (priorReturnedByProduct.get(pk) || 0) + q);
            }

            if (r.status !== 'completed' && r.status !== 'posted') {
              hasAmbiguousPriorReturn = true;
              continue;
            }

            const headerRefundCents = readMoneyCents(r, 'amountCents', 'amount');
            if (
              !docItemsValid ||
              !Number.isFinite(headerRefundCents) ||
              headerRefundCents !== docRefundCents
            ) {
              hasAmbiguousPriorReturn = true;
              continue;
            }

            recordedPriorLineCogsCents += docLineCogsCents;
            activePriorReturns.push({
              id: r.id,
              docRefundCents,
              docLineCogsCents,
              docItemQtyByProduct,
              returnItems: d.items,
              restockDisposition: d.restockDisposition === 'damaged' ? 'damaged' : 'restock',
            });
          }

          for (const [prodKey, totalRequestedQty] of requestedQtyByProduct.entries()) {
            const saleLines = origItems.filter(
              d => String(d.id) === prodKey || String(d.productId) === prodKey
            );
            if (saleLines.length === 0)
              throw new Error(`Product ${prodKey} was not in original sale`);

            let origQty = 0;
            saleLines.forEach(line => {
              origQty += line.qty || 1;
            });

            if (totalRequestedQty > origQty + EPS) {
              throw new Error(`Cannot return more than sold for product ${prodKey}`);
            }

            const priorQty = priorReturnedByProduct.get(prodKey) || 0;
            if (priorQty + totalRequestedQty > origQty + EPS) {
              throw new Error(`Cumulative return exceeds sold qty for product ${prodKey}`);
            }
          }

          const saleStatsByProduct = new Map();
          let saleTotalCostCents = 0;
          origItems.forEach(line => {
            if (!line || line.cost === undefined) {
              throw new Error('Original sale line missing cost');
            }
            const prodKey = String(line.id !== undefined ? line.id : line.productId);
            const lQty = line.qty || 1;
            const lCostCents = readJsonMoneyCents(line, 'costCents', 'cost');
            if (!Number.isFinite(lCostCents) || lCostCents < 0) {
              throw new Error('Original sale line missing cost');
            }
            const lineTotalCostCents = mulCents(lCostCents, lQty);
            saleTotalCostCents += lineTotalCostCents;

            const prev = saleStatsByProduct.get(prodKey) || { origQty: 0, totalCostCents: 0 };
            prev.origQty += lQty;
            prev.totalCostCents += lineTotalCostCents;
            saleStatsByProduct.set(prodKey, prev);
          });

          const salePostedCogsCents = ceilToDinarCents(saleTotalCostCents);

          const saleLedgerRows = db
            .prepare(
              'SELECT account, debit, credit, debitCents, creditCents FROM ledger WHERE documentRef = ?'
            )
            .all(originalDocId);
          if (saleLedgerRows.length === 0) {
            const err = new Error('Missing original sale ledger entries');
            err.code = 'AMBIGUOUS_SALE_COGS';
            throw err;
          }
          let totalSaleDebitCents = 0;
          let totalSaleCreditCents = 0;
          let saleRevenueAndTaxCreditCents = 0;
          for (const r of saleLedgerRows) {
            const dCents = readMoneyCents(r, 'debitCents', 'debit');
            const cCents = readMoneyCents(r, 'creditCents', 'credit');
            if (!Number.isFinite(dCents) || !Number.isFinite(cCents) || dCents < 0 || cCents < 0) {
              const err = new Error('Invalid original sale ledger entry');
              err.code = 'AMBIGUOUS_SALE_COGS';
              throw err;
            }
            totalSaleDebitCents += dCents;
            totalSaleCreditCents += cCents;
            if (r.account === 'SalesRevenue' || r.account === 'TaxPayable') {
              saleRevenueAndTaxCreditCents += cCents - dCents;
            }
          }
          const origDocAmountCents = readMoneyCents(origDoc, 'amountCents', 'amount');
          if (
            totalSaleDebitCents !== totalSaleCreditCents ||
            (origDocAmountCents > 0 && saleRevenueAndTaxCreditCents <= 0)
          ) {
            const err = new Error('Unbalanced or incomplete original sale ledger entries');
            err.code = 'AMBIGUOUS_SALE_COGS';
            throw err;
          }

          const saleCogsRows = saleLedgerRows.filter(r => r.account === 'COGS');
          const saleInvRows = saleLedgerRows.filter(r => r.account === 'Inventory');
          if (
            (salePostedCogsCents > 0 && (saleCogsRows.length === 0 || saleInvRows.length === 0)) ||
            saleCogsRows.length > 0 !== saleInvRows.length > 0
          ) {
            const err = new Error('Ambiguous original sale COGS in ledger');
            err.code = 'AMBIGUOUS_SALE_COGS';
            throw err;
          }
          let ledgerSaleCogsCents = 0;
          for (const r of saleCogsRows) {
            const dCents = readMoneyCents(r, 'debitCents', 'debit');
            const cCents = readMoneyCents(r, 'creditCents', 'credit');
            if (
              !Number.isFinite(dCents) ||
              !Number.isFinite(cCents) ||
              dCents < 0 ||
              cCents !== 0
            ) {
              const err = new Error('Invalid original sale COGS ledger entry');
              err.code = 'AMBIGUOUS_SALE_COGS';
              throw err;
            }
            ledgerSaleCogsCents += dCents;
          }
          let ledgerSaleInvCents = 0;
          for (const r of saleInvRows) {
            const dCents = readMoneyCents(r, 'debitCents', 'debit');
            const cCents = readMoneyCents(r, 'creditCents', 'credit');
            if (
              !Number.isFinite(dCents) ||
              !Number.isFinite(cCents) ||
              cCents < 0 ||
              dCents !== 0
            ) {
              const err = new Error('Invalid original sale Inventory ledger entry');
              err.code = 'AMBIGUOUS_SALE_COGS';
              throw err;
            }
            ledgerSaleInvCents += cCents;
          }
          if (
            ledgerSaleCogsCents !== salePostedCogsCents ||
            ledgerSaleInvCents !== salePostedCogsCents
          ) {
            const err = new Error('Original sale ledger COGS does not match sale items cost');
            err.code = 'AMBIGUOUS_SALE_COGS';
            throw err;
          }

          if (hasAmbiguousPriorReturn) {
            const err = new Error('Ambiguous prior return COGS history');
            err.code = 'AMBIGUOUS_RETURN_COGS';
            throw err;
          }

          let priorCumulativeCogsCents = 0;
          for (const [prodKey, priorQty] of priorReturnedByProduct.entries()) {
            const prodStats = saleStatsByProduct.get(prodKey);
            if (!prodStats || priorQty > prodStats.origQty + EPS) {
              const err = new Error('Ambiguous prior return product history');
              err.code = 'AMBIGUOUS_RETURN_COGS';
              throw err;
            }
            const prodPriorCogsCents =
              priorQty >= prodStats.origQty - EPS
                ? prodStats.totalCostCents
                : Math.round((prodStats.totalCostCents * priorQty) / prodStats.origQty);
            priorCumulativeCogsCents += prodPriorCogsCents;
          }

          if (recordedPriorLineCogsCents !== priorCumulativeCogsCents) {
            const err = new Error(
              'Prior return lineCogsCents does not match proportional sale cost'
            );
            err.code = 'AMBIGUOUS_RETURN_COGS';
            throw err;
          }

          let priorLedgerCogsCents = 0;
          let priorLedgerInvCents = 0;
          for (const pr of activePriorReturns) {
            const rLedger = getRetLedgerAllStmt.all(pr.id);
            if ((pr.docRefundCents > 0 || pr.docLineCogsCents > 0) && rLedger.length === 0) {
              const err = new Error('Missing prior return ledger entries');
              err.code = 'AMBIGUOUS_RETURN_COGS';
              throw err;
            }
            const srAndTaxRows = rLedger.filter(
              row => row.account === 'SalesRevenue' || row.account === 'TaxPayable'
            );
            const settleRows = rLedger.filter(
              row =>
                row.account === 'Cash' ||
                row.account === 'AccountsReceivable' ||
                row.account === 'Bank' ||
                row.account === 'ExchangeClearing'
            );
            if (pr.docRefundCents > 0 && (srAndTaxRows.length === 0 || settleRows.length === 0)) {
              const err = new Error('Incomplete prior return revenue or settlement ledger entries');
              err.code = 'AMBIGUOUS_RETURN_COGS';
              throw err;
            }
            let srDebitCents = 0;
            for (const row of srAndTaxRows) {
              const dCents = readMoneyCents(row, 'debitCents', 'debit');
              const cCents = readMoneyCents(row, 'creditCents', 'credit');
              if (
                !Number.isFinite(dCents) ||
                !Number.isFinite(cCents) ||
                dCents < 0 ||
                cCents !== 0
              ) {
                const err = new Error('Invalid prior return SalesRevenue ledger entry');
                err.code = 'AMBIGUOUS_RETURN_COGS';
                throw err;
              }
              srDebitCents += dCents;
            }
            let settleCreditCents = 0;
            for (const row of settleRows) {
              const dCents = readMoneyCents(row, 'debitCents', 'debit');
              const cCents = readMoneyCents(row, 'creditCents', 'credit');
              if (
                !Number.isFinite(dCents) ||
                !Number.isFinite(cCents) ||
                cCents < 0 ||
                dCents !== 0
              ) {
                const err = new Error('Invalid prior return settlement ledger entry');
                err.code = 'AMBIGUOUS_RETURN_COGS';
                throw err;
              }
              settleCreditCents += cCents;
            }
            if (srDebitCents !== pr.docRefundCents || settleCreditCents !== pr.docRefundCents) {
              const err = new Error(
                'Prior return revenue/settlement ledger does not match return amount'
              );
              err.code = 'AMBIGUOUS_RETURN_COGS';
              throw err;
            }

            const cogsRows = rLedger.filter(row => row.account === 'COGS');
            const invRows = rLedger.filter(
              row => row.account === 'Inventory' || row.account === 'scrap_expense'
            );
            let docCogsCreditCents = 0;
            for (const row of cogsRows) {
              const dCents = readMoneyCents(row, 'debitCents', 'debit');
              const cCents = readMoneyCents(row, 'creditCents', 'credit');
              if (
                !Number.isFinite(dCents) ||
                !Number.isFinite(cCents) ||
                cCents < 0 ||
                dCents !== 0
              ) {
                const err = new Error('Invalid prior return COGS ledger entry');
                err.code = 'AMBIGUOUS_RETURN_COGS';
                throw err;
              }
              docCogsCreditCents += cCents;
            }
            let docInvDebitCents = 0;
            for (const row of invRows) {
              const dCents = readMoneyCents(row, 'debitCents', 'debit');
              const cCents = readMoneyCents(row, 'creditCents', 'credit');
              if (
                !Number.isFinite(dCents) ||
                !Number.isFinite(cCents) ||
                dCents < 0 ||
                cCents !== 0
              ) {
                const err = new Error('Invalid prior return Inventory ledger entry');
                err.code = 'AMBIGUOUS_RETURN_COGS';
                throw err;
              }
              docInvDebitCents += dCents;
            }

            priorLedgerCogsCents += docCogsCreditCents;
            priorLedgerInvCents += docInvDebitCents;

            if (
              cogsRows.length > 0 !== invRows.length > 0 ||
              docCogsCreditCents !== docInvDebitCents
            ) {
              if (
                docCogsCreditCents > salePostedCogsCents ||
                docInvDebitCents > salePostedCogsCents ||
                priorLedgerCogsCents > salePostedCogsCents ||
                priorLedgerInvCents > salePostedCogsCents
              ) {
                const err = new Error(
                  'Prior returns have already over-reversed COGS in the ledger'
                );
                err.code = 'COGS_ALREADY_OVER_REVERSED';
                throw err;
              }
              const err = new Error(
                'Incomplete or unbalanced prior return COGS/Inventory ledger entries'
              );
              err.code = 'AMBIGUOUS_RETURN_COGS';
              throw err;
            }

            let totalRetDebitCents = 0;
            let totalRetCreditCents = 0;
            for (const row of rLedger) {
              totalRetDebitCents += readMoneyCents(row, 'debitCents', 'debit');
              totalRetCreditCents += readMoneyCents(row, 'creditCents', 'credit');
            }
            if (totalRetDebitCents !== totalRetCreditCents) {
              const err = new Error('Unbalanced prior return ledger entries');
              err.code = 'AMBIGUOUS_RETURN_COGS';
              throw err;
            }

            if (pr.restockDisposition !== 'damaged') {
              const prStockRows = getRetStockAllStmt.all(pr.id);
              if (prStockRows.length === 0) {
                const err = new Error('Missing prior return stock movement entries');
                err.code = 'AMBIGUOUS_RETURN_COGS';
                throw err;
              }
              const prStockByProd = new Map();
              for (const sRow of prStockRows) {
                const q = Number(sRow.qty_change);
                if (!Number.isFinite(q) || q <= 0 || sRow.location !== 'shop') {
                  const err = new Error('Invalid prior return stock movement entry');
                  err.code = 'AMBIGUOUS_RETURN_COGS';
                  throw err;
                }
                const pk = String(sRow.product_id);
                prStockByProd.set(pk, (prStockByProd.get(pk) || 0) + q);
              }
              const expectedPrStockByProd = buildExpectedReturnStockByProduct(db, {
                origDocId: originalDocId,
                origItems,
                returnItems: pr.returnItems || [],
                getProductStmt: getProdForStockCheckStmt,
              });
              if (prStockByProd.size !== expectedPrStockByProd.size) {
                const err = new Error('Incomplete prior return stock movement product entries');
                err.code = 'AMBIGUOUS_RETURN_COGS';
                throw err;
              }
              for (const [pk, expectedQty] of expectedPrStockByProd.entries()) {
                const recordedStockQty = prStockByProd.get(pk) || 0;
                if (Math.abs(recordedStockQty - expectedQty) > EPS) {
                  const err = new Error('Mismatched prior return stock movement quantity');
                  err.code = 'AMBIGUOUS_RETURN_COGS';
                  throw err;
                }
              }
            }
          }

          const expectedPriorLedgerCogsCents = Math.min(
            salePostedCogsCents,
            ceilToDinarCents(priorCumulativeCogsCents)
          );
          if (
            priorLedgerCogsCents > salePostedCogsCents ||
            priorLedgerInvCents > salePostedCogsCents
          ) {
            const err = new Error('Prior returns have already over-reversed COGS in the ledger');
            err.code = 'COGS_ALREADY_OVER_REVERSED';
            throw err;
          }
          if (
            priorLedgerCogsCents !== expectedPriorLedgerCogsCents ||
            priorLedgerInvCents !== expectedPriorLedgerCogsCents
          ) {
            const err = new Error('Ambiguous prior return COGS ledger entries');
            err.code = 'AMBIGUOUS_RETURN_COGS';
            throw err;
          }

          const origDocTotalCents = Math.max(
            0,
            readMoneyCents(origDoc, 'amountCents', 'amount') || 0
          );
          const origRawSubtotalCents = origItems.reduce((acc, it) => {
            const pCents = readJsonMoneyCents(it, 'priceCents', 'price');
            const q = Math.abs(Number(it?.qty ?? it?.quantity) || 0);
            return addCents(acc, mulCents(Math.max(0, pCents), q));
          }, 0);
          const legacyNetRatio =
            origDocTotalCents > 0 && origRawSubtotalCents > origDocTotalCents
              ? origDocTotalCents / origRawSubtotalCents
              : 1;

          const runningReturnedByProduct = new Map();

          items.forEach(reqItem => {
            const { productId, returnQty } = reqItem;
            const prodKey = String(productId);

            const saleLines = origItems.filter(
              d => String(d.id) === prodKey || String(d.productId) === prodKey
            );
            if (saleLines.length === 0) {
              throw new Error(`Product ${productId} was not in original sale`);
            }
            if (saleLines.some(l => l.cost === undefined)) {
              throw new Error('Original sale line missing cost');
            }

            let originalQty = 0;
            let paidLineTotalCents = 0;
            let totalCostCents = 0;
            const firstItemName = saleLines[0].name;
            let usedFallback = false;

            saleLines.forEach(line => {
              const lQty = line.qty || 1;
              originalQty += lQty;

              const lPriceCents = readJsonMoneyCents(line, 'priceCents', 'price');
              if (
                line.effectiveLineTotalCents !== undefined &&
                line.effectiveLineTotalCents !== null
              ) {
                paidLineTotalCents += Math.round(Number(line.effectiveLineTotalCents));
              } else {
                paidLineTotalCents += Math.round(mulCents(lPriceCents, lQty) * legacyNetRatio);
                usedFallback = true;
              }

              const lCostCents = readJsonMoneyCents(line, 'costCents', 'cost');
              totalCostCents += mulCents(lCostCents, lQty);
            });

            const basePrior = priorReturnedByProduct.get(prodKey) || 0;
            const priorReturnedQty = basePrior + (runningReturnedByProduct.get(prodKey) || 0);
            const cumulativeQty = priorReturnedQty + returnQty;
            runningReturnedByProduct.set(
              prodKey,
              (runningReturnedByProduct.get(prodKey) || 0) + returnQty
            );

            if (cumulativeQty > originalQty + EPS) {
              throw new Error(`Cumulative return exceeds sold qty for product ${productId}`);
            }

            const refundedBeforeCents = Math.min(
              paidLineTotalCents,
              ceilToDinarCents((paidLineTotalCents * priorReturnedQty) / originalQty)
            );
            let refundedAfterCents;
            if (cumulativeQty >= originalQty - EPS) {
              refundedAfterCents = paidLineTotalCents;
            } else {
              refundedAfterCents = Math.min(
                paidLineTotalCents,
                ceilToDinarCents((paidLineTotalCents * cumulativeQty) / originalQty)
              );
            }

            let lineRefundCents = refundedAfterCents - refundedBeforeCents;
            lineRefundCents = Math.max(
              0,
              Math.min(lineRefundCents, paidLineTotalCents - refundedBeforeCents)
            );

            const cogsRefundedBeforeCents = Math.round(
              (totalCostCents * priorReturnedQty) / originalQty
            );
            let cogsRefundedAfterCents;
            if (cumulativeQty >= originalQty - EPS) {
              cogsRefundedAfterCents = totalCostCents;
            } else {
              cogsRefundedAfterCents = Math.round((totalCostCents * cumulativeQty) / originalQty);
            }
            let lineCogsCents = cogsRefundedAfterCents - cogsRefundedBeforeCents;
            lineCogsCents = Math.max(
              0,
              Math.min(lineCogsCents, totalCostCents - cogsRefundedBeforeCents)
            );

            const avgCostCents = originalQty > 0 ? Math.round(totalCostCents / originalQty) : 0;
            const lineRefund = fromCents(lineRefundCents);
            const lineCogs = fromCents(lineCogsCents);

            refundAmountCents += lineRefundCents;
            cogsAmountCents += lineCogsCents;

            returnDetails.push({
              productId,
              name: firstItemName,
              returnQty,
              refundPrice: fromCents(Math.round(lineRefundCents / returnQty)),
              cost: fromCents(avgCostCents),
              lineRefund,
              lineCogs,
              lineRefundCents,
              lineCogsCents,
              ...(usedFallback && { method: 'fallback' }),
            });

            const batchAllocations = saleLines.flatMap(l =>
              Array.isArray(l.batchAllocations) ? l.batchAllocations : []
            );
            const componentBatchAllocations = saleLines.flatMap(l =>
              Array.isArray(l.componentBatchAllocations) ? l.componentBatchAllocations : []
            );

            stockUpdates.push({
              productId,
              returnQty,
              priorReturnedQty,
              saleLines,
              cost: fromCents(avgCostCents),
              costCents: avgCostCents,
              lineRefundCents,
              allocations: batchAllocations,
              componentAllocations: componentBatchAllocations,
            });
          });

          if (origDocTotalCents > 0) {
            const remainingRefundableCents = Math.max(
              0,
              origDocTotalCents - priorRefundedAmountCents
            );
            if (refundAmountCents > remainingRefundableCents) {
              if (remainingRefundableCents <= 0) {
                const err = new Error('إجمالي المبلغ المسترد يتجاوز قيمة الفاتورة الأصلية');
                err.code = 'REFUND_EXCEEDS_ORIGINAL_INVOICE';
                throw err;
              }
              const cappedWholeCents = Math.floor(remainingRefundableCents / 100) * 100;
              if (cappedWholeCents <= 0) {
                const err = new Error('إجمالي المبلغ المسترد يتجاوز قيمة الفاتورة الأصلية');
                err.code = 'REFUND_EXCEEDS_ORIGINAL_INVOICE';
                throw err;
              }
              const cappedAllocations = allocateWholeDinarLineTotals(
                returnDetails.map(d => d.lineRefundCents),
                cappedWholeCents
              );
              returnDetails.forEach((d, idx) => {
                const nextLineCents = cappedAllocations[idx] ?? 0;
                d.lineRefundCents = nextLineCents;
                d.lineRefund = fromCents(nextLineCents);
                d.refundPrice = fromCents(
                  d.returnQty > 0 ? Math.round(nextLineCents / d.returnQty) : 0
                );
                if (stockUpdates[idx]) {
                  stockUpdates[idx].lineRefundCents = nextLineCents;
                }
              });
              refundAmountCents = cappedWholeCents;
            }
          }

          const activePriorDocs = priorReturnDocs.filter(
            r => r.status !== 'cancelled' && r.status !== 'ملغاة'
          );
          const priorReturnTotals = getPriorReturnTotalsByType(activePriorDocs);

          // 8b & 9: Enforce paid ceiling per line/invoice and block unpaid debt -> store credit conversion
          const formalRequestedByProd = new Map();
          returnDetails.forEach(d => {
            const pk = String(d.productId);
            formalRequestedByProd.set(
              pk,
              addCents(formalRequestedByProd.get(pk) || 0, d.lineRefundCents)
            );
          });
          const { paidCoveredTotalCents } = validateLinkedReturnPaidAndCredit({
            requestedRefundType,
            requestedTotalCents: refundAmountCents,
            requestedByProdCents: formalRequestedByProd,
            origDocTotalCents: origPaidSummary.origDocTotalCents,
            origPaidTotalCents: origPaidSummary.origPaidTotalCents,
            origPaidByProdCents: origPaidSummary.origPaidByProdCents,
            priorTotalRefundedCents: priorReturnTotals.priorTotalRefundedCents,
            priorCashBankRefundedCents: priorReturnTotals.priorCashBankRefundedCents,
            priorCreditRefundedCents: priorReturnTotals.priorCreditRefundedCents,
            priorCashBankByProdCents: priorReturnTotals.priorCashBankByProdCents,
            customerCurDebtCents,
            hasCustomer: Boolean(targetCustomer),
            hasScaleLine: false,
            scaleByProd: null,
          });

          if (requestedRefundType === 'exchange') {
            refundMethod = 'exchange';
            refundAmountCents = 0;
            returnDetails.forEach((d, idx) => {
              d.exchangeValueCents = d.lineRefundCents;
              d.lineRefundCents = 0;
              d.lineRefund = 0;
              d.refundPrice = 0;
              if (stockUpdates[idx]) stockUpdates[idx].lineRefundCents = 0;
            });
          } else if (
            requestedRefundType !== 'credit' &&
            targetCustomer &&
            customerCurDebtCents > 0
          ) {
            forcedCreditOverride = true;
            refundMethod = 'credit';
          } else {
            refundMethod =
              requestedRefundType === 'credit' ? 'credit' : requestedMethodRaw || 'cash';
          }

          responseRemainingRefundableCents = computeRemainingRefundableCents({
            origDocTotalCents: origPaidSummary.origDocTotalCents,
            origPaidTotalCents: origPaidSummary.origPaidTotalCents,
            totalRefundedCents: addCents(
              priorReturnTotals.priorTotalRefundedCents,
              refundAmountCents
            ),
            cashBankRefundedCents: addCents(
              priorReturnTotals.priorCashBankRefundedCents,
              refundMethod !== 'credit' && refundMethod !== 'exchange' ? refundAmountCents : 0
            ),
          });

          const afterCumulativeCogsCents = priorCumulativeCogsCents + cogsAmountCents;
          const targetCumulativeLedgerCogsCents = Math.min(
            salePostedCogsCents,
            ceilToDinarCents(afterCumulativeCogsCents)
          );
          const currentLedgerCogsCents = Math.max(
            0,
            targetCumulativeLedgerCogsCents - priorLedgerCogsCents
          );

          const refundAmount = fromCents(refundAmountCents);
          const cogsAmount = fromCents(currentLedgerCogsCents);

          const docId = 'DOC-RET-' + crypto.randomUUID();
          const nowStr = getNowAlgiersStamp();

          const updateStockStmt = db.prepare(
            'UPDATE products SET shopStock = shopStock + ? WHERE id = ?'
          );
          const upsertDailySalesReturn = db.prepare(
            'INSERT INTO product_daily_sales (productId, date, qty) VALUES (?, ?, ?) ON CONFLICT(productId, date) DO UPDATE SET qty = qty + excluded.qty'
          );
          const getProductStmt = db.prepare('SELECT * FROM products WHERE id = ?');
          const todayStr = getTodayAlgiers();

          stockUpdates.forEach(update => {
            const prod = getProductStmt.get(update.productId);
            if (!prod) {
              throw new Error(`Product ${update.productId} not found`);
            }

            const { isComposite, components: resolvedComponents } = resolveSaleCompositeComponents(
              db,
              {
                origDocId: originalDocId,
                origItems,
                saleLines: update.saleLines || [],
                productRow: prod,
              }
            );

            if (resolvedDisposition === 'damaged') {
              // Damaged/unsellable returned merchandise: do NOT re-enter sellable shopStock,
              // do NOT restore FEFO batches, and do NOT record positive shop stock_ledger rows.
              upsertDailySalesReturn.run(prod.id, todayStr, -update.returnQty);
            } else if (isComposite) {
              upsertDailySalesReturn.run(prod.id, todayStr, -update.returnQty);
              resolvedComponents.forEach(comp => {
                const subProd = getProductStmt.get(comp.productId);
                if (!subProd) {
                  throw new Error(
                    `Composite component ${comp.productId} not found for product ${prod.id}`
                  );
                }
                const compReturnQty = comp.quantity * update.returnQty;
                updateStockStmt.run(compReturnQty, subProd.id);
                const compAllocs = (update.componentAllocations || [])
                  .filter(c => String(c.productId) === String(subProd.id))
                  .flatMap(c => c.allocations || []);
                restoreBatchFEFO(db, subProd.id, compReturnQty, compAllocs, {
                  location: 'shop',
                  priorRestoredQty: Number(comp.quantity) * Number(update.priorReturnedQty || 0),
                });

                const subBuyCents =
                  comp.costCents ??
                  subProd.buyPriceCents ??
                  Math.round((subProd.buyPrice || 0) * 100);

                dbModule.recordStockLedgerEntry(db, {
                  productId: subProd.id,
                  location: 'shop',
                  qtyChange: compReturnQty,
                  valuationRateCents: subBuyCents,
                  voucherType: 'Sales Return - Composite Component',
                  voucherRef: docId,
                  createdBy: req.user?.username || 'system',
                });
                const updatedSub = getProductStmt.get(subProd.id);
                if (updatedSub) updatedProducts.push(updatedSub);
              });
              const updatedParent = getProductStmt.get(prod.id);
              if (updatedParent) updatedProducts.push(updatedParent);
            } else {
              updateStockStmt.run(update.returnQty, prod.id);
              restoreBatchFEFO(db, prod.id, update.returnQty, update.allocations || [], {
                location: 'shop',
                priorRestoredQty: update.priorReturnedQty || 0,
              });
              upsertDailySalesReturn.run(prod.id, todayStr, -update.returnQty);

              dbModule.recordStockLedgerEntry(db, {
                productId: prod.id,
                location: 'shop',
                qtyChange: update.returnQty,
                valuationRateCents: update.costCents ?? Math.round((update.cost || 0) * 100),
                voucherType: 'Sales Return',
                voucherRef: docId,
                createdBy: req.user?.username || 'system',
              });
              const updatedProd = getProductStmt.get(prod.id);
              if (updatedProd) updatedProducts.push(updatedProd);
            }
          });

          if (updatedProducts.length > 1) {
            const latestById = new Map();
            for (const p of updatedProducts) {
              latestById.set(p.id, p);
            }
            updatedProducts = Array.from(latestById.values());
          }

          const insertLedger = db.prepare(
            'INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
          );
          const ledUid = crypto.randomUUID();
          const refundCents = toCents(refundAmount);
          const cogsCents = toCents(cogsAmount);

          const origDetailsObj = safeJsonParse(origDoc.details, {});
          const returnTaxCents =
            refundMethod === 'exchange'
              ? 0
              : calculateProportionalReturnTaxCents({
                  origDetails: origDetailsObj,
                  refundCents,
                  origTotalCents: Math.abs(origDocAmountCents),
                });
          const returnTaxAmount = fromCents(returnTaxCents);
          const revReturnCents = Math.max(0, refundCents - returnTaxCents);
          const revReturnAmount = fromCents(revReturnCents);

          const normalizedMethod = String(refundMethod || paymentMethod || 'cash')
            .trim()
            .toLowerCase();
          const creditAccount =
            refundMethod === 'credit'
              ? 'AccountsReceivable'
              : normalizedMethod === 'card' ||
                  normalizedMethod === 'bank' ||
                  normalizedMethod === 'baridimob'
                ? 'Bank'
                : 'Cash';
          if (refundMethod !== 'exchange' && refundAmount > 0) {
            if (revReturnCents > 0) {
              insertLedger.run(
                `LED-${ledUid}-SR`,
                nowStr,
                'SalesRevenue',
                revReturnAmount,
                0,
                revReturnCents,
                0,
                'إرجاع مبيعات',
                docId
              );
            }
            if (returnTaxCents > 0) {
              insertLedger.run(
                `LED-${ledUid}-TAX`,
                nowStr,
                'TaxPayable',
                returnTaxAmount,
                0,
                returnTaxCents,
                0,
                'عكس ضريبة القيمة المضافة (TVA)',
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
              refundCents,
              `إرجاع مبيعات (${creditAccount})`,
              docId
            );
          }

          if (cogsAmount > 0) {
            if (resolvedDisposition === 'damaged') {
              postLedgerEntry(
                db,
                [
                  {
                    account: 'scrap_expense',
                    debitCents: cogsCents,
                    creditCents: 0,
                    description: 'إتلاف بضاعة مرتجعة تالفة (غير قابلة للبيع)',
                    documentRef: docId,
                  },
                  {
                    account: 'COGS',
                    debitCents: 0,
                    creditCents: cogsCents,
                    description: 'عكس تكلفة بضاعة مرتجعة تالفة',
                    documentRef: docId,
                  },
                ],
                nowStr
              );
            } else {
              insertLedger.run(
                `LED-${ledUid}-INV`,
                nowStr,
                'Inventory',
                cogsAmount,
                0,
                cogsCents,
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
                cogsCents,
                'تكلفة إرجاع مبيعات',
                docId
              );
            }
          }

          const docDetails = {
            originalDocId,
            reason: reason || 'إرجاع مبيعات',
            restockDisposition: resolvedDisposition,
            items: returnDetails,
            ...(returnTaxCents > 0
              ? { taxAmountCents: returnTaxCents, taxAmount: returnTaxAmount }
              : {}),
          };

          const returnMetadata = {
            ...safeJsonParse(origDoc.metadata, {}),
            refundMethod: creditAccount === 'AccountsReceivable' ? 'credit' : normalizedMethod,
            restockDisposition: resolvedDisposition,
            forcedCreditOverride: Boolean(forcedCreditOverride),
          };
          delete returnMetadata.shiftId;
          const candidateActorId = req?.user?.id ?? req?.user?.uid ?? null;
          const verifiedActorId =
            candidateActorId !== null &&
            candidateActorId !== undefined &&
            db.prepare('SELECT 1 FROM users WHERE id = ?').get(candidateActorId)
              ? candidateActorId
              : null;
          if (creditAccount === 'Cash') {
            const shiftLookupId = verifiedActorId ?? candidateActorId;
            const shift = shiftLookupId
              ? new ShiftsRepository(db).findOpenShiftForCashier(shiftLookupId)
              : undefined;
            if (shift) returnMetadata.shiftId = shift.id;
          }

          resultDoc = {
            id: docId,
            type: 'return',
            date: nowStr,
            amount: refundAmount,
            amountCents: refundAmountCents,
            status: 'completed',
            details: docDetails,
            metadata: returnMetadata,
          };

          // P1-6: the approver of this reversal is the verified supervisor (when a cashier
          // acted with supervisor PIN) or the acting privileged user.
          const approverIdToStamp = verifiedSupervisor ? verifiedSupervisor.id : verifiedActorId;
          const stampApproverId = hasColumn(db, 'documents', 'approver_id');
          db.prepare(
            `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata, idempotencyKey, cashier_user_id${
              stampApproverId ? ', approver_id' : ''
            }) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?${stampApproverId ? ', ?' : ''})`
          ).run(
            resultDoc.id,
            resultDoc.type,
            resultDoc.date,
            resultDoc.amount,
            refundAmountCents,
            resultDoc.status,
            JSON.stringify(resultDoc.details),
            JSON.stringify(resultDoc.metadata),
            idempotencyKey,
            verifiedActorId,
            ...(stampApproverId ? [approverIdToStamp] : [])
          );

          if (stockUpdates.length > 0) {
            const insertDocItem = db.prepare(
              `INSERT INTO document_items (id, document_id, product_id, quantity, unit_price_cents, total_cents, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
            );
            const itemCreatedAt = new Date().toISOString();
            stockUpdates.forEach((u, idx) => {
              const lineRefundCents = Number(u.lineRefundCents || 0);
              const unitPriceCents =
                u.returnQty > 0 ? Math.round(lineRefundCents / u.returnQty) : 0;
              insertDocItem.run(
                `ITEM-${docId}-${idx + 1}`,
                docId,
                u.productId,
                -u.returnQty,
                unitPriceCents,
                -lineRefundCents,
                itemCreatedAt
              );
            });
          }

          if (origMetadata.customerId && refundMethod !== 'exchange') {
            const freshCust = db
              .prepare(
                'SELECT currentDebt, currentDebtCents, creditBalance, creditBalanceCents, lifetimeValue, lifetimeValueCents FROM customers WHERE id = ?'
              )
              .get(origMetadata.customerId);
            if (freshCust) {
              const currentLtvCents = readMoneyCents(
                freshCust,
                'lifetimeValueCents',
                'lifetimeValue'
              );
              const newLtvCents = Math.max(0, currentLtvCents - refundAmountCents);

              if (refundMethod === 'credit') {
                const currentDebtCents = readMoneyCents(
                  freshCust,
                  'currentDebtCents',
                  'currentDebt'
                );
                const currentCreditBalanceCents = readMoneyCents(
                  freshCust,
                  'creditBalanceCents',
                  'creditBalance'
                );

                const debtDeductionCents = Math.min(refundAmountCents, currentDebtCents);
                const maxStoreCreditCents = Math.max(0, paidCoveredTotalCents);
                const excessCreditCents = Math.min(
                  maxStoreCreditCents,
                  Math.max(0, refundAmountCents - debtDeductionCents)
                );

                const newDebtCents = currentDebtCents - debtDeductionCents;
                const newCreditBalanceCents = currentCreditBalanceCents + excessCreditCents;

                db.prepare(
                  `
                UPDATE customers
                SET currentDebtCents   = ?,
                    currentDebt        = ?,
                    creditBalanceCents = ?,
                    creditBalance      = ?,
                    lifetimeValue      = ?,
                    lifetimeValueCents = ?
                WHERE id = ?
              `
                ).run(
                  newDebtCents,
                  fromCents(newDebtCents),
                  newCreditBalanceCents,
                  fromCents(newCreditBalanceCents),
                  fromCents(newLtvCents),
                  newLtvCents,
                  origMetadata.customerId
                );
              } else {
                db.prepare(
                  'UPDATE customers SET lifetimeValue = ?, lifetimeValueCents = ? WHERE id = ?'
                ).run(fromCents(newLtvCents), newLtvCents, origMetadata.customerId);
              }

              reverseLoyaltyOnReturn(db, {
                customerId: origMetadata.customerId,
                returnDocId: docId,
                originalDocId,
                refundAmountCents,
                origTotalCents: Math.abs(readMoneyCents(origDoc, 'amountCents', 'amount')),
              });
            }
          }

          // P1-5: a refund is a money movement — sealed inside the return
          // transaction, so a failed ledger write cancels the whole return.
          appendFromActor(db, {
            actor: req.user?.username || req.user?.fullName || 'system',
            action: 'RETURN_CREATED',
            entityType: 'document',
            entityId: docId,
            ip: req.ip,
            details: {
              originalDocId,
              refundAmount: fromCents(refundAmountCents),
              refundMethod: refundMethod || null,
              items: items.map(it => ({ id: it.productId ?? it.id, qty: it.returnQty ?? it.qty })),
              // P1-6: approver vs creator of the reversed document.
              approverId: approval.approverId ?? null,
              creatorId: approval.creatorId ?? null,
              approverPrivileged: Boolean(approval.exempt),
            },
          });
        })();

        if (updatedProducts.length > 0) {
          io.emit('products_delta', updatedProducts);
        }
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
        if (typeof broadcastLiveTicker === 'function') {
          broadcastLiveTicker();
        }

        return res.json({
          success: true,
          document: resultDoc,
          products: updatedProducts,
          forcedCreditOverride: Boolean(resultDoc.metadata?.forcedCreditOverride),
          remainingRefundableCents: responseRemainingRefundableCents,
        });
      } catch (error) {
        if (error instanceof AppError) {
          return res.status(error.statusCode).json({
            success: false,
            code: error.code,
            error: error.message,
            ...(error.details && typeof error.details === 'object' ? error.details : {}),
          });
        }
        if (error && error.code === 'SELF_APPROVAL_FORBIDDEN') {
          return res.status(403).json({
            success: false,
            code: 'SELF_APPROVAL_FORBIDDEN',
            error: error.message,
          });
        }
        if (isStockLedgerError(error)) {
          return res.status(500).json({
            error: 'فشل تسجيل إرجاع المخزون في الدفتر؛ تم إلغاء عملية المرتجع.',
            code: 'LEDGER_WRITE_FAILED',
          });
        }
        if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
          const again = db
            .prepare('SELECT id FROM documents WHERE idempotencyKey = ?')
            .get(idempotencyKey);
          if (again) return respondDuplicate(again.id);
        }
        const validationMsgs = [
          'Original sale document not found or invalid',
          'Invalid return item format',
          'Original sale line missing cost',
        ];
        if (
          error.code === 'RETURN_PERIOD_EXPIRED' ||
          error.code === 'INVOICE_CANCELLED' ||
          error.code === 'REFUND_EXCEEDS_ORIGINAL_INVOICE' ||
          error.code === 'COGS_ALREADY_OVER_REVERSED' ||
          error.code === 'AMBIGUOUS_RETURN_COGS' ||
          error.code === 'AMBIGUOUS_SALE_COGS' ||
          validationMsgs.includes(error.message) ||
          /^Product .* was not in original sale$/.test(error.message) ||
          /^Cannot return more than sold/.test(error.message) ||
          /^Cumulative return exceeds sold/.test(error.message)
        ) {
          return res.status(400).json({
            success: false,
            code: error.code || 'VALIDATION_ERROR',
            error: error.message,
          });
        }
        return sendInternalError(res, error, 'Return Error', { includeSuccessFalse: true });
      }
    })
  );

  // ==========================================
  // ↩️ المرتجع السريع من نقطة البيع (POS Quick Return)
  // ==========================================
  router.post(
    '/returns/quick',
    requireRole('admin', 'manager', 'cashier'),
    lockDateGuard,
    validateQuickReturn,
    asyncHandler(async (req, res) => {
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
      const actorRole =
        typeof req.user?.role === 'string' ? req.user.role : req.user?.role?.name || '';
      const isPrivilegedReturn =
        actorRole === 'admin' ||
        actorRole === 'manager' ||
        actorRole === 'owner' ||
        pinCheck.supervisorVerified === true;

      const seen = db
        .prepare('SELECT id FROM documents WHERE idempotencyKey = ?')
        .get(idempotencyKey);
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
              throw new AppError(
                'فاتورة البيع الأصلية غير موجودة',
                404,
                'ORIGINAL_INVOICE_NOT_FOUND'
              );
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
          const updateStock = db.prepare(
            'UPDATE products SET shopStock = shopStock + ? WHERE id = ?'
          );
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
              prod = db
                .prepare('SELECT * FROM products WHERE barcode = ? LIMIT 1')
                .get(item.barcode);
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
            if (item.packBarcode && Array.isArray(prodMeta.packTiers)) {
              const matchedPack = prodMeta.packTiers.find(t => t && t.barcode === item.packBarcode);
              if (matchedPack) {
                const packCents =
                  typeof matchedPack.unitPriceCents === 'number' && matchedPack.unitPriceCents > 0
                    ? matchedPack.unitPriceCents
                    : typeof matchedPack.unitPrice === 'number' && matchedPack.unitPrice > 0
                      ? toCents(matchedPack.unitPrice)
                      : 0;
                if (packCents > 0) lineSellCents = packCents;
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

          let allocatedRefunds = allocateWholeDinarLineTotals(discountedTotals, refundAmountCents);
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
          const effectiveCustomerId = customerId ?? linkedOrigCustomerId ?? null;
          let customerRow = null;
          let customerCurDebtCents = 0;
          if (effectiveCustomerId) {
            customerRow = db
              .prepare('SELECT * FROM customers WHERE id = ?')
              .get(effectiveCustomerId);
            if (customerRow) {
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

          const returnDetails = [];
          parsedLines.forEach((line, idx) => {
            const { prod, qty, lineBuyCents } = line;
            const rawLineValCents = allocatedRefunds[idx] ?? 0;
            const lineRefundCents = refundMethod === 'exchange' ? 0 : rawLineValCents;
            const lineCogsCents = mulCents(lineBuyCents, qty);

            const meta = safeJsonParse(prod.metadata, {});
            const isComposite = meta.isComposite === true && Array.isArray(meta.components);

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
                const subBuyCents =
                  subProd.buyPriceCents ?? Math.round((subProd.buyPrice || 0) * 100);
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

          const shiftLookupId = verifiedActorId ?? candidateActorId;
          const shift = shiftLookupId
            ? new ShiftsRepository(db).findOpenShiftForCashier(shiftLookupId)
            : undefined;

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
          return res
            .status(400)
            .json({ success: false, code: 'INVALID_QTY', error: error.message });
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
    })
  );

  // ==========================================
  // ⇄ الاستبدال الفوري الموحّد (Unified POS Exchange)
  // ==========================================
  router.post(
    '/pos/exchange',
    requireRole('admin', 'manager', 'cashier'),
    lockDateGuard,
    validatePosExchange,
    asyncHandler(async (req, res) => {
      try {
        const outcome = await executePosExchange(req.body, {
          db,
          req,
          io,
          broadcastLiveTicker,
          helpers: {
            getReturnPolicySettings,
            getQuickCashReturnedTodayCents,
            computeOriginalSalePaidSummary,
            getPriorReturnTotalsByType,
            validateLinkedReturnPaidAndCredit,
          },
        });
        return res.json(outcome);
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
            success: false,
            error: 'فشل تسجيل حركة المخزون للاستبدال؛ تم إلغاء العملية بالكامل.',
            code: 'LEDGER_WRITE_FAILED',
          });
        }
        if (error instanceof AppError) {
          const payload = {
            success: false,
            code: error.code,
            error: error.message,
            ...(error.details && typeof error.details === 'object' ? error.details : {}),
          };
          if (error.productId !== undefined) payload.productId = error.productId;
          if (error.productName !== undefined) payload.productName = error.productName;
          if (error.available !== undefined) payload.available = error.available;
          if (error.requested !== undefined) payload.requested = error.requested;
          if (error.shortfall !== undefined) payload.shortfall = error.shortfall;
          if (error.creditLimit !== undefined) payload.creditLimit = error.creditLimit;
          if (error.projectedDebt !== undefined) payload.projectedDebt = error.projectedDebt;
          return res.status(error.statusCode || 400).json(payload);
        }
        if (error && error.code === 'INSUFFICIENT_STOCK') {
          return res.status(409).json({
            success: false,
            code: 'INSUFFICIENT_STOCK',
            error: error.message,
            productId: error.productId,
            productName: error.productName,
            available: error.available,
            requested: error.requested,
          });
        }
        if (error && error.code === 'INVALID_QTY') {
          return res
            .status(400)
            .json({ success: false, code: 'INVALID_QTY', error: error.message });
        }
        return sendInternalError(res, error, 'POS Exchange Error', { includeSuccessFalse: true });
      }
    })
  );

  return router;
}

module.exports = { createPosReturnsRouter };
