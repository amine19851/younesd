import type { Customer } from '../../shared/types';
import { addMoney, subMoney, roundMoney, moneyGt, toCents } from './money';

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
  const newLifetimeValue = addMoney(customer.lifetimeValue || 0, Math.abs(finalAmount));

  return {
    ...customer,
    debt: txDebt,
    currentDebt: txDebt,
    currentDebtCents: toCents(txDebt),
    creditBalance: newCreditBalance,
    creditBalanceCents: toCents(newCreditBalance),
    loyaltyPoints: Math.max(
      0,
      (customer.loyaltyPoints || 0) + Math.floor(Math.abs(finalAmount) / 100)
    ),
    lifetimeValue: newLifetimeValue,
    lifetimeValueCents: toCents(newLifetimeValue),
  };
}
