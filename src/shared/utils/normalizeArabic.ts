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

/**
 * Converts Arabic-Indic (٠-٩) and Eastern Arabic (۰-۹) digits to standard ASCII (0-9).
 */
export function normalizeArabicNumerals(str?: unknown): string {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x06f0));
}

/**
 * Extracts a numeric digit ('0'-'9') from a KeyboardEvent, resilient across
 * English/Arabic layouts, Arabic-Indic numerals, and physical keypad codes.
 * Returns null if the key is not a digit or if modifier keys are pressed.
 */
export function extractDigitFromKeyEvent(e: KeyboardEvent): string | null {
  if (e.ctrlKey || e.altKey || e.metaKey) return null;

  // Direct ASCII digit
  if (/^[0-9]$/.test(e.key)) {
    return e.key;
  }

  // Arabic-Indic / Eastern numeral key
  const normalizedKey = normalizeArabicNumerals(e.key);
  if (/^[0-9]$/.test(normalizedKey)) {
    return normalizedKey;
  }

  // Physical key fallback via e.code (e.g. Arabic keyboard layout with Shift or Numpad)
  if (e.code) {
    if (/^Digit[0-9]$/.test(e.code)) {
      return e.code.slice(5);
    }
    if (/^Numpad[0-9]$/.test(e.code)) {
      return e.code.slice(6);
    }
  }

  return null;
}

/**
 * Checks if key event corresponds to submission (Enter or NumpadEnter).
 */
export function isSubmitKeyEvent(e: KeyboardEvent): boolean {
  if (e.ctrlKey || e.altKey || e.metaKey) return false;
  return e.key === 'Enter' || e.code === 'NumpadEnter';
}

/**
 * Checks if key event corresponds to character deletion (Backspace or Delete).
 */
export function isDeleteKeyEvent(e: KeyboardEvent): boolean {
  if (e.ctrlKey || e.altKey || e.metaKey) return false;
  return e.key === 'Backspace' || e.key === 'Delete';
}
