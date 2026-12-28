const express = require('express');
const crypto = require('crypto');
const EPS = 1e-6;
const AppError = require('../errors/AppError');
const { ceilToDinarCents, allocateWholeDinarLineTotals } = require('../settlementRounding');
const { restoreBatchFEFO } = require('../services/fefoService');
const {
  resolveSaleCompositeComponents,
  buildExpectedReturnStockByProduct,
} = require('../services/compositeReturnService');
const { getTodayAlgiers } = require('../services/profitService');
const { getNowAlgiersStamp, parseSaleTimestampUtc } = require('../utils/time');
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
const { appendFromActor } = require('../services/auditLog.service');
const { assertDistinctApprover } = require('../services/approvalPolicy.service');
const { hasColumn } = require('../services/inventoryAdjustmentLedger');
const {
  toCents,
  fromCents,
  addCents,
  mulCents,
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
const { reverseLoyaltyOnReturn } = require('../services/loyaltyAndPromoService');
const { calculateProportionalReturnTaxCents } = require('../services/taxService');
const { safeJsonParse } = require('./posRouteHelpers');
const { verifySupervisorPin } = require('../services/auth.service');
const { postLedgerEntry } = require('../services/ledger.service');
const {
  getReturnPolicySettings,
  getQuickCashReturnedTodayCents,
  computeOriginalSalePaidSummary,
  getPriorReturnTotalsByType,
  computeRemainingRefundableCents,
  validateLinkedReturnPaidAndCredit,
  getRemainingRefundableForDocId,
} = require('../services/posReturnsPolicyService');
const { executeQuickReturn } = require('../services/posQuickReturnService');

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
          return res.status(403).json({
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
            const shiftRepo = new ShiftsRepository(db);
            const shift = shiftLookupId
              ? shiftRepo.findOpenShiftForCashier(shiftLookupId)
              : undefined;
            if (shift) {
              if (refundAmountCents > 0) {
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
              returnMetadata.shiftId = shift.id;
            }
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
    asyncHandler(async (req, res) => executeQuickReturn({ db, io, broadcastLiveTicker, req, res }))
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
