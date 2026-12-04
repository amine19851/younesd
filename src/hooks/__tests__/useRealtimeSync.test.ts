import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useRealtimeSync } from '../useRealtimeSync';
import { useStore } from '../../store/useStore';
import type { Supplier } from '../../data/procurementTypes';

type EventHandler = (...args: unknown[]) => void;

const socketHandlers: Record<string, EventHandler> = {};
const socketIoHandlers: Record<string, EventHandler> = {};
const mockDisconnect = vi.fn();

vi.mock('socket.io-client', () => ({
  io: vi.fn(() => ({
    on: vi.fn((event: string, handler: EventHandler) => {
      socketHandlers[event] = handler;
    }),
    disconnect: mockDisconnect,
    io: {
      on: vi.fn((event: string, handler: EventHandler) => {
        socketIoHandlers[event] = handler;
      }),
    },
  })),
}));

vi.mock('../../db/repositories/repository', () => ({
  safeBulkPut: vi.fn().mockResolvedValue(true),
  safeClearAndBulkPut: vi.fn().mockResolvedValue(true),
}));

vi.mock('../../db/database', () => ({
  db: {
    products: {
      count: vi.fn().mockResolvedValue(0),
      toArray: vi.fn().mockResolvedValue([]),
      clear: vi.fn().mockResolvedValue(undefined),
      bulkAdd: vi.fn().mockResolvedValue(undefined),
      bulkPut: vi.fn().mockResolvedValue(undefined),
      delete: vi.fn().mockResolvedValue(undefined),
    },
    customers: {
      count: vi.fn().mockResolvedValue(0),
      toArray: vi.fn().mockResolvedValue([]),
      clear: vi.fn().mockResolvedValue(undefined),
      bulkAdd: vi.fn().mockResolvedValue(undefined),
      bulkPut: vi.fn().mockResolvedValue(undefined),
      delete: vi.fn().mockResolvedValue(undefined),
    },
    suppliers: {
      toArray: vi.fn().mockResolvedValue([]),
      bulkPut: vi.fn().mockResolvedValue(true),
      delete: vi.fn().mockResolvedValue(undefined),
    },
    errorLog: {
      put: vi.fn().mockResolvedValue(true),
    },
  },
}));

describe('useRealtimeSync - Suppliers Realtime Sync', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    for (const key of Object.keys(socketHandlers)) delete socketHandlers[key];
    for (const key of Object.keys(socketIoHandlers)) delete socketIoHandlers[key];
    useStore.setState({ suppliers: [], currentUser: null });
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('fetches suppliers on connect and populates store', async () => {
    const mockSuppliers: Supplier[] = [
      { id: 'supp-1', name: 'Algiers Wholesale' } as Supplier,
      { id: 'supp-2', name: 'Oran Distribution' } as Supplier,
    ];

    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/suppliers')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ success: true, suppliers: mockSuppliers }),
        });
      }
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({}),
      });
    });

    renderHook(() => useRealtimeSync('192.168.1.50', true));

    expect(socketHandlers['connect']).toBeDefined();

    // Trigger connect event
    await act(async () => {
      await socketHandlers['connect']!();
    });

    expect(useStore.getState().suppliers).toEqual(mockSuppliers);
  });

  it('updates suppliers in store when suppliers_updated event arrives as array', async () => {
    renderHook(() => useRealtimeSync('192.168.1.50', true));

    expect(socketHandlers['suppliers_updated']).toBeDefined();

    const incomingSuppliers: Supplier[] = [{ id: 'supp-3', name: 'Constantine Foods' } as Supplier];

    await act(async () => {
      socketHandlers['suppliers_updated']!(incomingSuppliers);
    });

    expect(useStore.getState().suppliers).toEqual(incomingSuppliers);
  });

  it('updates suppliers in store when suppliers_updated event arrives as object with suppliers array', async () => {
    renderHook(() => useRealtimeSync('192.168.1.50', true));

    expect(socketHandlers['suppliers_updated']).toBeDefined();

    const incomingSuppliers: Supplier[] = [{ id: 'supp-4', name: 'Annaba Trading' } as Supplier];

    await act(async () => {
      socketHandlers['suppliers_updated']!({ suppliers: incomingSuppliers });
    });

    expect(useStore.getState().suppliers).toEqual(incomingSuppliers);
  });

  it('re-fetches suppliers on socket reconnect self-healing', async () => {
    const healedSuppliers: Supplier[] = [
      { id: 'supp-reconnect-1', name: 'Healed Supplier' } as Supplier,
    ];

    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/suppliers')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ success: true, suppliers: healedSuppliers }),
        });
      }
      if (url.includes('/api/products')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve([]),
        });
      }
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({}),
      });
    });

    renderHook(() => useRealtimeSync('192.168.1.50', true));

    expect(socketIoHandlers['reconnect']).toBeDefined();

    await act(async () => {
      await socketIoHandlers['reconnect']!();
    });

    expect(useStore.getState().suppliers).toEqual(healedSuppliers);
  });

  it('handles customers_updated, documents_updated, and ledger_updated both with arrays and empty payloads', async () => {
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/customers')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve([{ id: 1, name: 'زبون مجلوب', debt: 100, creditBalance: 0 }]),
        });
      }
      if (url.includes('/api/documents')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve([
              { id: 'DOC-FETCH-1', type: 'sale', date: '2026-11-16', amount: 500, details: [] },
            ]),
        });
      }
      if (url.includes('/api/ledger')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve([
              {
                id: 'LED-FETCH-1',
                date: '2026-11-16',
                account: 'Cash',
                debit: 500,
                credit: 0,
                description: 'بيع',
                documentRef: 'DOC-FETCH-1',
              },
            ]),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    });

    renderHook(() => useRealtimeSync('192.168.1.50', true));

    // Empty payloads trigger fetch fallback instead of setting undefined
    await act(async () => {
      await socketHandlers['customers_updated']!(undefined);
      await socketHandlers['documents_updated']!(undefined);
      await socketHandlers['ledger_updated']!(undefined);
    });

    expect(useStore.getState().customers).toHaveLength(1);
    expect(useStore.getState().documents).toHaveLength(1);
    expect(useStore.getState().ledger).toHaveLength(1);

    // Direct array payloads update store directly
    await act(async () => {
      await socketHandlers['documents_updated']!([
        { id: 'DOC-ARR-1', type: 'sale', date: '2026-11-16', amount: 900, details: [] },
      ]);
      await socketHandlers['ledger_updated']!([
        {
          id: 'LED-ARR-1',
          date: '2026-11-16',
          account: 'Cash',
          debit: 900,
          credit: 0,
          description: 'بيع',
          documentRef: 'DOC-ARR-1',
        },
      ]);
    });

    expect(useStore.getState().documents[0]?.id).toBe('DOC-ARR-1');
    expect(useStore.getState().ledger[0]?.id).toBe('LED-ARR-1');
  });

  it('handles treasury_delta, products_deleted, and phone/remote_lock window events', async () => {
    useStore.setState({
      fixedAssets: [],
      loans: [],
      expenses: [],
      expenseTemplates: [],
    });

    const lockListener = vi.fn();
    const barcodeListener = vi.fn();
    window.addEventListener('remote_lock', lockListener);
    window.addEventListener('phone_scan_barcode', barcodeListener);

    const { unmount } = renderHook(() => useRealtimeSync('192.168.1.50', true));

    await act(async () => {
      socketHandlers['treasury_delta']!({
        type: 'asset',
        data: { id: 'AST-1', name: 'رف', purchaseValue: 1000, status: 'active' },
      });
      socketHandlers['treasury_delta']!({
        type: 'depreciation_batch',
        data: {
          date: '2026-11-25',
          totalDepreciationAmount: 200,
          count: 1,
          assets: [
            {
              id: 'AST-1',
              name: 'رف',
              purchaseValue: 1000,
              accumulatedDepreciation: 200,
              status: 'active',
            },
          ],
        },
      });
      socketHandlers['treasury_delta']!({
        type: 'loan',
        data: { id: 'LN-1', employeeName: 'علي', totalAmount: 500, paidAmount: 0 },
      });
      socketHandlers['treasury_delta']!({
        type: 'expense',
        data: { id: 'EXP-1', amount: 200, date: '2026-11-16' },
      });
      socketHandlers['treasury_delta']!({
        type: 'expense_template',
        data: { id: 'TPL-1', name: 'كهرباء', amount: 3000 },
      });
      socketHandlers['remote_lock']!({ locked: true });
      socketHandlers['phone_scan_barcode']!({ id: 99, name: 'صنف' });
    });

    expect(useStore.getState().fixedAssets).toHaveLength(1);
    expect(useStore.getState().fixedAssets[0]?.accumulatedDepreciation).toBe(200);
    expect(useStore.getState().loans).toHaveLength(1);
    expect(useStore.getState().expenses).toHaveLength(1);
    expect(useStore.getState().expenseTemplates).toHaveLength(1);
    expect(lockListener).toHaveBeenCalledOnce();
    expect(barcodeListener).toHaveBeenCalledOnce();

    unmount();
    expect(mockDisconnect).toHaveBeenCalledOnce();

    window.removeEventListener('remote_lock', lockListener);
    window.removeEventListener('phone_scan_barcode', barcodeListener);
  });

  it('[F-10] paginates multi-page deltas and removes deletedIds on reconnect', async () => {
    useStore.setState({
      products: [{ id: 1, name: 'صنف محذوف' } as never, { id: 2, name: 'صنف قديم' } as never],
      customers: [{ id: 10, name: 'عميل مؤرشف' } as never],
      suppliers: [{ id: 'sup-del', name: 'مورد مؤرشف' } as never],
    });

    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/health')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ status: 'ok', serverTime: '2026-11-19 10:00:00' }),
        });
      }
      if (url.includes('/api/sync/products') && !url.includes('last_id=')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              serverTime: '2026-11-19 10:05:00',
              hasMore: true,
              nextCursor: { since: '2026-11-19 10:01:00', lastId: 2 },
              products: [{ id: 2, name: 'صنف محدّث 1', barcode: '2', buyPrice: 10, sellPrice: 20 }],
              deletedIds: [1],
            }),
        });
      }
      if (url.includes('/api/sync/products') && url.includes('last_id=2')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              serverTime: '2026-11-19 10:06:00',
              hasMore: false,
              nextCursor: { since: '2026-11-19 10:06:00', lastId: 3 },
              products: [{ id: 3, name: 'صنف صفحة 2', barcode: '3', buyPrice: 5, sellPrice: 10 }],
              deletedIds: [],
            }),
        });
      }
      if (url.includes('/api/sync/customers')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ hasMore: false, customers: [], deletedIds: [10] }),
        });
      }
      if (url.includes('/api/sync/suppliers')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ hasMore: false, suppliers: [], deletedIds: ['sup-del'] }),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    });

    renderHook(() => useRealtimeSync('192.168.1.50', true));

    await act(async () => {
      await socketHandlers['connect']!();
    });
    await act(async () => {
      await socketIoHandlers['reconnect']!();
    });

    const prods = useStore.getState().products;
    expect(prods.some(p => Number(p.id) === 1)).toBe(false);
    expect(prods.find(p => Number(p.id) === 2)?.name).toBe('صنف محدّث 1');
    expect(prods.find(p => Number(p.id) === 3)?.name).toBe('صنف صفحة 2');
    expect(useStore.getState().customers).toHaveLength(0);
    expect(useStore.getState().suppliers).toHaveLength(0);
  });

  it('[R-01] initializes lastSyncCursor for cashier on connect and syncs paginated product/customer deltas on reconnect without admin endpoints', async () => {
    useStore.setState({
      currentUser: { role: { name: 'cashier' } } as never,
      products: [{ id: 1, name: 'صنف محذوف' } as never],
      customers: [{ id: 10, name: 'عميل مؤرشف' } as never],
    });

    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/health')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ status: 'ok', serverTime: '2026-11-20 10:00:00' }),
        });
      }
      if (url.includes('/api/sync/products')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              serverTime: '2026-11-20 10:02:00',
              hasMore: false,
              nextCursor: { since: '2026-11-20 10:02:00', lastId: 2 },
              products: [
                { id: 2, name: 'صنف كاشير محدّث', barcode: '2', buyPrice: 10, sellPrice: 20 },
              ],
              deletedIds: [1],
            }),
        });
      }
      if (url.includes('/api/sync/customers')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ hasMore: false, customers: [], deletedIds: [10] }),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    });
    global.fetch = fetchMock;

    let hookResult: { unmount: () => void } | undefined;
    try {
      hookResult = renderHook(() => useRealtimeSync('192.168.1.50', true));

      await act(async () => {
        await socketHandlers['connect']!();
      });
      await act(async () => {
        await socketIoHandlers['reconnect']!();
      });

      const calledUrls = fetchMock.mock.calls.map(c => String(c[0]));
      expect(calledUrls.some(u => u.includes('/api/health'))).toBe(true);
      expect(calledUrls.some(u => u.includes('/api/sync/products'))).toBe(true);
      expect(calledUrls.some(u => u.includes('/api/sync/customers'))).toBe(true);
      expect(calledUrls.some(u => u.includes('/api/assets'))).toBe(false);
      expect(calledUrls.some(u => u.includes('/api/suppliers'))).toBe(false);
      expect(calledUrls.some(u => u.includes('/api/sync/suppliers'))).toBe(false);

      const prods = useStore.getState().products;
      expect(prods.some(p => Number(p.id) === 1)).toBe(false);
      expect(prods.find(p => Number(p.id) === 2)?.name).toBe('صنف كاشير محدّث');
      expect(useStore.getState().customers).toHaveLength(0);
    } finally {
      hookResult?.unmount();
      useStore.setState({ currentUser: null });
    }
  });

  it('[W3] establishes cursor and refreshes customers & documents when reconnecting without an existing lastSyncCursor', async () => {
    useStore.setState({
      currentUser: { role: { name: 'admin' } } as never,
      customers: [],
      documents: [],
    });

    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/health')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ status: 'ok', serverTime: '2026-11-27 00:05:00' }),
        });
      }
      if (url.includes('/api/products')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      }
      if (url.includes('/api/suppliers')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ suppliers: [] }) });
      }
      if (url.includes('/api/customers')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve([{ id: 44, name: 'عميل مستعاد', phone: '05500044' }]),
        });
      }
      if (url.includes('/api/documents')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              documents: [{ id: 'DOC-W3-1', type: 'sale', date: '2026-11-27', amount: 150 }],
            }),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    });
    global.fetch = fetchMock;

    let hookResult: { unmount: () => void } | undefined;
    try {
      hookResult = renderHook(() => useRealtimeSync('192.168.1.50', true));

      // Simulate reconnect occurring before initial connect completed (no lastSyncCursor yet)
      await act(async () => {
        await socketIoHandlers['reconnect']!();
      });

      const calledUrls = fetchMock.mock.calls.map(c => String(c[0]));
      expect(calledUrls.some(u => u.includes('/api/customers'))).toBe(true);
      expect(calledUrls.some(u => u.includes('/api/documents'))).toBe(true);
      expect(useStore.getState().customers.some(c => Number(c.id) === 44)).toBe(true);
      expect(useStore.getState().documents.some(d => d.id === 'DOC-W3-1')).toBe(true);
    } finally {
      hookResult?.unmount();
      useStore.setState({ currentUser: null });
    }
  });

  it('uses incremental cursor sync endpoints instead of full-table fetch on empty fallback when cursor exists', async () => {
    useStore.setState({
      currentUser: { role: { name: 'admin' } } as never,
      products: [{ id: 1, name: 'قديم', barcode: '1', buyPrice: 10, sellPrice: 20 } as never],
      customers: [{ id: 10, name: 'عميل قديم', debt: 0, creditBalance: 0 } as never],
      documents: [
        { id: 'DOC-OLD', type: 'sale', date: '2026-11-19', amount: 50, details: [] } as never,
      ],
    });

    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/health')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ status: 'ok', serverTime: '2026-12-04 10:00:00' }),
        });
      }
      if (url.includes('/api/sync/products')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              serverTime: '2026-12-04 10:05:00',
              hasMore: false,
              products: [{ id: 2, name: 'صنف تزايدي', barcode: '2', buyPrice: 10, sellPrice: 20 }],
              deletedIds: [],
            }),
        });
      }
      if (url.includes('/api/sync/customers')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              serverTime: '2026-12-04 10:06:00',
              hasMore: false,
              customers: [{ id: 20, name: 'عميل تزايدي', debt: 0, creditBalance: 0 }],
              deletedIds: [],
            }),
        });
      }
      if (url.includes('/api/sync/documents')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              serverTime: '2026-12-04 10:07:00',
              hasMore: false,
              documents: [
                { id: 'DOC-DELTA', type: 'sale', date: '2026-12-04', amount: 120, details: [] },
              ],
            }),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    });
    global.fetch = fetchMock;

    const hookResult = renderHook(() => useRealtimeSync('192.168.1.50', true));
    try {
      await act(async () => {
        await socketHandlers['connect']!();
      });
      fetchMock.mockClear();

      await act(async () => {
        await socketHandlers['products_updated']!({ refresh: true });
        await socketHandlers['customers_updated']!(undefined);
        await socketHandlers['documents_updated']!(undefined);
      });

      const calledUrls = fetchMock.mock.calls.map(c => String(c[0]));
      expect(calledUrls.some(u => u.includes('/api/sync/products?since='))).toBe(true);
      expect(calledUrls.some(u => u.includes('/api/sync/customers?since='))).toBe(true);
      expect(calledUrls.some(u => u.includes('/api/sync/documents?since='))).toBe(true);
      expect(calledUrls.some(u => /\/api\/(products|customers|documents)(\?|$)/.test(u))).toBe(
        false
      );
      expect(useStore.getState().products.some(p => Number(p.id) === 2)).toBe(true);
      expect(useStore.getState().customers.some(c => Number(c.id) === 20)).toBe(true);
      expect(useStore.getState().documents.some(d => d.id === 'DOC-DELTA')).toBe(true);
    } finally {
      hookResult.unmount();
      useStore.setState({ currentUser: null });
    }
  });
});
