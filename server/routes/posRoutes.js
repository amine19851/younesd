const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const posService = require('../services/posService');
const AppError = require('../errors/AppError');
const EPS = 1e-6;
const {
  ceilToDinarCents,
  settleTotalCents,
  allocateWholeDinarLineTotals,
} = require('../settlementRounding');
const { allocateDiscountCents } = require('../discountAllocation');
const { assertValidQty } = require('../checkoutGuards');
const { restoreBatchFEFO } = require('../services/fefoService');
const {
  resolveSaleCompositeComponents,
  buildExpectedReturnStockByProduct,
} = require('../services/compositeReturnService');
const { getAlgiersDate, getTodayAlgiers } = require('../services/profitService');
const { verifySupervisorPin } = require('../services/auth.service');
const dbModule = require('../db');
const { db } = dbModule;
const { isStockLedgerError } = require('../errors/stockLedgerErrors');
const { requireRole, requireAuth } = require('../middleware/auth');
const { validateCheckout } = require('../middleware/validate');
const { cancelSaleInvoice } = require('../services/invoiceCancellationService');

const { logAudit } = require('../services/auditService');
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
const { extractIdempotencyKey } = require('../idempotency');
const {
  emitDocumentsDelta,
  emitLedgerDelta,
  emitCustomersDelta,
} = require('../services/realtimeDelta');
const socketService = require('../services/socketService');
const { activeClients } = socketService;
const { getLiveTickerData } = require('../services/statsService');

const { parseSaleTimestampUtc } = require('../utils/time');

const safeJsonParse = (value, fallback) => {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
};

function parseDocJsonFields(doc) {
  if (!doc) return doc;
  const out = { ...doc };
  if (typeof out.details === 'string') out.details = safeJsonParse(out.details, {});
  if (typeof out.metadata === 'string') out.metadata = safeJsonParse(out.metadata, {});
  return out;
}

function normalizeCancelReason(reason) {
  if (reason === undefined || reason === null) return '';
  const s = String(reason).trim();
  return s.length > 500 ? s.slice(0, 500) : s;
}

// io shim so moved handlers keep calling io.emit(...) verbatim
let _io = null;
const setIo = instance => {
  _io = instance;
};
const io = {
  emit: (...args) => {
    if (_io) _io.emit(...args);
  },
};

// Local copy of broadcastLiveTicker (used by /checkout — same logic as index.js)
function broadcastLiveTicker() {
  const data = JSON.stringify(getLiveTickerData());
  activeClients.forEach(client => {
    if (client.readyState === 1) {
      // OPEN
      client.send(data);
    }
  });
}

// ==========================================
// 📊 مبيعات اليوم (Quick Stats for POS bar)
// ==========================================
router.get('/sales/today', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const today = getTodayAlgiers();
    const { shiftId } = req.query;

    if (shiftId && typeof shiftId === 'string' && shiftId.trim()) {
      const cleanShiftId = shiftId.trim();
      const roleName =
        typeof req.user?.role === 'string' ? req.user.role : req.user?.role?.name || '';
      const actorId = req.user?.id ?? req.user?.uid;
      if (roleName === 'cashier' && actorId !== undefined && actorId !== null) {
        const ownedShift = db
          .prepare('SELECT cashier_user_id FROM shifts WHERE id = ?')
          .get(cleanShiftId);
        if (ownedShift && Number(ownedShift.cashier_user_id) !== Number(actorId)) {
          return res.status(403).json({ error: 'Insufficient permission for this shift' });
        }
      }
      const shiftRow = db
        .prepare(
          `
        SELECT
          COALESCE(SUM(COALESCE(d.amountCents, ROUND(d.amount * 100))), 0) AS totalCents,
          COUNT(d.id) AS count
        FROM documents d
        WHERE d.type = 'sale'
          AND d.status = 'posted'
          AND json_extract(d.metadata, '$.shiftId') = ?
      `
        )
        .get(cleanShiftId);

      const returnsRow = db
        .prepare(
          `
        SELECT
          COUNT(d.id) AS returnsCount,
          COALESCE(SUM(ABS(COALESCE(d.amountCents, ROUND(d.amount * 100)))), 0) AS returnsTotalCents
        FROM documents d
        WHERE d.type = 'return'
          AND d.status IN ('posted', 'completed', 'مكتمل', 'مكتملة')
          AND json_extract(d.metadata, '$.supplierId') IS NULL
          AND json_extract(d.metadata, '$.shiftId') = ?
      `
        )
        .get(cleanShiftId);

      const salesTotalCents = shiftRow?.totalCents || 0;
      const returnsTotalCents = returnsRow?.returnsTotalCents || 0;
      return res.json({
        total: fromCents(salesTotalCents),
        netTotal: fromCents(salesTotalCents - returnsTotalCents),
        count: shiftRow?.count || 0,
        returns: returnsRow?.returnsCount || 0,
        returnsTotal: fromCents(returnsTotalCents),
        shiftId: cleanShiftId,
        date: today,
      });
    }

    // Safe UTC candidate window around Africa/Algiers local today (ADR-REPORT-DATE-01)
    const todayAnchor = new Date(`${today}T00:00:00Z`);
    const prevDate = new Date(todayAnchor.getTime() - 24 * 60 * 60 * 1000)
      .toISOString()
      .split('T')[0];
    const nextDate = new Date(todayAnchor.getTime() + 48 * 60 * 60 * 1000)
      .toISOString()
      .split('T')[0];

    const docRows = db
      .prepare(
        `
      SELECT id, type, date, amount, amountCents, status, details, metadata
      FROM documents
      WHERE type IN ('sale', 'return')
        AND status IN ('posted', 'completed', 'مكتمل', 'مكتملة')
        AND date >= ? AND date < ?
    `
      )
      .all(prevDate, nextDate);

    let salesTotalCents = 0;
    let salesCount = 0;
    let returnsTotalCents = 0;
    let returnsCount = 0;

    for (const row of docRows) {
      if (getAlgiersDate(row.date) !== today) continue;
      const meta = safeJsonParse(row.metadata, {});
      if (meta && meta.isVoided === 1) continue;
      if (row.type === 'sale' && row.status === 'posted') {
        salesTotalCents += readMoneyCents(row, 'amountCents', 'amount');
        salesCount += 1;
      } else if (row.type === 'return') {
        if (meta && meta.supplierId) continue;
        const details = safeJsonParse(row.details, {});
        if (details && (details.source === 'Supplier Return' || details.supplierId)) continue;
        returnsTotalCents += Math.abs(readMoneyCents(row, 'amountCents', 'amount'));
        returnsCount += 1;
      }
    }

    const netSalesCents = salesTotalCents - returnsTotalCents;
    res.json({
      total: fromCents(netSalesCents),
      grossTotal: fromCents(salesTotalCents),
      returnsTotal: fromCents(returnsTotalCents),
      count: salesCount,
      returns: returnsCount,
      date: today,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// voice-command moved to aiRoutes.js

const { lockDateGuard } = require('../middleware/lockDateGuard');

// ==========================================
// ❌ إلغاء فاتورة مبيعات (Cancel Sale Invoice)
// ==========================================
router.post(
  '/invoices/:invoiceId/cancel',
  requireAuth,
  requireRole('admin', 'manager'),
  lockDateGuard,
  asyncHandler(async (req, res) => {
    const { invoiceId } = req.params;
    const { reason, supervisorPin, pin } = req.body || {};
    const idempotencyKey = extractIdempotencyKey(req);

    if (!idempotencyKey || typeof idempotencyKey !== 'string' || !idempotencyKey.trim()) {
      return res.status(400).json({
        success: false,
        code: 'VALIDATION_ERROR',
        error: 'idempotencyKey required',
      });
    }

    // Policy: requirePinForVoid — verify active admin/manager PIN when enabled
    const requirePinRow = db
      .prepare("SELECT value FROM settings WHERE key = 'requirePinForVoid'")
      .get();
    const requirePinForVoid = requirePinRow?.value === 'true' || requirePinRow?.value === '1';
    if (requirePinForVoid) {
      const check = await verifySupervisorPin(db, supervisorPin || pin);
      if (!check.ok) {
        if (check.code === 'VOID_PIN_REQUIRED') {
          return res.status(403).json({
            success: false,
            code: 'VOID_PIN_REQUIRED',
            error: 'مطلوب رمز المشرف (PIN) لإلغاء الفواتير',
          });
        }
        return res.status(401).json({
          success: false,
          code: 'INVALID_SUPERVISOR_PIN',
          error: 'رمز المشرف غير صحيح',
        });
      }
    }

    const normalizedKey = idempotencyKey.trim();
    const normalizedReason = normalizeCancelReason(reason);

    const respondDuplicate = cancellation => {
      const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(cancellation.invoiceId);
      const parsedMeta = cancellation.metadata ? safeJsonParse(cancellation.metadata, {}) : {};
      return res.json({
        success: true,
        duplicate: true,
        invoice: parseDocJsonFields(doc),
        cancellation,
        reversal: parsedMeta.reversal || null,
        manualRefundRequired: Boolean(parsedMeta.reversal?.bankCents > 0),
      });
    };

    const seen = db
      .prepare('SELECT * FROM invoice_cancellations WHERE idempotencyKey = ?')
      .get(normalizedKey);
    if (seen) return respondDuplicate(seen);

    try {
      let cancelResult;

      db.transaction(() => {
        cancelResult = cancelSaleInvoice(db, {
          invoiceId,
          idempotencyKey: normalizedKey,
          reason: normalizedReason,
          actor: req.user?.username || 'unknown',
          reqUser: req.user,
          reqIp: req.ip,
        });
      })();

      if (cancelResult.duplicate) {
        return respondDuplicate(cancelResult.cancellation);
      }

      logAudit(
        req.user ? req.user.username : 'system',
        'INVOICE_CANCEL',
        'document',
        invoiceId,
        {
          idempotencyKey: normalizedKey,
          reason: normalizedReason,
          cancellationId: cancelResult.cancellation?.id,
          previousStatus: cancelResult.cancellation?.previousStatus,
          reversal: cancelResult.reversal,
          manualRefundRequired: cancelResult.manualRefundRequired,
        },
        req.ip
      );

      if (cancelResult.restockedProducts && cancelResult.restockedProducts.length > 0) {
        io.emit('products_delta', cancelResult.restockedProducts);
      }
      if (cancelResult.invoice?.id) {
        emitDocumentsDelta(io, [cancelResult.invoice]);
        emitLedgerDelta(io, db, cancelResult.invoice.id);
      }
      io.emit('invoice_cancelled', {
        invoiceId,
        cancellation: cancelResult.cancellation,
        document: cancelResult.invoice,
      });
      if (cancelResult.customerUpdated) {
        emitCustomersDelta(io, [cancelResult.customerUpdated]);
      }
      if (broadcastLiveTicker) broadcastLiveTicker();

      return res.json({
        success: true,
        duplicate: false,
        invoice: parseDocJsonFields(cancelResult.invoice),
        cancellation: cancelResult.cancellation,
        reversal: cancelResult.reversal,
        manualRefundRequired: cancelResult.manualRefundRequired,
      });
    } catch (error) {
      if (isStockLedgerError(error)) {
        return res.status(500).json({
          success: false,
          code: 'LEDGER_WRITE_FAILED',
          error: 'فشل عكس حركة المخزون لإلغاء الفاتورة؛ تم إلغاء العملية بالكامل.',
        });
      }

      if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
        const again = db
          .prepare('SELECT * FROM invoice_cancellations WHERE idempotencyKey = ?')
          .get(normalizedKey);
        if (again) return respondDuplicate(again);
      }

      if (error.status) {
        return res.status(error.status).json({
          success: false,
          code: error.code,
          error: error.message,
        });
      }

      console.error('Cancel Invoice Error:', error);
      return res.status(500).json({ success: false, error: 'Cancel invoice failed' });
    }
  })
);

// 🚀 نقطة الدفع (ACID Transaction + Delta Sync)
// [NEW ENDPOINT FOR PHASE 5]
router.post('/returns', requireRole('admin', 'manager'), lockDateGuard, (req, res) => {
  let { originalDocId, items, refundMethod, reason, idempotencyKey } = req.body;
  if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });
  if (!originalDocId) return res.status(400).json({ error: 'originalDocId required' });
  if (!Array.isArray(items) || items.length === 0)
    return res.status(400).json({ error: 'items array required' });

  // 1) Idempotency check (short-circuit)
  const seen = db.prepare('SELECT id FROM documents WHERE idempotencyKey = ?').get(idempotencyKey);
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
    return res.json({ success: true, duplicate: true, document: doc });
  }

  try {
    let resultDoc;
    let updatedProducts = [];

    db.transaction(() => {
      // 2) Validate original document
      const origDoc = db
        .prepare('SELECT * FROM documents WHERE id = ? AND type = ?')
        .get(originalDocId, 'sale');
      if (!origDoc) throw new Error('Original sale document not found or invalid');

      if (origDoc.status === 'cancelled') {
        const err = new Error('Cannot return items from a cancelled invoice');
        err.code = 'INVOICE_CANCELLED';
        throw err;
      }

      // 2.1) 24-Hour Time Limit Check (Fail-Closed, Deterministic UTC)
      const rawDate = origDoc.date || origDoc.createdAt;
      const saleDate = parseSaleTimestampUtc(rawDate);
      const now = Date.now();
      const oneDayMs = 24 * 60 * 60 * 1000;
      if (isNaN(saleDate) || saleDate <= 0 || now - saleDate > oneDayMs) {
        const err = new Error(
          'Return period expired: returns are only allowed within 24 hours of purchase'
        );
        err.code = 'RETURN_PERIOD_EXPIRED';
        throw err;
      }

      const origMetadata = safeJsonParse(origDoc.metadata, {});
      let forcedCreditOverride = false;
      let targetCustomer = null;
      if (origMetadata.customerId) {
        targetCustomer = db
          .prepare(
            'SELECT currentDebt, currentDebtCents, creditBalance, creditBalanceCents FROM customers WHERE id = ?'
          )
          .get(origMetadata.customerId);
        const debt = targetCustomer
          ? readMoneyCents(targetCustomer, 'currentDebtCents', 'currentDebt')
          : 0;
        if (debt > 0) {
          if (refundMethod !== 'credit') {
            forcedCreditOverride = true;
          }
          refundMethod = 'credit'; // Force credit deduction if customer has outstanding debt
        }
      }
      const _parsed = safeJsonParse(origDoc.details, {});
      const origItems = Array.isArray(_parsed) ? _parsed : _parsed.cart || [];

      let refundAmountCents = 0;
      let cogsAmountCents = 0;
      const returnDetails = [];
      const stockUpdates = [];

      // 3) Recompute on server
      // Pre-aggregate requested quantities per productId
      const requestedQtyByProduct = new Map();
      items.forEach(reqItem => {
        const { productId, returnQty } = reqItem;
        if (!productId || typeof returnQty !== 'number' || returnQty <= 0) {
          throw new Error('Invalid return item format');
        }
        const prodKey = String(productId);
        requestedQtyByProduct.set(prodKey, (requestedQtyByProduct.get(prodKey) || 0) + returnQty);
      });

      // Query prior returns for this sale document
      const priorReturnDocs = db
        .prepare(
          "SELECT id, status, amount, amountCents, details, metadata FROM documents WHERE type = 'return' AND json_valid(details) = 1 AND json_extract(details, '$.originalDocId') = ?"
        )
        .all(originalDocId);
      const priorReturnedByProduct = new Map();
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
              const cash = acctTotals.get('Cash');
              const ar = acctTotals.get('AccountsReceivable');
              const settle = cash || ar;
              if (
                !sr ||
                sr.debitCents !== docRefundCents ||
                !settle ||
                settle.creditCents !== docRefundCents
              ) {
                reversalProven = false;
              }
            }
            const cogsT = acctTotals.get('COGS');
            const invT = acctTotals.get('Inventory');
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
                if (!st || Math.abs(st.posQty - expectedQty) > EPS || Math.abs(st.netQty) > EPS) {
                  reversalProven = false;
                  break;
                }
              }
            }
          }

          if (!reversalProven) {
            hasAmbiguousPriorReturn = true;
            for (const [pk, q] of docItemQtyByProduct.entries()) {
              priorReturnedByProduct.set(pk, (priorReturnedByProduct.get(pk) || 0) + q);
            }
          }
          continue;
        }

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
        });
      }

      // Pre-validate aggregated return quantities against original sale quantities
      for (const [prodKey, totalRequestedQty] of requestedQtyByProduct.entries()) {
        const saleLines = origItems.filter(
          d => String(d.id) === prodKey || String(d.productId) === prodKey
        );
        if (saleLines.length === 0) throw new Error(`Product ${prodKey} was not in original sale`);

        let origQty = 0;
        saleLines.forEach(line => {
          origQty += line.qty || 1;
        });

        if (totalRequestedQty > origQty + EPS)
          throw new Error(`Cannot return more than sold for product ${prodKey}`);

        const priorQty = priorReturnedByProduct.get(prodKey) || 0;
        if (priorQty + totalRequestedQty > origQty + EPS) {
          throw new Error(`Cumulative return exceeds sold qty for product ${prodKey}`);
        }
      }

      // Validate original sale COGS and prior return COGS evidence across the whole invoice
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
      let saleRevenueCreditCents = 0;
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
        if (r.account === 'SalesRevenue') {
          saleRevenueCreditCents += cCents - dCents;
        }
      }
      const origDocAmountCents = readMoneyCents(origDoc, 'amountCents', 'amount');
      if (
        totalSaleDebitCents !== totalSaleCreditCents ||
        (origDocAmountCents > 0 && saleRevenueCreditCents <= 0)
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
        if (!Number.isFinite(dCents) || !Number.isFinite(cCents) || dCents < 0 || cCents !== 0) {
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
        if (!Number.isFinite(dCents) || !Number.isFinite(cCents) || cCents < 0 || dCents !== 0) {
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
        const err = new Error('Prior return lineCogsCents does not match proportional sale cost');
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
        const srRows = rLedger.filter(row => row.account === 'SalesRevenue');
        const settleRows = rLedger.filter(
          row => row.account === 'Cash' || row.account === 'AccountsReceivable'
        );
        if (pr.docRefundCents > 0 && (srRows.length === 0 || settleRows.length === 0)) {
          const err = new Error('Incomplete prior return revenue or settlement ledger entries');
          err.code = 'AMBIGUOUS_RETURN_COGS';
          throw err;
        }
        let srDebitCents = 0;
        for (const row of srRows) {
          const dCents = readMoneyCents(row, 'debitCents', 'debit');
          const cCents = readMoneyCents(row, 'creditCents', 'credit');
          if (!Number.isFinite(dCents) || !Number.isFinite(cCents) || dCents < 0 || cCents !== 0) {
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
          if (!Number.isFinite(dCents) || !Number.isFinite(cCents) || cCents < 0 || dCents !== 0) {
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
        const invRows = rLedger.filter(row => row.account === 'Inventory');
        let docCogsCreditCents = 0;
        for (const row of cogsRows) {
          const dCents = readMoneyCents(row, 'debitCents', 'debit');
          const cCents = readMoneyCents(row, 'creditCents', 'credit');
          if (!Number.isFinite(dCents) || !Number.isFinite(cCents) || cCents < 0 || dCents !== 0) {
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
          if (!Number.isFinite(dCents) || !Number.isFinite(cCents) || dCents < 0 || cCents !== 0) {
            const err = new Error('Invalid prior return Inventory ledger entry');
            err.code = 'AMBIGUOUS_RETURN_COGS';
            throw err;
          }
          docInvDebitCents += dCents;
        }

        priorLedgerCogsCents += docCogsCreditCents;
        priorLedgerInvCents += docInvDebitCents;

        if (cogsRows.length > 0 !== invRows.length > 0 || docCogsCreditCents !== docInvDebitCents) {
          if (
            docCogsCreditCents > salePostedCogsCents ||
            docInvDebitCents > salePostedCogsCents ||
            priorLedgerCogsCents > salePostedCogsCents ||
            priorLedgerInvCents > salePostedCogsCents
          ) {
            const err = new Error('Prior returns have already over-reversed COGS in the ledger');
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

      const expectedPriorLedgerCogsCents = Math.min(
        salePostedCogsCents,
        ceilToDinarCents(priorCumulativeCogsCents)
      );
      if (priorLedgerCogsCents > salePostedCogsCents || priorLedgerInvCents > salePostedCogsCents) {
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

      const runningReturnedByProduct = new Map();

      items.forEach(reqItem => {
        const { productId, returnQty } = reqItem;
        const prodKey = String(productId);

        const saleLines = origItems.filter(
          d => String(d.id) === prodKey || String(d.productId) === prodKey
        );
        if (saleLines.length === 0)
          throw new Error(`Product ${productId} was not in original sale`);
        if (saleLines.some(l => l.cost === undefined))
          throw new Error('Original sale line missing cost');

        let originalQty = 0;
        let paidLineTotalCents = 0;
        let totalCostCents = 0;
        let firstItemName = saleLines[0].name;
        let usedFallback = false;

        saleLines.forEach(line => {
          const lQty = line.qty || 1;
          originalQty += lQty;

          const lPriceCents = readJsonMoneyCents(line, 'priceCents', 'price');
          if (line.effectiveLineTotalCents !== undefined && line.effectiveLineTotalCents !== null) {
            paidLineTotalCents += Math.round(Number(line.effectiveLineTotalCents));
          } else {
            paidLineTotalCents += mulCents(lPriceCents, lQty);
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
          refundedAfterCents = paidLineTotalCents; // full return: exact remainder, no leak
        } else {
          refundedAfterCents = Math.min(
            paidLineTotalCents,
            ceilToDinarCents((paidLineTotalCents * cumulativeQty) / originalQty)
          );
        }

        let lineRefundCents = refundedAfterCents - refundedBeforeCents;
        // safety cap
        lineRefundCents = Math.max(
          0,
          Math.min(lineRefundCents, paidLineTotalCents - refundedBeforeCents)
        );

        // COGS Proportional Rounding
        const cogsRefundedBeforeCents = Math.round(
          (totalCostCents * priorReturnedQty) / originalQty
        );
        let cogsRefundedAfterCents;
        if (cumulativeQty >= originalQty - EPS) {
          cogsRefundedAfterCents = totalCostCents; // full return exact remainder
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
          refundPrice: fromCents(Math.round(lineRefundCents / returnQty)), // average unit refund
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
      const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 16);

      // 4) Update Stock & Stock Ledger
      const updateStockStmt = db.prepare(
        'UPDATE products SET shopStock = shopStock + ? WHERE id = ?'
      );
      const upsertDailySalesReturn = db.prepare(
        'INSERT INTO product_daily_sales (productId, date, qty) VALUES (?, ?, ?) ON CONFLICT(productId, date) DO UPDATE SET qty = qty + excluded.qty'
      );
      const getProductStmt = db.prepare('SELECT * FROM products WHERE id = ?');
      const todayStr = nowStr.substring(0, 10);

      stockUpdates.forEach(update => {
        const prod = getProductStmt.get(update.productId);
        if (!prod) {
          throw new Error(`Product ${update.productId} not found`);
        }

        const { isComposite, components: resolvedComponents } = resolveSaleCompositeComponents(db, {
          origDocId: originalDocId,
          origItems,
          saleLines: update.saleLines || [],
          productRow: prod,
        });

        if (isComposite) {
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
              comp.costCents ?? subProd.buyPriceCents ?? Math.round((subProd.buyPrice || 0) * 100);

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

      // 5) Create Reversing Ledger Entries (All POSITIVE)
      const insertLedger = db.prepare(
        'INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      const txTime = Date.now();
      const refundCents = toCents(refundAmount);
      const cogsCents = toCents(cogsAmount);

      // Reverse Sale: SalesRevenue Debit, Cash/AR Credit
      const creditAccount = refundMethod === 'credit' ? 'AccountsReceivable' : 'Cash';
      if (refundAmount > 0) {
        insertLedger.run(
          `LED-${txTime}-SR`,
          nowStr,
          'SalesRevenue',
          refundAmount,
          0,
          refundCents,
          0,
          'إرجاع مبيعات',
          docId
        );
        insertLedger.run(
          `LED-${txTime}-CR`,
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

      // Reverse COGS: Inventory Debit, COGS Credit
      if (cogsAmount > 0) {
        insertLedger.run(
          `LED-${txTime}-INV`,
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
          `LED-${txTime}-COGS`,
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

      // 6) Create Document
      const docDetails = {
        originalDocId,
        reason: reason || 'إرجاع مبيعات',
        items: returnDetails,
      };

      const returnMetadata = {
        ...safeJsonParse(origDoc.metadata, {}),
        refundMethod,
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
      const shiftLookupId = verifiedActorId ?? candidateActorId;
      const shift = shiftLookupId
        ? new (require('../repositories/shifts.repository').ShiftsRepository)(
            db
          ).findOpenShiftForCashier(shiftLookupId)
        : undefined;
      if (shift) returnMetadata.shiftId = shift.id;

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

      db.prepare(
        'INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata, idempotencyKey, cashier_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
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
        verifiedActorId
      );

      if (stockUpdates.length > 0) {
        const insertDocItem = db.prepare(
          `INSERT INTO document_items (id, document_id, product_id, quantity, unit_price_cents, total_cents, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        );
        const itemCreatedAt = new Date().toISOString();
        stockUpdates.forEach((u, idx) => {
          const lineRefundCents = Number(u.lineRefundCents || 0);
          const unitPriceCents = u.returnQty > 0 ? Math.round(lineRefundCents / u.returnQty) : 0;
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

      // 7) Adjust Customer Balances if AR & always reduce lifetimeValue on customer return
      if (origMetadata.customerId) {
        const freshCust = db
          .prepare(
            'SELECT currentDebt, currentDebtCents, creditBalance, creditBalanceCents, lifetimeValue, lifetimeValueCents FROM customers WHERE id = ?'
          )
          .get(origMetadata.customerId);
        if (freshCust) {
          const currentLtvCents = readMoneyCents(freshCust, 'lifetimeValueCents', 'lifetimeValue');
          const newLtvCents = Math.max(0, currentLtvCents - refundAmountCents);

          if (refundMethod === 'credit') {
            const currentDebtCents = readMoneyCents(freshCust, 'currentDebtCents', 'currentDebt');
            const currentCreditBalanceCents = readMoneyCents(
              freshCust,
              'creditBalanceCents',
              'creditBalance'
            );

            const debtDeductionCents = Math.min(refundAmountCents, currentDebtCents);
            const excessCreditCents = refundAmountCents - debtDeductionCents;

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
        }
      }

      // idem.record(idempotencyKey, docId);
    })();

    // 8) Socket Emission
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
    });
  } catch (error) {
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
    console.error('Return Error:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

// ==========================================
// ↩️ المرتجع السريع من نقطة البيع (POS Quick Return without negative checkout quantities)
// ==========================================
router.post(
  '/returns/quick',
  requireRole('admin', 'manager', 'cashier'),
  lockDateGuard,
  asyncHandler(async (req, res) => {
    const {
      cart,
      customerId,
      refundMethod: rawRefundMethod,
      paymentMethod,
      reason,
      idempotencyKey,
      globalDiscount,
      globalDiscountCents,
    } = req.body || {};

    if (!idempotencyKey) {
      return res.status(400).json({ error: 'idempotencyKey required' });
    }
    if (!Array.isArray(cart) || cart.length === 0) {
      return res.status(400).json({ error: 'cart items array required' });
    }

    const seen = db
      .prepare('SELECT id FROM documents WHERE idempotencyKey = ?')
      .get(idempotencyKey);
    if (seen) {
      return res.json({
        success: true,
        duplicate: true,
        document: parseDocJsonFields(
          db.prepare('SELECT * FROM documents WHERE id = ?').get(seen.id)
        ),
      });
    }

    try {
      let resultDoc;
      let updatedProducts = [];

      db.transaction(() => {
        const docId = 'DOC-RET-' + crypto.randomUUID();
        const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 16);
        const todayStr = nowStr.substring(0, 10);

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

        for (const item of cart) {
          let prod = getProduct.get(item.id);
          if (!prod) {
            try {
              const redirect = db
                .prepare('SELECT target_id FROM product_merge_redirects WHERE source_id = ?')
                .get(item.id);
              if (redirect) {
                prod = getProduct.get(redirect.target_id);
              }
            } catch {
              /* ignore redirect lookup error */
            }
          }
          if (!prod && item.barcode) {
            prod = db.prepare('SELECT * FROM products WHERE barcode = ? LIMIT 1').get(item.barcode);
          }
          if (!prod) throw new AppError(`Product ${item.id} not found`, 404, 'PRODUCT_NOT_FOUND');

          const qty = assertValidQty({ ...item, productBarcode: prod.barcode });
          let lineSellCents = requireCents(prod, 'sellPriceCents', `منتج ${prod.name}`);
          if (item.priceCents !== undefined || item.price !== undefined) {
            lineSellCents =
              item.priceCents !== undefined ? Number(item.priceCents) : toCents(item.price);
          }
          const lineBuyCents = requireCents(prod, 'buyPriceCents', `منتج ${prod.name}`);

          subtotalCents = addCents(subtotalCents, mulCents(lineSellCents, qty));
          totalCogsCents = addCents(totalCogsCents, mulCents(lineBuyCents, qty));
          parsedLines.push({ prod, qty, lineSellCents, lineBuyCents });
        }

        const discountCents =
          globalDiscountCents !== undefined
            ? Number(globalDiscountCents) || 0
            : toCents(globalDiscount || 0);
        if (discountCents < 0 || discountCents > subtotalCents) {
          throw new AppError('Invalid return discount amount', 400, 'INVALID_DISCOUNT');
        }

        const netBeforeRoundCents = subCents(subtotalCents, discountCents);
        const settlement = settleTotalCents(netBeforeRoundCents);
        const refundAmountCents = settlement.settledTotalCents;
        const ledgerCogsCents = ceilToDinarCents(totalCogsCents);

        const lineSubtotals = parsedLines.map(l => mulCents(l.lineSellCents, l.qty));
        const lineDiscounts = allocateDiscountCents(lineSubtotals, discountCents);
        const discountedTotals = lineSubtotals.map((s, i) => subCents(s, lineDiscounts[i]));
        const allocatedRefunds = allocateWholeDinarLineTotals(discountedTotals, refundAmountCents);

        let refundMethod =
          rawRefundMethod === 'credit' || paymentMethod === 'credit' ? 'credit' : 'cash';
        let customerRow = null;
        if (customerId) {
          customerRow = db.prepare('SELECT * FROM customers WHERE id = ?').get(customerId);
          if (customerRow) {
            const curDebt = readMoneyCents(customerRow, 'currentDebtCents', 'currentDebt');
            if (curDebt > 0) refundMethod = 'credit';
          }
        }

        const returnDetails = [];
        parsedLines.forEach((line, idx) => {
          const { prod, qty, lineBuyCents } = line;
          const lineRefundCents = allocatedRefunds[idx] ?? 0;
          const lineCogsCents = mulCents(lineBuyCents, qty);

          let meta = safeJsonParse(prod.metadata, {});
          const isComposite = meta.isComposite === true && Array.isArray(meta.components);

          if (isComposite) {
            updateDailySalesReturn.run(qty, prod.id, todayStr);
            meta.components.forEach(comp => {
              const subProd = getProduct.get(comp.productId);
              if (!subProd)
                throw new AppError(`Composite component ${comp.productId} not found`, 404);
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
          });
        });

        const refundAmount = fromCents(refundAmountCents);
        const cogsAmount = fromCents(ledgerCogsCents);
        const txTime = Date.now();
        const insertLedger = db.prepare(
          'INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        const creditAccount = refundMethod === 'credit' ? 'AccountsReceivable' : 'Cash';
        if (refundAmountCents > 0) {
          insertLedger.run(
            `LED-${txTime}-SR`,
            nowStr,
            'SalesRevenue',
            refundAmount,
            0,
            refundAmountCents,
            0,
            'إرجاع مبيعات (نقطة البيع)',
            docId
          );
          insertLedger.run(
            `LED-${txTime}-CR`,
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
            `LED-${txTime}-INV`,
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
            `LED-${txTime}-COGS`,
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

        const candidateActorId = req?.user?.id ?? req?.user?.uid ?? null;
        const verifiedActorId =
          candidateActorId !== null &&
          candidateActorId !== undefined &&
          db.prepare('SELECT 1 FROM users WHERE id = ?').get(candidateActorId)
            ? candidateActorId
            : null;
        const shiftLookupId = verifiedActorId ?? candidateActorId;
        const shift = shiftLookupId
          ? new (require('../repositories/shifts.repository').ShiftsRepository)(
              db
            ).findOpenShiftForCashier(shiftLookupId)
          : undefined;

        const docDetails = {
          source: 'POS Quick Return',
          reason: reason || 'مرتجع سريع من نقطة البيع',
          items: returnDetails,
        };
        const returnMetadata = {
          refundMethod,
          ...(customerId ? { customerId: Number(customerId) } : {}),
          ...(shift ? { shiftId: shift.id } : {}),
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
        };

        db.prepare(
          'INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata, idempotencyKey, cashier_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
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
          verifiedActorId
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

        if (customerRow) {
          const curLtvCents = readMoneyCents(customerRow, 'lifetimeValueCents', 'lifetimeValue');
          const nextLtvCents = Math.max(0, curLtvCents - refundAmountCents);
          if (refundMethod === 'credit') {
            const curDebt = readMoneyCents(customerRow, 'currentDebtCents', 'currentDebt');
            const curCred = readMoneyCents(customerRow, 'creditBalanceCents', 'creditBalance');
            const debtDed = Math.min(refundAmountCents, curDebt);
            const excess = refundAmountCents - debtDed;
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
              customerId
            );
          } else {
            db.prepare(
              'UPDATE customers SET lifetimeValue = ?, lifetimeValueCents = ? WHERE id = ?'
            ).run(fromCents(nextLtvCents), nextLtvCents, customerId);
          }
        }

        logAudit(
          req.user ? req.user.username : 'system',
          'RETURN_QUICK',
          'document',
          docId,
          {
            amount: refundAmount,
            items: returnDetails.map(i => ({ id: i.productId, qty: i.returnQty })),
          },
          req.ip
        );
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
      broadcastLiveTicker();

      return res.json({ success: true, document: resultDoc, products: updatedProducts });
    } catch (error) {
      if (isStockLedgerError(error)) {
        return res
          .status(500)
          .json({ error: 'فشل تسجيل حركة المخزون للمرتجع السريع.', code: 'LEDGER_WRITE_FAILED' });
      }
      if (error instanceof AppError) {
        return res
          .status(error.statusCode)
          .json({ success: false, code: error.code, error: error.message });
      }
      if (error && error.code === 'INVALID_QTY') {
        return res.status(400).json({ success: false, code: 'INVALID_QTY', error: error.message });
      }
      if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
        const again = db
          .prepare('SELECT id FROM documents WHERE idempotencyKey = ?')
          .get(idempotencyKey);
        if (again) {
          return res.json({
            success: true,
            duplicate: true,
            document: parseDocJsonFields(
              db.prepare('SELECT * FROM documents WHERE id = ?').get(again.id)
            ),
          });
        }
      }
      return res.status(500).json({ success: false, error: error.message });
    }
  })
);

router.post(
  '/checkout',
  requireRole('admin', 'manager', 'cashier'),
  lockDateGuard,
  validateCheckout,
  asyncHandler(async (req, res) => {
    try {
      const { isPosRemoteLocked } = require('./phoneRoutes');
      if (isPosRemoteLocked(db)) {
        return res.status(423).json({
          success: false,
          code: 'POS_REMOTE_LOCKED',
          error: 'نقطة البيع مقفلة عن بُعد من طرف المدير (POS is remotely locked)',
        });
      }
      const result = posService.createSale(req.body, { db, req, io, broadcastLiveTicker });
      res.json(result);
    } catch (err) {
      if (isStockLedgerError(err)) {
        return res.status(500).json({
          error:
            'فشل تسجيل حركة المخزون في الدفتر؛ تم إلغاء عملية البيع بالكامل لضمان سلامة المخزون.',
          code: 'LEDGER_WRITE_FAILED',
        });
      }
      if (err instanceof AppError) {
        const payload = { error: err.message, code: err.code };
        if (err.field) payload.field = err.field;
        if (err.value !== undefined) payload.value = err.value;
        if (err.code === 'INSUFFICIENT_STOCK') {
          payload.success = false;
          payload.productId = err.productId;
          payload.productName = err.productName;
          payload.available = err.available;
          payload.requested = err.requested;
        } else if (err.code === 'INVALID_QTY') {
          payload.success = false;
          payload.productId = err.productId;
        } else if (err.code === 'CARD_PAYMENT_EXCEEDS_TOTAL') {
          payload.success = false;
        } else if (err.code === 'PRICE_BELOW_COST') {
          payload.success = false;
          payload.productId = err.productId;
          payload.productName = err.productName;
          payload.customPriceCents = err.customPriceCents;
          payload.buyCostCents = err.buyCostCents;
        } else if (err.code === 'UNDERPAID_ANONYMOUS') {
          payload.shortfall = err.shortfall;
        } else if (err.code === 'CREDIT_LIMIT_EXCEEDED') {
          payload.success = false;
          payload.creditLimit = err.creditLimit;
          payload.projectedDebt = err.projectedDebt;
        } else if (err.code === 'CUSTOMER_BLACKLISTED') {
          payload.success = false;
        }
        res.status(err.statusCode || 400).json(payload);
      } else {
        throw err;
      }
    }
  })
);

// ==========================================
// 🅿️ السلال المعلقة (Parked Sales)
// ==========================================
router.post(
  '/parked-sales',
  requireAuth,
  requireRole('admin', 'manager', 'cashier'),
  (req, res) => {
    try {
      const body = req.body || {};
      const customer = body.customer !== undefined ? body.customer : null;
      const cart = Array.isArray(body.cart) ? body.cart : null;
      const note = typeof body.note === 'string' ? body.note : '';

      if (!cart || cart.length === 0) {
        return res.status(400).json({ success: false, error: 'cart must be a non-empty array' });
      }

      for (const item of cart) {
        const prodId = item?.productId || item?.id;
        const hasProductId = prodId !== undefined && prodId !== null && prodId !== '';
        const qty = item?.quantity ?? item?.qty;
        const hasValidQty = typeof qty === 'number' && Number.isFinite(qty) && qty > 0;
        if (!hasProductId || !hasValidQty) {
          return res.status(400).json({ success: false, error: 'invalid cart item' });
        }
      }

      const getProduct = db.prepare(
        'SELECT id, sellPriceCents, sellPrice FROM products WHERE id = ?'
      );
      let amountCents = 0;
      for (const item of cart) {
        const prodId = item.productId || item.id;
        const qty = item.quantity ?? item.qty;
        const prod = getProduct.get(prodId);
        if (!prod) {
          return res.status(400).json({ success: false, error: `Product ${prodId} not found` });
        }
        const priceCents = readMoneyCents(prod, 'sellPriceCents', 'sellPrice') ?? 0;
        amountCents += mulCents(priceCents, qty);
      }

      const id = 'PARK-' + crypto.randomUUID();
      const nowIso = new Date().toISOString();
      const details = JSON.stringify({ customer, cart, note });
      const metadata = JSON.stringify({ cashier: req.user?.username || 'cashier' });
      const amount = Math.round(amountCents / 100);

      db.prepare(
        `INSERT INTO documents (id, type, date, amount, status, details, metadata, amountCents)
         VALUES (?, 'parked_sale', ?, ?, 'open', ?, ?, ?)`
      ).run(id, nowIso, amount, details, metadata, amountCents);

      io.emit('parked_sale:created', { id, customer, amountCents, date: nowIso });

      return res.status(201).json({ success: true, id, amountCents, date: nowIso });
    } catch (error) {
      console.error('Park Sale Error:', error);
      return res.status(500).json({ success: false, error: error?.message || 'Park sale failed' });
    }
  }
);

router.get('/parked-sales', requireAuth, requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const rows = db
      .prepare(
        `SELECT id, type, date, status, details, metadata, amountCents FROM documents WHERE type = 'parked_sale' AND status = 'open' ORDER BY date DESC LIMIT 50`
      )
      .all();
    return res.json({ success: true, parkedSales: (rows || []).map(parseDocJsonFields) });
  } catch (error) {
    console.error('Get Parked Sales Error:', error);
    return res.status(500).json({ success: false, error: error?.message || 'Fetch failed' });
  }
});

router.delete(
  '/parked-sales/:id',
  requireAuth,
  requireRole('admin', 'manager', 'cashier'),
  (req, res) => {
    try {
      const id = req.params?.id;
      if (!id) {
        return res.status(400).json({ success: false, error: 'id required' });
      }
      // Soft-delete: transition status only, row is preserved for audit history.
      const result = db
        .prepare(
          `UPDATE documents SET status = 'restored' WHERE id = ? AND type = 'parked_sale' AND status = 'open'`
        )
        .run(id);
      if (!result || result.changes === 0) {
        return res
          .status(404)
          .json({ success: false, error: 'Parked sale not found or already processed' });
      }
      io.emit('parked_sale:removed', { id });
      return res.json({ success: true, id });
    } catch (error) {
      console.error('Remove Parked Sale Error:', error);
      return res.status(500).json({ success: false, error: error?.message || 'Remove failed' });
    }
  }
);

module.exports = { router, setIo };
