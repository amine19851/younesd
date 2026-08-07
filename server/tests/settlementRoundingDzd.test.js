const {
  DINAR_CENTS,
  SETTLEMENT_STEP_CENTS,
  roundToStepCents,
  isWholeDinarCents,
  settleTotalCents,
  allocateAdjustmentCents,
  ceilToDinarCents,
  allocateWholeDinarLineTotals,
} = require('../settlementRounding');

describe('DZD settlement rounding', () => {
  it('exposes the Algerian constants', () => {
    expect(DINAR_CENTS).toBe(100);
    expect(SETTLEMENT_STEP_CENTS).toBe(500);
  });

  it('leaves whole-dinar totals completely untouched', () => {
    // 59 DA is an announced price and a legal tender amount: it must survive.
    for (const dinars of [0, 1, 2, 20, 45, 54, 59, 120, 235, 5000]) {
      const cents = dinars * 100;
      const out = settleTotalCents(cents);
      expect(out.settledTotalCents).toBe(cents);
      expect(out.roundingAdjustmentCents).toBe(0);
      expect(out.rounded).toBe(false);
    }
  });

  it('rounds a fractional total to the nearest 5 DA', () => {
    // 335.65 -> 335.00 (nearer 335 than 340)
    expect(settleTotalCents(33565).settledTotalCents).toBe(33500);
    // 66.66 -> 65.00
    expect(settleTotalCents(6666).settledTotalCents).toBe(6500);
    // 68.20 -> 70.00 (rounds up)
    expect(settleTotalCents(6820).settledTotalCents).toBe(7000);
    // 19.67 -> 20.00
    expect(settleTotalCents(1967).settledTotalCents).toBe(2000);
  });

  it('reports a signed adjustment never larger than half a step', () => {
    const down = settleTotalCents(6666);
    expect(down.roundingAdjustmentCents).toBe(-166);
    expect(down.rounded).toBe(true);

    const up = settleTotalCents(6820);
    expect(up.roundingAdjustmentCents).toBe(180);
    expect(up.rounded).toBe(true);

    for (const cents of [1, 99, 1967, 6666, 6820, 33565, 999999]) {
      const { roundingAdjustmentCents } = settleTotalCents(cents);
      expect(Math.abs(roundingAdjustmentCents)).toBeLessThanOrEqual(SETTLEMENT_STEP_CENTS / 2);
    }
  });

  it('rounds halves away from zero', () => {
    // 2.50 DA sits exactly between 0 and 5 -> away from zero.
    expect(roundToStepCents(250, 500)).toBe(500);
    expect(roundToStepCents(-250, 500)).toBe(-500);
    expect(roundToStepCents(249, 500)).toBe(0);
    expect(roundToStepCents(751, 500)).toBe(1000);
  });

  it('always returns a multiple of the step', () => {
    for (let cents = 0; cents <= 3000; cents += 7) {
      expect(roundToStepCents(cents, 500) % 500).toBe(0);
    }
  });

  it('recognises whole dinars', () => {
    expect(isWholeDinarCents(0)).toBe(true);
    expect(isWholeDinarCents(5900)).toBe(true);
    expect(isWholeDinarCents(-7500)).toBe(true);
    expect(isWholeDinarCents(1967)).toBe(false);
    expect(isWholeDinarCents(6666)).toBe(false);
  });

  it('allocates a signed adjustment that sums back exactly', () => {
    const lines = [3000, 2000, 1666];

    const down = allocateAdjustmentCents(lines, -166);
    expect(down.reduce((s, c) => s + c, 0)).toBe(-166);
    expect(down.every(c => c <= 0)).toBe(true);

    const up = allocateAdjustmentCents(lines, 180);
    expect(up.reduce((s, c) => s + c, 0)).toBe(180);
    expect(up.every(c => c >= 0)).toBe(true);
  });

  it('is sign symmetric', () => {
    const lines = [1234, 5678, 91011];
    const positive = allocateAdjustmentCents(lines, 233);
    const negative = allocateAdjustmentCents(lines, -233);
    expect(negative).toEqual(positive.map(c => -c));
  });

  it('is a no-op for a zero adjustment or an empty cart', () => {
    expect(allocateAdjustmentCents([1000, 2000], 0)).toEqual([0, 0]);
    expect(allocateAdjustmentCents([], -166)).toEqual([]);
  });

  it('never throws inside a sale when the cart subtotal is degenerate', () => {
    // Defensive branch: adjustment larger than the subtotal lands on line 0
    // instead of throwing and rolling back a real transaction.
    expect(allocateAdjustmentCents([0, 0], -166)).toEqual([-166, 0]);
    expect(allocateAdjustmentCents([10], 250)).toEqual([250]);
  });

  it('keeps settled totals payable with 5 DA coins', () => {
    for (const cents of [1967, 6666, 33565, 12345, 99]) {
      const { settledTotalCents } = settleTotalCents(cents);
      expect(settledTotalCents % SETTLEMENT_STEP_CENTS).toBe(0);
    }
  });
});

describe('ceilToDinarCents (whole-dinar refund rounding)', () => {
  it('rounds any centime amount up to the next whole dinar', () => {
    expect(ceilToDinarCents(1)).toBe(100);
    expect(ceilToDinarCents(1966)).toBe(2000);
    expect(ceilToDinarCents(1967)).toBe(2000);
  });

  it('leaves whole-dinar amounts untouched', () => {
    for (const dinars of [0, 1, 19, 20, 59]) {
      expect(ceilToDinarCents(dinars * 100)).toBe(dinars * 100);
    }
  });

  it('tolerates floating dust just above a whole dinar', () => {
    expect(ceilToDinarCents(1300.0000000001)).toBe(1300);
    expect(ceilToDinarCents(1300)).toBe(1300);
  });
});

describe('allocateWholeDinarLineTotals', () => {
  it('deterministically allocates whole dinars exactly', () => {
    // T1: Deterministic helper example
    const weights = [1966, 1000];
    const settledTotal = 3000;
    const expected = [2000, 1000];

    const out = allocateWholeDinarLineTotals(weights, settledTotal);
    expect(out).toEqual(expected);

    const sum = out.reduce((a, b) => a + b, 0);
    expect(sum).toBe(settledTotal);

    out.forEach(val => {
      expect(Number.isInteger(val)).toBe(true);
      expect(val % 100).toBe(0);
    });

    expect(allocateWholeDinarLineTotals([1, 3], 200)).toEqual([100, 100]);
  });

  it('maintains properties over 1000 generated cases (LCG)', () => {
    // T2: Deterministic property loop
    // Simple LCG: next = (prev * 1103515245 + 12345) % 2^31
    let seed = 123456789;
    function lcg() {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed;
    }
    function randInt(min, max) {
      return min + (lcg() % (max - min + 1));
    }

    // Explicit zero-weight coverage
    expect(allocateWholeDinarLineTotals([0, 0], 0)).toEqual([0, 0]);
    expect(() => allocateWholeDinarLineTotals([0, 0], 100)).toThrow();

    // Explicit empty coverage
    expect(() => allocateWholeDinarLineTotals([], 100)).toThrow();

    for (let i = 0; i < 1000; i++) {
      const len = randInt(1, 6);
      const weights = Array.from({ length: len }, () => randInt(0, 10000));
      const weightsSum = weights.reduce((a, b) => a + b, 0);

      if (weightsSum === 0) continue;

      const { settledTotalCents } = settleTotalCents(weightsSum);

      const out = allocateWholeDinarLineTotals(weights, settledTotalCents);
      expect(out.length).toBe(len);

      const outSum = out.reduce((a, b) => a + b, 0);
      expect(outSum).toBe(settledTotalCents);

      out.forEach(val => {
        expect(Number.isInteger(val)).toBe(true);
        expect(val).toBeGreaterThanOrEqual(0);
        expect(val % 100).toBe(0);
      });
    }
  });
});
