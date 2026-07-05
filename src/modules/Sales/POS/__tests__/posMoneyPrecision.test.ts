import { describe, it, expect } from 'vitest';
import { lineTotal as calcLine, roundMoney, subMoney } from '../../../../core/financial/money';

describe('POS Money Precision', () => {
  it('credit sale per-line markup sum equals the checkout effectiveTotal exactly (no off-by-one dinar)', () => {
    const isCreditSale = true;
    const cartLogic = { creditMarkupPct: 0.05 }; // 5% markup

    // Simulate cart total computation (similar to checkoutMath logic)
    const cartItems = [
      { id: 1, name: 'Item 1', price: 101.99, qty: 3, buyPrice: 50 }, // subtotal: 305.97
      { id: 2, name: 'Item 2', price: 50, qty: 1, buyPrice: 40 }, // subtotal: 50
    ];

    // Total mathematically = 355.97
    // effectiveTotal = roundMoney(355.97 * 1.05) = 373.77
    const effectiveTotal = roundMoney(
      cartItems.reduce((acc, item) => acc + calcLine(item.price, item.qty), 0) *
        (1 + cartLogic.creditMarkupPct)
    );
    expect(effectiveTotal).toBe(373.77);

    let remainingTotal = effectiveTotal;

    const details = cartItems.map((item, index, arr) => {
      let lineTotal = 0;
      if (isCreditSale) {
        if (index === arr.length - 1) {
          lineTotal = remainingTotal;
        } else {
          lineTotal = roundMoney(calcLine(item.price, item.qty) * (1 + cartLogic.creditMarkupPct));
          remainingTotal = subMoney(remainingTotal, lineTotal);
        }
      } else {
        lineTotal = calcLine(item.price, Math.abs(item.qty));
      }
      return {
        id: item.id,
        name: item.name,
        qty: item.qty,
        price: isCreditSale ? roundMoney(lineTotal / Math.abs(item.qty)) : item.price,
        cost: item.buyPrice || 0,
        _lineTotal: lineTotal, // track for testing
      };
    });

    const sumOfLines = details.reduce((acc, d) => roundMoney(acc + d._lineTotal), 0);
    expect(sumOfLines).toBe(effectiveTotal);

    // Check specific line logic
    expect(details[0]?._lineTotal).toBe(321.27); // 305.97 * 1.05 = 321.2685 => 321.27
    expect(details[1]?._lineTotal).toBe(52.5); // remainingTotal: 373.77 - 321.27 = 52.50
    expect(details[1]?.price).toBe(52.5); // 52.5 / 1
  });

  it('non-credit cart with a drifting price (e.g. 101.99 x 3) whose stored line price stays clean', () => {
    const isCreditSale = false;
    const cartLogic = { creditMarkupPct: 0 };

    const cartItems = [{ id: 1, name: 'Item 1', price: 101.99, qty: 3, buyPrice: 50 }];

    let remainingTotal = 305.97;

    const details = cartItems.map((item, index, arr) => {
      let lineTotal = 0;
      if (isCreditSale) {
        if (index === arr.length - 1) {
          lineTotal = remainingTotal;
        } else {
          lineTotal = roundMoney(calcLine(item.price, item.qty) * (1 + cartLogic.creditMarkupPct));
          remainingTotal = subMoney(remainingTotal, lineTotal);
        }
      } else {
        lineTotal = calcLine(item.price, Math.abs(item.qty));
      }
      return {
        id: item.id,
        name: item.name,
        qty: item.qty,
        price: isCreditSale ? roundMoney(lineTotal / Math.abs(item.qty)) : item.price,
        cost: item.buyPrice || 0,
        _lineTotal: lineTotal,
      };
    });

    expect(details[0]?._lineTotal).toBe(305.97); // 101.99 * 3 precisely, no float drift
    expect(details[0]?.price).toBe(101.99); // stored line price remains exactly clean
  });
});
