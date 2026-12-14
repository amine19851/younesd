'use strict';
/** Thrown when the POS stock guard rejects selling below available stock. */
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

const FRACTIONAL_UNIT_TYPES = new Set(['weight', 'kilo', 'kg', 'g', 'liter', 'l', 'meter']);

function isFractionalUnitType(unitType) {
  if (typeof unitType !== 'string') return false;
  return FRACTIONAL_UNIT_TYPES.has(unitType.trim().toLowerCase());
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
  const allowFractional =
    item &&
    (item.isScale === true ||
      item.isScaleProd === true ||
      isFractionalUnitType(item.unitType) ||
      item.barcode === '999999999' ||
      item.productBarcode === '999999999');
  if (!Number.isInteger(qty) && !allowFractional) {
    const e = new Error('INVALID_QTY');
    e.code = 'INVALID_QTY';
    e.productId = item && (item.id || item.productId);
    e.reason = 'FRACTIONAL_QTY_REQUIRES_SCALE';
    throw e;
  }
  return qty;
}

function assertValidQuantityValue(qtyRaw, meta = {}) {
  return assertValidQty({
    qty: qtyRaw,
    id: meta.productId,
    isScale: meta.isScale === true,
    isScaleProd: meta.isScaleProd === true,
    unitType: meta.unitType,
    barcode: meta.barcode,
    productBarcode: meta.productBarcode,
  });
}

const STOCK_EPSILON = 1e-6;

/**
 * Pure evaluation of a cart line against current stock.
 * Returns { before, after, isOversold }. Mutates nothing.
 */
function evaluateLineStock(product, requested) {
  const before = Number(product && product.shopStock) || 0;
  const after = before - requested;
  return { before, after, isOversold: after < -STOCK_EPSILON };
}

module.exports = {
  STOCK_EPSILON,
  FRACTIONAL_UNIT_TYPES,
  isFractionalUnitType,
  InsufficientStockError,
  assertValidQty,
  assertValidQuantityValue,
  evaluateLineStock,
};
