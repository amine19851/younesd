import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { ExpenseBreakdownCard } from '../components/ExpenseBreakdownCard';
import { DeadStockCard } from '../components/DeadStockCard';
import { HourlySalesDistributionChart } from '../components/HourlySalesDistributionChart';
import { InvoicesTab } from '../components/InvoicesTab';
import { generateTreasuryHistoryCsv } from '../../Treasury/utils/exportTreasuryCsv';
import { useStore } from '../../../store/useStore';
import { fetchErpDocuments } from '../../../api/reports';
import { apiFetch } from '../../../api/client';
import { db } from '../../../db/database';
import type { ErpDocument } from '../../../shared/types';

vi.mock('../../../api/client', () => ({
  apiFetch: vi.fn(),
  CustomersAPI: { getAll: vi.fn().mockResolvedValue([]) },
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

global.ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};

describe('Phase 3 Audit Enhancements Verification (Frontend & Export)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useStore.setState({
      products: [],
      expenses: [],
      documents: [],
      ledger: [],
    } as never);
  });

  it('ExpenseBreakdownCard reconciles server extra expenses (depreciation/cashflow) and scales percentages to 100%', () => {
    useStore.setState({
      expenses: [
        {
          id: 'EXP-1',
          amount: 500,
          amountCents: 50000,
          date: '2026-11-20',
          category: 'كهرباء',
          reference: 'فاتورة',
        },
      ],
    } as never);

    render(
      <ExpenseBreakdownCard
        grossProfit={4000}
        totalExpenses={1000}
        netProfit={3000}
        filters={{ from: '2026-11-20', to: '2026-11-20' }}
      />
    );

    expect(screen.getByText('كهرباء')).toBeDefined();
    expect(screen.getByText('إهلاك وتوالف ومصاريف صندوق أخرى')).toBeDefined();
    expect(screen.getAllByText('50%').length).toBeGreaterThanOrEqual(2);
  });

  it('DeadStockCard excludes composite products and counts shop + warehouse physical stock', () => {
    useStore.setState({
      products: [
        {
          id: 101,
          name: 'باقة مركبة',
          shopStock: 10,
          warehouseStock: 0,
          buyPrice: 1000,
          buyPriceCents: 100000,
          metadata: JSON.stringify({ isComposite: true }),
        },
        {
          id: 102,
          name: 'منتج فعلي راكد',
          shopStock: 2,
          warehouseStock: 3,
          buyPrice: 200,
          buyPriceCents: 20000,
          metadata: JSON.stringify({ isComposite: false }),
        },
      ],
    } as never);

    render(<DeadStockCard documents={[]} />);

    expect(screen.queryByText('باقة مركبة')).toBeNull();
    expect(screen.getByText('منتج فعلي راكد')).toBeDefined();
    expect(screen.getByText('1 صنف')).toBeDefined();
  });

  it('HourlySalesDistributionChart subtracts return amount from peak hour revenue', () => {
    const docs: ErpDocument[] = [
      {
        id: 'S-1',
        type: 'sale',
        date: '2026-11-20T09:15:00Z',
        amount: 2000,
        totalCents: 200000,
        status: 'posted',
      },
      {
        id: 'R-1',
        type: 'return',
        date: '2026-11-20T09:30:00Z',
        amount: 500,
        totalCents: 50000,
        status: 'posted',
      },
    ];

    render(<HourlySalesDistributionChart documents={docs} />);

    // Net revenue at 10:00 Algiers time should be 2000 - 500 = 1500
    expect(screen.getAllByText(/1[,\s\u00a0\u202f]?500/).length).toBeGreaterThanOrEqual(2);
  });

  it('fetchErpDocuments fetches all paginated pages when server returns cursor', async () => {
    vi.mocked(apiFetch)
      .mockResolvedValueOnce({
        items: [{ id: 'DOC-P1', type: 'sale', date: '2026-11-20', amount: 100, status: 'posted' }],
        hasMore: true,
        nextCursor: { before: '2026-11-20', lastId: 'DOC-P1' },
      })
      .mockResolvedValueOnce({
        items: [{ id: 'DOC-P2', type: 'sale', date: '2026-11-19', amount: 200, status: 'posted' }],
        hasMore: false,
        nextCursor: null,
      });
    vi.mocked(db.documents.toArray).mockResolvedValueOnce([]);

    const result = await fetchErpDocuments({ from: '2026-11-19', to: '2026-11-20' });
    expect(apiFetch).toHaveBeenCalledTimes(2);
    expect(result.map(d => d.id)).toEqual(['DOC-P1', 'DOC-P2']);
  });

  it('InvoicesTab falls back cashier label to الإدارة and avoids double negative signs', async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce([
      {
        id: 'RET-NEG-1',
        type: 'return',
        date: '2026-11-20T10:00:00Z',
        amount: -500,
        totalCents: -50000,
        status: 'posted',
        details: '[]',
        metadata: JSON.stringify({ paymentMethod: 'cash' }),
      },
    ]);
    vi.mocked(db.documents.toArray).mockResolvedValueOnce([]);

    render(<InvoicesTab />);

    await waitFor(() => {
      expect(screen.getByText('RET-NEG-1')).toBeDefined();
    });
    expect(screen.getByText('الإدارة')).toBeDefined();
    expect(screen.queryByText(/--500/)).toBeNull();
  });

  it('generateTreasuryHistoryCsv extracts readable note/reason from JSON or object details', () => {
    const csv = generateTreasuryHistoryCsv([
      {
        id: 'TRF-500',
        type: 'safe_deposit',
        date: '2026-11-20 12:00',
        amount: 100,
        amountCents: 100000,
        details: JSON.stringify({ reason: 'تحصيل نهاية اليوم' }),
      },
    ]);

    expect(csv).toContain('تحصيل نهاية اليوم');
    expect(csv).toContain('"1000"');
    expect(csv).not.toContain('[object Object]');
  });
});
