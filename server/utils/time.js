/**
 * Deterministic UTC timestamp parsing for legal/financial time-windows in SuperPOS.
 * Guarantees zero local-timezone drift when evaluating sale dates and lock periods.
 */

function parseSaleTimestampUtc(rawDate) {
  if (!rawDate) return NaN;
  if (typeof rawDate === 'number') {
    return Number.isFinite(rawDate) ? rawDate : NaN;
  }
  const str = String(rawDate).trim();
  if (!str) return NaN;

  // Format: 'YYYY-MM-DD HH:mm:ss' or 'YYYY-MM-DD HH:mm' or 'YYYY-MM-DD'
  const match = str.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!match) {
    const fallback = Date.parse(str);
    return isNaN(fallback) ? NaN : fallback;
  }

  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10) - 1;
  const day = parseInt(match[3], 10);
  const hour = parseInt(match[4] || '0', 10);
  const minute = parseInt(match[5] || '0', 10);
  const second = parseInt(match[6] || '0', 10);

  return Date.UTC(year, month, day, hour, minute, second);
}

module.exports = {
  parseSaleTimestampUtc,
};
