import { describe, it, expect } from 'vitest';
import { subMoney } from '../../../../core/financial/money';

describe('Customer Payment Math Consistency', () => {
  it('paying an amount less than debt reduces debt exactly (no drift)', () => {
    // example of float issue: 100.05 - 0.05 is 100 in math, but JS floats could be weird (e.g. 0.3 - 0.2)
    // 0.3 - 0.2 = 0.09999999999999998
    const debt = 0.3;
    const payment = 0.2;
    const remainingDebt = Math.max(0, subMoney(debt, payment));
    expect(remainingDebt).toBe(0.1);
  });

  it('paying an amount more than debt keeps remainingDebt 0', () => {
    const debt = 50;
    const payment = 60;
    const remainingDebt = Math.max(0, subMoney(debt, payment));
    expect(remainingDebt).toBe(0);
  });
});
