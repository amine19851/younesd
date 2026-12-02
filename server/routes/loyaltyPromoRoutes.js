const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { db } = require('../db');
const { requireRole } = require('../middleware/auth');
const AppError = require('../errors/AppError');
const { logAudit } = require('../services/auditService');
const { getTodayAlgiers } = require('../services/profitService');
const {
  getLoyaltyPolicy,
  getCustomerLoyaltyHistory,
  formatPromotionRow,
  normalizePromotionInput,
  getActivePromotions,
} = require('../services/loyaltyAndPromoService');
const { getTaxPolicy } = require('../services/taxService');
const { sendInternalError } = require('../utils/sendInternalError');

let io = null;
function setIo(socketIo) {
  io = socketIo;
}

function emitPromotionsUpdated() {
  if (io) {
    io.emit('promotions_updated', { updatedAt: new Date().toISOString() });
  }
}

router.get('/loyalty/policy', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const policy = getLoyaltyPolicy(db);
    const tax = getTaxPolicy(db);
    res.json({ success: true, policy, tax });
  } catch (err) {
    sendInternalError(res, err, 'loyaltyPromoRoutes', { includeSuccessFalse: true });
  }
});

router.get('/pos/policy', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    res.json({
      success: true,
      loyalty: getLoyaltyPolicy(db),
      tax: getTaxPolicy(db),
    });
  } catch (err) {
    sendInternalError(res, err, 'loyaltyPromoRoutes', { includeSuccessFalse: true });
  }
});

router.get(
  '/customers/:id/loyalty-ledger',
  requireRole('admin', 'manager', 'cashier'),
  (req, res) => {
    try {
      const history = getCustomerLoyaltyHistory(db, req.params.id, req.query.limit);
      res.json({ success: true, ...history });
    } catch (err) {
      if (err instanceof AppError) {
        return res
          .status(err.statusCode)
          .json({ success: false, code: err.code, error: err.message });
      }
      sendInternalError(res, err, 'loyaltyPromoRoutes', { includeSuccessFalse: true });
    }
  }
);

router.get('/promotions/active', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const promotions = getActivePromotions(db, getTodayAlgiers());
    res.json({ success: true, promotions });
  } catch (err) {
    sendInternalError(res, err, 'loyaltyPromoRoutes', { includeSuccessFalse: true });
  }
});

router.get('/promotions', requireRole('admin', 'manager'), (req, res) => {
  try {
    const rows = db.prepare('SELECT * FROM promotions ORDER BY created_at DESC').all();
    res.json({ success: true, promotions: rows.map(formatPromotionRow) });
  } catch (err) {
    sendInternalError(res, err, 'loyaltyPromoRoutes', { includeSuccessFalse: true });
  }
});

router.post('/promotions', requireRole('admin', 'manager'), (req, res) => {
  try {
    const input = normalizePromotionInput(req.body || {});
    const id = `PROMO-${crypto.randomUUID()}`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO promotions (
        id, name, type, value_cents, percent_bps, min_qty, bundle_qty, free_qty,
        scope, target_value, start_date, end_date, is_active, stackable, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.name,
      input.type,
      input.valueCents,
      input.percentBps,
      input.minQty,
      input.bundleQty,
      input.freeQty,
      input.scope,
      input.targetValue,
      input.startDate,
      input.endDate,
      input.isActive,
      input.stackable,
      now,
      now
    );

    const created = formatPromotionRow(db.prepare('SELECT * FROM promotions WHERE id = ?').get(id));
    logAudit(
      req.user?.username || 'system',
      'PROMOTION_CREATE',
      'promotion',
      id,
      { name: created.name, type: created.type },
      req.ip
    );
    emitPromotionsUpdated();
    res.status(201).json({ success: true, promotion: created });
  } catch (err) {
    if (err instanceof AppError) {
      return res
        .status(err.statusCode)
        .json({ success: false, code: err.code, error: err.message });
    }
    sendInternalError(res, err, 'loyaltyPromoRoutes', { includeSuccessFalse: true });
  }
});

router.put('/promotions/:id', requireRole('admin', 'manager'), (req, res) => {
  try {
    const existing = db.prepare('SELECT * FROM promotions WHERE id = ?').get(req.params.id);
    if (!existing) {
      return res.status(404).json({ success: false, error: 'العرض غير موجود' });
    }
    const input = normalizePromotionInput(req.body || {}, existing);
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE promotions SET
        name = ?, type = ?, value_cents = ?, percent_bps = ?, min_qty = ?,
        bundle_qty = ?, free_qty = ?, scope = ?, target_value = ?,
        start_date = ?, end_date = ?, is_active = ?, stackable = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      input.name,
      input.type,
      input.valueCents,
      input.percentBps,
      input.minQty,
      input.bundleQty,
      input.freeQty,
      input.scope,
      input.targetValue,
      input.startDate,
      input.endDate,
      input.isActive,
      input.stackable,
      now,
      req.params.id
    );

    const updated = formatPromotionRow(
      db.prepare('SELECT * FROM promotions WHERE id = ?').get(req.params.id)
    );
    logAudit(
      req.user?.username || 'system',
      'PROMOTION_UPDATE',
      'promotion',
      req.params.id,
      { name: updated.name, isActive: updated.isActive },
      req.ip
    );
    emitPromotionsUpdated();
    res.json({ success: true, promotion: updated });
  } catch (err) {
    if (err instanceof AppError) {
      return res
        .status(err.statusCode)
        .json({ success: false, code: err.code, error: err.message });
    }
    sendInternalError(res, err, 'loyaltyPromoRoutes', { includeSuccessFalse: true });
  }
});

router.delete('/promotions/:id', requireRole('admin', 'manager'), (req, res) => {
  try {
    const existing = db.prepare('SELECT * FROM promotions WHERE id = ?').get(req.params.id);
    if (!existing) {
      return res.status(404).json({ success: false, error: 'العرض غير موجود' });
    }
    db.prepare('DELETE FROM promotions WHERE id = ?').run(req.params.id);
    logAudit(
      req.user?.username || 'system',
      'PROMOTION_DELETE',
      'promotion',
      req.params.id,
      { name: existing.name },
      req.ip
    );
    emitPromotionsUpdated();
    res.json({ success: true });
  } catch (err) {
    sendInternalError(res, err, 'loyaltyPromoRoutes', { includeSuccessFalse: true });
  }
});

module.exports = { router, setIo };
