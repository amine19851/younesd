/**
 * Formats integer cents as whole Algerian Dinars (`ADR-D1-DINAR-DECIMALS-01`).
 * Never displays stray centimes on prices or labels.
 */
export function formatDzdCents(cents: number | null | undefined, currency = 'DZD'): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) {
    return '';
  }
  const dinars = Math.round(cents / 100);
  const formatted = dinars.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const label = currency === 'DZD' ? 'د.ج' : currency;
  return `${formatted} ${label}`;
}

/**
 * Parses manual barcode quantity input supporting `0` (empty shelf count)
 * and decimal weights using either `.` or `,` separator (e.g. `1.250` or `1,250`).
 */
export function parseManualQuantity(raw: string, fallback = 1): number | null {
  const cleaned = String(raw || '')
    .trim()
    .replace(',', '.');
  if (!cleaned) return fallback;
  if (!/^\d+(?:\.\d{1,3})?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return null;
  return Number(num.toFixed(3));
}
