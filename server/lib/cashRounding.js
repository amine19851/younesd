/**
 * @contract Rounds a raw cents total to the nearest whole dinar (100 cents) for cash
 * settlement — DZD has no usable subunit, matching the `documents.amount` CHECK constraint.
 * @invariant settledCents is always a multiple of 100.
 * @invariant settledCents - adjustmentCents === rawCents (fully traceable, never silently drops value).
 */
function roundToWholeDinar(rawCents) {
  const settledCents = Math.round(rawCents / 100) * 100;
  return { settledCents, adjustmentCents: settledCents - rawCents };
}

module.exports = {
  roundToWholeDinar,
};
