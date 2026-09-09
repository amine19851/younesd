import { describe, it, expect } from 'vitest';
import {
  toCents,
  fromCents,
  addCents,
  subCents,
  isWholeDinars,
} from '../../../core/financial/money';
import type { LedgerEntry, ErpDocument } from '../../../shared/types';
import type { FixedAsset, Loan, Expense } from '../../../shared/types/treasury';

describe('Treasury Integer Cents Migration', () => {
  it('computes cash and bank balances strictly in integer cents with zero precision drift', () => {
    const sampleLedger: LedgerEntry[] = [
      {
        id: 'L1',
        date: '2026-09-09',
        account: 'cash',
        debit: 1500,
        credit: 0,
        description: 'Initial cash',
      },
      {
        id: 'L2',
        date: '2026-09-09',
        account: 'Cash',
        debit: 0.1,
        credit: 0,
        description: 'Sub-unit test 1',
      },
      {
        id: 'L3',
        date: '2026-09-09',
        account: 'CASH',
        debit: 0.2,
        credit: 0,
        description: 'Sub-unit test 2',
      },
      {
        id: 'L4',
        date: '2026-09-09',
        account: 'bank',
        debit: 5000,
        credit: 0,
        description: 'Bank deposit',
      },
      {
        id: 'L5',
        date: '2026-09-09',
        account: 'Bank',
        debit: 0,
        credit: 1200,
        description: 'Bank withdrawal',
      },
    ];

    let cashCents = 0;
    let bankCents = 0;
    sampleLedger.forEach(entry => {
      const acc = (entry.account || '').toLowerCase();
      const debitCents =
        typeof entry.debitCents === 'number' ? entry.debitCents : toCents(Number(entry.debit) || 0);
      const creditCents =
        typeof entry.creditCents === 'number'
          ? entry.creditCents
          : toCents(Number(entry.credit) || 0);

      if (acc === 'cash') {
        cashCents = addCents(cashCents, subCents(debitCents, creditCents));
      } else if (acc === 'bank') {
        bankCents = addCents(bankCents, subCents(debitCents, creditCents));
      }
    });

    // In standard IEEE-754 float: 1500 + 0.1 + 0.2 = 1500.3000000000002
    // With integer cents: 150000 + 10 + 20 = 150030 cents => 1500.3 dinars exactly
    expect(cashCents).toBe(150030);
    expect(fromCents(cashCents)).toBe(1500.3);

    // Bank: 5000 - 1200 = 3800 dinars = 380000 cents
    expect(bankCents).toBe(380000);
    expect(fromCents(bankCents)).toBe(3800);
  });

  it('validates whole dinars predicate on treasury inputs', () => {
    // 500 dinars is whole dinars
    expect(isWholeDinars(toCents(500))).toBe(true);
    expect(isWholeDinars(toCents('1200'))).toBe(true);

    // Amounts with fractional centimes/piastres are not whole dinars
    expect(isWholeDinars(toCents(100.5))).toBe(false);
    expect(isWholeDinars(toCents('50.25'))).toBe(false);
  });

  it('constructs balanced ledger entries with explicit debitCents and creditCents', () => {
    const depositAmount = 2500;
    const amountCents = toCents(depositAmount);
    expect(isWholeDinars(amountCents)).toBe(true);

    const docId = 'DEP-test-123';
    const nowStr = '2026-09-09 10:00';

    const doc: ErpDocument = {
      id: docId,
      type: 'cash_deposit',
      date: nowStr,
      amount: depositAmount,
      amountCents,
      totalCents: amountCents,
      status: 'مكتملة',
      details: 'إيداع نقدي للبنك',
    };

    const entries: LedgerEntry[] = [
      {
        id: `TX-${docId}-1`,
        date: nowStr,
        account: 'bank',
        debit: depositAmount,
        debitCents: amountCents,
        credit: 0,
        creditCents: 0,
        description: 'إيداع نقدي للبنك',
        documentRef: docId,
      },
      {
        id: `TX-${docId}-2`,
        date: nowStr,
        account: 'cash',
        debit: 0,
        debitCents: 0,
        credit: depositAmount,
        creditCents: amountCents,
        description: 'إيداع نقدي للبنك',
        documentRef: docId,
      },
    ];

    expect(doc.amountCents).toBe(250000);
    expect(entries[0]!.debitCents).toBe(entries[1]!.creditCents);
    expect(entries[0]!.debitCents).toBe(250000);
    expect(entries[0]!.creditCents).toBe(0);
    expect(entries[1]!.debitCents).toBe(0);
  });

  it('supports explicit *Cents fields on treasury types', () => {
    const asset: FixedAsset = {
      id: 'FA-1',
      name: 'Printer',
      category: 'Hardware',
      purchaseDate: '2026-01-01',
      purchaseValue: 20000,
      purchaseValueCents: 2000000,
      salvageValue: 2000,
      salvageValueCents: 200000,
      usefulLifeMonths: 36,
      accumulatedDepreciation: 0,
      accumulatedDepreciationCents: 0,
      lastDepreciationDate: '2026-01-01',
      status: 'active',
    };

    const loan: Loan = {
      id: 'LN-1',
      employeeName: 'Ahmed',
      issueDate: '2026-02-01',
      totalAmount: 15000,
      totalAmountCents: 1500000,
      paidAmount: 5000,
      paidAmountCents: 500000,
      status: 'active',
      notes: 'advance',
    };

    const expense: Expense = {
      id: 'EXP-1',
      amount: 300,
      amountCents: 30000,
      date: '2026-03-01',
      notes: 'cleaning supplies',
      category: 'Maintenance',
      reference: 'INV-99',
    };

    expect(asset.purchaseValueCents).toBe(2000000);
    expect(loan.totalAmountCents).toBe(1500000);
    expect(expense.amountCents).toBe(30000);
  });
});
