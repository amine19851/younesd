import { describe, it, expect } from 'vitest';
import { normalizeArabic } from '../normalizeArabic';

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
