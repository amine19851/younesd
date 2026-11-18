import {
  roundMoney,
  subMoney,
  addMoney,
  moneyGt,
  moneyGte,
  pctOf,
  toCents,
  fromCents,
} from './money';

export interface CheckoutInput {
  cartTotal: number;
  amountPaid: number;
  hasCustomer: boolean;
  paymentMethod: 'cash' | 'credit' | 'split';
  creditMarkupPct?: number | null;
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

  const rawPct = Number(input.creditMarkupPct);
  const safeMarkupPct = !Number.isFinite(rawPct) || rawPct <= 0 ? 0 : rawPct;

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

  // 1. No customer case
  if (!hasCustomer) {
    if (moneyGt(amountPaid, effectiveTotal)) {
      changeDue = subMoney(amountPaid, effectiveTotal);
    }
    return {
      effectiveTotal,
      markupAmount: 0,
      usedCreditBalance: 0,
      newDebtFromSale: 0,
      surplusToCredit: 0,
      changeDue,
      finalDebt: 0,
      finalCredit: 0,
      finalNet: 0,
    };
  }

  // 2. With Customer
  if (cartTotal === 0) {
    surplusToCredit = amountPaid;
  } else if (cartTotal < 0 || input.isReturn) {
    // Return mode: no markup
    if (paymentMethod === 'cash') {
      if (moneyGte(amountPaid, effectiveTotal)) {
        changeDue = subMoney(amountPaid, effectiveTotal);
      } else {
        newDebtFromSale = subMoney(effectiveTotal, amountPaid);
      }
    } else if (paymentMethod === 'credit') {
      if (moneyGte(amountPaid, effectiveTotal)) {
        surplusToCredit = subMoney(amountPaid, effectiveTotal);
      } else {
        newDebtFromSale = subMoney(effectiveTotal, amountPaid);
      }
    } else if (paymentMethod === 'split') {
      if (moneyGte(amountPaid, effectiveTotal)) {
        changeDue = subMoney(amountPaid, effectiveTotal);
      } else {
        newDebtFromSale = subMoney(effectiveTotal, amountPaid);
      }
    }
  } else {
    // Standard sale: cartTotal > 0
    let remainingToPay = subMoney(cartTotal, amountPaid);

    if (remainingToPay <= 0) {
      // Overpayment or full payment
      if (paymentMethod === 'credit') {
        surplusToCredit = subMoney(amountPaid, cartTotal);
      } else {
        changeDue = subMoney(amountPaid, cartTotal);
      }
    } else {
      // Underpayment: customer leaves debt
      // Rule 3: consume customer credit balance first
      if (moneyGt(customerCreditBalance, 0)) {
        if (moneyGte(customerCreditBalance, remainingToPay)) {
          usedCreditBalance = remainingToPay;
          remainingToPay = 0;
        } else {
          usedCreditBalance = customerCreditBalance;
          remainingToPay = subMoney(remainingToPay, usedCreditBalance);
        }
      }

      // Rule 1 & 2: Markup base = unpaid principal only (remainingToPay)
      // Round markup to whole dinars to stay aligned with SQLite integer-dinar settlement constraints.
      if (remainingToPay > 0 && safeMarkupPct > 0) {
        const rawMarkupCents = toCents(pctOf(remainingToPay, safeMarkupPct));
        markupAmount = fromCents(Math.round(rawMarkupCents / 100) * 100);
      }

      effectiveTotal = addMoney(cartTotal, markupAmount);
      newDebtFromSale = addMoney(remainingToPay, markupAmount);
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
