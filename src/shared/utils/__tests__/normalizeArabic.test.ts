import { describe, it, expect } from 'vitest';
import {
  normalizeArabic,
  normalizeArabicNumerals,
  normalizeAzertyBarcodeChar,
  normalizeAzertyBarcodeInput,
  extractDigitFromKeyEvent,
  isSubmitKeyEvent,
  isDeleteKeyEvent,
} from '../normalizeArabic';

describe('normalizeArabic utility', () => {
  it('returns empty string for null, undefined or empty input', () => {
    expect(normalizeArabic(null)).toBe('');
    expect(normalizeArabic(undefined)).toBe('');
    expect(normalizeArabic('')).toBe('');
  });

  it('normalizes alif variants (أ, إ, آ to ا)', () => {
    expect(normalizeArabic('أحمد')).toBe('احمد');
    expect(normalizeArabic('إبراهيم')).toBe('ابراهيم');
    expect(normalizeArabic('آمنة')).toBe('امنه');
  });

  it('normalizes alif maqsura (ى to ي)', () => {
    expect(normalizeArabic('هدى')).toBe('هدي');
    expect(normalizeArabic('علي')).toBe('علي');
  });

  it('normalizes taa marbuta (ة to ه)', () => {
    expect(normalizeArabic('بقالة')).toBe('بقاله');
    expect(normalizeArabic('شركة')).toBe('شركه');
  });

  it('strips Arabic tashkeel / diacritics', () => {
    expect(normalizeArabic('مُحَمَّد')).toBe('محمد');
    expect(normalizeArabic('سُكَّرٌ')).toBe('سكر');
  });

  it('trims leading/trailing whitespace and converts to lowercase', () => {
    expect(normalizeArabic('  Milk ألبان  ')).toBe('milk البان');
  });

  it('handles numbers and numeric strings cleanly', () => {
    expect(normalizeArabic(12345)).toBe('12345');
  });
});

describe('normalizeArabicNumerals utility', () => {
  it('handles null, undefined, and empty inputs', () => {
    expect(normalizeArabicNumerals(null)).toBe('');
    expect(normalizeArabicNumerals(undefined)).toBe('');
    expect(normalizeArabicNumerals('')).toBe('');
  });

  it('converts Arabic-Indic digits (٠-٩) to ASCII', () => {
    expect(normalizeArabicNumerals('٠١٢٣٤٥٦٧٨٩')).toBe('0123456789');
    expect(normalizeArabicNumerals('رمز١٢٣٤')).toBe('رمز1234');
  });

  it('converts Eastern Arabic digits (۰-۹) to ASCII', () => {
    expect(normalizeArabicNumerals('۰۱۲۳۴۵۶۷۸۹')).toBe('0123456789');
  });

  it('leaves standard ASCII digits unchanged', () => {
    expect(normalizeArabicNumerals('0123456789')).toBe('0123456789');
  });
});

describe('extractDigitFromKeyEvent utility', () => {
  it('extracts direct ASCII digits', () => {
    const e = { key: '7' } as KeyboardEvent;
    expect(extractDigitFromKeyEvent(e)).toBe('7');
  });

  it('extracts Arabic-Indic numeral keys', () => {
    const e = { key: '٥' } as KeyboardEvent;
    expect(extractDigitFromKeyEvent(e)).toBe('5');
  });

  it('extracts Eastern Arabic numeral keys', () => {
    const e = { key: '۳' } as KeyboardEvent;
    expect(extractDigitFromKeyEvent(e)).toBe('3');
  });

  it('falls back to e.code for Digit keys on non-standard layouts', () => {
    const e = { key: 'غ', code: 'Digit4' } as KeyboardEvent;
    expect(extractDigitFromKeyEvent(e)).toBe('4');
  });

  it('falls back to e.code for Numpad keys', () => {
    const e = { key: 'Clear', code: 'Numpad5' } as KeyboardEvent;
    expect(extractDigitFromKeyEvent(e)).toBe('5');
  });

  it('ignores events with modifier keys', () => {
    expect(extractDigitFromKeyEvent({ key: '1', ctrlKey: true } as KeyboardEvent)).toBeNull();
    expect(extractDigitFromKeyEvent({ key: '1', altKey: true } as KeyboardEvent)).toBeNull();
    expect(extractDigitFromKeyEvent({ key: '1', metaKey: true } as KeyboardEvent)).toBeNull();
  });

  it('returns null for non-digit keys', () => {
    expect(extractDigitFromKeyEvent({ key: 'a' } as KeyboardEvent)).toBeNull();
    expect(extractDigitFromKeyEvent({ key: 'Enter' } as KeyboardEvent)).toBeNull();
  });
});

describe('isSubmitKeyEvent and isDeleteKeyEvent utilities', () => {
  it('identifies Enter and NumpadEnter as submit keys', () => {
    expect(isSubmitKeyEvent({ key: 'Enter' } as KeyboardEvent)).toBe(true);
    expect(isSubmitKeyEvent({ key: 'Unidentified', code: 'NumpadEnter' } as KeyboardEvent)).toBe(
      true
    );
    expect(isSubmitKeyEvent({ key: 'Enter', ctrlKey: true } as KeyboardEvent)).toBe(false);
    expect(isSubmitKeyEvent({ key: 'Space' } as KeyboardEvent)).toBe(false);
  });

  it('identifies Backspace and Delete as delete keys', () => {
    expect(isDeleteKeyEvent({ key: 'Backspace' } as KeyboardEvent)).toBe(true);
    expect(isDeleteKeyEvent({ key: 'Delete' } as KeyboardEvent)).toBe(true);
    expect(isDeleteKeyEvent({ key: 'Backspace', ctrlKey: true } as KeyboardEvent)).toBe(false);
    expect(isDeleteKeyEvent({ key: 'Escape' } as KeyboardEvent)).toBe(false);
  });
});

describe('AZERTY barcode normalization helpers', () => {
  it('converts individual top-row AZERTY characters to digits without changing letters', () => {
    expect(normalizeAzertyBarcodeChar('&')).toBe('1');
    expect(normalizeAzertyBarcodeChar('é')).toBe('2');
    expect(normalizeAzertyBarcodeChar('à')).toBe('0');
    expect(normalizeAzertyBarcodeChar('a')).toBe('a');
  });

  it('normalizes full AZERTY barcode strings while preserving French words', () => {
    expect(normalizeAzertyBarcodeInput('&é"\'(-è_çà')).toBe('1234567890');
    expect(normalizeAzertyBarcodeInput('café')).toBe('café');
    expect(normalizeAzertyBarcodeInput("l'eau")).toBe("l'eau");
    expect(normalizeAzertyBarcodeInput('crème')).toBe('crème');
    expect(normalizeAzertyBarcodeInput('thé')).toBe('thé');
    expect(normalizeAzertyBarcodeInput('-&"', 3)).toBe('613');
  });
});
