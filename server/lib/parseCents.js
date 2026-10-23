// @ts-check

const MAX_CENTS = 1_000_000_000; // 10,000,000 DZD

/**
 * Parses and validates an integer cents amount.
 * Strictly accepts numbers where typeof value === 'number' && Number.isSafeInteger(value).
 * Rejects non-finite values, floats, strings, booleans, null, undefined, arrays, and objects.
 *
 * @param {unknown} value
 * @param {{ min?: number, max?: number, fieldName?: string }} [options]
 * @returns {{ ok: true, value: number } | { ok: false, code: 'INVALID_AMOUNT', field: string }}
 */
function parseCents(value, options = {}) {
  const { min, max = MAX_CENTS, fieldName = 'amount' } = options;

  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    return { ok: false, code: 'INVALID_AMOUNT', field: fieldName };
  }

  if (typeof min === 'number' && value < min) {
    return { ok: false, code: 'INVALID_AMOUNT', field: fieldName };
  }

  if (typeof max === 'number' && value > max) {
    return { ok: false, code: 'INVALID_AMOUNT', field: fieldName };
  }

  return { ok: true, value };
}

module.exports = {
  parseCents,
  MAX_CENTS,
};
