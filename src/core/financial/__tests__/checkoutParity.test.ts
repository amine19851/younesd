import { describe, it, expect } from 'vitest';
import { calculateCheckout as calculateClientCheckout, type CheckoutInput } from '../checkoutMath';
import { toCents } from '../money';
// @ts-expect-error Server module lacks TypeScript declarations
import { calculateCheckout as calculateServerCheckout } from '../../../../server/checkoutLogic';

describe('CREDIT-MARKUP-1b: Parity between Client checkoutMath and Server checkoutLogic', () => {
  const fixtures: Array<{
    name: string;
    input: CheckoutInput;
  }> = [
    {
      name: '1. Full cash sale with customer -> 0 markup, 0 debt',
      input: {
        cartTotal: 1000,
        amountPaid: 1000,
        hasCustomer: true,
        paymentMethod: 'cash',
        creditMarkupPct: 5,
        customerDebt: 0,
        customerCreditBalance: 0,
      },
    },
    {
      name: '2. Partial cash payment -> markup on unpaid principal only',
      input: {
        cartTotal: 1000,
        amountPaid: 400,
        hasCustomer: true,
        paymentMethod: 'cash',
        creditMarkupPct: 5,
        customerDebt: 0,
        customerCreditBalance: 0,
      },
    },
    {
      name: '3. Full credit sale -> markup on full principal',
      input: {
        cartTotal: 1000,
        amountPaid: 0,
        hasCustomer: true,
        paymentMethod: 'credit',
        creditMarkupPct: 5,
        customerDebt: 500,
        customerCreditBalance: 0,
      },
    },
    {
      name: '4. Prepaid credit balance consumed first before credit markup',
      input: {
        cartTotal: 1000,
        amountPaid: 200,
        hasCustomer: true,
        paymentMethod: 'credit',
        creditMarkupPct: 10,
        customerDebt: 0,
        customerCreditBalance: 300,
      },
    },
    {
      name: '5. Rounding edge case with sub-dinar fractional centimes and fractional pct',
      input: {
        cartTotal: 333.33,
        amountPaid: 100,
        hasCustomer: true,
        paymentMethod: 'credit',
        creditMarkupPct: 3.33,
        customerDebt: 0,
        customerCreditBalance: 0,
      },
    },
    {
      name: '6. Zero percent markup (0%) -> 0 markup, principal remains unchanged',
      input: {
        cartTotal: 1000,
        amountPaid: 0,
        hasCustomer: true,
        paymentMethod: 'credit',
        creditMarkupPct: 0,
        customerDebt: 0,
        customerCreditBalance: 0,
      },
    },
    {
      name: '7. 100% markup rate -> markup equals 100% of unpaid principal',
      input: {
        cartTotal: 500,
        amountPaid: 0,
        hasCustomer: true,
        paymentMethod: 'credit',
        creditMarkupPct: 100,
        customerDebt: 0,
        customerCreditBalance: 0,
      },
    },
    {
      name: '8. Return / refund mode -> strictly 0 markup',
      input: {
        cartTotal: 500,
        amountPaid: 500,
        hasCustomer: true,
        paymentMethod: 'cash',
        creditMarkupPct: 5,
        customerDebt: 0,
        customerCreditBalance: 0,
        isReturn: true,
      },
    },
    {
      name: '9. No customer selected -> strictly 0 markup',
      input: {
        cartTotal: 1000,
        amountPaid: 1200,
        hasCustomer: false,
        paymentMethod: 'cash',
        creditMarkupPct: 5,
        customerDebt: 0,
        customerCreditBalance: 0,
      },
    },
    {
      name: '10. Split payment method with debt -> markup applies to remaining unpaid',
      input: {
        cartTotal: 1000,
        amountPaid: 600,
        hasCustomer: true,
        paymentMethod: 'split',
        creditMarkupPct: 10,
        customerDebt: 200,
        customerCreditBalance: 0,
      },
    },
  ];

  fixtures.forEach(({ name, input }) => {
    it(`Parity: ${name}`, () => {
      const clientRes = calculateClientCheckout(input);

      const serverRes = calculateServerCheckout({
        cartTotal: toCents(input.cartTotal),
        amountPaid: toCents(input.amountPaid),
        hasCustomer: input.hasCustomer,
        paymentMethod: input.paymentMethod,
        creditMarkupPct: input.creditMarkupPct,
        customerDebt: toCents(input.customerDebt || 0),
        customerCreditBalance: toCents(input.customerCreditBalance || 0),
        isReturn: input.isReturn,
      });

      const clientMarkupCents = toCents(clientRes.markupAmount);
      const clientEffectiveTotalCents = toCents(clientRes.effectiveTotal);
      const clientNewDebtCents = toCents(clientRes.newDebtFromSale);

      expect(clientMarkupCents).toBe(serverRes.markupAmount);
      expect(clientEffectiveTotalCents).toBe(serverRes.effectiveTotal);
      expect(clientNewDebtCents).toBe(serverRes.newDebtFromSale);
    });
  });

  describe('Prepaid Balance on Cash Payment (Current Behavior Pinning)', () => {
    it('Cash underpayment consumes customer credit balance before computing debt/markup', () => {
      // Cart: 1000 DZD, Cash Tendered: 400 DZD, Customer Credit Balance: 300 DZD, Markup: 5%
      // 1000 - 400 = 600 unpaid.
      // Customer credit balance 300 consumed -> remainingToPay = 300.
      // Markup = 5% of 300 = 15 DZD (1500 cents).
      // Effective Total = 1015 DZD (101500 cents).
      // New Debt = 300 + 15 = 315 DZD (31500 cents).
      const clientRes = calculateClientCheckout({
        cartTotal: 1000,
        amountPaid: 400,
        hasCustomer: true,
        paymentMethod: 'cash',
        customerCreditBalance: 300,
        creditMarkupPct: 5,
      });

      const serverRes = calculateServerCheckout({
        cartTotal: toCents(1000),
        amountPaid: toCents(400),
        hasCustomer: true,
        paymentMethod: 'cash',
        customerCreditBalance: toCents(300),
        creditMarkupPct: 5,
      });

      expect(clientRes.usedCreditBalance).toBe(300);
      expect(toCents(clientRes.usedCreditBalance)).toBe(serverRes.usedCreditBalance);
      expect(toCents(clientRes.markupAmount)).toBe(serverRes.markupAmount);
      expect(toCents(clientRes.effectiveTotal)).toBe(serverRes.effectiveTotal);
      expect(toCents(clientRes.newDebtFromSale)).toBe(serverRes.newDebtFromSale);
      expect(serverRes.usedCreditBalance).toBe(30000);
      expect(serverRes.markupAmount).toBe(1500);
      expect(serverRes.effectiveTotal).toBe(101500);
      expect(serverRes.newDebtFromSale).toBe(31500);
    });

    it('Cash underpayment fully covered by prepaid credit balance leaves 0 debt and 0 markup', () => {
      // Cart: 1000 DZD, Cash Tendered: 600 DZD, Customer Credit Balance: 500 DZD, Markup: 10%
      // 1000 - 600 = 400 unpaid.
      // Customer credit balance covers 400 -> remainingToPay = 0.
      // Markup = 0 DZD.
      // Effective Total = 1000 DZD.
      // New Debt = 0 DZD.
      // Remaining Customer Credit Balance = 100 DZD.
      const clientRes = calculateClientCheckout({
        cartTotal: 1000,
        amountPaid: 600,
        hasCustomer: true,
        paymentMethod: 'cash',
        customerCreditBalance: 500,
        creditMarkupPct: 10,
      });

      const serverRes = calculateServerCheckout({
        cartTotal: toCents(1000),
        amountPaid: toCents(600),
        hasCustomer: true,
        paymentMethod: 'cash',
        customerCreditBalance: toCents(500),
        creditMarkupPct: 10,
      });

      expect(clientRes.usedCreditBalance).toBe(400);
      expect(toCents(clientRes.usedCreditBalance)).toBe(serverRes.usedCreditBalance);
      expect(serverRes.usedCreditBalance).toBe(40000);
      expect(serverRes.markupAmount).toBe(0);
      expect(serverRes.effectiveTotal).toBe(100000);
      expect(serverRes.newDebtFromSale).toBe(0);
      expect(serverRes.finalCredit).toBe(10000);
    });
  });
});
