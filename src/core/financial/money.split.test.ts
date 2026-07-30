import { describe, expect, it } from 'vitest';
import { splitCents, toCents } from './money';

const DINAR = 100;

describe('splitCents (D2-SPLIT-REMAINDER-01)', () => {
  it('gives the extra dinar to the earliest shares', () => {
    expect(splitCents(toCents(59), 3)).toEqual([2000, 2000, 1900]);
    expect(splitCents(toCents(100), 3)).toEqual([3400, 3300, 3300]);
    expect(splitCents(toCents(100), 7)).toEqual([1500, 1500, 1400, 1400, 1400, 1400, 1400]);
  });

  it('never loses or invents a single cent', () => {
    for (let dinars = 0; dinars <= 500; dinars += 1) {
      for (let parts = 1; parts <= 7; parts += 1) {
        const total = toCents(dinars);
        const shares = splitCents(total, parts);
        const sum = shares.reduce((a, b) => a + b, 0);
        expect(sum).toBe(total);
      }
    }
  });

  it('keeps every share a whole dinar and within one dinar of its peers', () => {
    for (let dinars = 0; dinars <= 500; dinars += 7) {
      for (let parts = 1; parts <= 7; parts += 1) {
        const shares = splitCents(toCents(dinars), parts);
        for (const share of shares) {
          expect(share % DINAR).toBe(0);
        }
        expect(Math.max(...shares) - Math.min(...shares)).toBeLessThanOrEqual(DINAR);
      }
    }
  });

  it('is deterministic across repeated calls', () => {
    const first = splitCents(toCents(59), 3);
    const second = splitCents(toCents(59), 3);
    expect(first).toEqual(second);
  });

  it('handles negative totals symmetrically', () => {
    expect(splitCents(toCents(-59), 3)).toEqual([-2000, -2000, -1900]);
    const shares = splitCents(toCents(-100), 3);
    expect(shares.reduce((a, b) => a + b, 0)).toBe(toCents(-100));
  });

  it('returns an empty allocation for a non-positive number of parts', () => {
    expect(splitCents(toCents(59), 0)).toEqual([]);
    expect(splitCents(toCents(59), -2)).toEqual([]);
  });

  it('preserves the sum even when the total is not a whole dinar', () => {
    const total = 5967;
    const shares = splitCents(total, 3);
    expect(shares.reduce((a, b) => a + b, 0)).toBe(total);
  });
});
