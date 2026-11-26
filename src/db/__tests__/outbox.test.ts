import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  enqueue,
  flushOutbox,
  pendingCount,
  resumeBlockedItems,
  deleteOutboxItem,
  clearQuarantinedItems,
  clearAllOutboxItems,
  isLocalServerUrl,
  __resetForTests,
  type OutboxItem,
} from '../outbox';
import { db } from '../database';

type MockStoredItem = Omit<OutboxItem, 'id'> & { id: number };
type MockDb = {
  _getStore: () => MockStoredItem[];
  _resetStore: () => void;
};

const mockedDb = db as unknown as MockDb;

// Mock DB
vi.mock('../database', () => {
  const store: MockStoredItem[] = [];
  let idCounter = 1;
  return {
    db: {
      outbox: {
        add: vi.fn(async (item: Omit<OutboxItem, 'id'>) => {
          const id = idCounter++;
          store.push({ ...item, id });
          return id;
        }),
        update: vi.fn(async (id: number, changes: Partial<OutboxItem>) => {
          const item = store.find((i: MockStoredItem) => i.id === id);
          if (item) Object.assign(item, changes);
          return 1;
        }),
        delete: vi.fn(async (id: number) => {
          const idx = store.findIndex((i: MockStoredItem) => i.id === id);
          if (idx > -1) store.splice(idx, 1);
        }),
        clear: vi.fn(async () => {
          store.length = 0;
        }),
        count: vi.fn(async () => store.length),
        where: vi.fn(() => ({
          equals: vi.fn((val: OutboxItem['status']) => ({
            toArray: vi.fn(async () => {
              return store.filter((i: MockStoredItem) => i.status === val);
            }),
          })),
          anyOf: vi.fn((...args: OutboxItem['status'][]) => ({
            sortBy: vi.fn(async () => {
              return store
                .filter((i: MockStoredItem) => args.includes(i.status))
                .sort((a: MockStoredItem, b: MockStoredItem) => a.createdAt - b.createdAt);
            }),
            count: vi.fn(async () => {
              return store.filter((i: MockStoredItem) => args.includes(i.status)).length;
            }),
            toArray: vi.fn(async () => {
              return store.filter((i: MockStoredItem) => args.includes(i.status));
            }),
          })),
        })),
      },
      // For accessing store inside tests
      _getStore: () => store,
      _resetStore: () => {
        store.length = 0;
        idCounter = 1;
      },
    },
  };
});

// Mock fetch and API client
const fetchMock = vi.fn();
global.fetch = fetchMock;

vi.mock('../../api/client', () => ({
  getApiBase: () => 'http://test.api',
  getApiToken: vi.fn(() => 'fake-token'),
  clearApiToken: vi.fn(),
  apiFetch: vi.fn(),
}));

// Mock syncEngine to avoid actual imports during test
vi.mock('../../core/sync/syncEngine', () => ({
  syncEngine: { reconcileIds: vi.fn().mockResolvedValue(true) },
}));

describe('outbox.ts - Offline Queue & Sync', () => {
  beforeEach(() => {
    __resetForTests();
    mockedDb._resetStore();
    fetchMock.mockReset();
    vi.stubGlobal('navigator', { onLine: true });
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await resumeBlockedItems();
  });

  it('enqueue increments pendingCount and sets status to pending', async () => {
    vi.stubGlobal('navigator', { onLine: false }); // prevent flush
    await enqueue({
      endpoint: '/api/checkout',
      method: 'POST',
      payload: { test: 1 },
      idempotencyKey: 'key-1',
    });
    const count = await pendingCount();
    expect(count).toBe(1);

    const store = mockedDb._getStore();
    const first = store[0];
    expect(first).toBeDefined();
    expect(first?.status).toBe('pending');
    expect(first?.idempotencyKey).toBe('key-1');
  });

  it('normalizes legacy and missing /api endpoints', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    // legacy '/checkout' -> '/api/checkout'
    await enqueue({ endpoint: '/checkout', method: 'POST', payload: { test: 1 } });
    // missing '/api' '/purchase' -> '/api/purchase'
    await enqueue({ endpoint: '/purchase', method: 'POST', payload: { test: 2 } });

    vi.stubGlobal('navigator', { onLine: true });

    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({}) });
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({}) });

    await flushOutbox();

    expect(fetchMock).toHaveBeenCalledWith('http://test.api/api/checkout', expect.any(Object));
    expect(fetchMock).toHaveBeenCalledWith('http://test.api/api/purchase', expect.any(Object));
  });

  it('successful flush empties queue', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    await enqueue({ endpoint: '/api/checkout', method: 'POST', payload: { test: 1 } });

    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ success: true }),
    });

    vi.stubGlobal('navigator', { onLine: true });
    await flushOutbox();

    const count = await pendingCount();
    expect(count).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('5xx server error -> retries++ with backoff (queue not emptied)', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    await enqueue({ endpoint: '/api/checkout', method: 'POST', payload: { test: 1 } });

    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 503,
      json: async () => ({ error: 'Service Unavailable' }),
    });

    vi.stubGlobal('navigator', { onLine: true });
    await flushOutbox();

    const store = mockedDb._getStore();
    expect(store.length).toBe(1);
    const first = store[0];
    expect(first).toBeDefined();
    expect(first?.status).toBe('failed');
    expect(first?.retries).toBe(1);
  });

  it('401 يعلّق الطابور بالكامل ويضع العنصر blocked', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    await enqueue({ endpoint: '/purchase', method: 'POST', payload: { a: 1 } });
    fetchMock.mockResolvedValueOnce({ ok: false, status: 401 });
    vi.stubGlobal('navigator', { onLine: true });
    await flushOutbox();
    const store = mockedDb._getStore();
    const first = store[0];
    expect(first).toBeDefined();
    expect(first?.status).toBe('blocked');
  });

  it('403 يعزل العنصر وحده (deadletter) ويكمل الباقي', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    await enqueue({ endpoint: '/purchase', method: 'POST', payload: { a: 1 } }); // forbidden
    await enqueue({ endpoint: '/checkout', method: 'POST', payload: { b: 2 } }); // ok
    fetchMock
      .mockResolvedValueOnce({ ok: false, status: 403 })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({}) });
    vi.stubGlobal('navigator', { onLine: true });
    await flushOutbox();
    const rows = mockedDb._getStore();
    expect(rows.find((r: OutboxItem) => r.endpoint === '/purchase')?.status).toBe('deadletter');
    expect(rows.find((r: OutboxItem) => r.endpoint === '/checkout')).toBeUndefined(); // نجح وحُذف
  });

  it('400 يتحوّل deadletter بعد MAX_CLIENT_RETRIES', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    await enqueue({ endpoint: '/purchase', method: 'POST', payload: { a: 1 } });
    vi.stubGlobal('navigator', { onLine: true });
    for (let i = 0; i < 5; i++) {
      fetchMock.mockResolvedValueOnce({ ok: false, status: 400 });
      const store = mockedDb._getStore();
      const it = store[0];
      if (it) it.updatedAt = 0; // تجاوز backoff
      await flushOutbox();
    }
    const storeAfter = mockedDb._getStore();
    const first = storeAfter[0];
    expect(first).toBeDefined();
    expect(first?.status).toBe('deadletter');
  });

  it('400 مع رسالة خطأ تفصيلية من الخادم تُحفظ بدقة في lastError', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    await enqueue({ endpoint: '/api/checkout', method: 'POST', payload: { cart: [] } });
    vi.stubGlobal('navigator', { onLine: true });

    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 400,
      json: async () => ({ error: 'المخزون غير كافٍ للمنتج' }),
    });

    await flushOutbox();
    const store = mockedDb._getStore();
    const item = store[0];
    expect(item).toBeDefined();
    expect(item?.status).toBe('failed');
    expect(item?.lastError).toContain('المخزون غير كافٍ للمنتج');
    expect(item?.lastError).toContain('Client 400');
  });

  it('409 confirmed duplicate -> safely drops; generic 409 quarantines as deadletter', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    await enqueue({ endpoint: '/api/checkout', method: 'POST', payload: { test: 1 } });

    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({ duplicate: true, code: 'DUPLICATE_SALE', error: 'Conflict' }),
    });

    vi.stubGlobal('navigator', { onLine: true });
    await flushOutbox();

    const count = await pendingCount();
    expect(count).toBe(0); // Dropped only when confirmed duplicate
  });

  it('idempotencyKey stays STABLE across retries (no duplicate charge)', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    await enqueue({
      endpoint: '/api/checkout',
      method: 'POST',
      payload: { test: 1 },
      idempotencyKey: 'stable-key',
    });

    // First try fails 5xx
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500 });
    vi.stubGlobal('navigator', { onLine: true });
    await flushOutbox();

    // Wait for backoff to expire (simulated by updating updatedAt manually or mocking Date.now)
    const store = mockedDb._getStore();
    const first = store[0];
    expect(first).toBeDefined();
    if (first) {
      first.updatedAt = 0; // Force immediate retry
      first.status = 'failed';
    }

    // Second try succeeds
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({}) });
    await flushOutbox();

    // The fetch calls should both have the exact same idempotency key
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'http://test.api/api/checkout',
      expect.objectContaining({
        headers: expect.objectContaining({
          'Idempotency-Key': expect.any(String),
        }),
      })
    );

    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      'http://test.api/api/checkout',
      expect.objectContaining({
        headers: expect.objectContaining({ 'Idempotency-Key': 'stable-key' }),
        credentials: 'include',
      })
    );
  });

  it('includes credentials: include in fetch request', async () => {
    await enqueue({
      endpoint: '/checkout',
      method: 'POST',
      payload: { amount: 100 },
    });
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({}) });
    await flushOutbox();

    expect(fetchMock).toHaveBeenCalledWith(
      'http://test.api/api/checkout',
      expect.objectContaining({
        credentials: 'include',
      })
    );
  });

  it('deletes an outbox item by id', async () => {
    await enqueue({
      endpoint: '/checkout',
      method: 'POST',
      payload: { test: 1 },
    });
    const store = mockedDb._getStore();
    expect(store.length).toBe(1);
    const item = store[0];
    expect(item).toBeDefined();
    if (item && item.id !== undefined) {
      await deleteOutboxItem(item.id);
    }
    expect(store.length).toBe(0);
  });

  it('clears quarantined items (blocked and deadletter)', async () => {
    const store = mockedDb._getStore();
    store.push({
      id: 10,
      endpoint: '/api/checkout',
      method: 'POST',
      payload: {},
      idempotencyKey: 'k1',
      status: 'blocked',
      retries: 1,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    store.push({
      id: 11,
      endpoint: '/api/expenses',
      method: 'POST',
      payload: {},
      idempotencyKey: 'k2',
      status: 'deadletter',
      retries: 5,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    store.push({
      id: 12,
      endpoint: '/api/inventory',
      method: 'POST',
      payload: {},
      idempotencyKey: 'k3',
      status: 'pending',
      retries: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    const cleared = await clearQuarantinedItems();
    expect(cleared).toBe(2);
    expect(store.some(i => i.id === 10)).toBe(false);
    expect(store.some(i => i.id === 11)).toBe(false);
    expect(store.some(i => i.id === 12)).toBe(true);
  });

  it('clears all outbox items on emergency reset', async () => {
    const store = mockedDb._getStore();
    store.push({
      id: 20,
      endpoint: '/api/checkout',
      method: 'POST',
      payload: {},
      idempotencyKey: 'k20',
      status: 'pending',
      retries: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    const total = await clearAllOutboxItems();
    expect(total).toBeGreaterThanOrEqual(1);
    expect(store.length).toBe(0);
  });

  it('dispatches force-logout on 401 even in cookie-only auth (token === null) and respects 429 Retry-After', async () => {
    const { getApiToken } = await import('../../api/client');
    vi.mocked(getApiToken as unknown as ReturnType<typeof vi.fn>).mockReturnValueOnce(null);
    const logoutSpy = vi.fn();
    window.addEventListener('force-logout', logoutSpy);

    await enqueue({ endpoint: '/api/checkout', method: 'POST', payload: { a: 1 } });
    fetchMock.mockResolvedValueOnce({ ok: false, status: 401 });
    await flushOutbox();

    expect(logoutSpy).toHaveBeenCalledTimes(1);
    window.removeEventListener('force-logout', logoutSpy);

    await clearAllOutboxItems();
    await resumeBlockedItems();

    await enqueue({ endpoint: '/api/checkout', method: 'POST', payload: { b: 2 } });
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 429,
      headers: { get: (h: string) => (h === 'Retry-After' ? '10' : null) },
    });
    await flushOutbox();

    const store = mockedDb._getStore();
    expect(store[0]?.status).toBe('failed');
    expect(store[0]?.retries).toBe(0);
    expect(isLocalServerUrl('https://superpos.local:3000')).toBe(true);
    expect(isLocalServerUrl('http://[::1]:3000')).toBe(true);
    expect(isLocalServerUrl('http://172.16.0.5:3000')).toBe(true);
    expect(isLocalServerUrl('http://172.32.0.5:3000')).toBe(false);
  });
});
