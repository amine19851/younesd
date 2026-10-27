import { describe, it, expect } from 'vitest';
import { calculateCustomerBalancesAfterSale } from '../customerMath';
import { parseCustomer } from '../../../shared/utils/parseProduct';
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
    expect(result.lifetimeValueCents).toBe(75000);
    expect(parseCustomer(result).debt).toBe(350);
    expect(parseCustomer(result).lifetimeValue).toBe(750);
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
});
