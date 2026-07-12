// server/discountAllocation.js  (NEW FILE — M2)
// Allocates an order-level discount across cart lines proportionally to each
// line subtotal, using the Largest Remainder Method so the allocated parts are
// integer cents that sum EXACTLY to discountCents (no rounding drift).
//
// Pure integer-cents math. No project dependencies.

/**
 * @param {number[]} lineSubtotalsCents  integer cents per line (sellPrice*qty), each >= 0
 * @param {number}   discountCents        integer cents, 0 <= discountCents <= sum(lineSubtotalsCents)
 * @returns {number[]} allocated integer discount cents per line, sum === discountCents
 */
function allocateDiscountCents(lineSubtotalsCents, discountCents) {
  if (!Array.isArray(lineSubtotalsCents)) throw new Error('lineSubtotalsCents must be an array');
  if (!Number.isInteger(discountCents) || discountCents < 0) {
    throw new Error('discountCents must be a non-negative integer');
  }
  const n = lineSubtotalsCents.length;
  const subtotal = lineSubtotalsCents.reduce((s, c) => s + c, 0);

  // Nothing to allocate.
  if (discountCents === 0 || n === 0) return new Array(n).fill(0);
  if (discountCents > subtotal) throw new Error('discountCents exceeds subtotal');
  if (subtotal === 0) return new Array(n).fill(0);

  // Ideal (fractional) share per line, then floor + distribute remainder.
  const ideal = lineSubtotalsCents.map(c => (c * discountCents) / subtotal);
  const floors = ideal.map(x => Math.floor(x));
  let allocated = floors.reduce((s, c) => s + c, 0);
  let remainder = discountCents - allocated; // integer >= 0, < n

  // Rank lines by largest fractional part; ties broken by larger subtotal.
  const order = ideal
    .map((x, i) => ({ i, frac: x - Math.floor(x), sub: lineSubtotalsCents[i] }))
    .sort((a, b) => b.frac - a.frac || b.sub - a.sub);

  const result = floors.slice();
  for (let k = 0; k < order.length && remainder > 0; k++) {
    result[order[k].i] += 1;
    remainder -= 1;
  }
  return result;
}

module.exports = { allocateDiscountCents };
