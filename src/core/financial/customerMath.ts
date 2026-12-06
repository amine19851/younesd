import type { Customer } from '../../shared/types';
import { addMoney, subMoney, roundMoney, moneyGt, toCents, fromCents } from './money';

export interface LoyaltyBalanceOptions {
  redeemPoints?: number;
  earnDzdPerPoint?: number;
  loyaltyEnabled?: boolean;
}

/**
 * Calculates new customer balances after a transaction
 */
export function calculateCustomerBalancesAfterSale(
  customer: Customer,
  finalAmount: number,
  isReturnMode: boolean, // Kept for backwards compatibility but not strictly needed
  newDebtFromSale: number,
  usedCreditBalance: number,
  surplusToCredit: number,
  loyaltyOptions?: LoyaltyBalanceOptions
): Customer {
  const cDebt = roundMoney(customer.debt || 0);
  const cCredit = roundMoney(customer.creditBalance || 0);

  const debtReduction = roundMoney(surplusToCredit);

  const baseDebt = moneyGt(cDebt, debtReduction) ? subMoney(cDebt, debtReduction) : 0;
  const txDebt = addMoney(baseDebt, newDebtFromSale);

  const extraCredit = moneyGt(debtReduction, cDebt) ? subMoney(debtReduction, cDebt) : 0;
  const newCreditBalance = Math.max(0, addMoney(subMoney(cCredit, usedCreditBalance), extraCredit));

  const loyaltyEnabled = loyaltyOptions?.loyaltyEnabled !== false;
  const earnDivisor = Math.max(1, Number(loyaltyOptions?.earnDzdPerPoint) || 100);
  const redeemedPts = Math.max(0, Math.floor(Number(loyaltyOptions?.redeemPoints) || 0));
  const earnedOrReversedPts = loyaltyEnabled
    ? isReturnMode || finalAmount < 0
      ? -Math.floor(Math.abs(finalAmount) / earnDivisor)
      : Math.floor(Math.abs(finalAmount) / earnDivisor)
    : 0;
  const nextLoyaltyPoints = Math.max(
    0,
    (customer.loyaltyPoints || 0) - redeemedPts + earnedOrReversedPts
  );

  const ltvDelta = isReturnMode || finalAmount < 0 ? -Math.abs(finalAmount) : Math.abs(finalAmount);
  return {
    ...customer,
    debt: txDebt,
    currentDebtCents: toCents(txDebt),
    creditBalance: newCreditBalance,
    creditBalanceCents: toCents(newCreditBalance),
    loyaltyPoints: nextLoyaltyPoints,
    lifetimeValue: Math.max(0, addMoney(customer.lifetimeValue || 0, ltvDelta)),
  };
}

export interface CustomerAgingBuckets {
  d0_30: number;
  d31_60: number;
  d61_90: number;
  d90_plus: number;
}

export interface CustomerInvoiceLike {
  id: string | number;
  amount: number;
  date: string | Date;
  dueDate?: string | Date;
}

export interface CustomerCreditLike {
  id?: string | number;
  amount: number;
  date?: string | Date;
}

function ageInDays(dateStrOrObj: string | Date, asOf: string | Date): number {
  const d = new Date(dateStrOrObj);
  const now = new Date(asOf);
  if (isNaN(d.getTime()) || isNaN(now.getTime())) return 0;
  const diffMs = now.getTime() - d.getTime();
  return Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
}

function bucketForAge(days: number): keyof CustomerAgingBuckets {
  if (days <= 30) return 'd0_30';
  if (days <= 60) return 'd31_60';
  if (days <= 90) return 'd61_90';
  return 'd90_plus';
}

/**
 * خوارزمية تقادم ديون الزبائن المحاسبية (FIFO Customer Debt Aging)
 * تُطابق الدفعات والمرتجعات مع أقدم الفواتير، وتحسب الديون المتأخرة حسب الشرائح:
 * (0-30 يوم، 31-60 يوم، 61-90 يوم، أكثر من 90 يوم).
 */
export function computeCustomerAging(
  invoices: CustomerInvoiceLike[],
  payments: CustomerCreditLike[],
  returns: CustomerCreditLike[],
  asOf: string | Date = new Date()
): CustomerAgingBuckets {
  let creditCents =
    payments.reduce((sum, p) => sum + toCents(p.amount || 0), 0) +
    returns.reduce((sum, r) => sum + toCents(r.amount || 0), 0);

  const sorted = [...invoices].sort((a, b) => {
    const da = new Date(a.dueDate || a.date).getTime() || 0;
    const db = new Date(b.dueDate || b.date).getTime() || 0;
    const diff = da - db;
    return diff !== 0 ? diff : String(a.id).localeCompare(String(b.id));
  });

  const bC: Record<keyof CustomerAgingBuckets, number> = {
    d0_30: 0,
    d31_60: 0,
    d61_90: 0,
    d90_plus: 0,
  };

  for (const inv of sorted) {
    let openC = toCents(inv.amount || 0);
    const applied = Math.max(0, Math.min(creditCents, openC));
    openC -= applied;
    creditCents -= applied;
    if (openC <= 0) continue;

    const days = ageInDays(inv.dueDate || inv.date, asOf);
    bC[bucketForAge(days)] += openC;
  }

  return {
    d0_30: fromCents(bC.d0_30),
    d31_60: fromCents(bC.d31_60),
    d61_90: fromCents(bC.d61_90),
    d90_plus: fromCents(bC.d90_plus),
  };
}
