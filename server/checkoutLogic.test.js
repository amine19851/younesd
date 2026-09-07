// globals: true in vitest config provides describe, it, expect
const { calculateCheckout, buildLedgerEntries } = require('./checkoutLogic');
const { toCents } = require('./money');

describe('checkoutLogic.js', () => {
  describe('calculateCheckout', () => {
    it('calculates cash sale correctly without customer', () => {
      const res = calculateCheckout({
        cartTotal: toCents(100),
        amountPaid: toCents(120),
        hasCustomer: false,
        paymentMethod: 'cash',
        creditMarkupPct: 0,
      });
      expect(res.effectiveTotal).toBe(10000);
      expect(res.changeDue).toBe(2000);
    });

    it('calculates credit sale correctly with markup', () => {
      const res = calculateCheckout({
        cartTotal: toCents(100),
        amountPaid: 0,
        hasCustomer: true,
        paymentMethod: 'credit',
        creditMarkupPct: 5, // 5%
        customerDebt: toCents(50),
        customerCreditBalance: 0,
      });
      expect(res.markupAmount).toBe(500); // 5% of 100 = 5
      expect(res.effectiveTotal).toBe(10500); // 105
      expect(res.newDebtFromSale).toBe(10500);
      expect(res.finalDebt).toBe(15500); // 50 + 105 = 155
      expect(res.finalCredit).toBe(0);
    });

    it('handles using credit balance to pay for credit sale', () => {
      const res = calculateCheckout({
        cartTotal: toCents(100),
        amountPaid: 0,
        hasCustomer: true,
        paymentMethod: 'credit',
        creditMarkupPct: 0,
        customerDebt: 0,
        customerCreditBalance: toCents(150),
      });
      expect(res.usedCreditBalance).toBe(10000);
      expect(res.newDebtFromSale).toBe(0);
      expect(res.finalCredit).toBe(5000); // 150 - 100
      expect(res.finalDebt).toBe(0);
    });
  });

  describe('buildLedgerEntries', () => {
    it('balances the ledger for a standard cash sale', () => {
      const entries = buildLedgerEntries({
        now: Date.now(),
        newDocId: 'DOC-1',
        isDebtSettlement: false,
        isNetReturn: false,
        advancePayment: 100,
        paymentMethod: 'cash',
        addChangeToCredit: false,
        effectiveTotal: 100,
        newDebtFromSale: 0,
        usedCreditBalance: 0,
        surplusToCredit: 0,
      });

      const totalDebit = entries.reduce((s, e) => s + e.debit, 0);
      const totalCredit = entries.reduce((s, e) => s + e.credit, 0);

      expect(totalDebit).toBe(totalCredit);
      expect(entries.length).toBe(2);
      expect(entries.find(e => e.account === 'Cash').debit).toBe(100);
      expect(entries.find(e => e.account === 'SalesRevenue').credit).toBe(100);
    });

    it('balances the ledger for a split payment sale (Cash + Bank)', () => {
      const entries = buildLedgerEntries({
        now: Date.now(),
        newDocId: 'DOC-SPLIT-1',
        isDebtSettlement: false,
        isNetReturn: false,
        advancePayment: 150,
        cardAmount: 150,
        paymentMethod: 'split',
        addChangeToCredit: false,
        effectiveTotal: 300,
        newDebtFromSale: 0,
        usedCreditBalance: 0,
        surplusToCredit: 0,
      });

      const totalDebit = entries.reduce((s, e) => s + e.debit, 0);
      const totalCredit = entries.reduce((s, e) => s + e.credit, 0);

      expect(totalDebit).toBe(totalCredit);
      expect(entries.find(e => e.account === 'Cash').debit).toBe(150);
      expect(entries.find(e => e.account === 'Bank').debit).toBe(150);
      expect(entries.find(e => e.account === 'SalesRevenue').credit).toBe(300);
    });

    it('balances the ledger for split payment with debt (Cash + Bank + AR)', () => {
      const entries = buildLedgerEntries({
        now: Date.now(),
        newDocId: 'DOC-SPLIT-2',
        isDebtSettlement: false,
        isNetReturn: false,
        advancePayment: 100,
        cardAmount: 100,
        paymentMethod: 'split',
        addChangeToCredit: false,
        effectiveTotal: 300,
        newDebtFromSale: 100,
        usedCreditBalance: 0,
        surplusToCredit: 0,
      });

      const totalDebit = entries.reduce((s, e) => s + e.debit, 0);
      const totalCredit = entries.reduce((s, e) => s + e.credit, 0);

      expect(totalDebit).toBe(totalCredit);
      expect(entries.find(e => e.account === 'Cash').debit).toBe(100);
      expect(entries.find(e => e.account === 'Bank').debit).toBe(100);
      expect(entries.find(e => e.account === 'AccountsReceivable').debit).toBe(100);
      expect(entries.find(e => e.account === 'SalesRevenue').credit).toBe(300);
    });
  });
});
