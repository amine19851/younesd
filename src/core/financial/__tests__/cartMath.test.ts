import { describe, it, expect } from 'vitest';
import { calculateCartTotals } from '../cartMath';
import type { CartItemMath } from '../cartMath';

describe('cartMath', () => {
  it('calculates totals correctly with no discount', () => {
    const cart: CartItemMath[] = [
      { price: 100, buyPrice: 50, qty: 2 },
      { price: 200, buyPrice: 150, qty: 1 },
    ];

    const result = calculateCartTotals(cart, 0, false, 0, 'cash');

    // Subtotal: 100*2 + 200*1 = 400
    expect(result.subtotal).toBe(400);
    expect(result.total).toBe(400);
    expect(result.totalBuyPrice).toBe(250); // 50*2 + 150*1 = 250
    expect(result.changeDue).toBe(0);
  });

  it('calculates totals correctly with valid discount', () => {
    const cart: CartItemMath[] = [{ price: 100, buyPrice: 50, qty: 2 }];

    // Subtotal: 200, Buy Price: 100, Discount: 50
    const result = calculateCartTotals(cart, 50, false, 0, 'cash');

    expect(result.subtotal).toBe(200);
    expect(result.total).toBe(150);
    expect(result.appliedDiscount).toBe(50);
  });

  it('prevents selling below buy price (discount is capped)', () => {
    const cart: CartItemMath[] = [{ price: 100, buyPrice: 80, qty: 1 }];

    // Subtotal: 100, Buy Price: 80, Requested Discount: 50
    // Selling at 100 - 50 = 50 (which is < 80)
    // Discount should be capped at 20, Total should be 80.
    const result = calculateCartTotals(cart, 50, false, 0, 'cash');

    expect(result.subtotal).toBe(100);
    expect(result.totalBuyPrice).toBe(80);
    expect(result.appliedDiscount).toBe(20);
    expect(result.total).toBe(80);
  });

  it('does not allow global discount if items are already below buy price', () => {
    const cart: CartItemMath[] = [{ price: 70, buyPrice: 80, qty: 1 }];

    // Subtotal: 70, Buy Price: 80, Requested Discount: 20
    const result = calculateCartTotals(cart, 20, false, 0, 'cash');

    expect(result.subtotal).toBe(70);
    expect(result.totalBuyPrice).toBe(80);
    expect(result.appliedDiscount).toBe(0); // Capped to 0
    expect(result.total).toBe(70);
  });

  it('handles return mode (negative totals)', () => {
    const cart: CartItemMath[] = [{ price: 100, buyPrice: 50, qty: -1 }];

    const result = calculateCartTotals(cart, 10, true, 0, 'cash');

    expect(result.subtotal).toBe(-100);
    expect(result.appliedDiscount).toBe(0); // Discount is capped at 0 because subtotal < totalBuyPrice
    expect(result.total).toBe(-100);
  });

  it('calculates change due correctly for cash payments', () => {
    const cart: CartItemMath[] = [{ price: 100, buyPrice: 50, qty: 1 }];

    // Total is 100, cash received is 150
    const result = calculateCartTotals(cart, 0, false, 150, 'cash');

    expect(result.total).toBe(100);
    expect(result.changeDue).toBe(50);
  });

  it('change due is 0 if payment method is not cash', () => {
    const cart: CartItemMath[] = [{ price: 100, buyPrice: 50, qty: 1 }];

    // Total is 100, cash received is 150 but paid by card
    const result = calculateCartTotals(cart, 0, false, 150, 'card');

    expect(result.changeDue).toBe(0);
  });

  it('305.96999 case: 101.99 × 3 = 305.97 exactly', () => {
    const r = calculateCartTotals([{ price: 101.99, buyPrice: 50, qty: 3 }], 0, false, 0, 'cash');
    expect(r.subtotal).toBe(305.97);
    expect(r.total).toBe(305.97);
  });

  it('Fractional qty: price 305.97, qty 1.5 => stable 2-decimal result', () => {
    const r = calculateCartTotals([{ price: 305.97, buyPrice: 50, qty: 1.5 }], 0, false, 0, 'cash');
    expect(r.subtotal).toBe(458.96);
    expect(r.total).toBe(458.96);
  });

  it('line with undefined price -> finite totals, no throw, line treated as 0 + warning', () => {
    // @ts-expect-error Testing invalid input gracefully
    const cart: CartItemMath[] = [{ price: undefined, buyPrice: 50, qty: 2 }];
    const r = calculateCartTotals(cart, 0, false, 0, 'cash');
    expect(r.subtotal).toBe(0);
    expect(r.total).toBe(0);
    expect(r.totalBuyPrice).toBe(100); // Because buyPrice was finite
  });

  it('quantity NaN -> same, line treated as 0 totals', () => {
    const cart: CartItemMath[] = [{ price: 100, buyPrice: 50, qty: NaN }];
    const r = calculateCartTotals(cart, 0, false, 0, 'cash');
    expect(r.subtotal).toBe(0);
    expect(r.total).toBe(0);
    expect(r.totalBuyPrice).toBe(0);
  });

  it('Empty cart -> totals all 0', () => {
    const r = calculateCartTotals([], 0, false, 0, 'cash');
    expect(r.subtotal).toBe(0);
    expect(r.total).toBe(0);
    expect(r.totalBuyPrice).toBe(0);
  });

  // ── Regression: non-finite price/qty must NEVER reach toCents ────────────
  it('REGRESSION: cart items with undefined/NaN price or qty compute without throwing', () => {
    const badCart = [
      // price is undefined (simulates stale localStorage entry)
      { price: undefined as unknown as number, buyPrice: 50, qty: 2 },
      // qty is NaN (simulates a corrupted entry)
      { price: 100, buyPrice: 50, qty: NaN as unknown as number },
      // both undefined
      {
        price: undefined as unknown as number,
        buyPrice: undefined as unknown as number,
        qty: undefined as unknown as number,
      },
    ];

    // Must not throw — CartLineSchema coerces bad values to 0
    expect(() => calculateCartTotals(badCart as CartItemMath[], 0, false, 0, 'cash')).not.toThrow();

    const result = calculateCartTotals(badCart as CartItemMath[], 0, false, 0, 'cash');
    // All bad lines treated as 0 → total is 0
    expect(result.total).toBe(0);
    expect(result.subtotal).toBe(0);
  });
});
