const express = require('express');
const router = express.Router();
const posService = require('../services/posService');
const AppError = require('../errors/AppError');
const { getAlgiersDate, getTodayAlgiers } = require('../services/profitService');
const { db } = require('../db');
const { isStockLedgerError } = require('../errors/stockLedgerErrors');
const { requireRole, requireAuth } = require('../middleware/auth');
const { validateCheckout } = require('../middleware/validate');
const { cancelSaleInvoice } = require('../services/invoiceCancellationService');
const { logAudit } = require('../services/auditService');
const { appendFromActor } = require('../services/auditLog.service');
const { fromCents, mulCents, readMoneyCents } = require('../money');
const { asyncHandler } = require('../middleware/asyncHandler');
const { extractIdempotencyKey } = require('../idempotency');
const { sendInternalError } = require('../utils/sendInternalError');
const {
  emitDocumentsDelta,
  emitLedgerDelta,
  emitCustomersDelta,
} = require('../services/realtimeDelta');
const socketService = require('../services/socketService');
const { activeClients } = socketService;
const { getLiveTickerData } = require('../services/statsService');
const { createParkedSalesRouter } = require('./parkedSalesRoutes');
const { lockDateGuard } = require('../middleware/lockDateGuard');
const {
  safeJsonParse,
  parseDocJsonFields,
  normalizeCancelReason,
  enforceVoidPinPolicy,
} = require('./posRouteHelpers');
const { verifySupervisorPin } = require('../services/auth.service');
const { createPosReturnsRouter } = require('./posReturnsRoutes');

let _io = null;
const setIo = instance => {
  _io = instance;
};
const io = {
  emit: (...args) => {
    if (_io) _io.emit(...args);
  },
};

function broadcastLiveTicker() {
  const data = JSON.stringify(getLiveTickerData());
  activeClients.forEach(client => {
    if (client.readyState === 1) {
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
          COALESCE(SUM(COALESCE(d.amountCents, 0)), 0) AS totalCents,
          COUNT(d.id) AS count
        FROM documents d
        WHERE d.type = 'sale'
          AND d.status = 'posted'
          AND (json_extract(d.metadata, '$.isVoided') IS NULL OR json_extract(d.metadata, '$.isVoided') != 1)
          AND json_extract(d.metadata, '$.shiftId') = ?
      `
        )
        .get(cleanShiftId);

      const returnsRow = db
        .prepare(
          `
        SELECT
          COUNT(d.id) AS returnsCount,
          COALESCE(SUM(ABS(COALESCE(d.amountCents, 0))), 0) AS returnsTotalCents
        FROM documents d
        WHERE d.type = 'return'
          AND d.status IN ('posted', 'completed', 'مكتمل', 'مكتملة')
          AND (json_extract(d.metadata, '$.isVoided') IS NULL OR json_extract(d.metadata, '$.isVoided') != 1)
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
    sendInternalError(res, err, 'GET /sales/today');
  }
});

// ==========================================
// ❌ إلغاء فاتورة مبيعات (Cancel Sale Invoice)
// ==========================================
router.post(
  '/invoices/:invoiceId/cancel',
  requireAuth,
  requireRole('admin', 'manager', 'cashier'),
  lockDateGuard,
  asyncHandler(async (req, res) => {
    const { invoiceId } = req.params;
    const { reason } = req.body || {};
    const idempotencyKey = extractIdempotencyKey(req);

    if (!idempotencyKey || typeof idempotencyKey !== 'string' || !idempotencyKey.trim()) {
      return res.status(400).json({
        success: false,
        code: 'VALIDATION_ERROR',
        error: 'idempotencyKey required',
      });
    }

    const actorRole =
      typeof req.user?.role === 'string'
        ? req.user.role.trim().toLowerCase()
        : String(req.user?.role?.name || '')
            .trim()
            .toLowerCase();
    const isActorPrivileged = actorRole === 'admin' || actorRole === 'manager';

    let verifiedSupervisor = null;
    if (!isActorPrivileged) {
      const supCheck = await verifySupervisorPin(db, req.body?.supervisorPin || req.body?.pin);
      if (!supCheck.ok) {
        if (supCheck.code === 'VOID_PIN_REQUIRED') {
          return res.status(403).json({
            success: false,
            code: 'VOID_PIN_REQUIRED',
            error: 'يتطلب إلغاء الفاتورة من حساب الكاشير إدخال رمز المشرف (PIN)',
          });
        }
        return res.status(403).json({
          success: false,
          code: 'INVALID_SUPERVISOR_PIN',
          error: 'رمز المشرف غير صحيح',
        });
      }
      verifiedSupervisor = { ...supCheck.supervisor, role: 'manager' };
    } else {
      const pinCheck = await enforceVoidPinPolicy(db, req.body);
      if (!pinCheck.ok) {
        return res.status(pinCheck.status).json({
          success: false,
          code: pinCheck.code,
          error: pinCheck.error,
        });
      }
      if (pinCheck.supervisor) {
        verifiedSupervisor = { ...pinCheck.supervisor, role: 'manager' };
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
          reqUser: verifiedSupervisor || req.user,
          reqIp: req.ip,
        });

        // P1-5: the sealed ledger shares the cancellation transaction. If the
        // ledger write fails the cancellation rolls back — money never moves
        // without a tamper-evident record of who moved it.
        if (cancelResult && !cancelResult.duplicate) {
          appendFromActor(db, {
            actor: req.user?.username || 'unknown',
            action: 'INVOICE_CANCEL',
            entityType: 'document',
            entityId: invoiceId,
            ip: req.ip,
            details: {
              idempotencyKey: normalizedKey,
              reason: normalizedReason,
              cancellationId: cancelResult.cancellation?.id,
              previousStatus: cancelResult.cancellation?.previousStatus,
              reversal: cancelResult.reversal,
              manualRefundRequired: cancelResult.manualRefundRequired,
              // P1-6: a reversal is only valid with a distinct approver (or a
              // privileged one) — seal both sides of that decision.
              approverId: cancelResult.approverId ?? null,
              creatorId: cancelResult.reversalCreatorId ?? null,
              approverPrivileged: Boolean(cancelResult.approvalExempt),
            },
          });
        }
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

// ==========================================
// 💳 إتمام عملية البيع (Checkout)
// ==========================================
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
      const rawSupervisorPin =
        typeof req.body?.supervisorPin === 'string'
          ? req.body.supervisorPin.trim()
          : typeof req.body?.pin === 'string'
            ? req.body.pin.trim()
            : '';
      let negativeStockAuth = {
        supervisorPinSupplied: false,
        supervisorVerified: false,
        supervisor: null,
      };
      if (rawSupervisorPin.length > 0) {
        const pinCheck = await verifySupervisorPin(db, rawSupervisorPin);
        negativeStockAuth = {
          supervisorPinSupplied: true,
          supervisorVerified: Boolean(pinCheck.ok),
          supervisor: pinCheck.ok ? pinCheck.supervisor : null,
        };
      }
      const result = posService.createSale(req.body, {
        db,
        req,
        io,
        broadcastLiveTicker,
        negativeStockAuth,
      });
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
        } else if (err.code === 'NEGATIVE_STOCK_CAP_EXCEEDED') {
          payload.success = false;
          payload.productId = err.productId;
          payload.productName = err.productName;
          payload.available = err.available;
          payload.requested = err.requested;
          payload.maxCap = err.maxCap;
          payload.projectedStock = err.projectedStock;
        } else if (err.code === 'NEGATIVE_STOCK_FEFO_BLOCKED') {
          payload.success = false;
          payload.productId = err.productId;
          payload.productName = err.productName;
          payload.available = err.available;
          payload.requested = err.requested;
        } else if (
          err.code === 'NEGATIVE_STOCK_PIN_REQUIRED' ||
          err.code === 'INVALID_SUPERVISOR_PIN'
        ) {
          payload.success = false;
          if (err.oversoldItems) payload.oversoldItems = err.oversoldItems;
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
        } else if (err.code === 'CUSTOMER_BLACKLISTED' || err.code === 'CUSTOMER_NOT_FOUND') {
          payload.success = false;
        } else if (err.code === 'INSUFFICIENT_CASH_FLOAT') {
          payload.success = false;
          if (err.details && typeof err.details === 'object') {
            Object.assign(payload, err.details);
          }
        }
        res.status(err.statusCode || 400).json(payload);
      } else {
        throw err;
      }
    }
  })
);

router.use(createPosReturnsRouter({ db, io, broadcastLiveTicker }));

router.use(
  createParkedSalesRouter({
    db,
    requireAuth,
    requireRole,
    io,
    readMoneyCents,
    mulCents,
    parseDocJsonFields,
    preloadCartProducts: posService.preloadCartProducts,
  })
);

module.exports = { router, setIo };
