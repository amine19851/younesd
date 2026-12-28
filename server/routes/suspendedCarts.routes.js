// @ts-check
const { Router } = require('express');
const { db } = require('../db');
const {
  suspendCart,
  listSuspendedCarts,
  resumeCart,
  cancelSuspendedCart,
} = require('../services/suspendedCart.service');
const { requirePermission } = require('../middleware/requirePermission');
const socketService = require('../services/socketService');

const suspendedCartsRouter = Router();

suspendedCartsRouter.post('/api/carts/suspend', requirePermission('sale:create'), (req, res) => {
  const result = suspendCart(db, req.user, req.body.items, {
    customerId: req.body.customerId,
    note: req.body.note,
    globalDiscount: req.body.globalDiscount,
    paymentMethod: req.body.paymentMethod,
    isReturnMode: req.body.isReturnMode,
    linkedOriginalDocId: req.body.linkedOriginalDocId,
  });
  if (!result.ok) return res.status(result.code === 'FORBIDDEN' ? 403 : 400).json(result);
  socketService.emit('suspended_carts_updated', {
    action: 'suspended',
    cartId: result.suspendedCartId,
  });
  res.status(201).json(result);
});

suspendedCartsRouter.get('/api/carts/suspended', requirePermission('sale:create'), (req, res) => {
  const result = listSuspendedCarts(db, req.user);
  if (!result.ok) return res.status(403).json(result);
  res.json(result);
});

suspendedCartsRouter.post('/api/carts/:id/resume', requirePermission('sale:create'), (req, res) => {
  const result = resumeCart(db, req.user, req.params.id);
  if (!result.ok)
    return res
      .status(result.code === 'FORBIDDEN' ? 403 : result.code === 'NOT_FOUND' ? 404 : 409)
      .json(result);
  socketService.emit('suspended_carts_updated', { action: 'resumed', cartId: req.params.id });
  res.json(result);
});

suspendedCartsRouter.post('/api/carts/:id/cancel', requirePermission('sale:create'), (req, res) => {
  const result = cancelSuspendedCart(db, req.user, req.params.id);
  if (!result.ok) return res.status(result.code === 'FORBIDDEN' ? 403 : 409).json(result);
  socketService.emit('suspended_carts_updated', { action: 'cancelled', cartId: req.params.id });
  res.json(result);
});

module.exports = { suspendedCartsRouter };
