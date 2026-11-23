// @ts-check
const { Router } = require('express');
const { db } = require('../db');
const {
  openShift,
  recordCashEvent,
  closeShift,
  InvalidAmountError,
  InvalidInputError,
} = require('../services/shift.service');
const { requireAuth } = require('../middleware/auth');
const { requirePermission } = require('../middleware/requirePermission');
const { lockDateGuard } = require('../middleware/lockDateGuard');
const { parseCents, MAX_CENTS } = require('../lib/parseCents');
const { extractIdempotencyKey } = require('../idempotency');
const socketService = require('../services/socketService');
const shiftRouter = Router();

shiftRouter.get('/current', requireAuth, (req, res) => {
  const repo = new (require('../repositories/shifts.repository').ShiftsRepository)(db);
  const actorId = req.user.id ?? req.user.uid;
  const shift = actorId ? repo.findOpenShiftForCashier(actorId) : null;
  if (!shift) return res.json({ shift: null });
  res.json({
    shift: {
      id: shift.id,
      openedAt: shift.opened_at,
      openingCash: shift.opening_float_cents,
      cashier: shift.cashier_name,
    },
  });
});

shiftRouter.post('/open', requirePermission('shift:open'), (req, res) => {
  const parsed = parseCents(req.body?.openingFloatCents, {
    min: 0,
    max: MAX_CENTS,
    fieldName: 'openingFloatCents',
  });
  if (!parsed.ok) {
    return res.status(400).json({ code: parsed.code, field: parsed.field });
  }

  try {
    const result = openShift(db, req.user, parsed.value);
    if (!result.ok) return res.status(result.code === 'FORBIDDEN' ? 403 : 409).json(result);
    socketService.emit('shifts_updated', { action: 'opened', shiftId: result.shiftId || null });
    res.status(201).json(result);
  } catch (err) {
    if (err instanceof InvalidAmountError) {
      return res.status(400).json({ code: err.code, field: err.field });
    }
    throw err;
  }
});

shiftRouter.post('/:id/cash-event', requirePermission('shift:cash_event'), (req, res) => {
  const { type, amountCents, reason } = req.body || {};

  if (typeof type !== 'string' || !['cash_in', 'cash_out'].includes(type)) {
    return res.status(400).json({ code: 'INVALID_TYPE', allowed: ['cash_in', 'cash_out'] });
  }

  const parsed = parseCents(amountCents, {
    min: 1,
    max: MAX_CENTS,
    fieldName: 'amountCents',
  });
  if (!parsed.ok) {
    return res.status(400).json({ code: parsed.code, field: parsed.field });
  }

  try {
    const idempotencyKey = extractIdempotencyKey(req);
    const result = recordCashEvent(db, req.user, req.params.id, type, parsed.value, reason, {
      idempotencyKey,
    });
    if (!result.ok) {
      const status =
        result.code === 'FORBIDDEN' ? 403 : result.code === 'INSUFFICIENT_CASH_FLOAT' ? 400 : 409;
      return res.status(status).json(result);
    }
    if (result.alreadyRecorded) {
      return res.status(200).json(result);
    }
    socketService.emit('shifts_updated', { action: 'cash_event', shiftId: req.params.id });
    if (result.documentRef) {
      require('../services/realtimeDelta').emitLedgerDelta(socketService, db, result.documentRef);
    }
    res.status(201).json(result);
  } catch (err) {
    if (err instanceof InvalidInputError) {
      return res.status(400).json({ code: err.code, allowed: err.allowed });
    }
    if (err instanceof InvalidAmountError) {
      return res.status(400).json({ code: err.code, field: err.field });
    }
    throw err;
  }
});

shiftRouter.post('/:id/close', requirePermission('shift:close'), lockDateGuard, (req, res) => {
  // openingFloatCents in req.body is completely ignored per ADR
  const { actualCashCents } = req.body || {};

  const parsed = parseCents(actualCashCents, {
    min: 0,
    max: MAX_CENTS,
    fieldName: 'actualCashCents',
  });
  if (!parsed.ok) {
    return res.status(400).json({ code: parsed.code, field: parsed.field });
  }

  try {
    const result = closeShift(db, req.user, req.params.id, 0, parsed.value);
    if (!result.ok) {
      const status =
        result.code === 'FORBIDDEN' ? 403 : result.code === 'SHIFT_BALANCE_MISMATCH' ? 400 : 404;
      return res.status(status).json(result);
    }

    // Synchronize WAL journal pages to main database on shift close to truncate WAL file
    try {
      db.pragma('wal_checkpoint(TRUNCATE)');
    } catch {
      // Non-fatal WAL checkpoint failure, do not block response
    }

    socketService.emit('shifts_updated', { action: 'closed', shiftId: req.params.id });
    res.status(200).json({
      success: true,
      zReport: result.zReport,
      alreadyClosed: Boolean(result.alreadyClosed),
    });
  } catch (err) {
    if (err instanceof InvalidAmountError) {
      return res.status(400).json({ code: err.code, field: err.field });
    }
    throw err;
  }
});

module.exports = { shiftRouter };
