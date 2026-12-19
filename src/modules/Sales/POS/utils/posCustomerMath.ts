import type { Customer } from '../../../../shared/types';

export const isCustomer = (value: unknown): value is Customer => {
  return !!value && typeof value === 'object' && 'id' in value && 'name' in value;
};

export const computeCustomerDebtAfterPayment = (
  customer: Customer,
  amountCents: number
): Customer => {
  const currentDebtCents =
    customer.currentDebtCents ?? (customer.debt ? Math.round(customer.debt * 100) : 0);
  let creditBalanceCents =
    customer.creditBalanceCents ??
    (customer.creditBalance ? Math.round(customer.creditBalance * 100) : 0);

  let newDebtCents = currentDebtCents;
  if (amountCents > currentDebtCents) {
    creditBalanceCents += amountCents - currentDebtCents;
    newDebtCents = 0;
  } else {
    newDebtCents -= amountCents;
  }

  return {
    ...customer,
    debt: newDebtCents / 100,
    currentDebt: newDebtCents / 100,
    currentDebtCents: newDebtCents,
    creditBalance: creditBalanceCents / 100,
    creditBalanceCents,
  };
};
