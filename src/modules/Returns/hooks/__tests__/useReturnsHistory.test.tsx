import { renderHook, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useReturnsHistory } from '../useReturnsHistory';
import { DocumentsAPI } from '../../../../api/client';
import type { ErpDocument } from '../../../../shared/types';

vi.mock('../../../../api/client', () => ({
  DocumentsAPI: {
    getAll: vi.fn(),
  },
}));

describe('useReturnsHistory', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('fetches and parses return documents and eligible sales correctly', async () => {
    const nowIso = new Date().toISOString();
    const mockDocs = [
      {
        id: 'DOC-RET-1',
        type: 'return',
        date: nowIso,
        amount: 1500,
        details: {
          originalDocId: 'DOC-SAL-1',
          reason: 'منتج معيب أو تالف',
          items: [
            { productId: 1, name: 'Product A', returnQty: 2, refundPrice: 750, lineRefund: 1500 },
          ],
        },
        metadata: {
          refundMethod: 'cash',
          customerName: 'أحمد علي',
        },
      },
      {
        id: 'DOC-SAL-1',
        type: 'sale',
        status: 'completed',
        date: nowIso,
        amount: 3000,
        details: {
          cart: [{ id: 1, name: 'Product A', qty: 4, price: 750 }],
        },
        metadata: {
          customerName: 'أحمد علي',
        },
      },
    ];

    vi.mocked(DocumentsAPI.getAll).mockResolvedValue(mockDocs as unknown as ErpDocument[]);

    const { result } = renderHook(() => useReturnsHistory());

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(result.current.history).toHaveLength(1);
    expect(result.current.history[0]?.id).toBe('DOC-RET-1');
    expect(result.current.history[0]?.amount).toBe(1500);
    expect(result.current.history[0]?.customerName).toBe('أحمد علي');
    expect(result.current.history[0]?.itemsCount).toBe(2);

    // Eligible sales
    expect(result.current.eligibleSales).toHaveLength(1);
    expect(result.current.eligibleSales[0]?.id).toBe('DOC-SAL-1');
    expect(result.current.eligibleSales[0]?.isExpired).toBe(false);

    // Summary stats
    expect(result.current.summaryStats.totalAmount).toBe(1500);
    expect(result.current.summaryStats.totalCount).toBe(1);
    expect(result.current.summaryStats.todayCount).toBe(1);
    expect(result.current.summaryStats.totalItemsCount).toBe(2);
  });

  it('filters history by search query', async () => {
    const nowIso = new Date().toISOString();
    const mockDocs = [
      {
        id: 'DOC-RET-1',
        type: 'return',
        date: nowIso,
        amount: 1000,
        details: { originalDocId: 'DOC-SAL-100', reason: 'damaged' },
        metadata: { customerName: 'سعيد محمد' },
      },
      {
        id: 'DOC-RET-2',
        type: 'return',
        date: nowIso,
        amount: 2500,
        details: { originalDocId: 'DOC-SAL-200', reason: 'wrong_item' },
        metadata: { customerName: 'خالد عمر' },
      },
    ];

    vi.mocked(DocumentsAPI.getAll).mockResolvedValue(mockDocs as unknown as ErpDocument[]);

    const { result } = renderHook(() => useReturnsHistory());

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(result.current.filteredHistory).toHaveLength(2);

    act(() => {
      result.current.setFilter({ dateRange: 'all', search: 'خالد' });
    });

    expect(result.current.filteredHistory).toHaveLength(1);
    expect(result.current.filteredHistory[0]?.id).toBe('DOC-RET-2');
  });
});
