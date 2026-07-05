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
