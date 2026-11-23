import { describe, it, expect } from 'vitest';
import { escapeCsvField, escapeNumericId, generateExpensesListCsv } from '../exportExpensesCsv';
import type { Expense } from '../../../../shared/types/treasury';

describe('Expenses CSV Export Security & Formatting (Phase 2)', () => {
  it('escapes standard text fields and protects against formula injection', () => {
    expect(escapeCsvField('مصروف نظافة')).toBe('"مصروف نظافة"');
    expect(escapeCsvField('شراء "منظفات"')).toBe('"شراء ""منظفات"""');
    expect(escapeCsvField(5000)).toBe('"5000"');
    expect(escapeCsvField(null)).toBe('""');

    // Formula injection hardening
    expect(escapeCsvField('=cmd|/c calc')).toBe('"\'=cmd|/c calc"');
    expect(escapeCsvField('+12345')).toBe('"\'+12345"');
    expect(escapeCsvField('+eval(1)')).toBe('"\'+eval(1)"');
  });

  it('formats numeric identifiers cleanly', () => {
    expect(escapeNumericId('EXP-00123')).toBe('"=""EXP-00123"""');
    expect(escapeNumericId(null)).toBe('""');
    expect(escapeNumericId('—')).toBe('"—"');
  });

  it('generates valid CSV content with UTF-8 BOM, summary, and expense rows', () => {
    const expenses: Expense[] = [
      {
        id: 'EXP-101',
        amount: 3500,
        amountCents: 350000,
        date: '2026-11-23',
        category: 'صيانة',
        reference: 'صيانة دورية للميزان',
        paymentSource: 'safe',
        recipient: 'الفني رشيد',
        notes: 'ملاحظة خاصة',
      },
      {
        id: 'EXP-102',
        amount: 15000,
        amountCents: 1500000,
        date: '2026-11-23',
        category: 'إيجار',
        reference: 'إيجار المخزن',
        paymentSource: 'bank',
        recipient: 'مالك العقار',
        notes: '',
      },
    ];

    const csv = generateExpensesListCsv(expenses, {
      totalExpenses: 18500,
      todayExpenses: 18500,
      monthExpenses: 18500,
    });

    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('سجل المصاريف التشغيلية (Journal des Dépenses)');
    expect(csv).toContain('إجمالي المصاريف الكلية (د.ج)');
    expect(csv).toContain('18500');
    expect(csv).toContain('صيانة');
    expect(csv).toContain('الخزينة المركزية');
    expect(csv).toContain('الفني رشيد');
    expect(csv).toContain('الحساب البنكي');
    expect(csv).toContain('مالك العقار');
    expect(csv).toContain('EXP-101');
  });
});
