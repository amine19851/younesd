'use strict';

const { hasTable } = require('./inventoryAdjustmentLedger');

const VALID_NEGATIVE_STOCK_MODES = new Set(['off', 'per_product', 'global']);

const DEFAULT_NEGATIVE_STOCK_POLICY = Object.freeze({
  mode: 'off',
  allowNegativeStock: false,
  maxCap: 0,
  blockFefo: true,
  requirePin: false,
});

const MAX_NEGATIVE_STOCK_CAP = 1000000;
const EPSILON = 1e-6;

/**
 * Parse a persisted boolean setting with fallback default when unset.
 */
function parseBoolSetting(raw, defaultValue) {
  if (raw === undefined || raw === null || raw === '') return defaultValue;
  if (raw === true || raw === 1) return true;
  const normalized = String(raw).trim().toLowerCase();
  return normalized === 'true' || normalized === '1';
}

/**
 * Normalize product opt-in flag to SQLite integer (1 or 0).
 */
function normalizeAllowNegativeStockFlag(val) {
  return parseBoolSetting(val, false) ? 1 : 0;
}

/**
 * Load authoritative negative stock policy from `settings`.
 * Safe against minimal test schemas that omit `settings`.
 */
function getNegativeStockPolicy(dbInstance) {
  if (!dbInstance) return { ...DEFAULT_NEGATIVE_STOCK_POLICY };
  try {
    const rows = dbInstance
      .prepare(
        `SELECT key, value FROM settings
         WHERE key IN (
           'negativeStockMode',
           'allowNegativeStock',
           'negativeStockMaxCap',
           'negativeStockBlockFefo',
           'requirePinForNegativeStock'
         )`
      )
      .all();

    const map = new Map();
    for (const r of rows) {
      map.set(r.key, r.value);
    }

    const rawMode = map.get('negativeStockMode');
    const trimmedMode = rawMode !== undefined && rawMode !== null ? String(rawMode).trim() : '';
    let mode;
    if (VALID_NEGATIVE_STOCK_MODES.has(trimmedMode)) {
      mode = trimmedMode;
    } else {
      mode = parseBoolSetting(map.get('allowNegativeStock'), false) ? 'global' : 'off';
    }

    const allowNegativeStock = mode !== 'off';
    const rawCap = Number(map.get('negativeStockMaxCap'));
    const maxCap =
      Number.isFinite(rawCap) && rawCap > 0 ? Math.min(rawCap, MAX_NEGATIVE_STOCK_CAP) : 0;
    const blockFefo = parseBoolSetting(map.get('negativeStockBlockFefo'), true);
    const requirePin = parseBoolSetting(map.get('requirePinForNegativeStock'), false);

    return {
      mode,
      allowNegativeStock,
      maxCap,
      blockFefo,
      requirePin,
    };
  } catch {
    return { ...DEFAULT_NEGATIVE_STOCK_POLICY };
  }
}

/**
 * Detect whether a product is managed with expiry batches (FEFO).
 * Even if all batches currently have 0 qty, FEFO products must not sell blind negative unless allowed.
 */
function hasFefoBatches(dbInstance, product) {
  if (!product) return false;
  if (dbInstance && product.id !== undefined && product.id !== null) {
    try {
      if (hasTable(dbInstance, 'product_batches')) {
        const hit = dbInstance
          .prepare('SELECT 1 FROM product_batches WHERE productId = ? LIMIT 1')
          .get(product.id);
        if (hit) return true;
      }
    } catch {
      /* ignore minimal DB errors */
    }
  }

  const rawBatches = product.expiryBatches;
  if (Array.isArray(rawBatches)) {
    return rawBatches.length > 0;
  }
  if (typeof rawBatches === 'string' && rawBatches.trim() && rawBatches.trim() !== '[]') {
    try {
      const parsed = JSON.parse(rawBatches);
      return Array.isArray(parsed) && parsed.length > 0;
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Evaluate whether an oversold line is permitted under the active policy.
 * Enforces strict precedence: mode=off -> per_product -> FEFO block -> negativeStockMaxCap.
 */
function evaluateNegativeStockPermission(
  dbInstance,
  { product, before: _before, after, requested, policy, productDisplayName }
) {
  if (after >= -EPSILON) {
    return { allowed: true, isOversold: false, oversoldQty: 0 };
  }

  const oversoldQty = Math.round(Math.max(0, Math.min(Number(requested) || 0, -after)) * 1e6) / 1e6;
  const activePolicy = policy || getNegativeStockPolicy(dbInstance);
  const displayName = productDisplayName || product?.name || String(product?.id || '');

  if (activePolicy.mode === 'off') {
    return {
      allowed: false,
      isOversold: true,
      code: 'INSUFFICIENT_STOCK',
      statusCode: 409,
      reason: 'policy_off',
    };
  }

  if (activePolicy.mode === 'per_product' && Number(product?.allowNegativeStock || 0) !== 1) {
    return {
      allowed: false,
      isOversold: true,
      code: 'INSUFFICIENT_STOCK',
      statusCode: 409,
      reason: 'product_not_allowed',
    };
  }

  if (activePolicy.blockFefo && hasFefoBatches(dbInstance, product)) {
    return {
      allowed: false,
      isOversold: true,
      code: 'NEGATIVE_STOCK_FEFO_BLOCKED',
      statusCode: 409,
      message: `لا يمكن البيع بالسالب للمنتج "${displayName}" لأنه يخضع لتتبع دفعات الصلاحية (FEFO)`,
      reason: 'fefo_blocked',
    };
  }

  if (activePolicy.maxCap > 0 && after < -(activePolicy.maxCap + EPSILON)) {
    const projectedStock = Math.round(after * 1e6) / 1e6;
    return {
      allowed: false,
      isOversold: true,
      code: 'NEGATIVE_STOCK_CAP_EXCEEDED',
      statusCode: 409,
      maxCap: activePolicy.maxCap,
      projectedStock,
      message: `تجاوز الحد الأقصى المسموح للبيع بالسالب للمنتج "${displayName}" (الحد الأقصى -${activePolicy.maxCap}, الرصيد المتوقع ${projectedStock})`,
      reason: 'cap_exceeded',
    };
  }

  return {
    allowed: true,
    isOversold: true,
    oversoldQty,
  };
}

module.exports = {
  VALID_NEGATIVE_STOCK_MODES,
  DEFAULT_NEGATIVE_STOCK_POLICY,
  MAX_NEGATIVE_STOCK_CAP,
  getNegativeStockPolicy,
  hasFefoBatches,
  evaluateNegativeStockPermission,
  normalizeAllowNegativeStockFlag,
};
