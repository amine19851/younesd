const express = require('express');
const { requireRole } = require('../middleware/auth');
const router = express.Router();
const { db } = require('../db');
const { isStockLedgerError } = require('../errors/stockLedgerErrors');
const { extractIdempotencyKey } = require('../idempotency');
const { io } = require('./ioShim');
const { lockDateGuard } = require('../middleware/lockDateGuard');
const { rejectNonWholeDinars } = require('./treasuryRoutes');
const AppError = require('../errors/AppError');
const {
  emitDocumentsDelta,
  emitLedgerDelta,
  emitSuppliersDelta,
} = require('../services/realtimeDelta');
const { sendInternalError } = require('../utils/sendInternalError');
const purchaseService = require('../services/purchaseService');

// ==========================================
// POST /api/purchase
// ==========================================
router.post('/purchase', requireRole('admin', 'manager'), lockDateGuard, (req, res) => {
  const { products, items } = req.body || {};
  const idempotencyKey = extractIdempotencyKey(req);
  const productsList = products || items;
  if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });
  if (!productsList || !Array.isArray(productsList))
    return res.status(400).json({ error: 'products/items array required' });

  try {
    const result = purchaseService.recordPurchaseReceipt({
      body: req.body,
      idempotencyKey,
      actor: req.user,
      ip: req.ip || null,
    });
    if (result.duplicate) {
      return res.json({ success: true, duplicate: true, ...result.payload });
    }

    if (result.changedProductIds.length > 0) {
      const placeholders = result.changedProductIds.map(() => '?').join(', ');
      const updatedProducts = db
        .prepare(`SELECT * FROM products WHERE id IN (${placeholders})`)
        .all(...result.changedProductIds);
      if (updatedProducts.length > 0) io.emit('products_delta', updatedProducts);
    }
    emitDocumentsDelta(io, db, [result.docId]);
    emitLedgerDelta(io, db, result.docId);
    if (result.supplierId) {
      const updatedSup = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(result.supplierId);
      if (updatedSup) emitSuppliersDelta(io, [updatedSup]);
    }
    res.json({ success: true, document: result.document, idMap: result.idMap });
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
    sendInternalError(res, error, 'POST /purchase');
  }
});

// ==========================================
// GET /api/purchase-orders
// ==========================================
router.get('/purchase-orders', requireRole('admin', 'manager'), (req, res) => {
  try {
    const purchaseOrders = purchaseService.listPurchaseOrders(req.query);
    return res.json({ success: true, purchaseOrders });
  } catch (err) {
    return sendInternalError(res, err, 'GET /purchase-orders', { includeSuccessFalse: true });
  }
});

// ==========================================
// POST /api/purchase-orders
// ==========================================
router.post('/purchase-orders', requireRole('admin', 'manager'), lockDateGuard, (req, res) => {
  const idempotencyKey = extractIdempotencyKey(req);
  try {
    const result = purchaseService.upsertPurchaseOrder({
      body: req.body,
      idempotencyKey,
      actor: req.user,
      ip: req.ip || null,
    });
    if (result.duplicate) {
      return res.json({ success: true, duplicate: true, ...result.payload });
    }

    io.emit('purchase_orders_updated', { purchaseOrder: result.purchaseOrder });
    return res.json({ success: true, purchaseOrder: result.purchaseOrder, idMap: result.idMap });
  } catch (err) {
    if (err.statusCode === 400) {
      return res.status(400).json({ success: false, error: err.message });
    }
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
    const updated = purchaseService.updatePurchaseOrder({
      id: String(req.params.id),
      body: req.body,
      actor: req.user,
      ip: req.ip || null,
    });
    if (!updated) {
      return res.status(404).json({ success: false, error: 'أمر الشراء غير موجود' });
    }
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
    const supplierInvoices = purchaseService.listSupplierInvoices(req.query);
    return res.json({ success: true, supplierInvoices });
  } catch (err) {
    return sendInternalError(res, err, 'GET /supplier-invoices', { includeSuccessFalse: true });
  }
});

// ==========================================
// POST /api/supplier-invoices
// ==========================================
router.post('/supplier-invoices', requireRole('admin', 'manager'), lockDateGuard, (req, res) => {
  const idempotencyKey = extractIdempotencyKey(req);
  try {
    const result = purchaseService.upsertSupplierInvoice({
      body: req.body,
      idempotencyKey,
      actor: req.user,
    });
    if (result.duplicate) {
      return res.json({ success: true, duplicate: true, ...result.payload });
    }

    io.emit('supplier_invoices_updated', { invoice: result.invoice });
    return res.json({ success: true, invoice: result.invoice });
  } catch (err) {
    if (err.statusCode === 400) {
      return res.status(400).json({ success: false, error: err.message });
    }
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
    if (!idempotencyKey) {
      return res.status(400).json({
        success: false,
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        error: 'idempotencyKey required',
      });
    }
    const seen = purchaseService.findIdempotentReplay(idempotencyKey);
    if (seen) {
      return res.json({ success: true, duplicate: true, ...seen });
    }

    try {
      const { allocatedAmount, newPaidAmount } = req.body || {};

      if (
        rejectNonWholeDinars(res, {
          allocatedAmount,
          newPaidAmount,
        })
      ) {
        return;
      }

      const result = purchaseService.recordSupplierInvoicePayment({
        invoiceId: String(req.params.id),
        body: req.body,
        idempotencyKey,
        actor: req.user,
      });
      if (result.duplicate) {
        return res.json({ success: true, duplicate: true, ...result.payload });
      }

      io.emit('supplier_invoices_updated', { invoice: result.invoice });
      if (result.paymentDocId) {
        try {
          emitDocumentsDelta(io, db, [result.paymentDocId]);
          emitLedgerDelta(io, db, result.paymentDocId);
          if (result.invoice?.supplierId) {
            emitSuppliersDelta(io, db, [result.invoice.supplierId]);
          }
        } catch {
          // ignore in minimal DB schemas
        }
      }
      return res.json({
        success: true,
        invoice: result.invoice,
        ...(result.paymentDocId ? { paymentDocId: result.paymentDocId } : {}),
      });
    } catch (err) {
      if (err.statusCode) {
        return res.status(err.statusCode).json({
          success: false,
          code: err.code || 'VALIDATION_ERROR',
          error:
            err.message === 'SUPPLIER_INVOICE_NOT_FOUND' ? 'فاتورة المورد غير موجودة' : err.message,
          ...(err.outstandingCents !== undefined ? { outstandingCents: err.outstandingCents } : {}),
          ...(err.requestedCents !== undefined ? { requestedCents: err.requestedCents } : {}),
        });
      }
      return sendInternalError(res, err, 'POST /supplier-invoices/:id/payment', {
        includeSuccessFalse: true,
      });
    }
  }
);

module.exports = { router };
