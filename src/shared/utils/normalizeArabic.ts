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
  '§': '6',
  è: '7',
  È: '7',
  _: '8',
  '!': '8',
  ç: '9',
  Ç: '9',
  à: '0',
  À: '0',
};

const AZERTY_UNAMBIGUOUS_DIGIT_MAP: Record<string, string> = {
  '&': '1',
  é: '2',
  É: '2',
  '"': '3',
  "'": '4',
  '(': '5',
  '§': '6',
  è: '7',
  È: '7',
  '!': '8',
  ç: '9',
  Ç: '9',
  à: '0',
  À: '0',
};

const AZERTY_PURE_BARCODE_PATTERN = /^[0-9&éÉ"'(\-§èÈ_!çÇàÀ]+$/;

export interface ScannerKeySample {
  key: string;
  code: string;
  shiftKey: boolean;
}

/**
 * Converts a single top-row AZERTY/French/Belgian-layout symbol into its unshifted digit
 * when emitted by a hardware barcode scanner without NumLock/US layout.
 */
export function normalizeAzertyBarcodeChar(char: string): string {
  return AZERTY_BARCODE_CHAR_MAP[char] ?? char;
}

/**
 * Detects whether a KeyboardEvent likely originates from a barcode/PLU scanner burst
 * across QWERTY, French AZERTY, Belgian/Mac AZERTY, and Arabic layouts.
 */
export function isLikelyScannerKeyEvent(e: Pick<KeyboardEvent, 'key' | 'code'>): boolean {
  if (/^(Digit|Numpad)[0-9]$/.test(e.code || '')) return true;
  if (e.code === 'Minus' || e.code === 'NumpadSubtract') return true;
  if (/^Key[A-Z]$/.test(e.code || '')) return true;
  if (typeof e.key === 'string' && e.key.length === 1) {
    if (/^[0-9\u0660-\u0669\u06F0-\u06F9]$/.test(e.key)) return true;
    if (Object.prototype.hasOwnProperty.call(AZERTY_BARCODE_CHAR_MAP, e.key)) return true;
  }
  return false;
}

/**
 * Decodes a captured hardware barcode scanner burst using physical `e.code` priority
 * so scans remain 100% immune to French AZERTY, Belgian/Mac AZERTY (`§`/`!`), and
 * Arabic (`ar-DZ`) OS keyboard layouts while preserving CODE-128 hyphens (`-`) and
 * GS1-128 FNC1 group separators (`\x1d`).
 */
export function decodeScannerBurstBuffer(samples: ScannerKeySample[]): string {
  if (!samples || samples.length === 0) return '';

  // Scanners explicitly configured in French-AZERTY firmware emit Shift+Digit for ASCII digits
  // and unshifted Digit6 for literal '-'. Standard US-HID scanners never hold Shift for digits.
  const hasShiftedTopRowAsciiDigit = samples.some(
    s => /^Digit[0-9]$/.test(s.code) && s.shiftKey && /^[0-9]$/.test(s.key)
  );
  const hasAsciiLetters = samples.some(s => /^[A-Za-z]$/.test(s.key));

  let out = '';
  for (const sample of samples) {
    const { key, code, shiftKey } = sample;
    if (key === '\x1d' || key === 'GroupSeparator') {
      out += '\x1d';
      continue;
    }

    if (code) {
      if (/^Digit[0-9]$/.test(code)) {
        if (hasShiftedTopRowAsciiDigit && !shiftKey && (key === '-' || key === '_')) {
          out += key;
        } else {
          out += code.slice(5);
        }
        continue;
      }
      if (/^Numpad[0-9]$/.test(code)) {
        out += code.slice(6);
        continue;
      }
      if (code === 'Minus') {
        out += shiftKey ? '_' : '-';
        continue;
      }
      if (code === 'NumpadSubtract') {
        out += '-';
        continue;
      }
      if (/^Key[A-Z]$/.test(code)) {
        const physicalLetter = code.slice(3);
        if (hasShiftedTopRowAsciiDigit && /^[A-Za-z]$/.test(key)) {
          out += key;
        } else {
          const isUpper = shiftKey || /^[A-Z]$/.test(key);
          out += isUpper ? physicalLetter : physicalLetter.toLowerCase();
        }
        continue;
      }
      if (code === 'BracketRight' && (key === ']' || key === '$' || key === 'د')) {
        out += ']';
        continue;
      }
      if (code === 'BracketLeft' && (key === '[' || key === '^' || key === 'ج')) {
        out += '[';
        continue;
      }
      if (key.length === 1 && /^[\x20-\x7E]$/.test(key)) {
        out += key;
        continue;
      }
    }

    // Fallback for synthetic events or drivers omitting `e.code`
    const normalizedArabicDigit = normalizeArabicNumerals(key);
    if (/^[0-9]$/.test(normalizedArabicDigit)) {
      out += normalizedArabicDigit;
    } else if (Object.prototype.hasOwnProperty.call(AZERTY_UNAMBIGUOUS_DIGIT_MAP, key)) {
      out += AZERTY_UNAMBIGUOUS_DIGIT_MAP[key]!;
    } else if (!hasAsciiLetters && (key === '-' || key === '_')) {
      out += AZERTY_BARCODE_CHAR_MAP[key]!;
    } else {
      out += key;
    }
  }

  return out;
}

/**
 * Normalizes a full barcode string entered under a French/Belgian AZERTY layout only when
 * every non-digit character belongs exclusively to the top-row digit keys and length >= minLength.
 * Leaves normal French text such as "café", "l'eau", "crème" and CODE-128 strings like "SKU-100" untouched.
 */
export function normalizeAzertyBarcodeInput(input: string, minLength = 6): string {
  const trimmed = input.trim();
  if (
    trimmed.length < minLength ||
    /[A-Za-z]/.test(trimmed) ||
    !AZERTY_PURE_BARCODE_PATTERN.test(trimmed)
  ) {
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
