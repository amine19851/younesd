import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { PaymentMethodsChart } from '../PaymentMethodsChart';
import type { ErpDocument } from '../../../../shared/types';

// Mock ResizeObserver for Recharts
global.ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};

describe('PaymentMethodsChart', () => {
  it('renders loading state', () => {
    render(<PaymentMethodsChart documents={[]} isLoading={true} />);
    expect(screen.getByText('جاري تحليل طرق الدفع...')).toBeDefined();
  });

  it('renders empty state when no transactions exist', () => {
    render(<PaymentMethodsChart documents={[]} isLoading={false} />);
    expect(screen.getByText('لا توجد حركات تحصيل')).toBeDefined();
  });

  it('calculates cash, card, and credit totals accurately', () => {
    const docs: ErpDocument[] = [
      {
        id: 'doc-1',
        type: 'sale',
        status: 'completed',
        amount: 5000,
        metadata: JSON.stringify({ paymentMethod: 'cash' }),
        date: '2026-10-30',
      } as unknown as ErpDocument,
      {
        id: 'doc-2',
        type: 'sale',
        status: 'completed',
        amount: 3000,
        metadata: { paymentMethod: 'card' },
        date: '2026-10-30',
      } as unknown as ErpDocument,
      {
        id: 'doc-3',
        type: 'sale',
        status: 'completed',
        amount: 2000,
        metadata: { paymentMethod: 'credit' },
        date: '2026-10-30',
      } as unknown as ErpDocument,
      {
        id: 'doc-4',
        type: 'sale',
        status: 'cancelled',
        amount: 10000,
        metadata: { paymentMethod: 'cash' },
        date: '2026-10-30',
      } as unknown as ErpDocument,
    ];

    const { container } = render(<PaymentMethodsChart documents={docs} isLoading={false} />);

    expect(screen.getByText('توزيع طرق التحصيل والسداد')).toBeDefined();
    expect(screen.getByText('دفع نقدي')).toBeDefined();
    expect(screen.getByText('بطاقة بنكية')).toBeDefined();
    expect(screen.getByText('بيع بالآجل (ديون)')).toBeDefined();
    expect(screen.getByText('50%')).toBeDefined();
    expect(screen.getByText('30%')).toBeDefined();
    expect(screen.getByText('20%')).toBeDefined();
    const ltrContainer = container.querySelector('[dir="ltr"]');
    expect(ltrContainer).not.toBeNull();
  });
});
