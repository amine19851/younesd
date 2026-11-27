/**
 * ISO/IEC 15417 Code-128 Barcode Generator (Type B)
 * Lightweight, zero-dependency, vector SVG output.
 */

// Width table for Code-128 (patterns 0 to 106)
// Each standard pattern has 6 widths [B, S, B, S, B, S] summing to 11 modules.
// Stop pattern (106) has 7 widths [B, S, B, S, B, S, B] summing to 13 modules.
const CODE128_PATTERNS: number[][] = [
  [2, 1, 2, 2, 2, 2], // 0: ' '
  [2, 2, 2, 1, 2, 2], // 1: '!'
  [2, 2, 2, 2, 2, 1], // 2: '"'
  [1, 2, 1, 2, 2, 3], // 3: '#'
  [1, 2, 1, 3, 2, 2], // 4: '$'
  [1, 3, 1, 2, 2, 2], // 5: '%'
  [1, 2, 2, 2, 1, 3], // 6: '&'
  [1, 2, 2, 3, 1, 2], // 7: "'"
  [1, 3, 2, 2, 1, 2], // 8: '('
  [2, 2, 1, 2, 1, 3], // 9: ')'
  [2, 2, 1, 3, 1, 2], // 10: '*'
  [2, 3, 1, 2, 1, 2], // 11: '+'
  [1, 1, 2, 2, 3, 2], // 12: ','
  [1, 2, 2, 1, 3, 2], // 13: '-'
  [1, 2, 2, 2, 3, 1], // 14: '.'
  [1, 1, 3, 2, 2, 2], // 15: '/'
  [1, 2, 3, 1, 2, 2], // 16: '0'
  [1, 2, 3, 2, 2, 1], // 17: '1'
  [2, 2, 3, 2, 1, 1], // 18: '2'
  [2, 2, 1, 1, 3, 2], // 19: '3'
  [2, 2, 1, 2, 3, 1], // 20: '4'
  [2, 1, 3, 2, 1, 2], // 21: '5'
  [2, 2, 3, 1, 1, 2], // 22: '6'
  [3, 1, 2, 1, 3, 1], // 23: '7'
  [3, 1, 1, 2, 2, 2], // 24: '8'
  [3, 2, 1, 1, 2, 2], // 25: '9'
  [3, 2, 1, 2, 2, 1], // 26: ':'
  [3, 1, 2, 2, 1, 2], // 27: ';'
  [3, 2, 2, 1, 1, 2], // 28: '<'
  [3, 2, 2, 2, 1, 1], // 29: '='
  [2, 1, 2, 1, 2, 3], // 30: '>'
  [2, 1, 2, 3, 2, 1], // 31: '?'
  [2, 3, 2, 1, 2, 1], // 32: '@'
  [1, 1, 1, 3, 2, 3], // 33: 'A'
  [1, 3, 1, 1, 2, 3], // 34: 'B'
  [1, 3, 1, 3, 2, 1], // 35: 'C'
  [1, 1, 2, 3, 1, 3], // 36: 'D'
  [1, 3, 2, 1, 1, 3], // 37: 'E'
  [1, 3, 2, 3, 1, 1], // 38: 'F'
  [2, 1, 1, 3, 1, 3], // 39: 'G'
  [2, 3, 1, 1, 1, 3], // 40: 'H'
  [2, 3, 1, 3, 1, 1], // 41: 'I'
  [1, 1, 2, 1, 3, 3], // 42: 'J'
  [1, 1, 2, 3, 3, 1], // 43: 'K'
  [1, 3, 2, 1, 3, 1], // 44: 'L'
  [1, 1, 3, 1, 2, 3], // 45: 'M'
  [1, 1, 3, 3, 2, 1], // 46: 'N'
  [1, 3, 3, 1, 2, 1], // 47: 'O'
  [3, 1, 3, 1, 2, 1], // 48: 'P'
  [2, 1, 1, 3, 3, 1], // 49: 'Q'
  [2, 3, 1, 1, 3, 1], // 50: 'R'
  [2, 1, 3, 1, 1, 3], // 51: 'S'
  [2, 1, 3, 3, 1, 1], // 52: 'T'
  [2, 1, 3, 1, 3, 1], // 53: 'U'
  [3, 1, 1, 1, 2, 3], // 54: 'V'
  [3, 1, 1, 3, 2, 1], // 55: 'W'
  [3, 3, 1, 1, 2, 1], // 56: 'X'
  [3, 1, 2, 1, 1, 3], // 57: 'Y'
  [3, 1, 2, 3, 1, 1], // 58: 'Z'
  [3, 3, 2, 1, 1, 1], // 59: '['
  [3, 1, 4, 1, 1, 1], // 60: '\\'
  [2, 2, 1, 4, 1, 1], // 61: ']'
  [4, 3, 1, 1, 1, 1], // 62: '^'
  [1, 1, 1, 2, 2, 4], // 63: '_'
  [1, 1, 1, 4, 2, 2], // 64: '`'
  [1, 2, 1, 1, 2, 4], // 65: 'a'
  [1, 2, 1, 4, 2, 1], // 66: 'b'
  [1, 4, 1, 1, 2, 2], // 67: 'c'
  [1, 4, 1, 2, 2, 1], // 68: 'd'
  [1, 1, 2, 2, 1, 4], // 69: 'e'
  [1, 1, 2, 4, 1, 2], // 70: 'f'
  [1, 2, 2, 1, 1, 4], // 71: 'g'
  [1, 2, 2, 4, 1, 1], // 72: 'h'
  [1, 4, 2, 1, 1, 2], // 73: 'i'
  [1, 4, 2, 2, 1, 1], // 74: 'j'
  [2, 4, 1, 2, 1, 1], // 75: 'k'
  [2, 2, 1, 1, 1, 4], // 76: 'l'
  [4, 1, 3, 1, 1, 1], // 77: 'm'
  [2, 4, 1, 1, 1, 2], // 78: 'n'
  [1, 3, 4, 1, 1, 1], // 79: 'o'
  [1, 1, 1, 2, 4, 2], // 80: 'p'
  [1, 2, 1, 1, 4, 2], // 81: 'q'
  [1, 2, 1, 2, 4, 1], // 82: 'r'
  [1, 1, 4, 2, 1, 2], // 83: 's'
  [1, 2, 4, 1, 1, 2], // 84: 't'
  [1, 2, 4, 2, 1, 1], // 85: 'u'
  [4, 1, 1, 2, 1, 2], // 86: 'v'
  [4, 2, 1, 1, 1, 2], // 87: 'w'
  [4, 2, 1, 2, 1, 1], // 88: 'x'
  [2, 1, 2, 1, 4, 1], // 89: 'y'
  [2, 1, 4, 1, 2, 1], // 90: 'z'
  [4, 1, 2, 1, 2, 1], // 91: '{'
  [1, 1, 1, 1, 4, 3], // 92: '|'
  [1, 1, 1, 3, 4, 1], // 93: '}'
  [1, 3, 1, 1, 4, 1], // 94: '~'
  [1, 1, 4, 1, 1, 3], // 95
  [1, 1, 4, 3, 1, 1], // 96
  [4, 1, 1, 1, 1, 3], // 97
  [4, 1, 1, 3, 1, 1], // 98
  [1, 1, 3, 1, 4, 1], // 99
  [1, 1, 4, 1, 3, 1], // 100
  [3, 1, 1, 1, 4, 1], // 101
  [4, 1, 1, 1, 3, 1], // 102
  [2, 1, 1, 4, 1, 2], // 103: Start A
  [2, 1, 1, 2, 1, 4], // 104: Start B
  [2, 1, 1, 2, 3, 2], // 105: Start C
  [2, 3, 3, 1, 1, 1, 2], // 106: Stop (7 elements)
];

export interface BarcodeBar {
  x: number;
  width: number;
}

export interface Barcode128Result {
  totalModules: number;
  bars: BarcodeBar[];
  text: string;
  hasUnsupportedChars?: boolean;
}

const ARABIC_INDIC_DIGIT_MAP: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
};

/**
 * Generate standard ISO/IEC 15417 Code-128 barcode bars.
 * Uses Code 128C double-density numeric encoding for consecutive digit runs (>= 4 digits)
 * and switches smoothly with Code 128B for remaining ASCII characters.
 */
export function encodeCode128(text: string): Barcode128Result {
  const rawInput = String(text || '')
    .split('')
    .map(ch => ARABIC_INDIC_DIGIT_MAP[ch] ?? ch)
    .join('');
  const sanitized = rawInput.replace(/[^\x20-\x7e]/g, '');
  const hasUnsupportedChars = sanitized.length !== rawInput.length;
  const safeText = sanitized || '000000';
  const toCodeBVal = (ch: string): number => {
    const codePoint = ch.charCodeAt(0) - 32;
    return codePoint >= 0 && codePoint <= 94 ? codePoint : 0;
  };
  const isDigitPair = (str: string, idx: number): boolean =>
    idx + 1 < str.length &&
    str.charCodeAt(idx) >= 48 &&
    str.charCodeAt(idx) <= 57 &&
    str.charCodeAt(idx + 1) >= 48 &&
    str.charCodeAt(idx + 1) <= 57;

  const countDigitsFrom = (str: string, idx: number): number => {
    let n = 0;
    while (idx + n < str.length && str.charCodeAt(idx + n) >= 48 && str.charCodeAt(idx + n) <= 57) {
      n++;
    }
    return n;
  };

  let i = 0;
  let mode: 'B' | 'C' = countDigitsFrom(safeText, 0) >= 4 ? 'C' : 'B';
  const startCode = mode === 'C' ? 105 : 104;
  const codes: number[] = [startCode];

  while (i < safeText.length) {
    if (mode === 'C') {
      if (isDigitPair(safeText, i)) {
        codes.push(parseInt(safeText.slice(i, i + 2), 10));
        i += 2;
      } else {
        codes.push(100); // Switch to Code B
        mode = 'B';
      }
    } else {
      const remDigits = countDigitsFrom(safeText, i);
      // Switching to Code C saves space when at least 4 consecutive digits remain
      if (remDigits >= 4 && remDigits % 2 === 0) {
        codes.push(99); // Switch to Code C
        mode = 'C';
      } else if (remDigits >= 5) {
        // Encode single digit in B first so remaining even run is maximal
        codes.push(toCodeBVal(safeText[i]!));
        i += 1;
        codes.push(99);
        mode = 'C';
      } else {
        codes.push(toCodeBVal(safeText[i]!));
        i += 1;
      }
    }
  }

  let checksum = codes[0]!;
  for (let idx = 1; idx < codes.length; idx++) {
    checksum += codes[idx]! * idx;
  }

  const checkDigit = checksum % 103;
  codes.push(checkDigit);
  codes.push(106); // Stop

  const bars: BarcodeBar[] = [];
  let currentX = 0;

  for (let cIdx = 0; cIdx < codes.length; cIdx++) {
    const code = codes[cIdx];
    const pattern = CODE128_PATTERNS[code ?? 0] || CODE128_PATTERNS[0]!;

    for (let pIdx = 0; pIdx < pattern.length; pIdx++) {
      const width = pattern[pIdx]!;
      const isBar = pIdx % 2 === 0;

      if (isBar) {
        bars.push({ x: currentX, width });
      }
      currentX += width;
    }
  }

  return {
    totalModules: currentX,
    bars,
    text: safeText,
    ...(hasUnsupportedChars ? { hasUnsupportedChars: true } : {}),
  };
}
