/**
 * Pure, fully-typed helpers operating on integer cents (no floats internally).
 */

const MINOR = 100;

export function roundHalfAwayFromZero(n: number): number {
  return n >= 0 ? Math.round(n) : -Math.round(-n);
}

export function toCents(amount: number | string): number {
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

export function fromCents(cents: number): number {
  if (!Number.isFinite(cents)) return 0;
  return roundHalfAwayFromZero(cents) / MINOR;
}

export function addCents(...cents: number[]): number {
  let sum = 0;
  for (const c of cents) {
    if (Number.isFinite(c)) {
      sum += roundHalfAwayFromZero(c);
    }
  }
  return sum;
}

export function subCents(a: number, b: number): number {
  const safeA = Number.isFinite(a) ? roundHalfAwayFromZero(a) : 0;
  const safeB = Number.isFinite(b) ? roundHalfAwayFromZero(b) : 0;
  return safeA - safeB;
}

export function mulCents(cents: number, qty: number): number {
  const safeCents = Number.isFinite(cents) ? roundHalfAwayFromZero(cents) : 0;
  const safeQty = Number.isFinite(qty) ? qty : 0;
  return roundHalfAwayFromZero(safeCents * safeQty);
}

export function formatMoney(cents: number, lang: 'ar' | 'fr'): string {
  const amount = fromCents(cents);
  const formatter = new Intl.NumberFormat(lang === 'ar' ? 'ar-DZ' : 'fr-DZ', {
    style: 'decimal',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const symbol = lang === 'ar' ? 'د.ج' : 'DZD';
  return `${formatter.format(amount)} ${symbol}`;
}

// ----------------------------------------------------------------------
// BACKWARDS COMPATIBILITY WRAPPERS (for UI and existing math modules)
// ----------------------------------------------------------------------

export function roundMoney(amount: number): number {
  return fromCents(toCents(amount));
}

export function lineTotal(price: number, qty: number): number {
  return fromCents(mulCents(toCents(price), qty));
}

export function addMoney(...amounts: number[]): number {
  return fromCents(addCents(...amounts.map(toCents)));
}

export function subMoney(a: number, b: number): number {
  return fromCents(subCents(toCents(a), toCents(b)));
}

export function sumMoney(amounts: number[]): number {
  return addMoney(...amounts);
}

export function moneyGt(a: number, b: number): boolean {
  return toCents(a) > toCents(b);
}

export function moneyGte(a: number, b: number): boolean {
  return toCents(a) >= toCents(b);
}

export function moneyEq(a: number, b: number): boolean {
  return toCents(a) === toCents(b);
}

export function pctOf(amount: number, pct: number): number {
  const cents = toCents(amount);
  const resultCents = mulCents(cents, pct / 100);
  return fromCents(resultCents);
}
