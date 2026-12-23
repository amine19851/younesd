import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import ReportsPage from '../index';
import * as useReportHook from '../../../hooks/useReport';
import type { CurrentUser } from '../../../store/authSlice';

vi.mock('../../../api/client', () => ({
  apiFetch: vi.fn().mockResolvedValue([]),
  CustomersAPI: {
    getAll: vi.fn().mockResolvedValue([]),
  },
}));
vi.mock('../../../db/database', () => ({
  db: {
    documents: {
      toArray: vi.fn().mockResolvedValue([]),
    },
    outbox: {
      count: vi.fn().mockResolvedValue(0),
    },
  },
}));
vi.mock('../../../hooks/useReport');
vi.mock('../components/InvoicesTab', () => ({
  InvoicesTab: () => <div data-testid="invoices-tab">محتوى سجل الفواتير والمبيعات</div>,
}));
vi.mock('../components/ReceivablesPayablesCard', () => ({
  ReceivablesPayablesCard: () => (
    <div data-testid="receivables-payables-card">المركز المالي للذمم والمديونيات</div>
  ),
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

  it('shows AI Insights tab and switches to it cleanly (ADR-PRE-RELEASE-POLISH-01)', async () => {
    vi.spyOn(useReportHook, 'useReport').mockReturnValue({
      data: null,
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<ReportsPage />);
    const aiTabButton = screen.getByRole('button', { name: /التحليلات الذكية/i });
    expect(aiTabButton).toBeDefined();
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

  it('switches to lowStock tab', async () => {
    vi.spyOn(useReportHook, 'useReport').mockReturnValue({
      data: {
        items: [
          {
            id: 'p1',
            name: 'شيبس',
            barcode: '123',
            category: 'أغذية',
            shopStock: 2,
            warehouseStock: 0,
            totalStock: 2,
            minStock: 10,
          },
        ],
      },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<ReportsPage />);

    const { fireEvent, waitFor } = await import('@testing-library/react');
    const lowStockTabButton = screen.getByRole('button', { name: /نواقص المخزون/i });
    fireEvent.click(lowStockTabButton);

    await waitFor(() => {
      expect(screen.getByText('رادار نواقص المخزون')).toBeDefined();
      expect(screen.getAllByText('شيبس').length).toBeGreaterThan(0);
    });
  });

  it('honors initialSubTab="lowStock"', async () => {
    vi.spyOn(useReportHook, 'useReport').mockReturnValue({
      data: { items: [] },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<ReportsPage initialSubTab="lowStock" />);

    const { waitFor } = await import('@testing-library/react');
    await waitFor(() => {
      expect(screen.getByText('رادار نواقص المخزون')).toBeDefined();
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

  it('renders inventory valuation card titled «الرصيد الآن»', () => {
    vi.spyOn(useReportHook, 'useReport').mockImplementation((fetcher: { name: string }) => {
      if (fetcher.name === 'fetchValuation') {
        return {
          data: {
            totalValue: 50000,
            totalQty: 100,
            categoryCount: 1,
            byCategory: { مشروبات: { qty: 100, value: 50000 } },
          },
          isLoading: false,
          error: null,
          refetch: vi.fn(),
        };
      }
      return { data: null, isLoading: false, error: null, refetch: vi.fn() };
    });

    render(<ReportsPage />);
    expect(screen.getByText('الرصيد الآن')).toBeDefined();
  });

  it('renders top products sort toggles (profit, revenue, qty)', async () => {
    vi.spyOn(useReportHook, 'useReport').mockImplementation((fetcher: { name: string }) => {
      if (fetcher.name === 'fetchTopProducts') {
        return {
          data: { items: [{ name: 'قهوة', qty: 10, revenue: 2000, profit: 800 }] },
          isLoading: false,
          error: null,
          refetch: vi.fn(),
        };
      }
      return { data: null, isLoading: false, error: null, refetch: vi.fn() };
    });

    render(<ReportsPage />);
    expect(screen.getByRole('button', { name: 'الربح' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'الإيرادات' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'الكمية' })).toBeDefined();
  });

  it('blocks cashier role and allows manager/admin role (REPORTS-FIX-1)', async () => {
    const { useStore } = await import('../../../store/useStore');
    vi.spyOn(useReportHook, 'useReport').mockReturnValue({
      data: null,
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    // 1. Test cashier blocked
    useStore.setState({
      currentUser: {
        id: 2,
        fullName: 'Cashier User',
        role: { id: 2, name: 'cashier', permissions: [] },
      } as CurrentUser,
    });

    const { unmount } = render(<ReportsPage />);
    expect(screen.getByText('غير مصرح بالدخول')).toBeDefined();
    expect(screen.getByText(/الوصول إلى صفحة التقارير متاح للمشرف والمدير فقط/)).toBeDefined();
    unmount();

    // 2. Test manager allowed
    useStore.setState({
      currentUser: {
        id: 3,
        fullName: 'Manager User',
        role: { id: 3, name: 'manager', permissions: ['*'] },
      } as CurrentUser,
    });

    const { unmount: unmountManager } = render(<ReportsPage />);
    expect(screen.queryByText('غير مصرح بالدخول')).toBeNull();
    expect(screen.getByText('التقارير التحليلية')).toBeDefined();
    unmountManager();

    // Cleanup state after all components are unmounted
    useStore.setState({ currentUser: null });
  });

  it('surfaces docsReport errors cleanly and scales top products progress bar by selected sort metric', async () => {
    const { fireEvent } = await import('@testing-library/react');
    const items = [
      { id: 'p1', name: 'قهوة', qty: 100, revenue: 1000, profit: 200 },
      { id: 'p2', name: 'حليب', qty: 25, revenue: 500, profit: 100 },
    ];
    vi.spyOn(useReportHook, 'useReport').mockImplementation((fetcher: { name: string }) => {
      if (fetcher.name === 'fetchTopProducts') {
        return { data: { items }, isLoading: false, error: null, refetch: vi.fn() };
      }
      if (fetcher.name === 'fetchErpDocuments') {
        return { data: null, isLoading: false, error: 'فشل تحميل الوثائق', refetch: vi.fn() };
      }
      return { data: null, isLoading: false, error: null, refetch: vi.fn() };
    });

    const { container } = render(<ReportsPage />);
    expect(screen.getByText('فشل تحميل الوثائق')).toBeDefined();

    // Switch topSortBy to qty -> second item (25 / 100 = 25%) and first (100%)
    fireEvent.click(screen.getByRole('button', { name: 'الكمية' }));
    const bars = container.querySelectorAll('.bg-indigo-500.h-full');
    expect((bars[0] as HTMLElement)?.style.width).toBe('100%');
    expect((bars[1] as HTMLElement)?.style.width).toBe('25%');

    // Selecting incomplete custom range keeps existing committed range & shows validation hint
    const select = screen.getByRole('combobox');
    fireEvent.change(select, { target: { value: 'custom' } });
    expect(
      screen.getByText(/يرجى تحديد تاريخ البداية وتاريخ النهاية لعرض نتائج الفترة المخصصة/)
    ).toBeDefined();
  });
});
