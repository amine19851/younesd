// @ts-check
const { randomUUID } = require('node:crypto');
const { SuspendedCartsRepository } = require('../repositories/suspendedCarts.repository');
const { hasPermission } = require('./auth.service');

/**
 * @contract Suspended carts are pure snapshots — no stock/ledger side effects.
 * @invariant A suspended cart can only transition suspended -> {resumed|cancelled} once;
 *            a race (double-resume, double-cancel) is a safe no-op, never a silent double-apply.
 */
function suspendCart(db, actor, items, opts = {}) {
  if (!hasPermission(actor, 'sale:create')) return { ok: false, code: 'FORBIDDEN' };
  if (!items || items.length === 0) return { ok: false, code: 'EMPTY_CART' };
  const idGenerator = opts.idGenerator ?? randomUUID;
  const clock = opts.clock ?? (() => new Date());
  const id = idGenerator();
  new SuspendedCartsRepository(db).create(
    id,
    items,
    opts.customerId ?? null,
    actor.id,
    opts.note ?? '',
    clock().toISOString(),
    {
      globalDiscount: opts.globalDiscount,
      paymentMethod: opts.paymentMethod,
      isReturnMode: opts.isReturnMode,
      linkedOriginalDocId: opts.linkedOriginalDocId,
    }
  );
  return { ok: true, suspendedCartId: id };
}

function listSuspendedCarts(db, actor) {
  if (!hasPermission(actor, 'sale:create')) return { ok: false, code: 'FORBIDDEN' };
  const rows = new SuspendedCartsRepository(db).listOpen();
  return {
    ok: true,
    carts: rows.map(r => ({
      id: r.id,
      createdAt: r.date,
      cashierUserId: r.cashier_user_id,
      ...JSON.parse(r.details),
      ...JSON.parse(r.metadata),
    })),
  };
}

function resumeCart(db, actor, cartId) {
  if (!hasPermission(actor, 'sale:create')) return { ok: false, code: 'FORBIDDEN' };
  const repo = new SuspendedCartsRepository(db);
  const cart = repo.findById(cartId);
  if (!cart) return { ok: false, code: 'NOT_FOUND' };
  const changed = repo.markStatus(cartId, 'resumed', 'suspended');
  if (changed === 0) return { ok: false, code: 'ALREADY_RESOLVED' };
  return {
    ok: true,
    cart: {
      id: cart.id,
      cashierUserId: cart.cashier_user_id,
      ...JSON.parse(cart.details),
      ...JSON.parse(cart.metadata),
    },
  };
}

function cancelSuspendedCart(db, actor, cartId) {
  if (!hasPermission(actor, 'sale:create')) return { ok: false, code: 'FORBIDDEN' };
  const changed = new SuspendedCartsRepository(db).markStatus(cartId, 'cancelled', 'suspended');
  if (changed === 0) return { ok: false, code: 'ALREADY_RESOLVED' };
  return { ok: true };
}

module.exports = { suspendCart, listSuspendedCarts, resumeCart, cancelSuspendedCart };
