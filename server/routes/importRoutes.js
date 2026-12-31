const express = require('express');
const { requireRole } = require('../middleware/auth');
const { lockDateGuard } = require('../middleware/lockDateGuard');
const dbModule = require('../db');
const { isStockLedgerError } = require('../errors/stockLedgerErrors');
const { extractIdempotencyKey } = require('../idempotency');
const { io } = require('./ioShim');
const { sendInternalError } = require('../utils/sendInternalError');
const {
  executeProductsImport,
  emitProductsImportRealtime,
  executeProductsPriceUpdate,
  emitProductsPriceUpdateRealtime,
  executeCustomersImport,
  emitCustomersImportRealtime,
  executeSuppliersImport,
  emitSuppliersImportRealtime,
} = require('../services/importService');

const router = express.Router();

function resolveActor(req) {
  return (
    req.user?.username || req.user?.fullName || String(req.user?.id ?? req.user?.uid ?? 'system')
  );
}

/**
 * Bulk import products
 */
router.post('/products', requireRole('admin'), lockDateGuard, (req, res) => {
  const { products, roundTo5, importBatchId, importMeta } = req.body || {};
  const idempotencyKey = extractIdempotencyKey(req);

  try {
    const outcome = executeProductsImport(dbModule.db, {
      products,
      roundTo5,
      importBatchId,
      idempotencyKey,
      importMeta,
      actor: resolveActor(req),
      actorId: req.user?.id ?? req.user?.uid ?? null,
      ip: req.ip,
      recordStockLedgerEntry: dbModule.recordStockLedgerEntry,
    });

    if (outcome.status !== 200) {
      return res.status(outcome.status).json(outcome.body);
    }

    emitProductsImportRealtime(io, dbModule.db, outcome);
    res.json(outcome.body);
  } catch (err) {
    if (isStockLedgerError(err)) {
      return res.status(500).json({
        error: 'فشل تسجيل الأرصدة الافتتاحية للمنتجات المستوردة في دفتر المخزون.',
        code: 'LEDGER_WRITE_FAILED',
      });
    }
    sendInternalError(res, err, 'importRoutes');
  }
});

/**
 * Bulk update existing product prices (and optionally upsert new products)
 */
router.post('/products/update-prices', requireRole('admin'), lockDateGuard, (req, res) => {
  const { products, mode, roundTo5, updateBuyPrice, importBatchId, importMeta } = req.body || {};
  const idempotencyKey = extractIdempotencyKey(req);

  try {
    const outcome = executeProductsPriceUpdate(dbModule.db, {
      products,
      mode,
      roundTo5,
      updateBuyPrice,
      importBatchId,
      idempotencyKey,
      importMeta,
      actor: resolveActor(req),
      actorId: req.user?.id ?? req.user?.uid ?? null,
      ip: req.ip,
      recordStockLedgerEntry: dbModule.recordStockLedgerEntry,
    });

    if (outcome.status !== 200) {
      return res.status(outcome.status).json(outcome.body);
    }

    emitProductsPriceUpdateRealtime(io, dbModule.db, outcome);
    res.json(outcome.body);
  } catch (err) {
    if (isStockLedgerError(err)) {
      return res.status(500).json({
        error: 'فشل تسجيل الأرصدة الافتتاحية للمنتجات الجديدة في دفتر المخزون.',
        code: 'LEDGER_WRITE_FAILED',
      });
    }
    sendInternalError(res, err, 'POST /import/products/update-prices');
  }
});

/**
 * Bulk import customers
 */
router.post('/customers', requireRole('admin', 'manager'), lockDateGuard, (req, res) => {
  const { customers, importBatchId, importMeta } = req.body || {};
  const idempotencyKey = extractIdempotencyKey(req);

  try {
    const outcome = executeCustomersImport(dbModule.db, {
      customers,
      importBatchId,
      idempotencyKey,
      importMeta,
      actor: resolveActor(req),
      actorId: req.user?.id ?? req.user?.uid ?? null,
      ip: req.ip,
    });

    if (outcome.status !== 200) {
      return res.status(outcome.status).json(outcome.body);
    }

    emitCustomersImportRealtime(io, dbModule.db, outcome);
    res.json(outcome.body);
  } catch (err) {
    sendInternalError(res, err, 'POST /import/customers');
  }
});

/**
 * Bulk import suppliers
 */
router.post('/suppliers', requireRole('admin', 'manager'), lockDateGuard, (req, res) => {
  const { suppliers, importBatchId, importMeta } = req.body || {};
  const idempotencyKey = extractIdempotencyKey(req);

  try {
    const outcome = executeSuppliersImport(dbModule.db, {
      suppliers,
      importBatchId,
      idempotencyKey,
      importMeta,
      actor: resolveActor(req),
      actorId: req.user?.id ?? req.user?.uid ?? null,
      ip: req.ip,
    });

    if (outcome.status !== 200) {
      return res.status(outcome.status).json(outcome.body);
    }

    emitSuppliersImportRealtime(io, dbModule.db, outcome);
    res.json(outcome.body);
  } catch (err) {
    sendInternalError(res, err, 'POST /import/suppliers');
  }
});

router.setIo = require('./ioShim').setIo;

module.exports = router;
