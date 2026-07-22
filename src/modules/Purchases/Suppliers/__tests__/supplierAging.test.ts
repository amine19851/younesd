import { describe, it, expect } from 'vitest';
import {
  computeSupplierBalance,
  computeAging,
  buildSupplierStatement,
  ageInDays,
} from '../utils/supplierLedger';
import { sumMoney } from '../../../../core/financial/money';

const asOf = '2026-07-01T09:00:00.000Z';
const daysAgo = (n: number) => new Date(Date.parse(asOf) - n * 86_400_000).toISOString();
const inv = (id: string, amount: number, ageDays: number) => ({
  id,
  amount,
  issueDate: daysAgo(ageDays),
  dueDate: daysAgo(ageDays),
});
const cr = (id: string, amount: number, ageDays = 0) => ({ id, amount, date: daysAgo(ageDays) });

describe('supplier ledger & aging', () => {
  it('الدين مشتق = فواتير − دفعات − مرتجعات', () => {
    expect(computeSupplierBalance([inv('i1', 1000, 10)], [cr('p1', 300)], [cr('r1', 200)])).toBe(
      500
    );
  });

  it('دفعة جزئية توزَّع FIFO على الأقدم', () => {
    const a = computeAging([inv('i1', 1000, 75), inv('i2', 1000, 10)], [cr('p1', 1000)], [], asOf);
    expect(a.d90_plus).toBe(0);
    expect(a.d61_90).toBe(0);
    expect(a.d0_30).toBe(1000);
  });

  it('مرتجع يخصم قبل التقادم', () => {
    expect(computeAging([inv('i1', 500, 95)], [], [cr('r1', 200)], asOf).d90_plus).toBe(300);
  });

  it('فواتير عبر buckets مختلفة', () => {
    const a = computeAging(
      [inv('i1', 100, 5), inv('i2', 100, 45), inv('i3', 100, 75), inv('i4', 100, 120)],
      [],
      [],
      asOf
    );
    expect(a).toEqual({ d0_30: 100, d31_60: 100, d61_90: 100, d90_plus: 100 });
  });

  it('حدود التاريخ بتوقيت الجزائر', () => {
    expect(ageInDays(daysAgo(30), asOf)).toBe(30);
    expect(ageInDays(daysAgo(31), asOf)).toBe(31);
    expect(ageInDays(daysAgo(61), asOf)).toBe(61);
    expect(ageInDays(daysAgo(91), asOf)).toBe(91);
  });

  it('تسوية: Σ buckets === إجمالي المفتوح', () => {
    const invs = [inv('i1', 333.33, 10), inv('i2', 666.67, 70)];
    const a = computeAging(invs, [cr('p1', 100)], [], asOf);
    const total = computeSupplierBalance(invs, [cr('p1', 100)], []);
    expect(sumMoney([a.d0_30, a.d31_60, a.d61_90, a.d90_plus])).toBe(total);
  });

  it('awkward rounding values proving no float drift', () => {
    // 3 invoices of 33.33 -> 99.99 exactly. Float math might yield 99.98999999999999
    const invs = [inv('i1', 33.33, 5), inv('i2', 33.33, 40), inv('i3', 33.33, 70)];
    const a = computeAging(invs, [], [], asOf);
    const total = computeSupplierBalance(invs, [], []);
    expect(sumMoney([a.d0_30, a.d31_60, a.d61_90, a.d90_plus])).toBe(total);
    expect(total).toBe(99.99);
    expect(a.d0_30).toBe(33.33);
    expect(a.d31_60).toBe(33.33);
    expect(a.d61_90).toBe(33.33);
  });

  it('حالات الحافة: overpayment ودين صفر', () => {
    expect(computeAging([inv('i1', 100, 40)], [cr('p1', 500)], [], asOf)).toEqual({
      d0_30: 0,
      d31_60: 0,
      d61_90: 0,
      d90_plus: 0,
    });
    expect(computeSupplierBalance([], [], [])).toBe(0);
  });

  it('الرصيد الجاري في الدفتر = الدين المشتق', () => {
    const st = buildSupplierStatement([inv('i1', 1000, 20)], [cr('p1', 400, 5)], [], asOf);
    expect(st.rows.at(-1)!.runningBalance).toBe(st.totalDebt);
    expect(st.totalDebt).toBe(600);
  });
});
