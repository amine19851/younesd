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
    },
    customers: {
      count: vi.fn().mockResolvedValue(0),
      toArray: vi.fn().mockResolvedValue([]),
      clear: vi.fn().mockResolvedValue(undefined),
      bulkAdd: vi.fn().mockResolvedValue(undefined),
      bulkPut: vi.fn().mockResolvedValue(undefined),
    },
    suppliers: {
      toArray: vi.fn().mockResolvedValue([]),
      bulkPut: vi.fn().mockResolvedValue(true),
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
    useStore.setState({ suppliers: [] });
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
});
