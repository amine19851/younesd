'use strict';
/** Thrown ONLY when a store has explicitly disabled negative selling. */
class InsufficientStockError extends Error {
  constructor({ productId, productName, available, requested }) {
    super('INSUFFICIENT_STOCK');
    this.name = 'InsufficientStockError';
    this.code = 'INSUFFICIENT_STOCK';
    this.productId = productId;
    this.productName = productName;
    this.available = available;
    this.requested = requested;
  }
}

/** Quantity must be a finite number > 0. */
function assertValidQty(item) {
  const qty = Number(item && item.qty);
  if (!Number.isFinite(qty) || qty <= 0) {
    const e = new Error('INVALID_QTY');
    e.code = 'INVALID_QTY';
    e.productId = item && item.id;
    throw e;
  }
  return qty;
}

/**
 * Pure evaluation of a cart line against current stock.
 * Returns { before, after, isOversold }. Mutates nothing.
 */
function evaluateLineStock(product, requested) {
  const before = Number(product && product.shopStock) || 0;
  const after = before - requested;
  return { before, after, isOversold: after < 0 };
}

module.exports = { InsufficientStockError, assertValidQty, evaluateLineStock };
