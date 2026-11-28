import { LedgerEntry } from '../../shared/types';
import { roundMoney, subMoney, moneyGt, sumMoney, moneyEq, toCents } from './money';

export interface LedgerBuilderInput {
  now: number;
  newDocId: string;
  isDebtSettlement: boolean;
  isNetReturn: boolean;
  advancePayment: number;
  paymentMethod: 'cash' | 'credit' | 'split';
  addChangeToCredit: boolean;
  effectiveTotal: number;
  newDebtFromSale: number;
  usedCreditBalance: number;
  surplusToCredit: number;
  cardAmount?: number;
  markupAmount?: number;
  taxAmount?: number;
}

export function buildLedgerEntries(input: LedgerBuilderInput): LedgerEntry[] {
  const { now, newDocId, isDebtSettlement, isNetReturn, paymentMethod, addChangeToCredit } = input;

  const advancePayment = roundMoney(input.advancePayment);
  const cardAmount = roundMoney(input.cardAmount || 0);
  const effectiveTotal = roundMoney(input.effectiveTotal);
  const newDebtFromSale = roundMoney(input.newDebtFromSale);
  const usedCreditBalance = roundMoney(input.usedCreditBalance);
  const markupAmount = roundMoney(input.markupAmount || 0);
  const taxAmount = roundMoney(input.taxAmount || 0);

  let surplusToCredit = roundMoney(input.surplusToCredit);

  // Adjust for addChangeToCredit
  if (
    !isNetReturn &&
    !isDebtSettlement &&
    (paymentMethod === 'cash' || paymentMethod === 'split')
  ) {
    const totalPaid = advancePayment + cardAmount;
    if (moneyGt(totalPaid, effectiveTotal) && addChangeToCredit) {
      surplusToCredit = subMoney(totalPaid, effectiveTotal);
    }
  }

  if (isDebtSettlement) {
    surplusToCredit = roundMoney(advancePayment + cardAmount);
  }

  const dateStr = new Date(now).toISOString();
  let entries: LedgerEntry[] = [];
  const makeEntry = (
    suffix: string,
    account: LedgerEntry['account'],
    debit: number,
    credit: number,
    description: string
  ): LedgerEntry => ({
    id: `LED-${now}-${suffix}`,
    date: dateStr,
    account,
    debit,
    credit,
    description,
    documentRef: newDocId,
  });

  if (isDebtSettlement) {
    const totalSettled = roundMoney(advancePayment + cardAmount);
    entries = [];
    if (moneyGt(advancePayment, 0)) {
      entries.push(makeEntry('1', 'Cash', advancePayment, 0, 'تسديد'));
    }
    if (moneyGt(cardAmount, 0)) {
      entries.push(makeEntry('1B', 'Bank', cardAmount, 0, 'تسديد بالبطاقة'));
    }
    if (moneyGt(totalSettled, 0)) {
      entries.push(makeEntry('2', 'AccountsReceivable', 0, totalSettled, 'تسديد'));
    }
  } else if (isNetReturn) {
    const refundAccount =
      paymentMethod === 'credit' || moneyGt(surplusToCredit, 0) ? 'AccountsReceivable' : 'Cash';
    const safeRetTax = Math.max(0, Math.min(effectiveTotal, taxAmount));
    const revReturn = Math.max(0, subMoney(effectiveTotal, safeRetTax));
    entries = [makeEntry('1', refundAccount, 0, effectiveTotal, 'إرجاع مبيعات')];
    if (moneyGt(revReturn, 0)) {
      entries.push(makeEntry('2', 'SalesRevenue', revReturn, 0, 'إرجاع مبيعات'));
    }
    if (moneyGt(safeRetTax, 0)) {
      entries.push(makeEntry('TAX', 'TaxPayable', safeRetTax, 0, 'عكس ضريبة القيمة المضافة (TVA)'));
    }
  } else {
    // Normal Sale
    let cashAmount = advancePayment;
    const totalPaid = cashAmount + cardAmount;

    if (
      (paymentMethod === 'cash' || paymentMethod === 'split') &&
      !addChangeToCredit &&
      moneyGt(totalPaid, effectiveTotal)
    ) {
      const overpaid = subMoney(totalPaid, effectiveTotal);
      cashAmount = Math.max(0, subMoney(cashAmount, overpaid));
    }

    const safeTaxAmount = Math.max(
      0,
      Math.min(Math.max(0, subMoney(effectiveTotal, markupAmount)), taxAmount)
    );
    const baseSalesRevenue = Math.max(
      0,
      subMoney(subMoney(effectiveTotal, markupAmount), safeTaxAmount)
    );
    entries.push({
      id: `LED-${now}-SR`,
      date: dateStr,
      account: 'SalesRevenue',
      debit: 0,
      credit: baseSalesRevenue,
      description: 'مبيعات نقاط البيع',
      documentRef: newDocId,
    });

    if (moneyGt(safeTaxAmount, 0)) {
      entries.push({
        id: `LED-${now}-TAX`,
        date: dateStr,
        account: 'TaxPayable',
        debit: 0,
        credit: safeTaxAmount,
        description: 'ضريبة القيمة المضافة المحصلة (TVA)',
        documentRef: newDocId,
      });
    }

    if (moneyGt(markupAmount, 0)) {
      entries.push({
        id: `LED-${now}-CM`,
        date: dateStr,
        account: 'CreditMarkup',
        debit: 0,
        credit: markupAmount,
        description: 'هامش بيع آجل',
        documentRef: newDocId,
      });
    }

    if (moneyGt(cashAmount, 0)) {
      entries.push({
        id: `LED-${now}-CSH`,
        date: dateStr,
        account: 'Cash',
        debit: cashAmount,
        credit: 0,
        description: 'مبيعات نقدي',
        documentRef: newDocId,
      });
    }

    if (moneyGt(cardAmount, 0)) {
      entries.push({
        id: `LED-${now}-CRD`,
        date: dateStr,
        account: 'Bank',
        debit: cardAmount,
        credit: 0,
        description: 'مبيعات بطاقة بنكية / بريدي موب',
        documentRef: newDocId,
      });
    }

    if (moneyGt(newDebtFromSale, 0)) {
      entries.push({
        id: `LED-${now}-AR`,
        date: dateStr,
        account: 'AccountsReceivable',
        debit: newDebtFromSale,
        credit: 0,
        description: 'مبيعات ذمم مدينة',
        documentRef: newDocId,
      });
    }

    if (moneyGt(usedCreditBalance, 0)) {
      entries.push({
        id: `LED-${now}-UCB`,
        date: dateStr,
        account: 'AccountsReceivable',
        debit: usedCreditBalance,
        credit: 0,
        description: 'استخدام رصيد دائن',
        documentRef: newDocId,
      });
    }

    if (moneyGt(surplusToCredit, 0)) {
      entries.push({
        id: `LED-${now}-STC`,
        date: dateStr,
        account: 'AccountsReceivable',
        debit: 0,
        credit: surplusToCredit,
        description: 'رصيد دائن إضافي',
        documentRef: newDocId,
      });
    }
  }

  // [1] check sum(debit) === sum(credit)
  const totalDebit = sumMoney(entries.map(e => e.debit));
  const totalCredit = sumMoney(entries.map(e => e.credit));
  if (!moneyEq(totalDebit, totalCredit)) {
    throw new Error(`القيد غير متوازن: المدين ${totalDebit} والدائن ${totalCredit}`);
  }

  return entries.map(entry => ({
    ...entry,
    debitCents: toCents(entry.debit),
    creditCents: toCents(entry.credit),
  }));
}
