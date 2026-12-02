import { describe, it, expect } from 'vitest';
import {
  toCents,
  fromCents,
  addCents,
  subCents,
  mulCents,
  formatMoney,
  roundMoney,
  lineTotal,
  addMoney,
  subMoney,
  sumMoney,
  moneyGt,
  moneyGte,
  moneyEq,
  pctOf,
  isWholeDinars,
  splitCents,
} from '../money';

describe('money.ts - Integer Cent Math', () => {
  it('isWholeDinars works', () => {
    expect(isWholeDinars(1000)).toBe(true);
    expect(isWholeDinars(100)).toBe(true);
    expect(isWholeDinars(150)).toBe(false);
    expect(isWholeDinars(100.5)).toBe(false);
  });

  it('splitCents works', () => {
    // 1000 cents split into 3 parts
    const res = splitCents(1000, 3, 100);
    expect(res).toEqual([400, 300, 300]);
    // zero parts
    expect(splitCents(1000, 0, 100)).toEqual([]);
    // negative
    expect(splitCents(-1000, 3, 100)).toEqual([-400, -300, -300]);
  });
  it('prevents float precision loss across add and multiply chains', () => {
    // 0.1 + 0.2 normally equals 0.30000000000000004
    const a = toCents(0.1);
    const b = toCents(0.2);
    const sumCents = addCents(a, b);
    expect(sumCents).toBe(30); // 0.1 + 0.2 = 0.30 -> 30 cents
    expect(fromCents(sumCents)).toBe(0.3); // 30 cents -> 0.3 float

    // 19.99 * 3 normally equals 59.96999999999999
    const price = toCents(19.99);
    const totalCents = mulCents(price, 3);
    expect(totalCents).toBe(5997); // 19.99 * 3 = 59.97 -> 5997 cents
    expect(fromCents(totalCents)).toBe(59.97); // 5997 cents -> 59.97 float
  });

  it('handles negative returns safely with round-half-away-from-zero policy', () => {
    // Negative quantities
    const price = toCents(10.5);
    const returnTotal = mulCents(price, -2);
    expect(returnTotal).toBe(-2100); // 10.50 * -2 = -21.00 -> -2100 cents

    const change = subCents(toCents(10.0), toCents(15.0));
    expect(change).toBe(-500); // 10.00 - 15.00 = -5.00 -> -500 cents

    // Negative rounding parity
    expect(mulCents(-150, 3)).toBe(-450); // -1.50 * 3 = -4.50 -> -450 cents
    expect(toCents(-2.675)).toBe(-268); // -2.675 * 100 = -267.5 -> round half away from zero = -268
    // Negative refund line totals match positive equivalents in magnitude
    expect(mulCents(toCents(-10.99), 1.5)).toBe(-1649); // -1099 * 1.5 = -1648.5 -> -1649 cents
    expect(mulCents(toCents(10.99), 1.5)).toBe(1649); // 1099 * 1.5 = 1648.5 -> 1649 cents
  });

  it('rounds half-up properly across known precision boundaries', () => {
    // Specific epsilon boundaries where Math.round(val * 100) fails without EPSILON compensation
    expect(toCents(2.675)).toBe(268); // 2.675 * 100 = 267.5 -> with epsilon safely rounds to 268
    expect(toCents(1.005)).toBe(101); // 1.005 * 100 = 100.5 -> with epsilon rounds to 101
    expect(toCents(0.615)).toBe(62); // 0.615 * 100 = 61.5 -> with epsilon rounds to 62
    expect(toCents(19.99)).toBe(1999); // 19.99 * 100 = 1999

    // Fractional quantities
    expect(mulCents(toCents(10.99), 1.5)).toBe(1649); // 1099 * 1.5 = 1648.5 -> 1649 cents
  });

  it('parses strings accurately to cents', () => {
    expect(toCents('2.67')).toBe(267); // "2.67" -> 267 cents
    expect(toCents('19.99')).toBe(1999); // "19.99" -> 1999 cents
    expect(toCents('19,99')).toBe(1999); // "19,99" -> 1999 cents (virgule décimale)
    expect(toCents('-2.67')).toBe(-267); // "-2.67" -> -267 cents
    expect(toCents('0.5')).toBe(50); // "0.5" -> 50 cents
    expect(toCents('100')).toBe(10000); // "100" -> 10000 cents
    expect(toCents('100.059')).toBe(10006); // rounds >2 decimals like numeric path
    expect(toCents('2.675')).toBe(268);
    expect(toCents('-2.675')).toBe(-268);
    expect(toCents('99.995')).toBe(10000);
    expect(toCents('.5')).toBe(50);
    expect(() => toCents('100abc')).toThrow('toCents: bad string');
    expect(() => toCents('')).toThrow('toCents: bad string');
    expect(() => toCents('1.2.3')).toThrow('toCents: bad string');
  });

  it('formats correctly for ar and fr', () => {
    const cents = 123450; // 1234.50
    const arFormat = formatMoney(cents, 'ar');
    const frFormat = formatMoney(cents, 'fr');

    // Different environments might use different spaces (narrow no-break space vs normal space),
    // so we simply check that the correct numbers and symbols exist.
    expect(arFormat).toContain('1');
    expect(arFormat).toContain('234');
    expect(arFormat).toContain('د.ج');

    expect(frFormat).toContain('DZD');
  });
  it('tests backwards compatibility wrappers', () => {
    expect(roundMoney(10.555)).toBe(10.56);
    expect(lineTotal(10, 2)).toBe(20);
    expect(addMoney(10, 20.5)).toBe(30.5);
    expect(subMoney(20, 5.5)).toBe(14.5);
    expect(sumMoney([10, 20, 30])).toBe(60);
    expect(moneyGt(20, 10)).toBe(true);
    expect(moneyGte(20, 20)).toBe(true);
    expect(moneyEq(10, 10)).toBe(true);
    expect(pctOf(100, 15)).toBe(15);
  });
});
