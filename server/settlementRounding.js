// server/settlementRounding.js  (NEW FILE — PR-F / DZD settlement)
//
// Algerian settlement rounding.
//
// Reality this encodes: the smallest coin in practical circulation in Algeria
// is 1 DA, and change below 5 DA is rarely available at a till. A payable
// total such as 335.65 DA cannot be settled as written — no cashier and no
// customer holds the 0.65.
//
// Policy (decided by the owner on 2026-07-30, see PROJECT_REFERENCE ADR):
//   1. A total that is ALREADY a whole number of dinars is NEVER touched.
//      An announced price of 59 DA stays 59 DA, and an operator discount that
//      lands on 59 DA is not silently undone. This is the difference between
//      this module and a blanket "round every sale to 5 DA" rule.
//   2. A total carrying centimes — which in this system can only come from
//      weighed goods (price per kg x fractional qty) — is rounded to the
//      NEAREST 5 DA, half away from zero.
//   3. The signed difference is recorded, never hidden, and is allocated back
//      onto the cart lines so that the sum of line totals still equals the
//      settled total exactly. Without step 3 a full return would refund the
//      unrounded line sum instead of the cash actually taken.
//
// Pure integer-cents math. No floating point money.

const { allocateDiscountCents } = require('./discountAllocation');

// One dinar in cents.
const DINAR_CENTS = 100;

// Settlement granularity: 5 DA.
const SETTLEMENT_STEP_CENTS = 500;

/**
 * Rounds an integer cents amount to the nearest multiple of stepCents,
 * with halves going away from zero (250 -> 500, -250 -> -500).
 *
 * @param {number} cents integer cents
 * @param {number} stepCents positive integer step in cents
 * @returns {number} integer cents, a multiple of stepCents
 */
function roundToStepCents(cents, stepCents) {
  const step = Math.max(1, Math.trunc(Number(stepCents) || 0));
  const value = Math.trunc(Number(cents) || 0);
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  return sign * Math.round(abs / step) * step;
}

/**
 * True when the amount is a whole number of dinars (no centimes).
 *
 * @param {number} cents integer cents
 * @returns {boolean}
 */
function isWholeDinarCents(cents) {
  const value = Math.trunc(Number(cents) || 0);
  return value % DINAR_CENTS === 0;
}

/**
 * Applies the settlement policy to a payable total.
 *
 * @param {number} totalCents integer cents, the authoritative total before settlement
 * @param {number} [stepCents] settlement step, defaults to 5 DA
 * @returns {{ settledTotalCents: number, roundingAdjustmentCents: number, rounded: boolean }}
 *   roundingAdjustmentCents is SIGNED: positive means the customer pays more
 *   than the computed total, negative means less. It is always within
 *   +/- stepCents/2.
 */
function settleTotalCents(totalCents, stepCents) {
  const value = Math.trunc(Number(totalCents) || 0);
  const step = Math.max(1, Math.trunc(Number(stepCents) || SETTLEMENT_STEP_CENTS));

  // Rule 1: whole dinars are never touched.
  if (isWholeDinarCents(value)) {
    return { settledTotalCents: value, roundingAdjustmentCents: 0, rounded: false };
  }

  const settledTotalCents = roundToStepCents(value, step);
  return {
    settledTotalCents,
    roundingAdjustmentCents: settledTotalCents - value,
    rounded: settledTotalCents !== value,
  };
}

/**
 * Allocates a SIGNED adjustment across lines proportionally to line subtotals,
 * using the largest-remainder method so the parts sum exactly to the input.
 *
 * allocateDiscountCents only accepts non-negative amounts, so the magnitude is
 * allocated and the sign is re-applied afterwards. Sign symmetry is exact:
 * allocate(-x) === allocate(x).map(negate).
 *
 * @param {number[]} lineSubtotalsCents integer cents per line, each >= 0
 * @param {number} adjustmentCents signed integer cents
 * @returns {number[]} signed integer cents per line, summing to adjustmentCents
 */
function allocateAdjustmentCents(lineSubtotalsCents, adjustmentCents) {
  const lines = Array.isArray(lineSubtotalsCents) ? lineSubtotalsCents : [];
  const amount = Math.trunc(Number(adjustmentCents) || 0);
  if (amount === 0 || lines.length === 0) {
    return new Array(lines.length).fill(0);
  }

  const magnitude = Math.abs(amount);
  const subtotal = lines.reduce((sum, c) => sum + Math.trunc(Number(c) || 0), 0);

  // Defensive: an adjustment can never exceed half a step, so it should never
  // outrun the subtotal. If it somehow does, put it all on the first line
  // rather than throwing inside a sale transaction.
  if (subtotal <= 0 || magnitude > subtotal) {
    const fallback = new Array(lines.length).fill(0);
    fallback[0] = amount;
    return fallback;
  }

  const parts = allocateDiscountCents(lines, magnitude);
  return amount < 0 ? parts.map(p => -p) : parts;
}

function ceilToDinarCents(cents) {
  const v = Number(cents) || 0;
  const result = Math.ceil(v / DINAR_CENTS - 1e-9) * DINAR_CENTS;
  return result === 0 ? 0 : result;
}

function allocateWholeDinarLineTotals(lineWeightsCents, settledTotalCents) {
  if (!Array.isArray(lineWeightsCents) || lineWeightsCents.length === 0) {
    if (settledTotalCents === 0) return [];
    throw new Error('Empty weights');
  }

  let totalWeight = 0;
  for (let i = 0; i < lineWeightsCents.length; i++) {
    const w = lineWeightsCents[i];
    if (typeof w !== 'number' || !isFinite(w) || w < 0 || w % 1 !== 0) {
      throw new Error('Invalid weight');
    }
    totalWeight += w;
  }

  if (
    typeof settledTotalCents !== 'number' ||
    !isFinite(settledTotalCents) ||
    settledTotalCents < 0 ||
    settledTotalCents % 1 !== 0
  ) {
    throw new Error('Invalid settledTotalCents');
  }

  if (settledTotalCents % DINAR_CENTS !== 0) {
    throw new Error('settledTotalCents not divisible by 100');
  }

  if (totalWeight === 0) {
    if (settledTotalCents === 0) return new Array(lineWeightsCents.length).fill(0);
    throw new Error('Zero weight');
  }

  const targetDinars = settledTotalCents / DINAR_CENTS;
  const allocated = new Array(lineWeightsCents.length).fill(0);
  const remainders = new Array(lineWeightsCents.length);

  let currentSum = 0;
  for (let i = 0; i < lineWeightsCents.length; i++) {
    const w = lineWeightsCents[i];
    const full = w * targetDinars;
    const base = Math.floor(full / totalWeight);
    const rem = full % totalWeight;
    allocated[i] = base;
    currentSum += base;
    remainders[i] = { rem, index: i };
  }

  const remainderDinars = targetDinars - currentSum;
  remainders.sort((a, b) => {
    if (a.rem !== b.rem) {
      return b.rem - a.rem;
    }
    return a.index - b.index;
  });

  for (let i = 0; i < remainderDinars; i++) {
    allocated[remainders[i].index] += 1;
  }

  return allocated.map(d => d * DINAR_CENTS);
}

module.exports = {
  DINAR_CENTS,
  SETTLEMENT_STEP_CENTS,
  roundToStepCents,
  isWholeDinarCents,
  ceilToDinarCents,
  settleTotalCents,
  allocateAdjustmentCents,
  allocateWholeDinarLineTotals,
};
