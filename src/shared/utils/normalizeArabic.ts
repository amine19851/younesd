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

const AZERTY_BARCODE_CHAR_MAP: Record<string, string> = {
  '&': '1',
  é: '2',
  É: '2',
  '"': '3',
  "'": '4',
  '(': '5',
  '-': '6',
  è: '7',
  È: '7',
  _: '8',
  ç: '9',
  Ç: '9',
  à: '0',
  À: '0',
};

const AZERTY_PURE_BARCODE_PATTERN = /^[0-9&éÉ"'(\-èÈ_çÇàÀ]+$/;

/**
 * Converts a single top-row AZERTY/French-layout symbol into its unshifted digit
 * when emitted by a hardware barcode scanner without NumLock/US layout.
 */
export function normalizeAzertyBarcodeChar(char: string): string {
  return AZERTY_BARCODE_CHAR_MAP[char] ?? char;
}

/**
 * Normalizes a full barcode string entered under a French AZERTY layout only when
 * every non-digit character belongs exclusively to the top-row digit keys and length >= minLength.
 * Leaves normal French text such as "café", "l'eau", or "crème" untouched.
 */
export function normalizeAzertyBarcodeInput(input: string, minLength = 6): string {
  const trimmed = input.trim();
  if (trimmed.length < minLength || !AZERTY_PURE_BARCODE_PATTERN.test(trimmed)) {
    return input;
  }
  return input
    .split('')
    .map(ch => AZERTY_BARCODE_CHAR_MAP[ch] ?? ch)
    .join('');
}

/**
 * Checks if key event corresponds to character deletion (Backspace or Delete).
 */
export function isDeleteKeyEvent(e: KeyboardEvent): boolean {
  if (e.ctrlKey || e.altKey || e.metaKey) return false;
  return e.key === 'Backspace' || e.key === 'Delete';
}
