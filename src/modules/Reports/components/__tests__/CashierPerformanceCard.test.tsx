import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { CashierPerformanceCard } from '../CashierPerformanceCard';
import type { ErpDocument } from '../../../../shared/types';

describe('CashierPerformanceCard', () => {
  it('renders loading state', () => {
    render(<CashierPerformanceCard documents={[]} isLoading={true} />);
    expect(screen.getByText('جاري حساب أداء الكاشير...')).toBeDefined();
  });

  it('renders empty state when no transactions exist', () => {
    render(<CashierPerformanceCard documents={[]} isLoading={false} />);
    expect(screen.getByText('لا توجد بيانات موظفين')).toBeDefined();
  });

  it('renders table with cashier statistics correctly', () => {
    const docs: ErpDocument[] = [
      {
        id: 'doc-1',
        type: 'sale',
        status: 'completed',
        amount: 10000,
        cashier: 'أحمد',
        date: '2026-10-30',
      } as unknown as ErpDocument,
      {
        id: 'doc-2',
        type: 'sale',
        status: 'completed',
        amount: 5000,
        cashier: 'أحمد',
        date: '2026-10-30',
      } as unknown as ErpDocument,
      {
        id: 'doc-3',
        type: 'sale',
        status: 'completed',
        amount: 5000,
        cashier: 'سارة',
        date: '2026-10-30',
      } as unknown as ErpDocument,
      {
        id: 'doc-4',
        type: 'return',
        status: 'completed',
        amount: 1000,
        cashier: 'سارة',
        date: '2026-10-30',
      } as unknown as ErpDocument,
    ];

    render(<CashierPerformanceCard documents={docs} isLoading={false} />);

    expect(screen.getByText('تحليلات أداء الكاشير ونقاط البيع')).toBeDefined();
    expect(screen.getByText('أحمد')).toBeDefined();
    expect(screen.getByText('سارة')).toBeDefined();
  });
});
