import { describe, it, expect } from 'vitest';
import { buildLedgerEntries } from './ledgerBuilder';

describe('ledgerBuilder', () => {
  const baseInput = {
    now: 123456,
    newDocId: 'DOC-123',
    isDebtSettlement: false,
    isNetReturn: false,
    advancePayment: 0,
    paymentMethod: 'cash' as const,
    addChangeToCredit: false,
    effectiveTotal: 0,
    newDebtFromSale: 0,
    usedCreditBalance: 0,
    surplusToCredit: 0,
  };

  it('كاش بلا زبون/استلام 0 (treated as exact payment beforehand)', () => {
    // advancePayment becomes effectiveTotal before calling
    const entries = buildLedgerEntries({
      ...baseInput,
      effectiveTotal: 100,
      advancePayment: 100,
    });
    const debit = entries.reduce((s, e) => s + e.debit, 0);
    const credit = entries.reduce((s, e) => s + e.credit, 0);
    expect(debit).toBe(credit);
    expect(debit).toBe(100);
    expect(entries.reduce((s, e) => s + (e.debitCents || 0), 0)).toBe(10000);
    expect(entries.reduce((s, e) => s + (e.creditCents || 0), 0)).toBe(10000);
  });

  it('كاش جزئي', () => {
    const entries = buildLedgerEntries({
      ...baseInput,
      effectiveTotal: 200,
      advancePayment: 50,
      newDebtFromSale: 150,
    });
    const debit = entries.reduce((s, e) => s + e.debit, 0);
    const credit = entries.reduce((s, e) => s + e.credit, 0);
    expect(debit).toBe(credit);
    expect(debit).toBe(200);
  });

  it('آجل جزئي', () => {
    const entries = buildLedgerEntries({
      ...baseInput,
      paymentMethod: 'credit',
      effectiveTotal: 300,
      advancePayment: 100,
      newDebtFromSale: 200,
    });
    const debit = entries.reduce((s, e) => s + e.debit, 0);
    const credit = entries.reduce((s, e) => s + e.credit, 0);
    expect(debit).toBe(credit);
    expect(debit).toBe(300);
  });

  it('آجل باستخدام رصيد دائن', () => {
    const entries = buildLedgerEntries({
      ...baseInput,
      paymentMethod: 'credit',
      effectiveTotal: 250,
      advancePayment: 0,
      usedCreditBalance: 100,
      newDebtFromSale: 150,
    });
    const debit = entries.reduce((s, e) => s + e.debit, 0);
    const credit = entries.reduce((s, e) => s + e.credit, 0);
    expect(debit).toBe(credit);
    expect(debit).toBe(250);
  });

  it('تسديد دين', () => {
    const entries = buildLedgerEntries({
      ...baseInput,
      isDebtSettlement: true,
      advancePayment: 500,
    });
    const debit = entries.reduce((s, e) => s + e.debit, 0);
    const credit = entries.reduce((s, e) => s + e.credit, 0);
    expect(debit).toBe(credit);
    expect(debit).toBe(500);
  });

  it('إرجاع', () => {
    const entries = buildLedgerEntries({
      ...baseInput,
      isNetReturn: true,
      effectiveTotal: 150,
    });
    const debit = entries.reduce((s, e) => s + e.debit, 0);
    const credit = entries.reduce((s, e) => s + e.credit, 0);
    expect(debit).toBe(credit);
    expect(debit).toBe(150);
  });

  describe('دفع مختلط (split payment)', () => {
    it('دفع كامل: كاش 100 + بطاقة 200 = 300', () => {
      const entries = buildLedgerEntries({
        ...baseInput,
        paymentMethod: 'split',
        effectiveTotal: 300,
        advancePayment: 100,
        cardAmount: 200,
      });
      const debit = entries.reduce((s, e) => s + e.debit, 0);
      const credit = entries.reduce((s, e) => s + e.credit, 0);
      expect(debit).toBe(credit);
      expect(debit).toBe(300);

      const cashEntry = entries.find(e => e.account === 'Cash');
      const bankEntry = entries.find(e => e.account === 'Bank');
      const salesEntry = entries.find(e => e.account === 'SalesRevenue');

      expect(cashEntry?.debit).toBe(100);
      expect(bankEntry?.debit).toBe(200);
      expect(salesEntry?.credit).toBe(300);
    });

    it('دفع مختلط مع متبقي كدين: كاش 50 + بطاقة 100 + دين 150 = 300', () => {
      const entries = buildLedgerEntries({
        ...baseInput,
        paymentMethod: 'split',
        effectiveTotal: 300,
        advancePayment: 50,
        cardAmount: 100,
        newDebtFromSale: 150,
      });
      const debit = entries.reduce((s, e) => s + e.debit, 0);
      const credit = entries.reduce((s, e) => s + e.credit, 0);
      expect(debit).toBe(credit);
      expect(debit).toBe(300);

      const arEntry = entries.find(e => e.account === 'AccountsReceivable');
      expect(arEntry?.debit).toBe(150);
    });

    it('دفع مختلط مع صرف مرجع: كاش 200 + بطاقة 150 على فاتورة 300', () => {
      const entries = buildLedgerEntries({
        ...baseInput,
        paymentMethod: 'split',
        effectiveTotal: 300,
        advancePayment: 200,
        cardAmount: 150,
      });
      const debit = entries.reduce((s, e) => s + e.debit, 0);
      const credit = entries.reduce((s, e) => s + e.credit, 0);
      expect(debit).toBe(credit);
      expect(debit).toBe(300);

      const cashEntry = entries.find(e => e.account === 'Cash');
      const bankEntry = entries.find(e => e.account === 'Bank');
      expect(cashEntry?.debit).toBe(150); // 200 - 50 change
      expect(bankEntry?.debit).toBe(150);
    });

    it('بيع آجل مع هامش بيع آجل: يقسم الدائن بين SalesRevenue و CreditMarkup', () => {
      const entries = buildLedgerEntries({
        ...baseInput,
        paymentMethod: 'credit',
        effectiveTotal: 1030,
        advancePayment: 400,
        newDebtFromSale: 630,
        markupAmount: 30,
      });
      const debit = entries.reduce((s, e) => s + e.debit, 0);
      const credit = entries.reduce((s, e) => s + e.credit, 0);
      expect(debit).toBe(credit);
      expect(debit).toBe(1030);

      const salesEntry = entries.find(e => e.account === 'SalesRevenue');
      expect(salesEntry?.credit).toBe(1000); // 1030 - 30

      const markupEntry = entries.find(e => e.account === 'CreditMarkup');
      expect(markupEntry?.credit).toBe(30);
      expect(markupEntry?.description).toBe('هامش بيع آجل');
    });
  });
});
