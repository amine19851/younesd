const crypto = require('crypto');
const { addCents, subCents, mulCents, toCents, fromCents } = require('./money');
const { roundToStepCents } = require('./settlementRounding');

function calculateCheckout(input) {
  const { cartTotal, amountPaid, hasCustomer, paymentMethod, creditMarkupPct } = input;

  let customerDebt = input.customerDebt || 0;
  let customerCreditBalance = input.customerCreditBalance || 0;

  let effectiveTotal = cartTotal;
  let markupAmount = 0;
  let usedCreditBalance = 0;
  let newDebtFromSale = 0;
  let surplusToCredit = 0;
  let changeDue = 0;
  let finalDebt = customerDebt;
  let finalCredit = customerCreditBalance;

  // 1. Sanitize creditMarkupPct (fail-closed: missing, NaN, null, undefined, <= 0 => 0%)
  const rawPct = Number(creditMarkupPct);
  const safeMarkupPct = !Number.isFinite(rawPct) || rawPct <= 0 ? 0 : rawPct;

  // 2. No customer case
  if (!hasCustomer) {
    if (amountPaid > effectiveTotal) {
      changeDue = subCents(amountPaid, effectiveTotal);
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

  // 3. With Customer
  if (cartTotal === 0) {
    surplusToCredit = amountPaid;
  } else if (cartTotal < 0 || input.isReturn) {
    // Return mode: no markup
    if (paymentMethod === 'cash') {
      if (amountPaid >= effectiveTotal) {
        changeDue = subCents(amountPaid, effectiveTotal);
      } else {
        newDebtFromSale = subCents(effectiveTotal, amountPaid);
      }
    } else if (paymentMethod === 'credit') {
      if (amountPaid >= effectiveTotal) {
        surplusToCredit = subCents(amountPaid, effectiveTotal);
      } else {
        newDebtFromSale = subCents(effectiveTotal, amountPaid);
      }
    } else if (paymentMethod === 'split') {
      if (amountPaid >= effectiveTotal) {
        changeDue = subCents(amountPaid, effectiveTotal);
      } else {
        newDebtFromSale = subCents(effectiveTotal, amountPaid);
      }
    }
  } else {
    // Standard sale: cartTotal > 0
    let remainingToPay = subCents(cartTotal, amountPaid);

    if (remainingToPay <= 0) {
      // Full payment or overpayment
      if (paymentMethod === 'credit') {
        surplusToCredit = subCents(amountPaid, cartTotal);
      } else {
        changeDue = subCents(amountPaid, cartTotal);
      }
    } else {
      // Underpayment: customer leaves debt
      // Rule 3: Customer's prepaid credit balance is consumed FIRST to reduce the base
      if (customerCreditBalance > 0) {
        if (customerCreditBalance >= remainingToPay) {
          usedCreditBalance = remainingToPay;
          remainingToPay = 0;
        } else {
          usedCreditBalance = customerCreditBalance;
          remainingToPay = subCents(remainingToPay, usedCreditBalance);
        }
      }

      // Rule 1 & 2: Markup base = unpaid principal only (remainingToPay)
      // Applies whenever customer is selected and leaves new debt > 0 regardless of payment method.
      // Round markup to whole dinars (100 cents) so documents/ledger integer-dinar CHECK invariants never break.
      if (remainingToPay > 0 && safeMarkupPct > 0) {
        const rawMarkupCents = mulCents(remainingToPay, safeMarkupPct / 100);
        markupAmount = roundToStepCents(rawMarkupCents, 100);
      }

      effectiveTotal = addCents(cartTotal, markupAmount);
      newDebtFromSale = addCents(remainingToPay, markupAmount);
    }
  }

  finalCredit = addCents(subCents(customerCreditBalance, usedCreditBalance), surplusToCredit);
  finalDebt = addCents(customerDebt, newDebtFromSale);

  if (finalCredit > 0 && finalDebt > 0) {
    if (finalCredit >= finalDebt) {
      finalCredit = subCents(finalCredit, finalDebt);
      finalDebt = 0;
    } else {
      finalDebt = subCents(finalDebt, finalCredit);
      finalCredit = 0;
    }
  }

  const finalNet = subCents(finalCredit, finalDebt);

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

function buildLedgerEntries(input) {
  const {
    now,
    newDocId,
    isDebtSettlement,
    isNetReturn,
    advancePayment,
    paymentMethod,
    addChangeToCredit,
    effectiveTotal,
    newDebtFromSale,
    usedCreditBalance,
    cardAmount = 0,
    markupAmount = 0,
    taxAmount = 0,
  } = input;

  let surplusToCredit = input.surplusToCredit;

  if (
    !isNetReturn &&
    !isDebtSettlement &&
    (paymentMethod === 'cash' || paymentMethod === 'split')
  ) {
    const totalPaidCents = addCents(toCents(advancePayment), toCents(cardAmount));
    const effTotalCents = toCents(effectiveTotal);
    if (totalPaidCents > effTotalCents && addChangeToCredit) {
      surplusToCredit = fromCents(subCents(totalPaidCents, effTotalCents));
    }
  }

  if (isDebtSettlement) {
    surplusToCredit = advancePayment;
  }

  const dateStr = new Date(now).toISOString();
  const ledPrefix = `LED-${crypto.randomUUID()}`;
  let entries = [];

  if (isDebtSettlement) {
    const cashPay = Math.max(0, Number(advancePayment) || 0);
    const cardPay = Math.max(0, Number(cardAmount) || 0);
    const totalDebtPaid = cashPay + cardPay;
    entries = [
      ...(cashPay > 0
        ? [
            {
              id: `${ledPrefix}-1`,
              date: dateStr,
              account: 'Cash',
              debit: cashPay,
              credit: 0,
              description: 'دفع دين نقداً',
              documentRef: newDocId,
            },
          ]
        : []),
      ...(cardPay > 0
        ? [
            {
              id: `${ledPrefix}-1B`,
              date: dateStr,
              account: 'Bank',
              debit: cardPay,
              credit: 0,
              description: 'دفع دين بالبطاقة',
              documentRef: newDocId,
            },
          ]
        : []),
      ...(totalDebtPaid > 0
        ? [
            {
              id: `${ledPrefix}-2`,
              date: dateStr,
              account: 'AccountsReceivable',
              debit: 0,
              credit: totalDebtPaid,
              description: 'سداد دين',
              documentRef: newDocId,
            },
          ]
        : []),
    ];
  } else if (isNetReturn) {
    const isCreditReturn = paymentMethod === 'credit' || Number(surplusToCredit) > 0;
    const refundAccount = isCreditReturn
      ? 'AccountsReceivable'
      : paymentMethod === 'card'
        ? 'Bank'
        : 'Cash';
    const refundDesc = isCreditReturn
      ? 'مبيعات مستردة (دين)'
      : paymentMethod === 'card'
        ? 'مبيعات مستردة (بنك)'
        : 'مبيعات مستردة (نقداً)';
    const safeRetTax = Math.max(0, Math.min(effectiveTotal, Number(taxAmount) || 0));
    const revReturn = Math.max(0, effectiveTotal - safeRetTax);
    entries = [
      {
        id: `${ledPrefix}-1`,
        date: dateStr,
        account: refundAccount,
        debit: 0,
        credit: effectiveTotal,
        description: refundDesc,
        documentRef: newDocId,
      },
      ...(revReturn > 0
        ? [
            {
              id: `${ledPrefix}-2`,
              date: dateStr,
              account: 'SalesRevenue',
              debit: revReturn,
              credit: 0,
              description: 'مبيعات مستردة',
              documentRef: newDocId,
            },
          ]
        : []),
      ...(safeRetTax > 0
        ? [
            {
              id: `${ledPrefix}-TAX`,
              date: dateStr,
              account: 'TaxPayable',
              debit: safeRetTax,
              credit: 0,
              description: 'عكس ضريبة القيمة المضافة (TVA)',
              documentRef: newDocId,
            },
          ]
        : []),
    ];
  } else {
    let cashAmount = advancePayment;

    const surplusHasDestination =
      newDebtFromSale > 0 || usedCreditBalance > 0 || surplusToCredit > 0;

    const totalPaid = cashAmount + cardAmount;
    if (
      totalPaid > effectiveTotal &&
      !addChangeToCredit &&
      (paymentMethod === 'cash' || paymentMethod === 'split' || !surplusHasDestination)
    ) {
      // Deduct change from cash
      const overpaid = totalPaid - effectiveTotal;
      cashAmount = Math.max(0, cashAmount - overpaid);
    }

    const safeTaxAmount = Math.max(
      0,
      Math.min(Math.max(0, effectiveTotal - markupAmount), Number(taxAmount) || 0)
    );
    const baseSalesRevenue = Math.max(0, effectiveTotal - markupAmount - safeTaxAmount);
    entries.push({
      id: `${ledPrefix}-SR`,
      date: dateStr,
      account: 'SalesRevenue',
      debit: 0,
      credit: baseSalesRevenue,
      description: 'مبيعات',
      documentRef: newDocId,
    });

    if (safeTaxAmount > 0) {
      entries.push({
        id: `${ledPrefix}-TAX`,
        date: dateStr,
        account: 'TaxPayable',
        debit: 0,
        credit: safeTaxAmount,
        description: 'ضريبة القيمة المضافة المحصلة (TVA)',
        documentRef: newDocId,
      });
    }

    if (markupAmount > 0) {
      entries.push({
        id: `${ledPrefix}-CM`,
        date: dateStr,
        account: 'CreditMarkup',
        debit: 0,
        credit: markupAmount,
        description: 'هامش بيع آجل',
        documentRef: newDocId,
      });
    }

    if (cashAmount > 0) {
      entries.push({
        id: `${ledPrefix}-CSH`,
        date: dateStr,
        account: 'Cash',
        debit: cashAmount,
        credit: 0,
        description: 'دفع نقدي',
        documentRef: newDocId,
      });
    }

    if (cardAmount > 0) {
      entries.push({
        id: `${ledPrefix}-CRD`,
        date: dateStr,
        account: 'Bank',
        debit: cardAmount,
        credit: 0,
        description: 'دفع بالبطاقة / بريدي موب',
        documentRef: newDocId,
      });
    }

    if (newDebtFromSale > 0) {
      entries.push({
        id: `${ledPrefix}-AR`,
        date: dateStr,
        account: 'AccountsReceivable',
        debit: newDebtFromSale,
        credit: 0,
        description: 'مبيعات آجل (دين)',
        documentRef: newDocId,
      });
    }

    if (usedCreditBalance > 0) {
      entries.push({
        id: `${ledPrefix}-UCB`,
        date: dateStr,
        account: 'AccountsReceivable',
        debit: usedCreditBalance,
        credit: 0,
        description: 'خصم من الرصيد',
        documentRef: newDocId,
      });
    }

    if (surplusToCredit > 0) {
      entries.push({
        id: `${ledPrefix}-STC`,
        date: dateStr,
        account: 'AccountsReceivable',
        debit: 0,
        credit: surplusToCredit,
        description: 'رصيد زائد للزبون',
        documentRef: newDocId,
      });
    }
  }

  const totalDebitCents = entries.reduce((sum, e) => sum + toCents(e.debit || 0), 0);
  const totalCreditCents = entries.reduce((sum, e) => sum + toCents(e.credit || 0), 0);
  if (totalDebitCents !== totalCreditCents) {
    throw new Error(
      `القيد غير متوازن: المدين ${totalDebitCents} سنتيم، الدائن ${totalCreditCents} سنتيم`
    );
  }

  return entries;
}

module.exports = {
  calculateCheckout,
  buildLedgerEntries,
};
