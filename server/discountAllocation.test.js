// server/discountAllocation.test.js  (NEW — M2 candidate test, vitest)

const { allocateDiscountCents } = require('./discountAllocation');

const sum = a => a.reduce((s, c) => s + c, 0);

describe('allocateDiscountCents (M2)', () => {
  it('splits proportionally and sums exactly', () => {
    const r = allocateDiscountCents([1000, 3000], 400);
    expect(sum(r)).toBe(400);
    expect(r[1]).toBeGreaterThan(r[0]);
  });

  it('distributes indivisible remainder within 1 cent', () => {
    const r = allocateDiscountCents([1000, 1000, 1000], 100);
    expect(sum(r)).toBe(100);
    expect(Math.max(...r) - Math.min(...r)).toBeLessThanOrEqual(1);
  });

  it('returns zeros for zero discount', () => {
    expect(allocateDiscountCents([500, 700], 0)).toEqual([0, 0]);
  });

  it('allows full discount equal to subtotal', () => {
    const r = allocateDiscountCents([1234, 8766], 10000);
    expect(sum(r)).toBe(10000);
  });

  it('rejects discount greater than subtotal', () => {
    expect(() => allocateDiscountCents([100], 200)).toThrow(/exceeds subtotal/);
  });

  it('rejects negative discount', () => {
    expect(() => allocateDiscountCents([100], -1)).toThrow(/non-negative/);
  });

  it('keeps sum exact and bounds valid across random inputs', () => {
    for (let t = 0; t < 1000; t++) {
      const k = 1 + Math.floor(Math.random() * 6);
      const L = Array.from({ length: k }, () => Math.floor(Math.random() * 20000));
      const sub = sum(L);
      const d = sub === 0 ? 0 : Math.floor(Math.random() * (sub + 1));
      const r = allocateDiscountCents(L, d);
      expect(sum(r)).toBe(d);
      r.forEach((v, i) => {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(L[i]);
      });
    }
  });
});
