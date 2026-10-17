/**
 * Normalizes Arabic text for tolerant search and filtering.
 * Standardizes alifs (أ, إ, آ -> ا), yaa (ى -> ي), taa marbuta (ة -> ه),
 * and removes Arabic diacritics / tashkeel.
 */
export function normalizeArabic(str?: unknown): string {
  if (str === null || str === undefined) return '';
  return String(str)
    .toLowerCase()
    .trim()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[\u064B-\u0652]/g, '');
}
