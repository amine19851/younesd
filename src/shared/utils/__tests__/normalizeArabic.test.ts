import { describe, it, expect } from 'vitest';
import {
  normalizeArabic,
  normalizeArabicNumerals,
  extractDigitFromKeyEvent,
  isSubmitKeyEvent,
  isDeleteKeyEvent,
  normalizeAzertyBarcodeChar,
  isLikelyScannerKeyEvent,
  decodeScannerBurstBuffer,
  normalizeAzertyBarcodeInput,
} from '../normalizeArabic';

describe('normalizeArabic & HID scanner decoding helpers', () => {
  it('normalizes Arabic letters, diacritics, and Arabic-Indic / Eastern digits', () => {
    expect(normalizeArabic(null)).toBe('');
    expect(normalizeArabic('أَخْبَارٌ إِسْلَامِيَّةُ آلة كبرى')).toBe('اخبار اسلاميه اله كبري');
    expect(normalizeArabicNumerals(undefined)).toBe('');
    expect(normalizeArabicNumerals('٠١٢٣٤٥٦٧٨٩-۰۱۲۳۴۵۶۷۸۹')).toBe('0123456789-0123456789');
  });

  it('extracts digits from ASCII, Arabic-Indic, physical Digit/Numpad codes, and rejects modifiers', () => {
    expect(
      extractDigitFromKeyEvent({
        key: '5',
        code: 'Digit5',
        ctrlKey: false,
        altKey: false,
        metaKey: false,
      } as KeyboardEvent)
    ).toBe('5');
    expect(
      extractDigitFromKeyEvent({
        key: '٧',
        code: '',
        ctrlKey: false,
        altKey: false,
        metaKey: false,
      } as KeyboardEvent)
    ).toBe('7');
    expect(
      extractDigitFromKeyEvent({
        key: '§',
        code: 'Digit6',
        ctrlKey: false,
        altKey: false,
        metaKey: false,
      } as KeyboardEvent)
    ).toBe('6');
    expect(
      extractDigitFromKeyEvent({
        key: 'End',
        code: 'Numpad1',
        ctrlKey: false,
        altKey: false,
        metaKey: false,
      } as KeyboardEvent)
    ).toBe('1');
    expect(
      extractDigitFromKeyEvent({
        key: '5',
        code: 'Digit5',
        ctrlKey: true,
        altKey: false,
        metaKey: false,
      } as KeyboardEvent)
    ).toBeNull();
    expect(
      extractDigitFromKeyEvent({
        key: 'a',
        code: 'KeyA',
        ctrlKey: false,
        altKey: false,
        metaKey: false,
      } as KeyboardEvent)
    ).toBeNull();
  });

  it('identifies submit, delete, and likely scanner key events cleanly', () => {
    expect(isSubmitKeyEvent({ key: 'Enter', code: 'Enter' } as KeyboardEvent)).toBe(true);
    expect(isSubmitKeyEvent({ key: 'Enter', code: 'NumpadEnter' } as KeyboardEvent)).toBe(true);
    expect(isSubmitKeyEvent({ key: 'Enter', ctrlKey: true } as KeyboardEvent)).toBe(false);

    expect(isDeleteKeyEvent({ key: 'Backspace' } as KeyboardEvent)).toBe(true);
    expect(isDeleteKeyEvent({ key: 'Delete' } as KeyboardEvent)).toBe(true);
    expect(isDeleteKeyEvent({ key: 'Delete', altKey: true } as KeyboardEvent)).toBe(false);

    expect(normalizeAzertyBarcodeChar('§')).toBe('6');
    expect(normalizeAzertyBarcodeChar('!')).toBe('8');
    expect(normalizeAzertyBarcodeChar('Z')).toBe('Z');

    expect(isLikelyScannerKeyEvent({ key: '§', code: 'Digit6' })).toBe(true);
    expect(isLikelyScannerKeyEvent({ key: '-', code: 'Minus' })).toBe(true);
    expect(isLikelyScannerKeyEvent({ key: 'ش', code: 'KeyA' })).toBe(true);
    expect(isLikelyScannerKeyEvent({ key: '٥', code: '' })).toBe(true);
    expect(isLikelyScannerKeyEvent({ key: '§', code: '' })).toBe(true);
    expect(isLikelyScannerKeyEvent({ key: 'Escape', code: 'Escape' })).toBe(false);
  });

  it('normalizes pure French/Belgian AZERTY barcode strings while preserving French prose and CODE-128 text', () => {
    expect(normalizeAzertyBarcodeInput('§&"à!é')).toBe('613082');
    expect(normalizeAzertyBarcodeInput('&é"\'(-è_çà')).toBe('1234567890');
    expect(normalizeAzertyBarcodeInput('café')).toBe('café');
    expect(normalizeAzertyBarcodeInput('SKU-100')).toBe('SKU-100');
    expect(normalizeAzertyBarcodeInput('DOC-SAL-105')).toBe('DOC-SAL-105');
    expect(normalizeAzertyBarcodeInput('12345', 6)).toBe('12345');
  });

  it('decodes physical scanner bursts across French-AZERTY firmware, Numpad, Brackets, GS1 GroupSeparator, and synthetic keys', () => {
    expect(decodeScannerBurstBuffer([])).toBe('');

    // French-AZERTY firmware scanner: Shift+Digit for digits, unshifted Digit6 for literal '-'
    const azertyFirmware = decodeScannerBurstBuffer([
      { key: 'P', code: 'KeyP', shiftKey: true },
      { key: '-', code: 'Digit6', shiftKey: false },
      { key: '6', code: 'Digit6', shiftKey: true },
      { key: '1', code: 'Digit1', shiftKey: true },
      { key: '3', code: 'Digit3', shiftKey: true },
    ]);
    expect(azertyFirmware).toBe('P-613');

    // Numpad + Brackets + Minus + GroupSeparator (\x1d) for GS1-128 AIM prefix ]C1
    const gs1Burst = decodeScannerBurstBuffer([
      { key: '$', code: 'BracketRight', shiftKey: false },
      { key: 'ؤ', code: 'KeyC', shiftKey: true },
      { key: '1', code: 'Numpad1', shiftKey: false },
      { key: '0', code: 'Numpad0', shiftKey: false },
      { key: '-', code: 'NumpadSubtract', shiftKey: false },
      { key: '^', code: 'BracketLeft', shiftKey: false },
      { key: '_', code: 'Minus', shiftKey: true },
      { key: 'GroupSeparator', code: '', shiftKey: false },
      { key: '/', code: 'Slash', shiftKey: false },
    ]);
    expect(gs1Burst).toBe(']C10-[_\x1d/');

    // Synthetic key-only pure AZERTY digits (no code, no letters)
    const syntheticDigits = decodeScannerBurstBuffer([
      { key: '§', code: '', shiftKey: false },
      { key: '&', code: '', shiftKey: false },
      { key: '"', code: '', shiftKey: false },
      { key: '-', code: '', shiftKey: false },
      { key: '_', code: '', shiftKey: false },
      { key: '٥', code: '', shiftKey: false },
    ]);
    expect(syntheticDigits).toBe('613685');
  });
});
