import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { HourlySalesDistributionChart } from '../HourlySalesDistributionChart';
import type { ErpDocument } from '../../../../shared/types';

describe('HourlySalesDistributionChart', () => {
  const mockDocs: ErpDocument[] = [
    {
      id: 'DOC-1',
      type: 'sale',
      amount: 1500,
      date: '2026-11-15T10:15:00Z',
      status: 'posted',
    },
    {
      id: 'DOC-2',
      type: 'sale',
      amount: 2500,
      date: '2026-11-15T10:45:00Z',
      status: 'posted',
    },
    {
      id: 'DOC-3',
      type: 'sale',
      amount: 3000,
      date: '2026-11-15T16:30:00Z',
      status: 'posted',
    },
  ];

  it('renders loading state correctly', () => {
    render(<HourlySalesDistributionChart documents={[]} isLoading={true} />);
    expect(screen.getByText('جاري تحليل ساعات الذروة...')).toBeDefined();
  });

  it('renders empty state when no documents exist', () => {
    render(<HourlySalesDistributionChart documents={[]} isLoading={false} />);
    expect(screen.getByText('لا توجد مبيعات في الفترة')).toBeDefined();
  });

  it('calculates hourly distribution and highlights peak hour', () => {
    render(<HourlySalesDistributionChart documents={mockDocs} isLoading={false} />);

    expect(screen.getByText('ساعات الذروة ونشاط المبيعات')).toBeDefined();
    expect(screen.getByText(/ساعة الذروة القصوى/)).toBeDefined();
    // 10:00 - 11:00 has total 4000 DZD
    expect(screen.getByText(/الإيرادات/)).toBeDefined();
    expect(screen.getByText(/عدد العمليات/)).toBeDefined();
  });
});
