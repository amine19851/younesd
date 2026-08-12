/**
 * server/middleware/validate.js — Lightweight request body validation guards.
 *
 * Each guard validates the shape and types of critical POST payloads BEFORE
 * they reach route handlers. This prevents malformed data from ever touching
 * the database layer.
 *
 * Design decision: plain JS checks instead of a schema library (Zod/Joi)
 * because the server is CommonJS and the validation surface is small enough
 * to express inline. If the validation surface grows, migrate to Zod.
 */

function field(obj, key, type, required = true) {
  const val = obj?.[key];
  if (val === undefined || val === null || val === '') {
    if (required) return `Missing required field: ${key}`;
    return null; // optional and absent → fine
  }
  if (type === 'string' && typeof val !== 'string') return `${key} must be a string`;
  if (type === 'number') {
    const num = Number(val);
    if (!Number.isFinite(num)) return `${key} must be a finite number`;
  }
  if (type === 'positive') {
    const num = Number(val);
    if (!Number.isFinite(num) || num < 0) return `${key} must be a non-negative number`;
  }
  if (type === 'id' && (typeof val !== 'string' || val.trim().length === 0)) {
    return `${key} must be a non-empty string ID`;
  }
  return null;
}

function reject(res, msg) {
  return res.status(400).json({ code: 'VALIDATION_ERROR', error: msg });
}

/** POST /api/checkout body guard */
function validateCheckout(req, res, next) {
  const b = req.body;
  if (!b) return reject(res, 'Request body is required');

  const err = field(b, 'idempotencyKey', 'id');
  if (err) return reject(res, err);

  if (b.cart !== undefined) {
    if (!Array.isArray(b.cart)) return reject(res, 'cart must be an array');
    for (let i = 0; i < b.cart.length; i++) {
      const item = b.cart[i];
      const itemErr = field(item, 'id', 'number') || field(item, 'qty', 'positive');
      if (itemErr) return reject(res, `cart[${i}]: ${itemErr}`);
    }
  }
  next();
}

/** POST /api/products body guard */
function validateProduct(req, res, next) {
  const b = req.body;
  if (!b) return reject(res, 'Request body is required');
  const err =
    field(b, 'name', 'string') ||
    field(b, 'buyPrice', 'positive', false) ||
    field(b, 'sellPrice', 'positive', false);
  if (err) return reject(res, err);
  next();
}

/** POST /api/customers body guard */
function validateCustomer(req, res, next) {
  const b = req.body;
  if (!b) return reject(res, 'Request body is required');
  const err = field(b, 'name', 'string');
  if (err) return reject(res, err);
  next();
}

/** POST /api/expenses body guard */
function validateExpense(req, res, next) {
  const b = req.body;
  if (!b) return reject(res, 'Request body is required');
  const err = field(b, 'idempotencyKey', 'id') || field(b, 'amount', 'positive');
  if (err) return reject(res, err);
  next();
}

/** POST /api/loans body guard */
function validateLoan(req, res, next) {
  const b = req.body;
  if (!b) return reject(res, 'Request body is required');
  const err =
    field(b, 'idempotencyKey', 'id') ||
    field(b, 'employeeName', 'string') ||
    field(b, 'totalAmount', 'positive');
  if (err) return reject(res, err);
  next();
}

module.exports = {
  validateCheckout,
  validateProduct,
  validateCustomer,
  validateExpense,
  validateLoan,
};
