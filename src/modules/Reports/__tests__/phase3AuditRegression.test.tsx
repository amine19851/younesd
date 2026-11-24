import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { PaymentMethodsChart } from '../components/PaymentMethodsChart';
import { CashierPerformanceCard } from '../components/CashierPerformanceCard';
import { DailySalesTrendChart } from '../components/DailySalesTrendChart';
import { HourlySalesDistributionChart } from '../components/HourlySalesDistributionChart';
import { ReceivablesPayablesCard } from '../components/ReceivablesPayablesCard';
import { InvoiceDetailsModal } from '../components/InvoiceDetailsModal';
import { DeadStockCard } from '../components/DeadStockCard';
import Dashboard from '../../../components/Dashboard';
import { CustomersAPI, apiFetch } from '../../../api/client';
import { useStore, type AppState } from '../../../store/useStore';
import * as useReportHook from '../../../hooks/useReport';
import type { ErpDocument, Product, Customer, LedgerEntry } from '../../../shared/types';
import { getAlgiersYMD } from '../utils/algiersDateRanges';

vi.mock('../../../api/client', () => ({
  CustomersAPI: { getAll: vi.fn() },
  apiFetch: vi.fn(),
}));

vi.mock('../../../store/useStore', () => ({
  useStore: vi.fn(),
}));

vi.mock('../../../hooks/useReport');

global.ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};

describe('Phase 3 Financial & Reports Audit Regressions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('P0-FIN-01: excludes purchase, expense, treasury, loan, and supplier returns from sales charts & cards', () => {
    const docs: ErpDocument[] = [
      {
        id: 'SAL-1',
        type: 'sale',
        status: 'posted',
        amount: 2000,
        amountCents: 200000,
        cashier: 'كريم',
        date: '2026-11-20T10:00:00Z',
        details: JSON.stringify({ paymentMethod: 'cash', cart: [] }),
      },
      // Non-sale documents that previously inflated revenue:
      {
        id: 'PUR-1',
        type: 'purchase',
        status: 'posted',
        amount: 50000,
        amountCents: 5000000,
        cashier: 'المدير',
        date: '2026-11-20T11:00:00Z',
        metadata: JSON.stringify({ paymentMethod: 'card' }),
      },
      {
        id: 'EXP-1',
        type: 'expense',
        status: 'posted',
        amount: 10000,
        cashier: 'المدير',
        date: '2026-11-20T12:00:00Z',
      },
      {
        id: 'DEP-1',
        type: 'safe_deposit',
        status: 'posted',
        amount: 15000,
        date: '2026-11-20T13:00:00Z',
      },
      // Supplier purchase return (must NOT reduce customer sales revenue!)
      {
        id: 'RET-SUP-1',
        type: 'return',
        status: 'posted',
        amount: 1500,
        date: '2026-11-20T14:00:00Z',
        metadata: JSON.stringify({ supplierId: 9 }),
      },
    ];

    render(<PaymentMethodsChart documents={docs} isLoading={false} />);
    expect(screen.getByText('100%')).toBeDefined(); // Cash 100%, Card (from purchase) 0%

    render(<CashierPerformanceCard documents={docs} isLoading={false} />);
    expect(screen.getByText('كريم')).toBeDefined();
    expect(screen.queryByText('المدير')).toBeNull();

    // If ONLY non-sale docs exist, trend & hourly charts must render empty state!
    const nonSaleOnly = docs.slice(1);
    render(<DailySalesTrendChart documents={nonSaleOnly} isLoading={false} />);
    render(<HourlySalesDistributionChart documents={nonSaleOnly} isLoading={false} />);
    expect(screen.getAllByText('لا توجد مبيعات في الفترة')).toHaveLength(2);
  });

  it('P0-FIN-02: ReceivablesPayablesCard unwraps { success, suppliers } and reads balanceCents', async () => {
    vi.mocked(CustomersAPI.getAll).mockResolvedValue([
      { id: 1, name: 'زبون 1', currentDebt: 0, currentDebtCents: 1200000 } as Customer,
    ]);
    vi.mocked(apiFetch).mockResolvedValue({
      success: true,
      suppliers: [{ id: 5, name: 'مورد الخيرات', balanceCents: 500000 }],
    });

    render(<ReceivablesPayablesCard />);

    await waitFor(() => {
      expect(screen.getByText(/1 مورد مستحق/)).toBeDefined();
    });
    expect(screen.getByText(/1 زبون مدين/)).toBeDefined();
    // 5000 DZD supplier debt shown (not 0)
    expect(screen.getByText(/5[\s\u00A0,.]*000/)).toBeDefined();
  });

  it('P1-FIN-04: InvoiceDetailsModal extracts details.cart items and subtracts order-level discount', () => {
    vi.mocked(useStore).mockImplementation(selector =>
      selector({
        products: [{ id: 10, name: 'زيت', buyPrice: 500, buyPriceCents: 50000 } as Product],
        settings: { requirePinForVoid: false },
      } as unknown as AppState)
    );

    const serverDoc: ErpDocument = {
      id: 'DOC-SAL-CART',
      type: 'sale',
      amount: 1400,
      amountCents: 140000,
      date: '2026-11-20 10:00',
      status: 'posted',
      details: JSON.stringify({
        cart: [
          { id: 10, name: 'زيت المائدة', qty: 2, price: 750, priceCents: 75000, costCents: 50000 },
        ],
        discountCents: 10000, // 100 DZD discount
        paymentMethod: 'split',
      }),
      metadata: JSON.stringify({ shiftId: 'SH-1' }),
    };

    render(<InvoiceDetailsModal isOpen={true} onClose={vi.fn()} document={serverDoc} />);

    expect(screen.getAllByText('زيت المائدة').length).toBeGreaterThan(0);
    // Payment method read from detailsObj ('split')
    expect(screen.getAllByText('مختلط (نقد + بطاقة)').length).toBeGreaterThan(0);
    // Gross profit 2*(750-500)=500 minus 100 discount = +400 DZD
    expect(screen.getByText(/\+400/)).toBeDefined();
  });

  it('P1-FIN-05: DeadStockCard sums shopStock + warehouseStock, ignores archived products and omits fake 0.7 cost', () => {
    vi.mocked(useStore).mockImplementation(selector =>
      selector({
        products: [
          {
            id: 1,
            name: 'مخزون مستودع راكد',
            shopStock: 0,
            warehouseStock: 10,
            buyPrice: 200,
            buyPriceCents: 20000,
            sellPrice: 300,
          },
          {
            id: 2,
            name: 'منتج مؤرشف',
            shopStock: 50,
            warehouseStock: 0,
            buyPrice: 100,
            status: 'archived',
          },
          {
            id: 3,
            name: 'منتج بلا تكلفة',
            shopStock: 5,
            warehouseStock: 0,
            buyPrice: 0,
            sellPrice: 1000,
          },
        ] as Product[],
      } as unknown as AppState)
    );

    render(<DeadStockCard documents={[]} />);

    expect(screen.getByText('مخزون مستودع راكد')).toBeDefined();
    expect(screen.queryByText('منتج مؤرشف')).toBeNull();
    // Total frozen capital = 10 * 200 + 5 * 0 = 2000 DZD (NOT 2000 + 5*700!)
    expect(screen.getAllByText(/2[\s\u00A0,.]*000/).length).toBeGreaterThan(0);
  });

  it('P0-FIN-03: Dashboard reads SalesRevenue, CreditMarkup, and COGS ledger entries accurately', () => {
    const todayYmd = getAlgiersYMD(new Date());
    const ledger: LedgerEntry[] = [
      {
        id: 'L1',
        date: `${todayYmd} 12:00`,
        account: 'SalesRevenue',
        debit: 0,
        credit: 3000,
        debitCents: 0,
        creditCents: 300000,
        description: 'Sale',
        documentRef: 'DOC-1',
      },
      {
        id: 'L2',
        date: `${todayYmd} 12:00`,
        account: 'CreditMarkup',
        debit: 0,
        credit: 500,
        debitCents: 0,
        creditCents: 50000,
        description: 'Markup',
        documentRef: 'DOC-1',
      },
      {
        id: 'L3',
        date: `${todayYmd} 12:00`,
        account: 'COGS',
        debit: 2000,
        credit: 0,
        debitCents: 200000,
        creditCents: 0,
        description: 'COGS',
        documentRef: 'DOC-1',
      },
    ];

    vi.mocked(useStore).mockImplementation(selector =>
      selector({
        products: [],
        ledger,
        customers: [],
        documents: [],
      } as unknown as AppState)
    );

    vi.spyOn(useReportHook, 'useReport').mockReturnValue({
      data: null,
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<Dashboard lang="ar" />);

    // Fallback todaySales = 3000 + 500 = 3500; todayProfit = 3500 - 2000 = 1500
    expect(screen.getByText(/3[\s\u00A0,.]*500/)).toBeDefined();
    expect(screen.getByText(/1[\s\u00A0,.]*500/)).toBeDefined();
  });
});
