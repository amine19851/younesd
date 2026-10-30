import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import ReportsPage from '../index';
import * as useReportHook from '../../../hooks/useReport';

vi.mock('../../../hooks/useReport');
vi.mock('../components/InvoicesTab', () => ({
  InvoicesTab: () => <div data-testid="invoices-tab">محتوى سجل الفواتير والمبيعات</div>,
}));

// Mock ResizeObserver for Recharts
global.ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};

describe('ReportsPage Smoke Test', () => {
  it('renders loading states initially', () => {
    vi.spyOn(useReportHook, 'useReport').mockReturnValue({
      data: null,
      isLoading: true,
      error: null,
      refetch: vi.fn(),
    });

    render(<ReportsPage />);
    expect(screen.getByText('التقارير التحليلية')).toBeDefined();
  });

  it('renders empty states when no data is returned', () => {
    vi.spyOn(useReportHook, 'useReport').mockImplementation((fetcher: { name: string }) => {
      // Mock different responses based on fetcher to simulate empty
      if (fetcher.name === 'fetchSummary')
        return {
          data: { revenue: 0, cogs: 0, profit: 0, margin: 0, salesCount: 0, returnsTotal: 0 },
          isLoading: false,
          error: null,
          refetch: vi.fn(),
        };
      if (fetcher.name === 'fetchValuation')
        return {
          data: { totalValue: 0, totalQty: 0, categoryCount: 0, byCategory: {} },
          isLoading: false,
          error: null,
          refetch: vi.fn(),
        };
      if (fetcher.name === 'fetchMovements')
        return {
          data: { totalIn: 0, totalOut: 0, count: 0, movements: [] },
          isLoading: false,
          error: null,
          refetch: vi.fn(),
        };
      if (fetcher.name === 'fetchTopProducts')
        return { data: { items: [] }, isLoading: false, error: null, refetch: vi.fn() };
      return { data: null, isLoading: false, error: null, refetch: vi.fn() };
    });

    render(<ReportsPage />);
    expect(screen.getByText('لا توجد بيانات')).toBeDefined();
    expect(screen.getByText('لا توجد حركات')).toBeDefined();
    expect(screen.getByText('لا توجد مبيعات')).toBeDefined();
  });

  it('renders error states', () => {
    vi.spyOn(useReportHook, 'useReport').mockReturnValue({
      data: null,
      isLoading: false,
      error: 'Network Error',
      refetch: vi.fn(),
    });

    render(<ReportsPage />);
    // We expect multiple ErrorState instances
    const errorElements = screen.getAllByText('Network Error');
    expect(errorElements.length).toBeGreaterThan(0);
  });

  it('switches to AI Insights tab', async () => {
    vi.spyOn(useReportHook, 'useReport').mockReturnValue({
      data: null,
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<ReportsPage />);

    const { fireEvent, waitFor } = await import('@testing-library/react');
    const aiTabButton = screen.getByRole('button', { name: /التحليلات الذكية/i });
    fireEvent.click(aiTabButton);

    await waitFor(() => {
      // Look for a text that belongs to the AIInsightsTab component
      expect(screen.getByText('التقارير الذكية غير مفعلة')).toBeDefined();
    });
  });

  it('switches to Invoices tab', async () => {
    vi.spyOn(useReportHook, 'useReport').mockReturnValue({
      data: null,
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<ReportsPage />);

    const { fireEvent, waitFor } = await import('@testing-library/react');
    const invoicesTabButton = screen.getByRole('button', { name: /سجل الفواتير والمبيعات/i });
    fireEvent.click(invoicesTabButton);

    await waitFor(() => {
      expect(screen.getByTestId('invoices-tab')).toBeDefined();
    });
  });

  it('honors initialSubTab="invoices"', async () => {
    vi.spyOn(useReportHook, 'useReport').mockReturnValue({
      data: null,
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<ReportsPage initialSubTab="invoices" />);

    const { waitFor } = await import('@testing-library/react');
    await waitFor(() => {
      expect(screen.getByTestId('invoices-tab')).toBeDefined();
    });
  });

  it('shows custom date inputs when dateRange is set to custom', async () => {
    vi.spyOn(useReportHook, 'useReport').mockReturnValue({
      data: null,
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<ReportsPage />);

    const { fireEvent } = await import('@testing-library/react');
    const select = screen.getByRole('combobox');
    fireEvent.change(select, { target: { value: 'custom' } });

    expect(screen.getByLabelText('تاريخ البداية')).toBeDefined();
    expect(screen.getByLabelText('تاريخ النهاية')).toBeDefined();
  });
});
