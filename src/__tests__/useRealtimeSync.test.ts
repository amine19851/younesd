import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useStore } from '../store/useStore';
import type { Product, Customer, ErpDocument, LedgerEntry } from '../shared/types';
import type { FixedAsset, Loan, Expense, ExpenseTemplate } from '../shared/types/treasury';
import type { Supplier } from '../data/procurementTypes';

type Handler = (...args: unknown[]) => unknown;

const {
  socketHandlers,
  ioHandlers,
  mockSocket,
  flushOutboxMock,
  pendingCountMock,
  toastErrorMock,
} = vi.hoisted(() => {
  const sHandlers = new Map<string, Handler>();
  const managerHandlers = new Map<string, Handler>();
  const socketObj = {
    on: vi.fn((event: string, cb: Handler) => {
      sHandlers.set(event, cb);
    }),
    io: {
      on: vi.fn((event: string, cb: Handler) => {
        managerHandlers.set(event, cb);
      }),
    },
    disconnect: vi.fn(),
  };
  return {
    socketHandlers: sHandlers,
    ioHandlers: managerHandlers,
    mockSocket: socketObj,
    flushOutboxMock: vi.fn().mockResolvedValue({ flushed: 0, failed: 0 }),
    pendingCountMock: vi.fn(() => 0),
    toastErrorMock: vi.fn(),
  };
});

vi.mock('socket.io-client', () => ({
  io: vi.fn(() => mockSocket),
}));

vi.mock('../db/outbox', () => ({
  flushOutbox: flushOutboxMock,
  usePendingOpsCount: pendingCountMock,
}));

vi.mock('react-hot-toast', () => ({
  default: {
    error: toastErrorMock,
    success: vi.fn(),
  },
}));

import { useRealtimeSync } from '../hooks/useRealtimeSync';
import { useServerConnection, __resetServerConnectionForTests } from '../hooks/useServerConnection';

function jsonResponse(payload: unknown, ok = true): Response {
  return {
    ok,
    status: ok ? 200 : 500,
    json: async () => payload,
  } as unknown as Response;
}

describe('useRealtimeSync & useServerConnection Coverage Suite', () => {
  beforeEach(() => {
    socketHandlers.clear();
    ioHandlers.clear();
    vi.clearAllMocks();
    __resetServerConnectionForTests();
    localStorage.setItem('pos_token', 'test-token-123');
    useStore.setState({
      currentUser: {
        id: 1,
        fullName: 'المدير العام',
        role: { id: 1, name: 'admin', permissions: ['*'] },
      },
      products: [],
      customers: [],
      suppliers: [],
      documents: [],
      ledger: [],
      fixedAssets: [],
      loans: [],
      expenses: [],
      expenseTemplates: [],
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does not connect socket when serverIp is empty or unauthenticated', () => {
    const { unmount } = renderHook(() => useRealtimeSync('', true));
    expect(mockSocket.on).not.toHaveBeenCalled();
    unmount();

    const { unmount: unmount2 } = renderHook(() => useRealtimeSync('127.0.0.1', false));
    expect(mockSocket.on).not.toHaveBeenCalled();
    unmount2();
  });

  it('handles full socket lifecycle: connect bootstrap, reconnect delta/full, and all domain events', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/assets')) {
        return jsonResponse({
          assets: [
            {
              id: 'a-1',
              name: 'جهاز كاشير',
              category: 'معدات',
              purchaseDate: '2026-01-01',
              purchaseValue: 5000,
              salvageValue: 500,
              usefulLifeMonths: 60,
              accumulatedDepreciation: 0,
              lastDepreciationDate: '2026-01-01',
              status: 'active',
            },
          ],
        });
      }
      if (url.endsWith('/api/loans')) {
        return jsonResponse({
          loans: [
            {
              id: 'l-1',
              employeeName: 'عامل 1',
              issueDate: '2026-01-01',
              totalAmount: 1000,
              paidAmount: 0,
              status: 'active',
              notes: '',
            },
          ],
        });
      }
      if (url.endsWith('/api/expenses')) {
        return jsonResponse({
          expenses: [
            {
              id: 'e-1',
              amount: 200,
              date: '2026-01-01',
              notes: '',
              category: 'rent',
              reference: 'r1',
            },
          ],
        });
      }
      if (url.endsWith('/api/expense-templates')) {
        return jsonResponse({
          templates: [
            {
              id: 't-1',
              name: 'كراء',
              amount: 1000,
              category: 'rent',
              frequency: 'monthly',
              isFixed: true,
            },
          ],
        });
      }
      if (url.endsWith('/api/suppliers')) {
        return jsonResponse({ suppliers: [{ id: 's-1', name: 'مورد أساسي' }] });
      }
      if (url.endsWith('/api/purchase-orders')) {
        return jsonResponse({
          purchaseOrders: [
            {
              id: 'po-1',
              supplierId: 's-1',
              date: '2026-01-01',
              status: 'مسودة',
              totalAmount: 100,
              items: [],
            },
          ],
        });
      }
      if (url.endsWith('/api/supplier-invoices')) {
        return jsonResponse({
          supplierInvoices: [
            {
              id: 'si-1',
              supplierId: 's-1',
              date: '2026-01-01',
              status: 'غير مدفوعة',
              totalAmount: 100,
              paidAmount: 0,
              items: [],
            },
          ],
        });
      }
      if (url.includes('/api/sync/products')) {
        return jsonResponse({
          products: [
            {
              id: 1,
              name: 'منتج مزامن',
              barcode: '101',
              buyPriceCents: 1000,
              sellPriceCents: 1500,
            },
          ],
          serverTime: '2026-11-18 12:00:00',
        });
      }
      if (url.includes('/api/sync/suppliers')) {
        return jsonResponse({ suppliers: [{ id: 's-2', name: 'مورد دلتا' }] });
      }
      if (url.includes('/api/sync/customers')) {
        return jsonResponse({ customers: [{ id: 10, name: 'زبون دلتا' }] });
      }
      if (url.includes('/api/sync/documents')) {
        return jsonResponse({
          documents: [{ id: 'DOC-S1', type: 'sale', amount: 500, date: '2026-11-18' }],
        });
      }
      if (url.includes('/api/sync/ledger')) {
        return jsonResponse({
          ledger: [
            {
              id: 'LED-S1',
              date: '2026-11-18',
              account: 'cash',
              debitCents: 50000,
              creditCents: 0,
              description: 'sync',
            },
          ],
        });
      }
      if (url.endsWith('/api/products')) {
        return jsonResponse([
          { id: 1, name: 'منتج مباشر', barcode: '101', buyPriceCents: 1000, sellPriceCents: 1500 },
        ]);
      }
      if (url.endsWith('/api/customers')) {
        return jsonResponse([{ id: 1, name: 'زبون مباشر', phone: '0550' }]);
      }
      if (url.endsWith('/api/documents')) {
        return jsonResponse([{ id: 'DOC-F1', type: 'sale', amount: 250, date: '2026-11-18' }]);
      }
      if (url.endsWith('/api/ledger')) {
        return jsonResponse([
          {
            id: 'LED-F1',
            date: '2026-11-18',
            account: 'cash',
            debitCents: 10000,
            creditCents: 0,
            description: 'fetch',
          },
        ]);
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    const dispatchedEvents: string[] = [];
    const listener = (name: string) => () => dispatchedEvents.push(name);
    const customNames = [
      'invoice-cancelled',
      'phone_scan_barcode',
      'phone_scan_ocr_invoice',
      'mobile-counts-updated',
      'stock-ledger-updated',
      'shifts-updated',
      'suspended-carts-updated',
      'mobile-orders-updated',
      'bulk-categorize-progress',
      'remote_lock',
    ];
    const cleanups = customNames.map(name => {
      const fn = listener(name);
      window.addEventListener(name, fn);
      return () => window.removeEventListener(name, fn);
    });

    const { unmount } = renderHook(() => useRealtimeSync('127.0.0.1', true));

    // 1. Reconnect BEFORE first connect (hits the `else` full fetch branch)
    await act(async () => {
      await ioHandlers.get('reconnect')?.();
    });
    expect(flushOutboxMock).toHaveBeenCalledTimes(1);

    // 2. Connect bootstrap (sets lastSyncCursor + loads treasury/procurement)
    await act(async () => {
      await socketHandlers.get('connect')?.();
    });
    expect(useStore.getState().fixedAssets).toHaveLength(1);
    expect(useStore.getState().loans).toHaveLength(1);

    // 3. Reconnect WITH lastSyncCursor (hits delta /api/sync/* branch)
    await act(async () => {
      await ioHandlers.get('reconnect')?.();
    });
    expect(flushOutboxMock).toHaveBeenCalledTimes(2);

    // 4. Reconnect failed toast
    act(() => {
      ioHandlers.get('reconnect_failed')?.();
    });
    expect(toastErrorMock).toHaveBeenCalledTimes(1);

    // 5. Products events (delta, updated array, updated refresh, deleted)
    await act(async () => {
      socketHandlers.get('products_delta')?.([{ id: 1, name: 'محدث دلتا' }]);
      await socketHandlers.get('products_updated')?.([
        { id: 2, name: 'صنف مصفوفة', barcode: '202', buyPrice: 10, sellPrice: 20 } as Product,
      ]);
      await socketHandlers.get('products_updated')?.({ refresh: true });
      socketHandlers.get('products_deleted')?.(2);
    });

    // 6. Customers events
    await act(async () => {
      socketHandlers.get('customers_delta')?.({
        upsert: [{ id: 3, name: 'عميل 3' } as Customer],
        deletedIds: [],
      });
      socketHandlers.get('customers_deleted')?.({ id: 3 });
      socketHandlers.get('customers_deleted')?.(999);
      await socketHandlers.get('customers_updated')?.([{ id: 4, name: 'عميل مصفوفة' } as Customer]);
      await socketHandlers.get('customers_updated')?.();
    });

    // 7. Suppliers, Documents, Invoice cancellation, PO, Invoices
    await act(async () => {
      socketHandlers.get('suppliers_delta')?.({
        upsert: [{ id: 's-9', name: 'مورد' } as Supplier],
        deletedIds: [],
      });
      socketHandlers.get('suppliers_updated')?.([{ id: 's-10', name: 'مورد مصفوفة' }]);
      socketHandlers.get('suppliers_updated')?.({ suppliers: [{ id: 's-11', name: 'مورد كائن' }] });
      socketHandlers.get('documents_delta')?.({
        upsert: [{ id: 'D-1', type: 'sale', amount: 100, date: '2026-11-18' } as ErpDocument],
      });
      await socketHandlers.get('documents_updated')?.([
        { id: 'D-2', type: 'sale', amount: 200, date: '2026-11-18' } as ErpDocument,
      ]);
      await socketHandlers.get('documents_updated')?.();
      socketHandlers.get('invoice_cancelled')?.({
        document: { id: 'D-2', type: 'sale', amount: 200, date: '2026-11-18', status: 'cancelled' },
      });
      socketHandlers.get('invoice_cancelled')?.({ invoiceId: 'D-1' });
      socketHandlers.get('purchase_orders_updated')?.({
        purchaseOrder: {
          id: 'po-2',
          supplierId: 's-1',
          date: '2026-11-18',
          status: 'معتمد',
          totalAmount: 300,
          items: [],
        },
      });
      socketHandlers.get('supplier_invoices_updated')?.({
        invoice: {
          id: 'si-2',
          supplierId: 's-1',
          date: '2026-11-18',
          status: 'مدفوعة',
          totalAmount: 300,
          paidAmount: 300,
          items: [],
        },
      });
    });

    // 8. Companion mobile, settings & window signals
    act(() => {
      socketHandlers.get('phone_scan_barcode')?.({ id: 1, name: 'test' });
      socketHandlers.get('phone_scan_ocr_invoice')?.({ total: 100 });
      socketHandlers.get('mobile_counts_updated')?.({ count: 5 });
      socketHandlers.get('stock_ledger_updated')?.({ productId: 1 });
      socketHandlers.get('settings_updated')?.({ storeName: 'متجر محدث' });
      socketHandlers.get('shifts_updated')?.({ id: 'sh-1' });
      socketHandlers.get('suspended_carts_updated')?.({});
      socketHandlers.get('parked_sale:created')?.({ id: 'ps-1' });
      socketHandlers.get('parked_sale:removed')?.({ id: 'ps-1' });
      socketHandlers.get('mobile_orders_updated')?.({ id: 'mo-1' });
      socketHandlers.get('bulk_categorize_progress')?.({ done: 10 });
      socketHandlers.get('remote_lock')?.({ locked: true });
    });

    expect(dispatchedEvents).toContain('mobile-counts-updated');
    expect(dispatchedEvents).toContain('stock-ledger-updated');
    expect(dispatchedEvents).toContain('invoice-cancelled');
    expect(dispatchedEvents).toContain('remote_lock');

    // 9. Ledger & Treasury delta (add + update + delete)
    await act(async () => {
      socketHandlers.get('ledger_delta')?.({
        upsert: [
          {
            id: 'L-D',
            date: '2026-11-18',
            account: 'cash',
            debitCents: 1500,
            creditCents: 0,
          } as unknown as LedgerEntry,
        ],
      });
      await socketHandlers.get('ledger_updated')?.([
        {
          id: 'L-U',
          date: '2026-11-18',
          account: 'cash',
          debitCents: 2500,
          creditCents: 0,
        } as unknown as LedgerEntry,
      ]);
      await socketHandlers.get('ledger_updated')?.();

      const asset: FixedAsset = {
        id: 'a-1',
        name: 'أصل محدث',
        category: 'معدات',
        purchaseDate: '2026-01-01',
        purchaseValue: 5000,
        salvageValue: 500,
        usefulLifeMonths: 60,
        accumulatedDepreciation: 0,
        lastDepreciationDate: '2026-01-01',
        status: 'active',
      };
      socketHandlers.get('treasury_delta')?.({ type: 'asset', data: asset });
      socketHandlers.get('treasury_delta')?.({ type: 'asset', data: { ...asset, id: 'a-2' } });

      const loan: Loan = {
        id: 'l-1',
        employeeName: 'سلفة محدثة',
        issueDate: '2026-01-01',
        totalAmount: 1000,
        paidAmount: 200,
        status: 'active',
        notes: '',
      };
      socketHandlers.get('treasury_delta')?.({ type: 'loan', data: loan });
      socketHandlers.get('treasury_delta')?.({ type: 'loan', data: { ...loan, id: 'l-2' } });

      const expense: Expense = {
        id: 'e-1',
        amount: 300,
        date: '2026-01-01',
        notes: '',
        category: 'rent',
        reference: 'r',
      };
      socketHandlers.get('treasury_delta')?.({ type: 'expense', data: expense });
      socketHandlers.get('treasury_delta')?.({ type: 'expense', data: { ...expense, id: 'e-2' } });

      const tpl: ExpenseTemplate = {
        id: 't-1',
        name: 'قالب محدث',
        amount: 1200,
        category: 'rent',
        frequency: 'monthly',
        isFixed: true,
      };
      socketHandlers.get('treasury_delta')?.({ type: 'expense_template', data: tpl });
      socketHandlers.get('treasury_delta')?.({
        type: 'expense_template',
        data: { ...tpl, id: 't-2' },
      });
      socketHandlers.get('treasury_delta')?.({
        type: 'expense_template_deleted',
        data: { id: 't-1' },
      });
    });

    // Wait past 250ms scheduleSyncTrigger debounce before unmount
    await new Promise(resolve => setTimeout(resolve, 300));
    unmount();
    expect(mockSocket.disconnect).toHaveBeenCalledTimes(1);
    cleanups.forEach(fn => fn());
  });

  it('skips admin-only fetches when user role is cashier', async () => {
    useStore.setState({
      currentUser: {
        id: 2,
        fullName: 'كاشير',
        role: { id: 2, name: 'cashier', permissions: ['pos.sell'] },
      },
    });
    const fetchMock = vi.fn(async (_url?: string) =>
      jsonResponse({ status: 'ok', serverTime: '2026-11-20 10:00:00' })
    );
    vi.stubGlobal('fetch', fetchMock);

    const { unmount } = renderHook(() => useRealtimeSync('127.0.0.1', true));
    await act(async () => {
      await socketHandlers.get('connect')?.();
      await socketHandlers.get('documents_updated')?.();
      await socketHandlers.get('ledger_updated')?.();
    });
    // Cashier only calls public /api/health to seed serverTime sync cursor,
    // skipping admin/manager bootstrap and documents/ledger full fetches
    const calledUrls = fetchMock.mock.calls.map(c => String(c[0] ?? ''));
    expect(calledUrls.length).toBe(1);
    expect(calledUrls[0]).toContain('/api/health');
    unmount();
  });

  it('tracks health checks, offline->online recovery outbox flush, and manual syncNow in useServerConnection', async () => {
    pendingCountMock.mockReturnValue(2);
    let failNext = true;
    const fetchMock = vi.fn(async () => {
      if (failNext) {
        throw new Error('network down');
      }
      return jsonResponse({ status: 'ok' }, true);
    });
    vi.stubGlobal('fetch', fetchMock);

    const { result, unmount } = renderHook(() => useServerConnection());

    await waitFor(() => {
      expect(result.current.isOnline).toBe(false);
    });

    // Trigger recovery when health check succeeds after offline
    failNext = false;
    pendingCountMock.mockReturnValue(1);
    await act(async () => {
      await result.current.syncNow();
    });
    expect(flushOutboxMock).toHaveBeenCalled();
    expect(result.current.lastSync).toBeTruthy();

    // Test multi-subscriber path
    const { unmount: unmountSecond } = renderHook(() => useServerConnection());
    unmountSecond();
    unmount();
  });
});
