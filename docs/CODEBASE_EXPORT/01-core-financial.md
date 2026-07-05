

===== FILE: src/core/financial/__tests__/cartMath.test.ts (147 lines) =====
```typescript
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

```


===== FILE: src/core/financial/__tests__/customerMath.test.ts (88 lines) =====
```typescript
import { describe, it, expect } from 'vitest';
import { calculateCustomerBalancesAfterSale } from '../customerMath';

describe('customerMath', () => {
  it('increases debt and loyalty points for a regular credit sale', () => {
    const customer = {
      debt: 100,
      creditBalance: 0,
      loyaltyPoints: 10,
      lifetimeValue: 500,
      id: 1,
      name: 'Test',
      creditLimit: 0,
      balance: 0,
      category: 'retail',
      phone: '',
    } as unknown;

    const result = calculateCustomerBalancesAfterSale(
      customer,
      250, // finalAmount
      false, // isReturnMode
      250, // newDebtFromSale (fully on credit)
      0, // usedCreditBalance
      0 // surplusToCredit
    );

    expect(result.debt).toBe(350); // 100 + 250
    expect(result.loyaltyPoints).toBe(12); // 10 + Math.floor(250/100) = 12
    expect(result.lifetimeValue).toBe(750); // 500 + 250
  });

  it('decreases debt during a return', () => {
    const customer = {
      debt: 100,
      creditBalance: 0,
      loyaltyPoints: 10,
      lifetimeValue: 500,
      id: 1,
      name: 'Test',
      creditLimit: 0,
      balance: 0,
      category: 'retail',
      phone: '',
    } as unknown;

    const result = calculateCustomerBalancesAfterSale(
      customer,
      -50, // finalAmount (returned)
      true, // isReturnMode
      0, // newDebtFromSale
      0, // usedCreditBalance
      50 // surplusToCredit
    );

    expect(result.debt).toBe(50); // 100 - 50 = 50
    // lifetime and loyalty still go up slightly due to absolute value logic in current POS
    expect(result.loyaltyPoints).toBe(10); // 10 + 0 = 10
    expect(result.lifetimeValue).toBe(550); // 500 + 50
  });

  it('updates credit balance when paying in advance (surplus)', () => {
    const customer = {
      debt: 0,
      creditBalance: 50,
      loyaltyPoints: 10,
      lifetimeValue: 500,
      id: 1,
      name: 'Test',
      creditLimit: 0,
      balance: 0,
      category: 'retail',
      phone: '',
    } as unknown;

    const result = calculateCustomerBalancesAfterSale(
      customer,
      100,
      false,
      0,
      50, // used 50 of credit balance
      20 // added 20 surplus
    );

    expect(result.creditBalance).toBe(20); // 50 - 50 + 20
  });
});

```


===== FILE: src/core/financial/__tests__/inventoryMath.test.ts (38 lines) =====
```typescript
import { describe, it, expect } from 'vitest';
import { updateInventoryAfterSale } from '../inventoryMath';

describe('inventoryMath', () => {
  it('deducts stock for a regular sale', () => {
    const products = [
      { id: '1', shopStock: 10 },
      { id: '2', shopStock: 5 },
    ] as unknown;
    const cart = [{ id: '1', qty: 2 }] as unknown;

    const result = updateInventoryAfterSale(products, cart, false);

    expect(result[0].shopStock).toBe(8); // 10 - 2
    expect(result[1].shopStock).toBe(5); // unchanged
  });

  it('adds stock back for a return', () => {
    const products = [{ id: '1', shopStock: 10 }] as unknown;
    const cart = [{ id: '1', qty: 3 }] as unknown;

    const result = updateInventoryAfterSale(products, cart, true);

    expect(result[0].shopStock).toBe(13); // 10 + 3
  });

  it('handles missing shopStock by treating it as 0', () => {
    const products = [
      { id: '1' }, // no shopStock defined
    ] as unknown;
    const cart: unknown = [{ id: '1', qty: 2 }];

    const result = updateInventoryAfterSale(products, cart, false);

    expect(result[0].shopStock).toBe(-2);
  });
});

```


===== FILE: src/core/financial/__tests__/money.test.ts (71 lines) =====
```typescript
import { describe, it, expect } from 'vitest';
import { toCents, fromCents, addCents, subCents, mulCents, formatMoney } from '../money';

describe('money.ts - Integer Cent Math', () => {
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
});

```


===== FILE: src/core/financial/cartMath.ts (84 lines) =====
```typescript
import { toCents, fromCents, addCents, subCents, mulCents } from './money';
import { CartLineSchema } from '../../schemas/zodSchemas';
import { logDiagnostic } from '../../utils/diagnostics';

export interface CartItemMath {
  price: number;
  qty: number;
  buyPrice: number;
}

export interface CartCalculationResult {
  subtotal: number;
  total: number;
  itemCount: number;
  changeDue: number;
  appliedDiscount: number;
  totalBuyPrice: number;
}

/**
 * Calculates the totals for a shopping cart while enforcing financial rules:
 * 1. Discount cannot result in selling below the total buy price.
 * 2. If return mode is on, total is negative.
 * 3. Calculates change due for cash payments.
 */
export function calculateCartTotals(
  cart: CartItemMath[],
  globalDiscount: number,
  isReturnMode: boolean,
  cashReceived: number,
  paymentMethod: 'cash' | 'card' | 'credit'
): CartCalculationResult {
  const lineSubsCents: number[] = [];
  const lineBuysCents: number[] = [];
  const count = cart.length;

  for (const rawItem of cart) {
    const parsed = CartLineSchema.safeParse(rawItem);
    if (!parsed.success) {
      logDiagnostic('cart', 'Invalid item ignored/coerced in cart totals', parsed.error);
    }
    const item = parsed.success ? parsed.data : { ...rawItem, price: 0, buyPrice: 0, qty: 0 };
    lineSubsCents.push(mulCents(toCents(item.price || 0), item.qty || 0));
    lineBuysCents.push(mulCents(toCents(item.buyPrice || 0), item.qty || 0));
  }

  const currentSubtotalCents = addCents(...lineSubsCents);
  const totalBuyPriceCents = addCents(...lineBuysCents);

  let safeDiscountCents = toCents(globalDiscount);
  let currentTotalCents = subCents(currentSubtotalCents, safeDiscountCents);

  // Rule 1: Prevent selling below buy price via discount
  if (currentTotalCents < totalBuyPriceCents && currentSubtotalCents >= totalBuyPriceCents) {
    // If the original subtotal is above buy price, limit the discount so total == buyPrice
    safeDiscountCents = subCents(currentSubtotalCents, totalBuyPriceCents);
    currentTotalCents = subCents(currentSubtotalCents, safeDiscountCents);
  } else if (currentSubtotalCents < totalBuyPriceCents) {
    // If we are already selling below buy price (e.g. forced item price override),
    // we don't allow ANY extra global discount.
    safeDiscountCents = 0;
    currentTotalCents = currentSubtotalCents;
  }

  // Rule 2: Returns (now handled natively via negative qty)
  const finalTotalCents = currentTotalCents;

  // Rule 3: Change Due
  const cashReceivedCents = toCents(cashReceived);
  const changeCents =
    paymentMethod === 'cash' && cashReceivedCents > finalTotalCents
      ? subCents(cashReceivedCents, finalTotalCents)
      : 0;

  return {
    subtotal: fromCents(currentSubtotalCents),
    total: fromCents(finalTotalCents),
    itemCount: count,
    changeDue: fromCents(changeCents),
    appliedDiscount: fromCents(safeDiscountCents),
    totalBuyPrice: fromCents(totalBuyPriceCents),
  };
}

```


===== FILE: src/core/financial/checkoutMath.test.ts (102 lines) =====
```typescript
import { describe, it, expect } from 'vitest';
import { calculateCheckout } from './checkoutMath';

describe('checkoutMath', () => {
  it('Cash 270 / Received 300 without customer -> Change 30, finalNet 0', () => {
    const result = calculateCheckout({
      cartTotal: 270,
      amountPaid: 300,
      hasCustomer: false,
      paymentMethod: 'cash',
      creditMarkupPct: 5,
    });

    expect(result.changeDue).toBe(30);
    expect(result.finalNet).toBe(0);
    expect(result.finalDebt).toBe(0);
  });

  it('Credit 200 on Debt 500, markup 5% -> final Debt 710', () => {
    const result = calculateCheckout({
      cartTotal: 200,
      amountPaid: 0,
      hasCustomer: true,
      paymentMethod: 'credit',
      creditMarkupPct: 5,
      customerDebt: 500,
      customerCreditBalance: 0,
    });

    expect(result.markupAmount).toBe(10); // 5% of 200
    expect(result.effectiveTotal).toBe(210);
    expect(result.newDebtFromSale).toBe(210);
    expect(result.finalDebt).toBe(710);
  });

  it('Credit with pre-existing credit balance used first', () => {
    const result = calculateCheckout({
      cartTotal: 200,
      amountPaid: 0,
      hasCustomer: true,
      paymentMethod: 'credit',
      creditMarkupPct: 0,
      customerDebt: 0,
      customerCreditBalance: 150,
    });

    expect(result.effectiveTotal).toBe(200);
    expect(result.usedCreditBalance).toBe(150); // used all credit
    expect(result.newDebtFromSale).toBe(50); // remaining is new debt
    expect(result.finalCredit).toBe(0);
    expect(result.finalDebt).toBe(50);
  });

  it('Debt payment only (without cart)', () => {
    const result = calculateCheckout({
      cartTotal: 0,
      amountPaid: 200,
      hasCustomer: true,
      paymentMethod: 'cash',
      creditMarkupPct: 5,
      customerDebt: 500,
      customerCreditBalance: 0,
    });

    expect(result.surplusToCredit).toBe(200);
    expect(result.changeDue).toBe(0);
    expect(result.finalDebt).toBe(300); // 500 - 200
    expect(result.finalCredit).toBe(0);
  });

  it('Exact cash payment: amountPaid === effectiveTotal (float-ish) => no phantom debt', () => {
    const result = calculateCheckout({
      cartTotal: 10.99,
      amountPaid: 10.99,
      hasCustomer: true,
      paymentMethod: 'cash',
      creditMarkupPct: 0,
      customerDebt: 0,
      customerCreditBalance: 0,
    });

    expect(result.effectiveTotal).toBe(10.99);
    expect(result.changeDue).toBe(0);
    expect(result.newDebtFromSale).toBe(0);
    expect(result.finalDebt).toBe(0); // Before refactor, this could result in phantom debt due to 10.99 >= 10.99 precision
  });

  it('exact cash payment creates no phantom debt (float-safe)', () => {
    const r = calculateCheckout({
      cartTotal: 0.1 + 0.2, // = 0.30000000000000004
      amountPaid: 0.3,
      hasCustomer: true,
      paymentMethod: 'cash',
      creditMarkupPct: 0,
      customerDebt: 0,
      customerCreditBalance: 0,
    });
    expect(r.finalDebt).toBe(0);
    expect(r.changeDue).toBe(0);
  });
});

```


===== FILE: src/core/financial/checkoutMath.ts (138 lines) =====
```typescript
import { roundMoney, subMoney, addMoney, moneyGt, moneyGte, pctOf } from './money';

export interface CheckoutInput {
  cartTotal: number;
  amountPaid: number;
  hasCustomer: boolean;
  paymentMethod: 'cash' | 'credit';
  creditMarkupPct: number;
  customerDebt?: number;
  customerCreditBalance?: number;
  isReturn?: boolean;
}

export interface CheckoutResult {
  effectiveTotal: number;
  markupAmount: number;
  usedCreditBalance: number;
  newDebtFromSale: number;
  surplusToCredit: number;
  changeDue: number;
  finalDebt: number;
  finalCredit: number;
  finalNet: number;
}

export function calculateCheckout(input: CheckoutInput): CheckoutResult {
  const cartTotal = roundMoney(input.cartTotal);
  const amountPaid = roundMoney(input.amountPaid);
  const hasCustomer = input.hasCustomer;
  const paymentMethod = input.paymentMethod;
  const creditMarkupPct = input.creditMarkupPct;

  const customerDebt = roundMoney(input.customerDebt || 0);
  const customerCreditBalance = roundMoney(input.customerCreditBalance || 0);

  let effectiveTotal = cartTotal;
  let markupAmount = 0;
  let usedCreditBalance = 0;
  let newDebtFromSale = 0;
  let surplusToCredit = 0;
  let changeDue = 0;

  let finalDebt = customerDebt;

  let finalCredit = customerCreditBalance;

  // 1. Calculate effective total and markup
  if (
    hasCustomer &&
    paymentMethod === 'credit' &&
    creditMarkupPct > 0 &&
    moneyGt(cartTotal, 0) &&
    !input.isReturn
  ) {
    markupAmount = pctOf(cartTotal, creditMarkupPct);
    effectiveTotal = addMoney(cartTotal, markupAmount);
  }

  effectiveTotal = roundMoney(effectiveTotal);

  // 2. No customer case
  if (!hasCustomer) {
    if (moneyGt(amountPaid, effectiveTotal)) {
      changeDue = subMoney(amountPaid, effectiveTotal);
    }
    return {
      effectiveTotal,
      markupAmount,
      usedCreditBalance: 0,
      newDebtFromSale: 0,
      surplusToCredit: 0,
      changeDue,
      finalDebt: 0,
      finalCredit: 0,
      finalNet: 0,
    };
  }

  // 3. With Customer
  if (cartTotal === 0) {
    surplusToCredit = amountPaid;
  } else if (paymentMethod === 'cash') {
    if (moneyGte(amountPaid, effectiveTotal)) {
      changeDue = subMoney(amountPaid, effectiveTotal);
    } else {
      newDebtFromSale = subMoney(effectiveTotal, amountPaid);
    }
  } else if (paymentMethod === 'credit') {
    if (moneyGte(amountPaid, effectiveTotal)) {
      // Overpaid on a credit sale? Goes to surplus/credit balance
      surplusToCredit = subMoney(amountPaid, effectiveTotal);
    } else {
      let remainingToPay = subMoney(effectiveTotal, amountPaid);

      if (moneyGt(customerCreditBalance, 0)) {
        if (moneyGte(customerCreditBalance, remainingToPay)) {
          usedCreditBalance = remainingToPay;
          remainingToPay = 0;
        } else {
          usedCreditBalance = customerCreditBalance;
          remainingToPay = subMoney(remainingToPay, usedCreditBalance);
        }
      }

      newDebtFromSale = remainingToPay;
    }
  }

  // Calculate provisional final balances
  finalCredit = addMoney(subMoney(customerCreditBalance, usedCreditBalance), surplusToCredit);
  finalDebt = addMoney(customerDebt, newDebtFromSale);

  // Offset debt and credit
  if (moneyGt(finalCredit, 0) && moneyGt(finalDebt, 0)) {
    if (moneyGte(finalCredit, finalDebt)) {
      finalCredit = subMoney(finalCredit, finalDebt);
      finalDebt = 0;
    } else {
      finalDebt = subMoney(finalDebt, finalCredit);
      finalCredit = 0;
    }
  }

  const finalNet = subMoney(finalCredit, finalDebt);

  return {
    effectiveTotal,
    markupAmount,
    usedCreditBalance,
    newDebtFromSale,
    surplusToCredit,
    changeDue,
    finalDebt,
    finalCredit,
    finalNet,
  };
}

```


===== FILE: src/core/financial/customerMath.ts (37 lines) =====
```typescript
import type { Customer } from '../../shared/types';
import { addMoney, subMoney, roundMoney, moneyGt } from './money';

/**
 * Calculates new customer balances after a transaction
 */
export function calculateCustomerBalancesAfterSale(
  customer: Customer,
  finalAmount: number,
  isReturnMode: boolean, // Kept for backwards compatibility but not strictly needed
  newDebtFromSale: number,
  usedCreditBalance: number,
  surplusToCredit: number
): Customer {
  const cDebt = roundMoney(customer.debt || 0);
  const cCredit = roundMoney(customer.creditBalance || 0);

  const debtReduction = roundMoney(surplusToCredit);

  const baseDebt = moneyGt(cDebt, debtReduction) ? subMoney(cDebt, debtReduction) : 0;
  const txDebt = addMoney(baseDebt, newDebtFromSale);

  const extraCredit = moneyGt(debtReduction, cDebt) ? subMoney(debtReduction, cDebt) : 0;
  const newCreditBalance = addMoney(subMoney(cCredit, usedCreditBalance), extraCredit);

  return {
    ...customer,
    debt: txDebt,
    creditBalance: newCreditBalance,
    loyaltyPoints: Math.max(
      0,
      (customer.loyaltyPoints || 0) + Math.floor(Math.abs(finalAmount) / 100)
    ),
    lifetimeValue: addMoney(customer.lifetimeValue || 0, Math.abs(finalAmount)),
  };
}

```


===== FILE: src/core/financial/inventoryMath.ts (20 lines) =====
```typescript
import type { Product, CartItem } from '../../shared/types';

/**
 * Updates inventory based on a transaction.
 */
export function updateInventoryAfterSale(
  currentProducts: Product[],
  cartItems: CartItem[],
  isReturnMode: boolean
): Product[] {
  return currentProducts.map(p => {
    const cartItem = cartItems.find(item => item.id === p.id);
    if (cartItem) {
      const qtyDiff = isReturnMode ? cartItem.qty : -cartItem.qty;
      return { ...p, shopStock: (p.shopStock || 0) + qtyDiff };
    }
    return p;
  });
}

```


===== FILE: src/core/financial/ledgerBuilder.test.ts (98 lines) =====
```typescript
import { describe, it, expect } from 'vitest';
import { buildLedgerEntries } from './ledgerBuilder';

describe('ledgerBuilder', () => {
  const baseInput = {
    now: 123456,
    newDocId: 'DOC-123',
    isDebtSettlement: false,
    isNetReturn: false,
    advancePayment: 0,
    paymentMethod: 'cash' as const,
    addChangeToCredit: false,
    effectiveTotal: 0,
    newDebtFromSale: 0,
    usedCreditBalance: 0,
    surplusToCredit: 0,
  };

  it('كاش بلا زبون/استلام 0 (treated as exact payment beforehand)', () => {
    // advancePayment becomes effectiveTotal before calling
    const entries = buildLedgerEntries({
      ...baseInput,
      effectiveTotal: 100,
      advancePayment: 100,
    });
    const debit = entries.reduce((s, e) => s + e.debit, 0);
    const credit = entries.reduce((s, e) => s + e.credit, 0);
    expect(debit).toBe(credit);
    expect(debit).toBe(100);
  });

  it('كاش جزئي', () => {
    const entries = buildLedgerEntries({
      ...baseInput,
      effectiveTotal: 200,
      advancePayment: 50,
      newDebtFromSale: 150,
    });
    const debit = entries.reduce((s, e) => s + e.debit, 0);
    const credit = entries.reduce((s, e) => s + e.credit, 0);
    expect(debit).toBe(credit);
    expect(debit).toBe(200);
  });

  it('آجل جزئي', () => {
    const entries = buildLedgerEntries({
      ...baseInput,
      paymentMethod: 'credit',
      effectiveTotal: 300,
      advancePayment: 100,
      newDebtFromSale: 200,
    });
    const debit = entries.reduce((s, e) => s + e.debit, 0);
    const credit = entries.reduce((s, e) => s + e.credit, 0);
    expect(debit).toBe(credit);
    expect(debit).toBe(300);
  });

  it('آجل باستخدام رصيد دائن', () => {
    const entries = buildLedgerEntries({
      ...baseInput,
      paymentMethod: 'credit',
      effectiveTotal: 250,
      advancePayment: 0,
      usedCreditBalance: 100,
      newDebtFromSale: 150,
    });
    const debit = entries.reduce((s, e) => s + e.debit, 0);
    const credit = entries.reduce((s, e) => s + e.credit, 0);
    expect(debit).toBe(credit);
    expect(debit).toBe(250);
  });

  it('تسديد دين', () => {
    const entries = buildLedgerEntries({
      ...baseInput,
      isDebtSettlement: true,
      advancePayment: 500,
    });
    const debit = entries.reduce((s, e) => s + e.debit, 0);
    const credit = entries.reduce((s, e) => s + e.credit, 0);
    expect(debit).toBe(credit);
    expect(debit).toBe(500);
  });

  it('إرجاع', () => {
    const entries = buildLedgerEntries({
      ...baseInput,
      isNetReturn: true,
      effectiveTotal: 150,
    });
    const debit = entries.reduce((s, e) => s + e.debit, 0);
    const credit = entries.reduce((s, e) => s + e.credit, 0);
    expect(debit).toBe(credit);
    expect(debit).toBe(150);
  });
});

```


===== FILE: src/core/financial/ledgerBuilder.ts (160 lines) =====
```typescript
import { LedgerEntry } from '../../shared/types';
import { roundMoney, subMoney, moneyGt, sumMoney, moneyEq } from './money';

export interface LedgerBuilderInput {
  now: number;
  newDocId: string;
  isDebtSettlement: boolean;
  isNetReturn: boolean;
  advancePayment: number;
  paymentMethod: 'cash' | 'credit';
  addChangeToCredit: boolean;
  effectiveTotal: number;
  newDebtFromSale: number;
  usedCreditBalance: number;
  surplusToCredit: number;
}

export function buildLedgerEntries(input: LedgerBuilderInput): LedgerEntry[] {
  const { now, newDocId, isDebtSettlement, isNetReturn, paymentMethod, addChangeToCredit } = input;

  const advancePayment = roundMoney(input.advancePayment);
  const effectiveTotal = roundMoney(input.effectiveTotal);
  const newDebtFromSale = roundMoney(input.newDebtFromSale);
  const usedCreditBalance = roundMoney(input.usedCreditBalance);

  let surplusToCredit = roundMoney(input.surplusToCredit);

  // Adjust for addChangeToCredit
  if (!isNetReturn && !isDebtSettlement && paymentMethod === 'cash') {
    if (moneyGt(advancePayment, effectiveTotal) && addChangeToCredit) {
      surplusToCredit = subMoney(advancePayment, effectiveTotal);
    }
  }

  if (isDebtSettlement) {
    surplusToCredit = advancePayment;
  }

  const dateStr = new Date(now).toISOString();
  let entries: LedgerEntry[] = [];

  if (isDebtSettlement) {
    entries = [
      {
        id: `LED-${now}-1`,
        date: dateStr,
        account: 'Cash',
        debit: advancePayment,
        credit: 0,
        description: 'تسديد',
        documentRef: newDocId,
      },
      {
        id: `LED-${now}-2`,
        date: dateStr,
        account: 'AccountsReceivable',
        debit: 0,
        credit: advancePayment,
        description: 'تسديد',
        documentRef: newDocId,
      },
    ];
  } else if (isNetReturn) {
    entries = [
      {
        id: `LED-${now}-1`,
        date: dateStr,
        account: 'AccountsReceivable',
        debit: 0,
        credit: effectiveTotal,
        description: 'إرجاع مبيعات (رصيد دائن)',
        documentRef: newDocId,
      },
      {
        id: `LED-${now}-2`,
        date: dateStr,
        account: 'SalesRevenue',
        debit: effectiveTotal,
        credit: 0,
        description: 'إرجاع مبيعات',
        documentRef: newDocId,
      },
    ];
  } else {
    // Normal Sale
    let cashAmount = advancePayment;

    if (paymentMethod === 'cash' && !addChangeToCredit && moneyGt(cashAmount, effectiveTotal)) {
      cashAmount = effectiveTotal;
    }

    entries.push({
      id: `LED-${now}-SR`,
      date: dateStr,
      account: 'SalesRevenue',
      debit: 0,
      credit: effectiveTotal,
      description: 'مبيعات نقاط البيع',
      documentRef: newDocId,
    });

    if (moneyGt(cashAmount, 0)) {
      entries.push({
        id: `LED-${now}-CSH`,
        date: dateStr,
        account: 'Cash',
        debit: cashAmount,
        credit: 0,
        description: 'مبيعات نقدي',
        documentRef: newDocId,
      });
    }

    if (moneyGt(newDebtFromSale, 0)) {
      entries.push({
        id: `LED-${now}-AR`,
        date: dateStr,
        account: 'AccountsReceivable',
        debit: newDebtFromSale,
        credit: 0,
        description: 'مبيعات ذمم مدينة',
        documentRef: newDocId,
      });
    }

    if (moneyGt(usedCreditBalance, 0)) {
      entries.push({
        id: `LED-${now}-UCB`,
        date: dateStr,
        account: 'AccountsReceivable',
        debit: usedCreditBalance,
        credit: 0,
        description: 'استخدام رصيد دائن',
        documentRef: newDocId,
      });
    }

    if (moneyGt(surplusToCredit, 0)) {
      entries.push({
        id: `LED-${now}-STC`,
        date: dateStr,
        account: 'AccountsReceivable',
        debit: 0,
        credit: surplusToCredit,
        description: 'رصيد دائن إضافي',
        documentRef: newDocId,
      });
    }
  }

  // [1] check sum(debit) === sum(credit)
  const totalDebit = sumMoney(entries.map(e => e.debit));
  const totalCredit = sumMoney(entries.map(e => e.credit));
  if (!moneyEq(totalDebit, totalCredit)) {
    throw new Error(`القيد غير متوازن: المدين ${totalDebit} والدائن ${totalCredit}`);
  }

  return entries;
}

```


===== FILE: src/core/financial/money.ts (104 lines) =====
```typescript
/**
 * Pure, fully-typed helpers operating on integer cents (no floats internally).
 */

const MINOR = 100;

export function roundHalfAwayFromZero(n: number): number {
  return n >= 0 ? Math.round(n) : -Math.round(-n);
}

export function toCents(amount: number | string): number {
  if (typeof amount === 'string') {
    const cleaned = amount.trim().replace(',', '.');
    const [intPart, fracRaw = ''] = cleaned.split('.');
    const frac = (fracRaw + '00').slice(0, 2);
    const sign = cleaned.startsWith('-') ? -1 : 1;
    const cents = Math.abs(parseInt(intPart || '0', 10)) * 100 + parseInt(frac, 10);
    if (!Number.isFinite(cents)) throw new Error('toCents: bad string');
    return sign * cents;
  }
  if (!Number.isFinite(amount)) throw new Error('toCents: non-finite');
  return roundHalfAwayFromZero((amount + Number.EPSILON * Math.sign(amount)) * 100);
}

export function fromCents(cents: number): number {
  if (!Number.isFinite(cents)) return 0;
  return roundHalfAwayFromZero(cents) / MINOR;
}

export function addCents(...cents: number[]): number {
  let sum = 0;
  for (const c of cents) {
    if (Number.isFinite(c)) {
      sum += roundHalfAwayFromZero(c);
    }
  }
  return sum;
}

export function subCents(a: number, b: number): number {
  const safeA = Number.isFinite(a) ? roundHalfAwayFromZero(a) : 0;
  const safeB = Number.isFinite(b) ? roundHalfAwayFromZero(b) : 0;
  return safeA - safeB;
}

export function mulCents(cents: number, qty: number): number {
  const safeCents = Number.isFinite(cents) ? roundHalfAwayFromZero(cents) : 0;
  const safeQty = Number.isFinite(qty) ? qty : 0;
  return roundHalfAwayFromZero(safeCents * safeQty);
}

export function formatMoney(cents: number, lang: 'ar' | 'fr'): string {
  const amount = fromCents(cents);
  const formatter = new Intl.NumberFormat(lang === 'ar' ? 'ar-DZ' : 'fr-DZ', {
    style: 'decimal',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const symbol = lang === 'ar' ? 'د.ج' : 'DZD';
  return `${formatter.format(amount)} ${symbol}`;
}

// ----------------------------------------------------------------------
// BACKWARDS COMPATIBILITY WRAPPERS (for UI and existing math modules)
// ----------------------------------------------------------------------

export function roundMoney(amount: number): number {
  return fromCents(toCents(amount));
}

export function lineTotal(price: number, qty: number): number {
  return fromCents(mulCents(toCents(price), qty));
}

export function addMoney(...amounts: number[]): number {
  return fromCents(addCents(...amounts.map(toCents)));
}

export function subMoney(a: number, b: number): number {
  return fromCents(subCents(toCents(a), toCents(b)));
}

export function sumMoney(amounts: number[]): number {
  return addMoney(...amounts);
}

export function moneyGt(a: number, b: number): boolean {
  return toCents(a) > toCents(b);
}

export function moneyGte(a: number, b: number): boolean {
  return toCents(a) >= toCents(b);
}

export function moneyEq(a: number, b: number): boolean {
  return toCents(a) === toCents(b);
}

export function pctOf(amount: number, pct: number): number {
  const cents = toCents(amount);
  const resultCents = mulCents(cents, pct / 100);
  return fromCents(resultCents);
}

```
