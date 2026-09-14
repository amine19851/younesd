const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const EPS = 1e-6;
const { db, recordStockLedgerEntry } = require('../db');
const { requireRole, requireAuth } = require('../middleware/auth');
const { validateCheckout } = require('../middleware/validate');
const { idem } = require('../services/idempotencyService');
const { logAudit } = require('../services/auditService');
const {
  toCents,
  fromCents,
  mulCents,
  subCents,
  readMoneyCents,
  readJsonMoneyCents,
} = require('../money');
const { allocateDiscountCents } = require('../discountAllocation');
const {
  settleTotalCents,
  allocateWholeDinarLineTotals,
  ceilToDinarCents,
} = require('../settlementRounding');
const checkoutLogic = require('../checkoutLogic');
const { assertValidQty, evaluateLineStock, InsufficientStockError } = require('../checkoutGuards');
const { asyncHandler } = require('../middleware/asyncHandler');
const socketService = require('../services/socketService');
const { activeClients } = socketService;
const { getLiveTickerData } = require('../services/statsService');
const {
  rejectNonWholeDinars,
  ledgerAmountFields,
  validateFinancials,
} = require('./treasuryRoutes');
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

function isCancelableInvoice(doc) {
  if (!doc) return false;
  // Scope is Sales Invoice cancellation only. Returns/payments/cashflow/purchases use their own workflows.
  return doc.type === 'sale';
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
    const today = new Date().toISOString().split('T')[0]; // YYYY-MM-DD
    // نجمع المدخلات السالبة (مبيعات) من مخزن المحل فقط
    const row = db
      .prepare(
        `
      SELECT
        COALESCE(SUM(ABS(qty_change) * COALESCE(valuationRateCents, CAST(ROUND(valuation_rate * 100) AS INTEGER))), 0) AS totalCents,
        COUNT(DISTINCT voucher_ref)                         AS count
      FROM stock_ledger
      WHERE location = 'shop'
        AND qty_change < 0
        AND voucher_type = 'Sales Invoice'
        AND date(posting_date) = ?
    `
      )
      .get(today);
    res.json({ total: fromCents(row?.totalCents || 0), count: row?.count || 0, date: today });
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
  (req, res) => {
    const { invoiceId } = req.params;
    const { idempotencyKey, reason } = req.body || {};

    if (!idempotencyKey || typeof idempotencyKey !== 'string' || !idempotencyKey.trim()) {
      return res.status(400).json({
        success: false,
        code: 'VALIDATION_ERROR',
        error: 'idempotencyKey required',
      });
    }

    const normalizedKey = idempotencyKey.trim();
    const normalizedReason = normalizeCancelReason(reason);

    const respondDuplicate = cancellation => {
      const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(cancellation.invoiceId);
      return res.json({
        success: true,
        duplicate: true,
        invoice: parseDocJsonFields(doc),
        cancellation,
      });
    };

    const seen = db
      .prepare('SELECT * FROM invoice_cancellations WHERE idempotencyKey = ?')
      .get(normalizedKey);
    if (seen) return respondDuplicate(seen);

    try {
      let updatedDoc;
      let cancellation;

      db.transaction(() => {
        const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(invoiceId);
        if (!doc) {
          const err = new Error('Invoice not found');
          err.status = 404;
          err.code = 'INVOICE_NOT_FOUND';
          throw err;
        }

        if (!isCancelableInvoice(doc)) {
          const err = new Error('Only sale invoices can be cancelled');
          err.status = 400;
          err.code = 'INVOICE_NOT_CANCELABLE';
          throw err;
        }

        if (doc.status === 'cancelled' || doc.cancelledAt) {
          const existingForInvoice = db
            .prepare(
              'SELECT * FROM invoice_cancellations WHERE invoiceId = ? ORDER BY cancelledAt ASC LIMIT 1'
            )
            .get(invoiceId);

          if (existingForInvoice) {
            cancellation = existingForInvoice;
            updatedDoc = db.prepare('SELECT * FROM documents WHERE id = ?').get(invoiceId);
            return;
          }

          const err = new Error('Invoice already cancelled');
          err.status = 409;
          err.code = 'INVOICE_ALREADY_CANCELLED';
          throw err;
        }

        const cancellationId = 'CANCEL-' + crypto.randomUUID();
        const nowStr = new Date().toISOString();
        const actor = req.user?.username || 'unknown';
        const metadata = {
          ip: req.ip || null,
          userRole: req.user?.role || null,
          userId: req.user?.uid || null,
        };

        db.prepare(
          `INSERT INTO invoice_cancellations
            (id, invoiceId, idempotencyKey, reason, cancelledBy, cancelledAt, previousStatus, metadata)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          cancellationId,
          invoiceId,
          normalizedKey,
          normalizedReason,
          actor,
          nowStr,
          doc.status || null,
          JSON.stringify(metadata)
        );

        db.prepare(
          `UPDATE documents
           SET status = 'cancelled',
               cancelledAt = ?,
               cancelledBy = ?,
               cancelReason = ?,
               cancelIdempotencyKey = ?
           WHERE id = ?`
        ).run(nowStr, actor, normalizedReason, normalizedKey, invoiceId);

        updatedDoc = db.prepare('SELECT * FROM documents WHERE id = ?').get(invoiceId);
        cancellation = db
          .prepare('SELECT * FROM invoice_cancellations WHERE id = ?')
          .get(cancellationId);
      })();

      logAudit(
        req.user ? req.user.username : 'system',
        'INVOICE_CANCEL',
        'document',
        invoiceId,
        {
          idempotencyKey: normalizedKey,
          reason: normalizedReason,
          cancellationId: cancellation?.id,
          previousStatus: cancellation?.previousStatus,
        },
        req.ip
      );

      io.emit('documents_updated', db.prepare('SELECT * FROM documents').all());
      io.emit('invoice_cancelled', {
        invoiceId,
        cancellation,
        document: updatedDoc,
      });
      if (broadcastLiveTicker) broadcastLiveTicker();

      return res.json({
        success: true,
        duplicate: false,
        invoice: parseDocJsonFields(updatedDoc),
        cancellation,
      });
    } catch (error) {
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
  }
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
  const seen = idem.find(idempotencyKey);
  if (seen) return respondDuplicate(seen.document_id);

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
      items.forEach(reqItem => {
        const { productId, returnQty } = reqItem;
        if (!productId || typeof returnQty !== 'number' || returnQty <= 0) {
          throw new Error('Invalid return item format');
        }

        const saleLines = origItems.filter(
          d => String(d.id) === String(productId) || String(d.productId) === String(productId)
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

        if (returnQty > originalQty + EPS)
          throw new Error(`Cannot return more than sold for product ${productId}`);

        const priorReturnDocs = db
          .prepare("SELECT details FROM documents WHERE type = 'return'")
          .all();
        let priorReturnedQty = 0;
        for (const r of priorReturnDocs) {
          try {
            const d = JSON.parse(r.details || '{}');
            if (d.originalDocId === originalDocId && Array.isArray(d.items)) {
              d.items.forEach(it => {
                if (String(it.productId) === String(productId))
                  priorReturnedQty += it.returnQty || 0;
              });
            }
          } catch (error) {
            console.warn('priorReturns JSON parse error (details):', error);
          }
        }

        const cumulativeQty = priorReturnedQty + returnQty;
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

        stockUpdates.push({ productId, returnQty, cost: fromCents(avgCostCents) });
      });

      const refundAmount = fromCents(refundAmountCents);
      const cogsAmount = fromCents(ceilToDinarCents(cogsAmountCents));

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
        updateStockStmt.run(update.returnQty, update.productId);
        upsertDailySalesReturn.run(update.productId, todayStr, -update.returnQty);

        recordStockLedgerEntry(
          update.productId,
          'shop',
          update.returnQty,
          update.cost,
          'Sales Return',
          docId
        );
        updatedProducts.push(getProductStmt.get(update.productId));
      });

      // 5) Create Reversing Ledger Entries (All POSITIVE)
      const insertLedger = db.prepare(
        'INSERT INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
      );
      const txTime = Date.now();

      // Reverse Sale: SalesRevenue Debit, Cash/AR Credit
      const creditAccount = refundMethod === 'credit' ? 'AccountsReceivable' : 'Cash';
      if (refundAmount > 0) {
        insertLedger.run(
          `LED-${txTime}-SR`,
          nowStr,
          'SalesRevenue',
          refundAmount,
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
          'تكلفة إرجاع مبيعات',
          docId
        );
        insertLedger.run(
          `LED-${txTime}-COGS`,
          nowStr,
          'COGS',
          0,
          cogsAmount,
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

      resultDoc = {
        id: docId,
        type: 'return',
        date: nowStr,
        amount: refundAmount,
        status: 'completed',
        details: docDetails,
        metadata: {
          ...safeJsonParse(origDoc.metadata, {}),
          refundMethod,
          forcedCreditOverride: Boolean(forcedCreditOverride),
        },
      };

      db.prepare(
        'INSERT INTO documents (id, type, date, amount, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(
        resultDoc.id,
        resultDoc.type,
        resultDoc.date,
        resultDoc.amount,
        resultDoc.status,
        JSON.stringify(resultDoc.details),
        JSON.stringify(resultDoc.metadata)
      );

      // 7) Adjust Customer Balances if AR
      if (refundMethod === 'credit' && origMetadata.customerId) {
        const freshCust = db
          .prepare(
            'SELECT currentDebt, currentDebtCents, creditBalance, creditBalanceCents FROM customers WHERE id = ?'
          )
          .get(origMetadata.customerId);
        if (freshCust) {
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
                creditBalance      = ?
            WHERE id = ?
          `
          ).run(
            newDebtCents,
            fromCents(newDebtCents),
            newCreditBalanceCents,
            fromCents(newCreditBalanceCents),
            origMetadata.customerId
          );
        }
      }

      idem.record(idempotencyKey, docId);
    })();

    // 8) Socket Emission
    if (updatedProducts.length > 0) {
      io.emit('products_delta', updatedProducts);
    }

    return res.json({
      success: true,
      document: resultDoc,
      products: updatedProducts,
      forcedCreditOverride: Boolean(resultDoc.metadata?.forcedCreditOverride),
    });
  } catch (error) {
    if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
      const again = idem.find(idempotencyKey);
      if (again) return respondDuplicate(again.document_id);
    }
    const validationMsgs = [
      'Original sale document not found or invalid',
      'Invalid return item format',
      'Original sale line missing cost',
    ];
    if (
      error.code === 'RETURN_PERIOD_EXPIRED' ||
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

router.post(
  '/checkout',
  requireRole('admin', 'manager', 'cashier'),
  lockDateGuard,
  validateCheckout,
  asyncHandler(async (req, res) => {
    const {
      cart,
      customerId,
      paymentMethod,
      amountPaid,
      amountPaidCents,
      cardPaid,
      cardPaidCents,
      addChangeToCredit,
      idempotencyKey,
      clientTotal,
      clientTotalCents,
      globalDiscount, // M2: order-level discount in currency units (default 0)
      globalDiscountCents,
      creditMarkupPct = 0, // M4: apply credit markup on backend
      newDoc,
      entries,
    } = req.body;
    if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });

    // Phase 4.0: Cents transition support
    const resolvedAmountPaidCents =
      amountPaidCents !== undefined
        ? amountPaidCents
        : amountPaid !== undefined && amountPaid !== null
          ? toCents(amountPaid)
          : undefined;
    const resolvedCardPaidCents =
      cardPaidCents !== undefined
        ? cardPaidCents
        : cardPaid !== undefined && cardPaid !== null
          ? toCents(cardPaid)
          : 0;
    const resolvedGlobalDiscountCents =
      globalDiscountCents !== undefined ? globalDiscountCents : toCents(globalDiscount || 0);
    const resolvedClientTotalCents =
      clientTotalCents !== undefined
        ? clientTotalCents
        : clientTotal !== undefined && clientTotal !== null
          ? toCents(clientTotal)
          : undefined;

    const respondDuplicate = documentId => {
      const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(documentId);
      if (doc && typeof doc.details === 'string') {
        try {
          doc.details = JSON.parse(doc.details);
        } catch (error) {
          console.warn('checkout respondDuplicate JSON parse error (details):', error);
        }
      }
      if (doc && typeof doc.metadata === 'string') {
        try {
          doc.metadata = JSON.parse(doc.metadata);
        } catch (error) {
          console.warn('checkout respondDuplicate JSON parse error (metadata):', error);
        }
      }
      return res.json({ success: true, duplicate: true, document: doc });
    };
    const seen = idem.find(idempotencyKey);
    if (seen) return respondDuplicate(seen.document_id);

    const rejected = rejectNonWholeDinars(res, ledgerAmountFields(newDoc, entries));
    if (rejected) return;

    const cartRejected = rejectNonWholeDinars(res, {
      amountPaid:
        resolvedAmountPaidCents !== undefined ? fromCents(resolvedAmountPaidCents) : undefined,
      globalDiscount: fromCents(resolvedGlobalDiscountCents),
    });
    if (cartRejected) return;

    // CASHFLOW INTERCEPT
    if (cart && cart.length === 0 && newDoc && entries) {
      const val = validateFinancials(newDoc.amount, newDoc, entries);
      if (!val.valid) return res.status(400).json({ error: val.error });
      try {
        db.transaction(() => {
          db.prepare(
            'INSERT INTO documents (id, type, date, amount, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)'
          ).run(
            newDoc.id,
            newDoc.type,
            newDoc.date,
            newDoc.amount,
            newDoc.status,
            JSON.stringify(
              typeof newDoc.details === 'string' ? { note: newDoc.details } : newDoc.details || {}
            ),
            newDoc.metadata ? JSON.stringify(newDoc.metadata) : '{}'
          );

          const insertLedger = db.prepare(
            'INSERT INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
          );
          entries.forEach(e =>
            insertLedger.run(
              e.id,
              newDoc.date,
              e.account,
              e.debit,
              e.credit,
              e.description,
              e.documentRef
            )
          );

          idem.record(idempotencyKey, newDoc.id);

          // Cash pull or deposit
          if (newDoc.type === 'cashflow') {
            logAudit(
              req.user ? req.user.username : 'system',
              'CASH_FLOW',
              'document',
              newDoc.id,
              {
                amount: newDoc.amount,
                details: newDoc.details,
              },
              req.ip
            );
          }
        })();

        io.emit('documents_updated', db.prepare('SELECT * FROM documents').all());
        io.emit(
          'ledger_updated',
          db.prepare('SELECT * FROM ledger ORDER BY date DESC LIMIT 200').all()
        );

        return res.json({ success: true, document: newDoc });
      } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
      }
    }

    try {
      let resultDoc;
      let changedProducts = [];

      // Policy: strictly reject negative selling to prevent partial stock mutation.
      db.transaction(() => {
        let cartTotalCents = 0;
        let totalCOGSCents = 0;
        const getProduct = db.prepare('SELECT * FROM products WHERE id = ?');
        const updateStock = db.prepare(
          'UPDATE products SET shopStock = shopStock - ? WHERE id = ?'
        );
        const upsertDailySales = db.prepare(
          'INSERT INTO product_daily_sales (productId, date, qty) VALUES (?, ?, ?) ON CONFLICT(productId, date) DO UPDATE SET qty = qty + excluded.qty'
        );
        const docId = 'DOC-SAL-' + crypto.randomUUID();
        const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 16);
        const todayStr = nowStr.substring(0, 10);

        let customerCategory = null;
        if (customerId) {
          const custRow = db.prepare('SELECT category FROM customers WHERE id = ?').get(customerId);
          customerCategory = custRow?.category ?? null;
        }

        const realCart = [];

        cart.forEach(item => {
          const prod = getProduct.get(item.id);
          if (!prod) throw new Error(`Product ${item.id} not found`);

          const qty = assertValidQty({ ...item, productBarcode: prod.barcode });

          let meta = {};
          try {
            meta = prod.metadata ? JSON.parse(prod.metadata) : {};
          } catch {
            /* ignore */
          }
          const isComposite = meta.isComposite === true && Array.isArray(meta.components);

          let lineBuyCents = readMoneyCents(prod, 'buyPriceCents', 'buyPrice');
          let compositeComponents = [];

          if (isComposite) {
            lineBuyCents = 0; // Calculate dynamically from components
            meta.components.forEach(comp => {
              const subProd = getProduct.get(comp.productId);
              if (!subProd) throw new Error(`Component ${comp.productId} not found`);
              const reqQty = comp.quantity * qty;
              const subBuyCents = readMoneyCents(subProd, 'buyPriceCents', 'buyPrice');
              const { before, isOversold } = evaluateLineStock(subProd, reqQty);
              if (isOversold) {
                throw new InsufficientStockError({
                  productId: subProd.id,
                  productName: `[مكون] ${subProd.name}`,
                  available: before,
                  requested: reqQty,
                });
              }
              lineBuyCents += Math.round(subBuyCents * comp.quantity);
              compositeComponents.push({ subProd, reqQty, subBuyCents });
            });
          } else {
            const { before, isOversold } = evaluateLineStock(prod, qty);
            if (isOversold) {
              throw new InsufficientStockError({
                productId: prod.id,
                productName: prod.name,
                available: before,
                requested: qty,
              });
            }
          }
          let lineSellCents = readMoneyCents(prod, 'sellPriceCents', 'sellPrice');

          const wantsSemiWholesale = item.isSemiWholesale || customerCategory === 'شبه جملة';
          const wantsWholesale = item.isWholesale || customerCategory === 'تاجر جملة';

          if (wantsSemiWholesale) {
            const swCents = readMoneyCents(prod, 'semiWholesalePriceCents', 'semiWholesalePrice');
            if (swCents > 0) lineSellCents = swCents;
          } else if (wantsWholesale) {
            const wsCents = readMoneyCents(prod, 'wholesalePriceCents', 'wholesalePrice');
            if (wsCents > 0) lineSellCents = wsCents;
          }

          if (item.priceCents !== undefined || item.price !== undefined) {
            const customCents =
              item.priceCents !== undefined ? item.priceCents : toCents(item.price);
            if (customCents < lineBuyCents) {
              throw new Error(
                `السعر المدخل للمنتج ${prod.name} (${fromCents(customCents)}) يقل عن سعر الشراء (${fromCents(lineBuyCents)})!`
              );
            }
            lineSellCents = customCents;
          }

          cartTotalCents += mulCents(lineSellCents, qty);
          totalCOGSCents += mulCents(lineBuyCents, qty);

          if (isComposite) {
            compositeComponents.forEach(({ subProd, reqQty, subBuyCents }) => {
              updateStock.run(reqQty, subProd.id);
              try {
                const { deductBatchFEFO } = require('../services/fefoService');
                deductBatchFEFO(db, subProd.id, reqQty);
              } catch {
                /* ignore */
              }
              recordStockLedgerEntry(
                subProd.id,
                'shop',
                -reqQty,
                fromCents(subBuyCents),
                'Sales Invoice - Composite Component',
                docId
              );
            });
            // Update main composite product history only, zero stock deduction
            upsertDailySales.run(item.id, todayStr, qty);
          } else {
            updateStock.run(qty, item.id); // may go negative on purpose
            upsertDailySales.run(item.id, todayStr, qty);

            // خصم FEFO من الدفعات (product_batches) إذا كانت موجودة
            try {
              const { deductBatchFEFO } = require('../services/fefoService');
              deductBatchFEFO(db, item.id, qty);
            } catch {
              // FEFO خطأ غير مميت — المخزون الرئيسي هو المرجع
            }
          }

          const updated = getProduct.get(item.id);
          changedProducts.push(updated);

          realCart.push({
            id: item.id,
            qty,
            price: fromCents(lineSellCents),
            cost: fromCents(lineBuyCents),
            priceCents: lineSellCents,
            costCents: lineBuyCents,
            name: prod.name,
          });
          if (!isComposite) {
            recordStockLedgerEntry(
              item.id,
              'shop',
              -qty,
              fromCents(lineBuyCents),
              'Sales Invoice',
              docId
            );
          }
        });

        // === M2: server-authoritative order-level discount ===
        const subtotalCents = cartTotalCents;
        const discountCents = resolvedGlobalDiscountCents;
        if (discountCents < 0) {
          const err = new Error('discount cannot be negative');
          err.code = 'NEGATIVE_DISCOUNT';
          throw err;
        }
        if (discountCents > subtotalCents) {
          const err = new Error('discount cannot exceed subtotal');
          err.code = 'DISCOUNT_EXCEEDS_SUBTOTAL';
          throw err; // keeps authoritative total >= 0
        }
        const authoritativeTotalCents = subCents(subtotalCents, discountCents);

        // === PR-F: Algerian settlement rounding (DZD) ===
        // A total that is already a whole number of dinars is left exactly as
        // announced (59 DA stays 59 DA). A total carrying centimes — which can
        // only come from weighed goods — is rounded to the nearest 5 DA,
        // because no till in Algeria can settle 335.65 DA. The signed
        // difference is recorded, never hidden.
        const settlement = settleTotalCents(authoritativeTotalCents);
        const settledTotalCents = settlement.settledTotalCents;
        const roundingAdjustmentCents = settlement.roundingAdjustmentCents;

        const belowCogs = settledTotalCents < totalCOGSCents; // allowed + logged (not blocked)

        // Allocate discount across lines for return/report parity (M4/M6).
        const lineSubtotalsCents = realCart.map(l => mulCents(l.priceCents, l.qty));
        const lineDiscountsCents = allocateDiscountCents(lineSubtotalsCents, discountCents);
        const discountedLineTotalsCents = lineSubtotalsCents.map((sub, i) =>
          subCents(sub, lineDiscountsCents[i])
        );
        const allocatedWholeDinarTotals = allocateWholeDinarLineTotals(
          discountedLineTotalsCents,
          settledTotalCents
        );
        realCart.forEach((l, i) => {
          l.discountAllocCents = lineDiscountsCents[i];
          l.effectiveLineTotalCents = allocatedWholeDinarTotals[i];
          l.roundingAllocCents = l.effectiveLineTotalCents - discountedLineTotalsCents[i];
        });
        // NOTE: per-line `priceCents`/`price` stay = catalog price (unchanged) so
        // current refund/report reads are not silently altered before M4/M6.

        let customerDebtCents = 0;
        let customerCreditBalanceCents = 0;
        if (customerId) {
          const c = db.prepare('SELECT * FROM customers WHERE id = ?').get(customerId);
          if (c) {
            customerDebtCents = readMoneyCents(c, 'currentDebtCents', 'currentDebt');
            customerCreditBalanceCents = readMoneyCents(c, 'creditBalanceCents', 'creditBalance');
          }
        }

        let amountPaidCents =
          resolvedAmountPaidCents !== undefined && resolvedAmountPaidCents !== null
            ? resolvedAmountPaidCents
            : settledTotalCents;

        if (paymentMethod === 'split') {
          const cashCents =
            resolvedAmountPaidCents !== undefined && resolvedAmountPaidCents !== null
              ? resolvedAmountPaidCents
              : 0;
          if (settledTotalCents > 0 && resolvedCardPaidCents > settledTotalCents) {
            const err = new Error('CARD_PAYMENT_EXCEEDS_TOTAL');
            err.code = 'CARD_PAYMENT_EXCEEDS_TOTAL';
            throw err;
          }
          amountPaidCents = cashCents + resolvedCardPaidCents;
        }

        if (amountPaidCents < 0) {
          const err = new Error('amountPaid cannot be negative');
          err.code = 'NEGATIVE_AMOUNT_PAID';
          throw err;
        }

        if (!customerId && amountPaidCents < settledTotalCents) {
          const err = new Error('UNDERPAID_ANONYMOUS');
          err.shortfall = fromCents(settledTotalCents - amountPaidCents);
          throw err;
        }

        const isReturn = settledTotalCents < 0;
        const calcCents = checkoutLogic.calculateCheckout({
          cartTotal: Math.abs(settledTotalCents),
          amountPaid: amountPaidCents,
          hasCustomer: !!customerId,
          paymentMethod,
          creditMarkupPct: creditMarkupPct,
          customerDebt: customerDebtCents,
          customerCreditBalance: customerCreditBalanceCents,
          isReturn: isReturn,
        });

        const rawEffectiveTotal = fromCents(calcCents.effectiveTotal);
        const effectiveTotal = isReturn ? -rawEffectiveTotal : rawEffectiveTotal;
        const usedCreditBalance = isReturn ? 0 : fromCents(calcCents.usedCreditBalance);
        const newDebtFromSale = isReturn ? 0 : fromCents(calcCents.newDebtFromSale);
        const surplusToCredit = isReturn
          ? Math.abs(effectiveTotal)
          : fromCents(calcCents.surplusToCredit);
        const totalCOGS = fromCents(ceilToDinarCents(totalCOGSCents));

        if (customerId && (newDebtFromSale > 0 || usedCreditBalance > 0 || surplusToCredit > 0)) {
          db.prepare(
            `UPDATE customers SET 
          creditBalance = COALESCE(creditBalance,0) - ? + MAX(0, ? - currentDebt),
          currentDebt = MAX(0, currentDebt - ?) + ?,
          lifetimeValue = lifetimeValue + ?
          WHERE id = ?`
          ).run(
            usedCreditBalance,
            surplusToCredit,
            surplusToCredit,
            newDebtFromSale,
            effectiveTotal,
            customerId
          );
        }

        const details = {
          source: 'Server-Authoritative Checkout',
          cart: realCart,
          subtotalCents,
          discountCents,
          authoritativeTotalCents,
          settledTotalCents,
          roundingAdjustmentCents,
          settlementRounded: settlement.rounded,
          effectiveTotalCents: calcCents.effectiveTotal,
          belowCogs,
        };

        if (resolvedClientTotalCents !== undefined && resolvedClientTotalCents !== null) {
          const diffCents = Math.abs(resolvedClientTotalCents - calcCents.effectiveTotal);
          if (diffCents > 1) {
            // more than 1 cent diff
            details.auditNote = `clientTotal (${fromCents(resolvedClientTotalCents)}) vs serverTotal (${effectiveTotal})`;
          }
        }

        if (settlement.rounded) {
          details.auditNote =
            (details.auditNote ? details.auditNote + '; ' : '') +
            `ROUNDED_TO_5DA: ${fromCents(authoritativeTotalCents)} -> ${fromCents(settledTotalCents)}`;
        }

        if (belowCogs) {
          details.auditNote =
            (details.auditNote ? details.auditNote + '; ' : '') +
            `BELOW_COGS: total ${fromCents(settledTotalCents)} < COGS ${totalCOGS}`;
        }

        resultDoc = {
          id: docId,
          type: isReturn ? 'return' : 'sale',
          date: nowStr,
          amount: effectiveTotal,
          status: 'posted',
          details,
        };
        db.prepare(
          'INSERT INTO documents (id, type, date, amount, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)'
        ).run(
          docId,
          isReturn ? 'return' : 'sale',
          nowStr,
          effectiveTotal,
          'posted',
          JSON.stringify(details),
          customerId ? JSON.stringify({ customerId: Number(customerId) }) : '{}'
        );

        const entries = checkoutLogic.buildLedgerEntries({
          now: Date.now(),
          newDocId: docId,
          isDebtSettlement: cartTotalCents === 0 && amountPaidCents > 0,
          isNetReturn: isReturn,
          advancePayment: fromCents(
            paymentMethod === 'split' ? resolvedAmountPaidCents || 0 : amountPaidCents
          ),
          cardAmount: fromCents(resolvedCardPaidCents),
          paymentMethod,
          addChangeToCredit,
          effectiveTotal: Math.abs(effectiveTotal),
          newDebtFromSale,
          usedCreditBalance,
          surplusToCredit,
        });

        const insertLedger = db.prepare(
          'INSERT INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        entries.forEach(e =>
          insertLedger.run(e.id, nowStr, e.account, e.debit, e.credit, e.description, e.documentRef)
        );

        const absCOGS = Math.abs(totalCOGS);
        const cogsDebit = isReturn ? 0 : absCOGS;
        const cogsCredit = isReturn ? absCOGS : 0;

        insertLedger.run(
          `LED-${docId}-COGS`,
          nowStr,
          'COGS',
          cogsDebit,
          cogsCredit,
          isReturn ? 'Cost of Goods Returned' : 'Cost of Goods Sold',
          docId
        );
        insertLedger.run(
          `LED-${docId}-INV`,
          nowStr,
          'Inventory',
          cogsCredit,
          cogsDebit,
          isReturn ? 'Inventory increase' : 'Inventory reduction',
          docId
        );

        idem.record(idempotencyKey, docId);

        if (isReturn) {
          logAudit(
            req.user ? req.user.username : 'system',
            'RETURN',
            'document',
            docId,
            {
              amount: effectiveTotal,
              items: realCart.map(i => ({ id: i.id, qty: i.qty })),
            },
            req.ip
          );
        } else if (discountCents > 0) {
          logAudit(
            req.user ? req.user.username : 'system',
            'DISCOUNT_MANUAL',
            'document',
            docId,
            {
              amount: effectiveTotal,
              discount: fromCents(discountCents),
              items: realCart.map(i => ({ id: i.id, qty: i.qty })),
            },
            req.ip
          );
        }
      })();

      io.emit('products_delta', changedProducts);
      if (broadcastLiveTicker) broadcastLiveTicker();
      io.emit('documents_updated', db.prepare('SELECT * FROM documents').all());
      io.emit(
        'ledger_updated',
        db.prepare('SELECT * FROM ledger ORDER BY date DESC LIMIT 200').all()
      );
      res.json({
        success: true,
        document: resultDoc,
      });
    } catch (error) {
      if (error && error.code === 'INSUFFICIENT_STOCK') {
        return res.status(409).json({
          success: false,
          code: 'INSUFFICIENT_STOCK',
          productId: error.productId,
          productName: error.productName,
          available: error.available,
          requested: error.requested,
          error: `المخزون غير كافٍ للمنتج: ${error.productName} (متوفر ${error.available}, مطلوب ${error.requested})`,
        });
      }

      if (error && error.code === 'INVALID_QTY') {
        return res.status(400).json({
          success: false,
          code: 'INVALID_QTY',
          productId: error.productId,
          error: 'كمية غير صالحة في السلة',
        });
      }

      if (error && error.code === 'NEGATIVE_AMOUNT_PAID') {
        return res.status(400).json({ error: 'amountPaid cannot be negative' });
      }

      if (error && error.code === 'NEGATIVE_CART_TOTAL') {
        return res.status(400).json({ error: 'cartTotal cannot be negative' });
      }

      if (error && error.code === 'NEGATIVE_DISCOUNT') {
        return res.status(400).json({ error: 'discount cannot be negative' });
      }

      if (error && error.code === 'DISCOUNT_EXCEEDS_SUBTOTAL') {
        return res.status(400).json({ error: 'discount cannot exceed subtotal' });
      }

      if (error && error.code === 'CARD_PAYMENT_EXCEEDS_TOTAL') {
        return res.status(400).json({
          success: false,
          code: 'CARD_PAYMENT_EXCEEDS_TOTAL',
          error: 'مبلغ الدفع بالبطاقة لا يمكن أن يتجاوز إجمالي الفاتورة',
        });
      }

      if (error.message === 'UNDERPAID_ANONYMOUS') {
        return res.status(409).json({ code: 'UNDERPAID_ANONYMOUS', shortfall: error.shortfall });
      }

      if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
        const again = idem.find(idempotencyKey);
        if (again) return respondDuplicate(again.document_id);
      }

      // Bubble up unexpected errors to central middleware
      throw error;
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
