import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  fetchSummary,
  fetchValuation,
  fetchMovements,
  fetchTopProducts,
  fetchLowStock,
  fetchErpDocuments,
} from '../reports';
import { apiFetch } from '../client';
import { db } from '../../db/database';

vi.mock('../client', () => ({
  apiFetch: vi.fn(),
}));

vi.mock('../../db/database', () => ({
  db: {
    documents: {
      toArray: vi.fn(),
    },
  },
}));

describe('src/api/reports.ts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('fetchSummary calls /api/reports/summary with query params and parses response', async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce({
      revenue: 5000,
      cogs: 3000,
      profit: 2000,
      margin: 0.4,
      salesCount: 10,
      returnsTotal: 0,
    });

    const res = await fetchSummary({ from: '2026-11-01', to: '2026-11-16' });
    expect(apiFetch).toHaveBeenCalledWith(
      '/api/reports/summary?from=2026-11-01&to=2026-11-16',
      expect.objectContaining({ timeoutMs: 35000, retries: 0 })
    );
    expect(res.revenue).toBe(5000);
    expect(res.profit).toBe(2000);
  });

  it('fetchValuation calls /api/reports/valuation and parses response', async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce({
      totalValue: 120000,
      totalQty: 300,
      categoryCount: 2,
      byCategory: { بقالة: { qty: 300, value: 120000 } },
    });

    const res = await fetchValuation({ from: '', to: '' });
    expect(apiFetch).toHaveBeenCalledWith(
      '/api/reports/valuation',
      expect.objectContaining({ timeoutMs: 35000, retries: 0 })
    );
    expect(res.totalValue).toBe(120000);
  });

  it('fetchMovements calls /api/reports/movements and parses response', async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce({
      totalIn: 20,
      totalOut: 5,
      count: 1,
      movements: [
        {
          id: 1,
          product_id: '10',
          productName: 'حليب',
          qty_change: -5,
          posting_date: '2026-11-16',
        },
      ],
    });

    const res = await fetchMovements({ from: '2026-11-16', to: '2026-11-16' });
    expect(apiFetch).toHaveBeenCalledWith(
      '/api/reports/movements?from=2026-11-16&to=2026-11-16',
      expect.objectContaining({ timeoutMs: 35000, retries: 0 })
    );
    expect(res.totalOut).toBe(5);
  });

  it('fetchTopProducts includes sortBy param and parses response', async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce({
      items: [{ id: '1', name: 'قهوة', qty: 12, revenue: 2400, profit: 600 }],
    });

    const res = await fetchTopProducts({
      from: '2026-11-01',
      to: '2026-11-16',
      sortBy: 'revenue',
    });
    expect(apiFetch).toHaveBeenCalledWith(
      '/api/reports/top-products?from=2026-11-01&to=2026-11-16&sortBy=revenue',
      expect.objectContaining({ timeoutMs: 35000, retries: 0 })
    );
    expect(res.items).toHaveLength(1);
  });

  it('fetchLowStock calls /api/reports/low-stock and parses response', async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce({
      count: 1,
      items: [
        {
          id: 1,
          name: 'سكر',
          shopStock: 2,
          warehouseStock: 0,
          minStock: 10,
          totalStock: 2,
          buyPrice: 80,
          sellPrice: 100,
        },
      ],
    });

    const res = await fetchLowStock();
    expect(apiFetch).toHaveBeenCalledWith(
      '/api/reports/low-stock',
      expect.objectContaining({ timeoutMs: 35000, retries: 0 })
    );
    expect(res.count).toBe(1);
  });

  it('fetchErpDocuments merges server and local Dexie documents without duplicates', async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce([
      {
        id: 'DOC-1',
        type: 'sale',
        date: '2026-11-16',
        amount: 1000,
        status: 'posted',
        details: [],
      },
    ]);
    vi.mocked(db.documents.toArray).mockResolvedValueOnce([
      {
        id: 'DOC-1',
        type: 'sale',
        date: '2026-11-16',
        amount: 1000,
        status: 'posted',
        details: [],
      },
      { id: 'DOC-2', type: 'sale', date: '2026-11-16', amount: 500, status: 'posted', details: [] },
    ]);

    const docs = await fetchErpDocuments();
    expect(docs).toHaveLength(2);
    expect(docs.map(d => d.id)).toEqual(['DOC-1', 'DOC-2']);
  });
});
