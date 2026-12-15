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

  // Explicit timezone offset (e.g. 'Z', '+01:00', '-0500') must be parsed with its offset preserved.
  if (/(?:Z|[+-]\d{2}(?::?\d{2})?)$/i.test(str)) {
    const iso = !str.includes('T') && str.includes(' ') ? str.replace(' ', 'T') : str;
    const parsedWithTz = Date.parse(iso);
    if (!isNaN(parsedWithTz)) return parsedWithTz;
  }

  // Timezone-less strings ('YYYY-MM-DD HH:mm:ss' or 'YYYY-MM-DD') are interpreted as UTC deterministically.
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

const algiersStampFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Algiers',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

function formatAlgiersStampFromDate(dateObj = new Date(), includeSeconds = true) {
  const safeDate = dateObj instanceof Date && !isNaN(dateObj.getTime()) ? dateObj : new Date();
  const parts = algiersStampFormatter.formatToParts(safeDate);
  const map = {};
  for (const p of parts) map[p.type] = p.value;
  const h = map.hour === '24' ? '00' : map.hour;
  const sec = includeSeconds ? `:${map.second}` : ':00';
  return `${map.year}-${map.month}-${map.day}T${h}:${map.minute}${sec}+01:00`;
}

function getNowAlgiersStamp(includeSeconds = false) {
  return formatAlgiersStampFromDate(new Date(), includeSeconds);
}

const algiersDateOnlyFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Algiers',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function formatAlgiersDateKey(dateObj = new Date()) {
  const safeDate = dateObj instanceof Date && !isNaN(dateObj.getTime()) ? dateObj : new Date();
  const parts = algiersDateOnlyFormatter.formatToParts(safeDate);
  const map = {};
  for (const p of parts) map[p.type] = p.value;
  return `${map.year}-${map.month}-${map.day}`;
}

function getAlgiersDayBounds(dateObj = new Date()) {
  const safeDate = dateObj instanceof Date && !isNaN(dateObj.getTime()) ? dateObj : new Date();
  const dayStr = formatAlgiersDateKey(safeDate);
  const startUtcMs = Date.parse(`${dayStr}T00:00:00+01:00`);
  const endUtcMs = startUtcMs + 24 * 60 * 60 * 1000;
  const prevDayStr = formatAlgiersDateKey(new Date(startUtcMs - 12 * 60 * 60 * 1000));
  const nextDayStr = formatAlgiersDateKey(new Date(endUtcMs + 12 * 60 * 60 * 1000));
  return {
    dayStr,
    startStamp: `${dayStr}T00:00:00+01:00`,
    endStamp: `${dayStr}T23:59:59+01:00`,
    startUtcMs,
    endUtcMs,
    // Bounded index range wide enough for UTC ('Z') or '+01:00' timestamps around midnight
    queryStartStamp: `${prevDayStr}T23:00:00+01:00`,
    queryEndStamp: `${nextDayStr}T00:59:59+01:00`,
  };
}

module.exports = {
  parseSaleTimestampUtc,
  formatAlgiersStampFromDate,
  getNowAlgiersStamp,
  formatAlgiersDateKey,
  getAlgiersDayBounds,
};
