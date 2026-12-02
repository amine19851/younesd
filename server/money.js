/**
 * Pure helpers operating on integer cents (no floats internally).
 * MUST BE BYTE-IDENTICAL IN LOGIC TO src/core/financial/money.ts
 */

const MINOR = 100;

function roundHalfAwayFromZero(n) {
  return n >= 0 ? Math.round(n) : -Math.round(-n);
}

function toCents(amount) {
  if (typeof amount === 'string') {
    const cleaned = amount.trim().replace(',', '.');
    const match = /^([+-])?(?:(\d+)(?:\.(\d*))?|\.(\d+))$/.exec(cleaned);
    if (!match) throw new Error('toCents: bad string');
    const sign = match[1] === '-' ? -1 : 1;
    const intDigits = match[2] || '0';
    const fracDigits = match[3] ?? match[4] ?? '';
    const intNum = Number(intDigits);
    if (!Number.isSafeInteger(intNum)) throw new Error('toCents: bad string');

    const padded = fracDigits + '000';
    const fracTwo = parseInt(padded.slice(0, 2), 10);
    const thirdDigit = padded.charCodeAt(2) - 48;
    const absCents = intNum * 100 + fracTwo + (thirdDigit >= 5 ? 1 : 0);
    if (!Number.isSafeInteger(absCents)) throw new Error('toCents: bad string');
    return absCents === 0 ? 0 : sign * absCents;
  }
  if (!Number.isFinite(amount)) throw new Error('toCents: non-finite');
  return roundHalfAwayFromZero((amount + Number.EPSILON * Math.sign(amount)) * 100);
}

function fromCents(cents) {
  if (!Number.isFinite(cents)) return 0;
  return roundHalfAwayFromZero(cents) / MINOR;
}

function addCents(...cents) {
  let sum = 0;
  for (const c of cents) {
    if (Number.isFinite(c)) {
      sum += roundHalfAwayFromZero(c);
    }
  }
  return sum;
}

function subCents(a, b) {
  const safeA = Number.isFinite(a) ? roundHalfAwayFromZero(a) : 0;
  const safeB = Number.isFinite(b) ? roundHalfAwayFromZero(b) : 0;
  return safeA - safeB;
}

function mulCents(cents, qty) {
  const safeCents = Number.isFinite(cents) ? roundHalfAwayFromZero(cents) : 0;
  const safeQty = Number.isFinite(qty) ? qty : 0;
  return roundHalfAwayFromZero(safeCents * safeQty);
}

/**
 * D2-SPLIT-REMAINDER-01 (owner decision, 2026-07-30).
 * Splits an amount into `parts` shares. Every share is a multiple of `step`
 * (default MINOR = one whole dinar, because the dinar has no usable subunit).
 * The remainder is handed out one `step` at a time to the EARLIEST shares, so
 * no share ever deviates from the ideal by more than a single `step`.
 * Any sub-step leftover (an amount that is not a whole number of steps) is
 * added to the first share so the sum invariant always holds.
 * Invariant: the returned shares sum back to `totalCents` exactly.
 */
function splitCents(totalCents, parts, step) {
  const total = Number.isFinite(totalCents) ? roundHalfAwayFromZero(totalCents) : 0;
  const count = Math.trunc(Number(parts) || 0);
  const unit = Math.max(1, Math.trunc(Number(step) || MINOR));
  if (count <= 0) return [];
  const sign = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  const units = Math.floor(abs / unit);
  const leftover = abs - units * unit;
  const baseUnits = Math.floor(units / count);
  const extraUnits = units - baseUnits * count;
  const shares = [];
  for (let i = 0; i < count; i += 1) {
    shares.push(sign * (baseUnits + (i < extraUnits ? 1 : 0)) * unit);
  }
  if (leftover !== 0) {
    const first = shares[0] ?? 0;
    shares[0] = first + sign * leftover;
  }
  return shares;
}

/**
 * True when an integer cents value is a whole number of dinars.
 * Enforcement status (measured 2026-07-30): this predicate IS wired up at the
 * treasury request boundary. server/routes/treasuryRoutes.js rejects a
 * non-whole client amount with HTTP 400 and code NON_WHOLE_DINARS
 * (MONEY-REJECT-CENTIMES-01, pull request 42). The earlier note that said
 * rejection was deferred to protect 525 legacy rows is obsolete: those rows
 * were removed when the test database was regenerated (DB-REGEN-01).
 * Still NOT wired up: posRoutes.js and inventoryRoutes.js, and every
 * server-derived amount, which is made whole by splitCents at the point of
 * division rather than rejected at the boundary.
 */
function isWholeDinars(cents) {
  return Number.isInteger(cents) && cents % MINOR === 0;
}

function formatMoney(cents, lang) {
  const amount = fromCents(cents);
  const formatter = new Intl.NumberFormat(lang === 'ar' ? 'ar-DZ' : 'fr-DZ', {
    style: 'decimal',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const symbol = lang === 'ar' ? 'د.ج' : 'DZD';
  return `${formatter.format(amount)} ${symbol}`;
}

function readMoneyCents(row, centsKey, legacyKey) {
  if (row[centsKey] != null) return row[centsKey];
  if (row[legacyKey] != null) return toCents(row[legacyKey]);
  return 0;
}

function requireCents(row, centsKey, label) {
  const value = row[centsKey];
  if (value === null || value === undefined) {
    throw new Error(
      `القيمة المالية ${centsKey} مفقودة لـ ${label} (id=${row.id}) — تحقق من ترحيل البيانات قبل البيع`
    );
  }
  return value;
}

function readJsonMoneyCents(item, centsKey, legacyKey) {
  if (item && item[centsKey] != null && Number.isInteger(item[centsKey])) {
    return item[centsKey];
  }
  if (item && item[legacyKey] != null) {
    return toCents(item[legacyKey]);
  }
  return 0;
}

function normalizeSalePriceDinars(value) {
  if (value == null || value === '') return value;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return 0;
  if (num === 0) return 0;
  const cents = toCents(num);
  const normalizedCents = Math.ceil(cents / 500) * 500;
  return fromCents(normalizedCents);
}

function validatePricing(buyPrice, salePrices) {
  const bPriceCents = toCents(Number(buyPrice) || 0);
  for (const [field, value] of Object.entries(salePrices)) {
    if (value !== undefined && value !== null && value !== '') {
      const sPriceCents = toCents(Number(value) || 0);
      if (
        (sPriceCents > 0 && sPriceCents < bPriceCents) ||
        (field === 'sellPrice' && sPriceCents <= 0 && bPriceCents > 0)
      ) {
        return {
          valid: false,
          field,
          salePrice: fromCents(sPriceCents),
          buyPrice: fromCents(bPriceCents),
          code: 'PRICE_BELOW_COST',
        };
      }
    }
  }
  return { valid: true };
}

module.exports = {
  toCents,
  fromCents,
  addCents,
  subCents,
  mulCents,
  splitCents,
  isWholeDinars,
  formatMoney,
  readMoneyCents,
  requireCents,
  readJsonMoneyCents,
  normalizeSalePriceDinars,
  validatePricing,
};
