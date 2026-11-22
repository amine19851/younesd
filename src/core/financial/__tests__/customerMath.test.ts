import { describe, it, expect } from 'vitest';
import { calculateCustomerBalancesAfterSale, computeCustomerAging } from '../customerMath';
import type { Customer } from '../../../shared/types';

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
    } as Customer;

    const result = calculateCustomerBalancesAfterSale(
      customer,
      250, // finalAmount
      false, // isReturnMode
      250, // newDebtFromSale (fully on credit)
      0, // usedCreditBalance
      0 // surplusToCredit
    );

    expect(result.debt).toBe(350); // 100 + 250
    expect(result.currentDebtCents).toBe(35000);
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
    } as Customer;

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
    } as Customer;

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

  it('clamps credit balance to zero when usedCreditBalance exceeds available creditBalance', () => {
    const customer = {
      debt: 0,
      creditBalance: 30,
      loyaltyPoints: 0,
      lifetimeValue: 0,
      id: 1,
      name: 'Overdrawn Credit',
      creditLimit: 0,
      balance: 0,
      category: 'retail',
      phone: '',
    } as Customer;

    const result = calculateCustomerBalancesAfterSale(
      customer,
      100,
      false,
      0,
      50, // tried to use 50 when only 30 available
      0
    );

    expect(result.creditBalance).toBe(0);
    expect(result.creditBalanceCents).toBe(0);
  });

  describe('computeCustomerAging', () => {
    it('accurately categorizes unpaid invoices into 0-30, 31-60, 61-90, and +90 day buckets via FIFO', () => {
      const asOf = new Date('2026-11-20T00:00:00Z');

      const invoices = [
        { id: 'inv-1', amount: 10000, date: '2026-07-01T00:00:00Z' }, // > 90 days ago (~142 days)
        { id: 'inv-2', amount: 8000, date: '2026-09-01T00:00:00Z' }, // 61-90 days (~80 days)
        { id: 'inv-3', amount: 5000, date: '2026-10-10T00:00:00Z' }, // 31-60 days (~41 days)
        { id: 'inv-4', amount: 7000, date: '2026-11-10T00:00:00Z' }, // 0-30 days (~10 days)
      ];

      // Payment of 12,000 DZD: wipes out inv-1 (10,000) and leaves 2,000 applied to inv-2 (leaving 6,000 open in 61-90)
      const payments = [{ amount: 12000 }];
      const returns: { amount: number }[] = [];

      const aging = computeCustomerAging(invoices, payments, returns, asOf);

      expect(aging.d90_plus).toBe(0); // 10,000 - 10,000 = 0
      expect(aging.d61_90).toBe(6000); // 8,000 - 2,000 = 6,000
      expect(aging.d31_60).toBe(5000); // 5,000 untouched
      expect(aging.d0_30).toBe(7000); // 7,000 untouched
    });
  });
});
