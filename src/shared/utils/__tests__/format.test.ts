import { describe, it, expect } from 'vitest';
import { formatDZD, formatDZDPlain, money, num } from '../format';

describe('formatDZD', () => {
  it('should format simple positive numbers correctly', () => {
    // 1000 -> "1 000,00 دج" (non-breaking spaces may be used by Intl)
    const result = formatDZD(1000);
    expect(result.replace(/\s/g, '')).toBe('1000,00دج');
  });

  it('should format 0 correctly', () => {
    const result = formatDZD(0);
    expect(result.replace(/\s/g, '')).toBe('0,00دج');
  });

  it('should format negative numbers correctly', () => {
    const result = formatDZD(-500);
    expect(result.replace(/\s/g, '')).toBe('-500,00دج');
  });

  it('should format large numbers correctly', () => {
    const result = formatDZD(1234567.89);
    expect(result.replace(/\s/g, '')).toBe('1234567,89دج');
  });
  it('formats formatDZDPlain correctly', () => {
    expect(formatDZDPlain(1000).replace(/\s/g, '')).toBe('1000,00');
  });

  it('formats money and num correctly', () => {
    expect(money(1000)).toContain('10');
    expect(num(1000)).toContain('1');
  });

  it('formats edge cases correctly', () => {
    expect(formatDZD(undefined)).toContain('0.00');
    expect(formatDZD(null)).toContain('0.00');
    expect(formatDZD('abc')).toContain('0.00');
    expect(formatDZD('1000').replace(/\s/g, '')).toContain('1000,00');
  });
});
