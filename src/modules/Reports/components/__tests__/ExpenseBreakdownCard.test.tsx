import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ExpenseBreakdownCard } from '../ExpenseBreakdownCard';
import { useStore, type AppState } from '../../../../store/useStore';
import type { Expense } from '../../../../shared/types/treasury';

vi.mock('../../../../store/useStore', () => ({
  useStore: vi.fn(),
}));

describe('ExpenseBreakdownCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const mockExpenses: Expense[] = [
    {
      id: 'EXP-1',
      date: '2026-11-15T09:00:00Z',
      amount: 10000,
      category: 'إيجار',
      reference: 'إيجار المحل',
      notes: '',
    },
    {
      id: 'EXP-2',
      date: '2026-11-15T12:00:00Z',
      amount: 5000,
      category: 'كهرباء وفواتير',
      reference: 'فاتورة سونلغاز',
      notes: '',
    },
  ];

  it('renders empty state when there are no expenses', () => {
    vi.mocked(useStore).mockImplementation(selector =>
      selector({
        expenses: [],
      } as unknown as AppState)
    );

    render(<ExpenseBreakdownCard grossProfit={50000} totalExpenses={0} netProfit={50000} />);

    expect(screen.getByText('هيكل المصروفات وصافي الربح')).toBeDefined();
    expect(screen.getByText('لا توجد مصاريف مسجلة')).toBeDefined();
  });

  it('renders expense categories and financial metrics correctly', () => {
    vi.mocked(useStore).mockImplementation(selector =>
      selector({
        expenses: mockExpenses,
      } as unknown as AppState)
    );

    render(
      <ExpenseBreakdownCard
        grossProfit={50000}
        totalExpenses={15000}
        netProfit={35000}
        filters={{ from: '2026-11-01', to: '2026-11-30' }}
      />
    );

    expect(screen.getByText('إيجار')).toBeDefined();
    expect(screen.getByText('كهرباء وفواتير')).toBeDefined();
    expect(screen.getByText('نسبة استهلاك المصاريف من مجمل الربح:')).toBeDefined();
  });
});
