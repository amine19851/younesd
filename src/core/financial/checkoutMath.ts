import { roundMoney, subMoney, addMoney, moneyGt, moneyGte, pctOf } from './money';

export interface CheckoutInput {
  cartTotal: number;
  amountPaid: number;
  hasCustomer: boolean;
  paymentMethod: 'cash' | 'credit' | 'split';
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
  } else if (paymentMethod === 'split') {
    if (moneyGte(amountPaid, effectiveTotal)) {
      changeDue = subMoney(amountPaid, effectiveTotal);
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
