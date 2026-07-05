import { LedgerEntry } from '../../shared/types';
import { roundMoney, subMoney, moneyGt, sumMoney, moneyEq } from './money';

export interface LedgerBuilderInput {
  now: number;
  newDocId: string;
  isDebtSettlement: boolean;
  isNetReturn: boolean;
  advancePayment: number;
  paymentMethod: 'cash' | 'credit';
  addChangeToCredit: boolean;
  effectiveTotal: number;
  newDebtFromSale: number;
  usedCreditBalance: number;
  surplusToCredit: number;
}

export function buildLedgerEntries(input: LedgerBuilderInput): LedgerEntry[] {
  const { now, newDocId, isDebtSettlement, isNetReturn, paymentMethod, addChangeToCredit } = input;

  const advancePayment = roundMoney(input.advancePayment);
  const effectiveTotal = roundMoney(input.effectiveTotal);
  const newDebtFromSale = roundMoney(input.newDebtFromSale);
  const usedCreditBalance = roundMoney(input.usedCreditBalance);

  let surplusToCredit = roundMoney(input.surplusToCredit);

  // Adjust for addChangeToCredit
  if (!isNetReturn && !isDebtSettlement && paymentMethod === 'cash') {
    if (moneyGt(advancePayment, effectiveTotal) && addChangeToCredit) {
      surplusToCredit = subMoney(advancePayment, effectiveTotal);
    }
  }

  if (isDebtSettlement) {
    surplusToCredit = advancePayment;
  }

  const dateStr = new Date(now).toISOString();
  let entries: LedgerEntry[] = [];

  if (isDebtSettlement) {
    entries = [
      {
        id: `LED-${now}-1`,
        date: dateStr,
        account: 'Cash',
        debit: advancePayment,
        credit: 0,
        description: 'تسديد',
        documentRef: newDocId,
      },
      {
        id: `LED-${now}-2`,
        date: dateStr,
        account: 'AccountsReceivable',
        debit: 0,
        credit: advancePayment,
        description: 'تسديد',
        documentRef: newDocId,
      },
    ];
  } else if (isNetReturn) {
    entries = [
      {
        id: `LED-${now}-1`,
        date: dateStr,
        account: 'AccountsReceivable',
        debit: 0,
        credit: effectiveTotal,
        description: 'إرجاع مبيعات (رصيد دائن)',
        documentRef: newDocId,
      },
      {
        id: `LED-${now}-2`,
        date: dateStr,
        account: 'SalesRevenue',
        debit: effectiveTotal,
        credit: 0,
        description: 'إرجاع مبيعات',
        documentRef: newDocId,
      },
    ];
  } else {
    // Normal Sale
    let cashAmount = advancePayment;

    if (paymentMethod === 'cash' && !addChangeToCredit && moneyGt(cashAmount, effectiveTotal)) {
      cashAmount = effectiveTotal;
    }

    entries.push({
      id: `LED-${now}-SR`,
      date: dateStr,
      account: 'SalesRevenue',
      debit: 0,
      credit: effectiveTotal,
      description: 'مبيعات نقاط البيع',
      documentRef: newDocId,
    });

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

  return entries;
}
