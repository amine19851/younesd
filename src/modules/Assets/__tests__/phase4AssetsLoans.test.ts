import { describe, it, expect } from 'vitest';
import {
  parseYearMonth,
  computeAssetDepreciation,
  estimateMonthlyDepreciation,
  buildBatchDepreciationPlan,
} from '../utils/depreciationEngine';
import {
  parseLoan,
  parseFixedAsset,
  parseDocument,
  parseLedgerEntry,
  parseExpense,
} from '../../../shared/utils/parseProduct';
import type { FixedAsset } from '../../../shared/types/treasury';

function makeAsset(overrides: Partial<FixedAsset> = {}): FixedAsset {
  return {
    id: 'AST-001',
    name: 'آلة قهوة',
    category: 'معدات وأجهزة',
    purchaseDate: '2024-01-01',
    purchaseValue: 120_000,
    purchaseValueCents: 12_000_000,
    salvageValue: 0,
    salvageValueCents: 0,
    usefulLifeMonths: 60,
    accumulatedDepreciation: 0,
    accumulatedDepreciationCents: 0,
    lastDepreciationDate: '2024-01-01',
    status: 'active',
    ...overrides,
  };
}

describe('Phase-4 Enhanced — Real Depreciation Engine (depreciationEngine.ts)', () => {
  it('parses YYYY-MM-DD directly into calendar month index without timezone drift', () => {
    expect(parseYearMonth('2025-01-01')).toBe(2025 * 12 + 0);
    expect(parseYearMonth('2025-01-31')).toBe(2025 * 12 + 0);
    expect(parseYearMonth('2025-12-31')).toBe(2025 * 12 + 11);
    expect(parseYearMonth('')).toBeNull();
    expect(parseYearMonth('invalid')).toBeNull();
  });

  it('computes exact monthly depreciation for a 5-year asset', () => {
    const asset = makeAsset({ purchaseValue: 120_000, usefulLifeMonths: 60 });
    const res = computeAssetDepreciation(asset, '2025-01-01');
    expect(res.monthsPassed).toBe(12);
    expect(res.depreciationForPeriod).toBe(24_000);
    expect(res.newAccumulated).toBe(24_000);
    expect(res.newStatus).toBe('active');
  });

  it('closes out rounding residual dinars when full useful life elapses', () => {
    // 100,000 / 12 = 8,333.33... month; if 91,667 accumulated after 11 months, 12th month closes remaining 8,333
    const asset = makeAsset({
      purchaseDate: '2025-01-01',
      purchaseValue: 100_000,
      salvageValue: 0,
      usefulLifeMonths: 12,
      accumulatedDepreciation: 91_667,
      lastDepreciationDate: '2025-12-01',
    });
    const res = computeAssetDepreciation(asset, '2026-01-05'); // 12 months from purchaseDate
    expect(res.depreciationForPeriod).toBe(8_333);
    expect(res.newAccumulated).toBe(100_000);
    expect(res.newStatus).toBe('disposed');
  });

  it('never depreciates more than remaining book value and marks asset disposed', () => {
    const asset = makeAsset({ accumulatedDepreciation: 110_000 });
    const res = computeAssetDepreciation(asset, '2030-01-01');
    expect(res.depreciationForPeriod).toBe(10_000);
    expect(res.newAccumulated).toBe(120_000);
    expect(res.newStatus).toBe('disposed');
  });

  it('returns 0 for a disposed asset, same-month check, or equal salvage/purchase values', () => {
    expect(
      computeAssetDepreciation(makeAsset({ status: 'disposed' }), '2025-01-01')
        .depreciationForPeriod
    ).toBe(0);
    expect(
      computeAssetDepreciation(makeAsset({ lastDepreciationDate: '2025-06-01' }), '2025-06-28')
        .depreciationForPeriod
    ).toBe(0);
    expect(
      computeAssetDepreciation(
        makeAsset({ purchaseValue: 50_000, salvageValue: 50_000 }),
        '2026-01-01'
      ).depreciationForPeriod
    ).toBe(0);
  });

  it('builds batch depreciation plan with exact Cents totals', () => {
    const a1 = makeAsset({ id: 'AST-1', purchaseValue: 120_000, usefulLifeMonths: 60 });
    const a2 = makeAsset({ id: 'AST-2', purchaseValue: 60_000, usefulLifeMonths: 60 });
    const a3 = makeAsset({ id: 'AST-3', status: 'disposed' });

    const plan = buildBatchDepreciationPlan([a1, a2, a3], '2025-01-15');
    expect(plan.today).toBe('2025-01-15');
    expect(plan.items).toHaveLength(2);
    expect(plan.totalDepreciationAmount).toBe(36_000); // 24,000 + 12,000
    expect(plan.totalDepreciationAmountCents).toBe(3_600_000);
    expect(plan.updatedAssets[0]?.accumulatedDepreciationCents).toBe(2_400_000);
    expect(plan.updatedAssets[2]?.status).toBe('disposed');
    expect(estimateMonthlyDepreciation(a1)).toBe(2_000);
  });
});

describe('Phase-4 Enhanced — Authoritative Cents Parsing (parseLoan / parseFixedAsset / parseExpense)', () => {
  it('derives Dinar values from Cents and preserves fallback amounts safely', () => {
    const loan = parseLoan({
      id: 'LN-1',
      employeeName: 'كريم',
      issueDate: '2026-01-01',
      totalAmount: 1, // stale float ignored when Cents present
      totalAmountCents: 2_500_000,
      paidAmountCents: 2_500_000,
    });
    expect(loan.totalAmount).toBe(25_000);
    expect(loan.paidAmount).toBe(25_000);
    expect(loan.status).toBe('paid');

    const asset = parseFixedAsset({
      id: 'AST-1',
      name: 'رفوف',
      purchaseValueCents: 8_000_000,
      salvageValueCents: 500_000,
      accumulatedDepreciationCents: 1_000_000,
    });
    expect(asset.purchaseValue).toBe(80_000);
    expect(asset.salvageValue).toBe(5_000);
    expect(asset.accumulatedDepreciation).toBe(10_000);

    const docFallback = parseDocument({
      id: 'DOC-1',
      type: 'loan_issue',
      date: '2026-01-01',
      amount: 15_000,
    });
    expect(docFallback.amount).toBe(15_000);
    expect(docFallback.amountCents).toBe(1_500_000);

    const ledgerFallback = parseLedgerEntry({
      id: 'LED-1',
      date: '2026-01-01',
      account: 'safe',
      debit: 5_000,
      credit: 0,
      description: 'test',
    });
    expect(ledgerFallback.debit).toBe(5_000);
    expect(ledgerFallback.debitCents).toBe(500_000);

    const exp = parseExpense({
      id: 'EXP-1',
      amountCents: 150_000,
      date: '2026-01-01',
      paymentSource: 'bank',
    });
    expect(exp.amount).toBe(1_500);
    expect(exp.paymentSource).toBe('bank');
  });
});
