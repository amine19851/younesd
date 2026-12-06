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

/**
 * D2-SPLIT-REMAINDER-01 (owner decision, 2026-07-30).
 * Splits an amount into `parts` shares. Every share is a multiple of `step`
 * (default MINOR = one whole dinar, because the dinar has no usable subunit).
 * The remainder is handed out one `step` at a time to the EARLIEST shares, so
 * no share ever deviates from the ideal by more than a single `step`.
 * Any sub-step leftover is added to the first share so the sum invariant holds.
 * Invariant: the returned shares sum back to `totalCents` exactly.
 */
export function splitCents(totalCents: number, parts: number, step: number = MINOR): number[] {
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
  const shares: number[] = [];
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
 * Enforcement status (measured 2026-07-30): the server twin of this predicate
 * IS wired up at the treasury request boundary, where a non-whole client
 * amount is rejected with HTTP 400 and code NON_WHOLE_DINARS
 * (MONEY-REJECT-CENTIMES-01, pull request 42). The earlier note that said
 * rejection was deferred to protect 525 legacy rows is obsolete: those rows
 * were removed when the test database was regenerated (DB-REGEN-01).
 * Still NOT wired up: the sales and inventory routes, and every
 * server-derived amount, which is made whole by splitCents at the point of
 * division rather than rejected at the boundary.
 */
export function isWholeDinars(cents: number): boolean {
  return Number.isInteger(cents) && Math.abs(cents) % MINOR === 0;
}

export function settleTotalCents(
  totalCents: number,
  stepCents: number = 500
): { settledTotalCents: number; roundingAdjustmentCents: number; rounded: boolean } {
  const value = Math.trunc(Number(totalCents) || 0);
  const step = Math.max(1, Math.trunc(Number(stepCents) || 500));

  if (isWholeDinars(value)) {
    return { settledTotalCents: value, roundingAdjustmentCents: 0, rounded: false };
  }

  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  const settledTotalCents = sign * Math.round(abs / step) * step;

  return {
    settledTotalCents,
    roundingAdjustmentCents: settledTotalCents - value,
    rounded: settledTotalCents !== value,
  };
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
