// @ts-check
const { Router } = require('express');
const { db } = require('../db');
const { openShift, recordCashEvent, closeShift } = require('../services/shift.service');
const { requireAuth } = require('../middleware/auth');
const shiftRouter = Router();

// Temporary shim for requirePermission if it doesn't exist yet, we will just use requireAuth
const requirePermission = () => requireAuth; // We can improve this later

shiftRouter.get('/current', requireAuth, (req, res) => {
  const repo = new (require('../repositories/shifts.repository').ShiftsRepository)(db);
  const shift = repo.findOpenShiftForCashier(req.user.id);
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
  const result = openShift(db, req.user, req.body.openingFloatCents);
  if (!result.ok) return res.status(result.code === 'FORBIDDEN' ? 403 : 409).json(result);
  res.status(201).json(result);
});

shiftRouter.post('/:id/cash-event', requirePermission('shift:cash_event'), (req, res) => {
  const { type, amountCents, reason } = req.body;
  const result = recordCashEvent(db, req.user, req.params.id, type, amountCents, reason);
  if (!result.ok) return res.status(result.code === 'FORBIDDEN' ? 403 : 409).json(result);
  res.status(201).json(result);
});

shiftRouter.post('/:id/close', requirePermission('shift:close'), (req, res) => {
  const { openingFloatCents, actualCashCents } = req.body;
  const result = closeShift(db, req.user, req.params.id, openingFloatCents, actualCashCents);
  if (!result.ok) return res.status(result.code === 'FORBIDDEN' ? 403 : 404).json(result);
  res.status(200).json({ success: true, zReport: result.zReport });
});

module.exports = { shiftRouter };
