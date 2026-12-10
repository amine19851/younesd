import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Dashboard from '../Dashboard';
import * as useReportHook from '../../hooks/useReport';
import { useStore } from '../../store/useStore';
import type { Product } from '../../shared/types';

vi.mock('../../hooks/useReport');

// Mock ResizeObserver for Recharts
global.ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};

describe('Dashboard Component - Real Profit (Q-100)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders gross profit, net profit, expenses, margin %, and missing cost warning', () => {
    vi.spyOn(useReportHook, 'useReport').mockReturnValue({
      data: {
        revenue: 35000,
        cogs: 20000,
        profit: 15000,
        grossProfit: 15000,
        expenses: 5000,
        netProfit: 10000,
        margin: 0.429,
        marginPercent: 42.9,
        salesCount: 5,
        returnsTotal: 500,
        linesWithoutCost: 2,
        hasMissingCost: true,
        creditSalesCount: 1,
        creditSalesAmount: 8000,
      },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<Dashboard lang="ar" />);

    // 1. Verify Title & Header
    expect(screen.getByText('الأداء المالي والأرباح الحقيقية')).toBeDefined();

    // 2. Verify Gross Profit & Net Profit
    expect(screen.getByText('مجمل الربح (Gross)')).toBeDefined();
    expect(screen.getByText('صافي الربح (Net)')).toBeDefined();

    // 3. Verify Margin %
    expect(screen.getByText('الهامش: 42.9%')).toBeDefined();

    // 4. Verify Lines without cost warning
    expect(screen.getByText(/يوجد 2 بند بيع بدون تكلفة شراء مسجلة/i)).toBeDefined();

    // 5. Verify Credit sales accrual note
    expect(screen.getByText(/الأرباح مسجلة على أساس الاستحقاق/i)).toBeDefined();
    expect(screen.getByText(/مبيعات الكريدي:/i)).toBeDefined();
  });

  it('switches periods when clicking period buttons', () => {
    const mockUseReport = vi.spyOn(useReportHook, 'useReport').mockReturnValue({
      data: null,
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<Dashboard lang="ar" />);

    const yesterdayBtn = screen.getByRole('button', { name: 'الأمس' });
    fireEvent.click(yesterdayBtn);

    expect(mockUseReport).toHaveBeenCalled();
  });

  it('caps critical alerts DOM list at 6 items while displaying accurate total alert badge count', () => {
    vi.spyOn(useReportHook, 'useReport').mockReturnValue({
      data: null,
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    const prevProducts = useStore.getState().products;
    const manyLowProducts: Product[] = Array.from({ length: 15 }, (_, idx) => ({
      id: idx + 1,
      name: `صنف حرج ${idx + 1}`,
      barcode: `61300${idx + 1}`,
      category: 'عام',
      buyPrice: 100,
      sellPrice: 120,
      shopStock: 1,
      warehouseStock: 0,
      minStock: 10,
      unitsPerPack: 1,
    }));
    useStore.setState({ products: manyLowProducts });

    const { unmount } = render(<Dashboard lang="ar" />);
    try {
      expect(screen.getByText('15 تنبيه')).toBeDefined();
      const orderButtons = screen.getAllByRole('button', { name: 'طلب' });
      expect(orderButtons).toHaveLength(6);
    } finally {
      unmount();
      useStore.setState({ products: prevProducts });
    }
  });
});
