import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { DailySalesTrendChart } from '../DailySalesTrendChart';
import type { ErpDocument } from '../../../../shared/types';

// Mock ResizeObserver for Recharts
global.ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};

describe('DailySalesTrendChart', () => {
  it('renders loading state', () => {
    render(<DailySalesTrendChart documents={[]} isLoading={true} />);
    expect(screen.getByText('جاري رسم مسار المبيعات...')).toBeDefined();
  });

  it('renders empty state when no sales exist', () => {
    render(<DailySalesTrendChart documents={[]} isLoading={false} />);
    expect(screen.getByText('لا توجد مبيعات في الفترة')).toBeDefined();
  });

  it('renders chart container when valid documents exist', () => {
    const docs: ErpDocument[] = [
      {
        id: 'doc-1',
        type: 'sale',
        status: 'completed',
        amount: 1500,
        date: '2026-10-28T10:00:00Z',
      } as unknown as ErpDocument,
      {
        id: 'doc-2',
        type: 'sale',
        status: 'completed',
        amount: 2500,
        date: '2026-10-29T11:00:00Z',
      } as unknown as ErpDocument,
      {
        id: 'doc-3',
        type: 'return',
        status: 'completed',
        amount: 500,
        date: '2026-10-29T12:00:00Z',
      } as unknown as ErpDocument,
    ];

    const { container } = render(<DailySalesTrendChart documents={docs} isLoading={false} />);
    expect(screen.getByText('مسار المبيعات اليومية')).toBeDefined();
    expect(
      screen.getByText('تطور صافي الإيرادات اليومية وحجم النشاط خلال الفترة المحددة')
    ).toBeDefined();
    const ltrContainer = container.querySelector('[dir="ltr"]');
    expect(ltrContainer).not.toBeNull();
  });
});
