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
    const [intPart, fracRaw = ''] = cleaned.split('.');
    const frac = (fracRaw + '00').slice(0, 2);
    const sign = cleaned.startsWith('-') ? -1 : 1;
    const cents = Math.abs(parseInt(intPart || '0', 10)) * 100 + parseInt(frac, 10);
    if (!Number.isFinite(cents)) throw new Error('toCents: bad string');
    return sign * cents;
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

module.exports = {
  toCents,
  fromCents,
  addCents,
  subCents,
  mulCents,
  formatMoney,
};
