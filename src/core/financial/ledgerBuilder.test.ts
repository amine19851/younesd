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
});
