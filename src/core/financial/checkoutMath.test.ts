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

  it('handles negative cartTotal (Returns) with cash correctly', () => {
    const r = calculateCheckout({
      cartTotal: -150,
      amountPaid: 0,
      hasCustomer: true,
      paymentMethod: 'cash',
      creditMarkupPct: 0,
      customerDebt: 0,
      customerCreditBalance: 0,
    });
    // For a return with cash, effectiveTotal is -150.
    // amountPaid (0) >= effectiveTotal (-150) is true
    // changeDue = 0 - (-150) = 150
    expect(r.finalCredit).toBe(0);
    expect(r.finalDebt).toBe(0);
    expect(r.changeDue).toBe(150);
  });

  it('offsets debt when returning an item as credit', () => {
    const r = calculateCheckout({
      cartTotal: -100,
      amountPaid: 0,
      hasCustomer: true,
      paymentMethod: 'credit',
      creditMarkupPct: 0,
      customerDebt: 250,
      customerCreditBalance: 0,
    });
    // Return on credit: amountPaid (0) >= effectiveTotal (-100)
    // surplusToCredit = 0 - (-100) = 100
    // It offsets debt: finalDebt = 250 - 100 = 150, finalCredit = 0
    expect(r.finalCredit).toBe(0);
    expect(r.finalDebt).toBe(150);
    expect(r.changeDue).toBe(0);
  });

  it('handles cash partial payment resulting in debt (line 86)', () => {
    const r = calculateCheckout({
      cartTotal: 100,
      amountPaid: 40,
      hasCustomer: true,
      paymentMethod: 'cash',
      creditMarkupPct: 0,
      customerDebt: 0,
      customerCreditBalance: 0,
    });
    // Cash payment of 40 on 100 total -> 60 new debt
    expect(r.newDebtFromSale).toBe(60);
    expect(r.finalDebt).toBe(60);
  });

  it('uses credit balance fully to cover remaining credit payment (lines 97-98)', () => {
    const r = calculateCheckout({
      cartTotal: 100,
      amountPaid: 0,
      hasCustomer: true,
      paymentMethod: 'credit',
      creditMarkupPct: 0,
      customerDebt: 0,
      customerCreditBalance: 150,
    });
    // 150 credit balance > 100 remaining to pay
    expect(r.usedCreditBalance).toBe(100);
    expect(r.newDebtFromSale).toBe(0);
    expect(r.finalCredit).toBe(50);
    expect(r.finalDebt).toBe(0);
  });

  it('offsets debt completely using larger credit balance (lines 116-117)', () => {
    const r = calculateCheckout({
      cartTotal: 100,
      amountPaid: 0,
      hasCustomer: true,
      paymentMethod: 'credit',
      creditMarkupPct: 0,
      customerDebt: 50,
      customerCreditBalance: 200,
    });
    // effective = 100. uses 100 credit. credit bal remaining = 100.
    // offsets 50 existing debt. final credit = 50. final debt = 0.
    expect(r.finalCredit).toBe(50);
    expect(r.finalDebt).toBe(0);
  });

  describe('split payments', () => {
    it('exact split payment results in 0 debt and 0 change', () => {
      const r = calculateCheckout({
        cartTotal: 300,
        amountPaid: 300,
        hasCustomer: true,
        paymentMethod: 'split',
        creditMarkupPct: 0,
      });
      expect(r.effectiveTotal).toBe(300);
      expect(r.changeDue).toBe(0);
      expect(r.newDebtFromSale).toBe(0);
    });

    it('split payment with overpayment generates changeDue', () => {
      const r = calculateCheckout({
        cartTotal: 300,
        amountPaid: 350,
        hasCustomer: true,
        paymentMethod: 'split',
        creditMarkupPct: 0,
      });
      expect(r.changeDue).toBe(50);
      expect(r.newDebtFromSale).toBe(0);
    });

    it('split payment with partial payment leaves remaining as debt', () => {
      const r = calculateCheckout({
        cartTotal: 300,
        amountPaid: 200,
        hasCustomer: true,
        paymentMethod: 'split',
        creditMarkupPct: 0,
        customerDebt: 0,
      });
      expect(r.newDebtFromSale).toBe(100);
      expect(r.finalDebt).toBe(100);
    });

    it('split payment with customer credit balance offsets remainder', () => {
      const r = calculateCheckout({
        cartTotal: 300,
        amountPaid: 200,
        hasCustomer: true,
        paymentMethod: 'split',
        creditMarkupPct: 0,
        customerDebt: 0,
        customerCreditBalance: 60,
      });
      expect(r.usedCreditBalance).toBe(60);
      expect(r.newDebtFromSale).toBe(40);
      expect(r.finalDebt).toBe(40);
      expect(r.finalCredit).toBe(0);
    });
  });
});
