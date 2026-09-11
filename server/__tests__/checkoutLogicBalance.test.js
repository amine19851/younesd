const { buildLedgerEntries } = require('../checkoutLogic');

describe('buildLedgerEntries - balance check uses integer cents', () => {
  it('throws when entries are unbalanced (cash sale)', () => {
    expect(() =>
      buildLedgerEntries({
        now: Date.now(),
        newDocId: 'TEST-001',
        isDebtSettlement: false,
        isNetReturn: false,
        advancePayment: 1000,
        paymentMethod: 'cash',
        addChangeToCredit: false,
        effectiveTotal: 1001, // unbalanced by 1 cent
        newDebtFromSale: 0,
        usedCreditBalance: 0,
        surplusToCredit: 0,
        cardAmount: 0,
      })
    ).toThrow('غير متوازن');
  });

  it('does NOT throw for perfectly balanced cash sale', () => {
    expect(() =>
      buildLedgerEntries({
        now: Date.now(),
        newDocId: 'TEST-002',
        isDebtSettlement: false,
        isNetReturn: false,
        advancePayment: 1000,
        paymentMethod: 'cash',
        addChangeToCredit: false,
        effectiveTotal: 1000,
        newDebtFromSale: 0,
        usedCreditBalance: 0,
        surplusToCredit: 0,
        cardAmount: 0,
      })
    ).not.toThrow();
  });
});
