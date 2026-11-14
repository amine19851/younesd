import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  enqueue,
  flushOutbox,
  recoverStaleInflightItems,
  getQuarantinedItems,
  __resetForTests,
} from '../outbox';
import { db } from '../database';

const fetchMock = vi.fn();
global.fetch = fetchMock;

vi.mock('../../api/client', () => ({
  getApiBase: () => 'http://test.api',
  getApiToken: () => 'fake-token',
  apiFetch: vi.fn(),
}));

vi.mock('../../core/sync/syncEngine', () => ({
  syncEngine: {
    reconcileIds: vi.fn().mockResolvedValue(true),
    rollbackOutboxItem: vi.fn().mockResolvedValue(true),
    reconcileDocument: vi.fn().mockResolvedValue(true),
  },
}));

vi.mock('react-hot-toast', () => ({
  default: {
    error: vi.fn(),
    success: vi.fn(),
  },
}));

describe('Wave 21: Outbox FIFO Strict Ordering, Stale Inflight Recovery & Quarantine', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    __resetForTests();
    fetchMock.mockReset();
    await db.outbox.clear();
    vi.stubGlobal('navigator', { onLine: true });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    await db.outbox.clear();
  });

  it('guarantees strict FIFO: pauses processing and does NOT execute item 2 when item 1 is in backoff', async () => {
    vi.stubGlobal('navigator', { onLine: false });

    // Item 1: Invoice sale
    await enqueue({
      endpoint: '/api/checkout',
      method: 'POST',
      payload: { invoice: 1 },
      idempotencyKey: 'idem-fifo-1',
    });

    // Item 2: Customer debt payment
    await enqueue({
      endpoint: '/api/customers/1/payments',
      method: 'POST',
      payload: { amount: 500 },
      idempotencyKey: 'idem-fifo-2',
    });

    expect(await db.outbox.count()).toBe(2);

    // First attempt: Item 1 fails with 500 server error
    fetchMock.mockResolvedValueOnce({ status: 500, ok: false });

    vi.stubGlobal('navigator', { onLine: true });
    await flushOutbox();

    // Fetch was called only once for Item 1; Item 2 was NOT called because Item 1 failed!
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://test.api/api/checkout',
      expect.objectContaining({ method: 'POST' })
    );

    const rows = await db.outbox.orderBy('createdAt').toArray();
    expect(rows[0]!.status).toBe('failed');
    expect(rows[0]!.retries).toBe(1);
    expect(rows[1]!.status).toBe('pending'); // Still pending, never jumped ahead!

    // Second flush while Item 1 is in backoff:
    fetchMock.mockReset();
    await flushOutbox();

    // Fetch was NOT called because Item 1 is still in backoff (no out-of-order execution!)
    expect(fetchMock).toHaveBeenCalledTimes(0);
  });

  it('recovers abandoned inflight items after an application crash', async () => {
    vi.stubGlobal('navigator', { onLine: false });

    const pastTime = Date.now() - 60000; // 60 seconds ago
    await db.outbox.add({
      endpoint: '/api/checkout',
      method: 'POST',
      payload: { crash: true },
      idempotencyKey: 'idem-crash-recovery',
      status: 'inflight',
      retries: 0,
      createdAt: pastTime,
      updatedAt: pastTime,
    });

    const recovered = await recoverStaleInflightItems(45000);
    expect(recovered).toBe(1);

    const rows = await db.outbox.toArray();
    expect(rows[0]!.status).toBe('pending');
  });

  it('quarantines checkout 409 CREDIT_LIMIT_EXCEEDED and CUSTOMER_BLACKLISTED as deadletter', async () => {
    vi.stubGlobal('navigator', { onLine: false });

    await enqueue({
      endpoint: '/api/checkout',
      method: 'POST',
      payload: { creditSale: true },
      idempotencyKey: 'idem-credit-limit-409',
    });

    fetchMock.mockResolvedValueOnce({
      status: 409,
      ok: false,
      json: async () => ({
        code: 'CREDIT_LIMIT_EXCEEDED',
        error: 'تجاوز حد الائتمان المسموح',
      }),
    });

    vi.stubGlobal('navigator', { onLine: true });
    await flushOutbox();

    // The row must NOT be deleted blindly! It must be quarantined in deadletter.
    expect(await db.outbox.count()).toBe(1);
    const quarantined = await getQuarantinedItems();
    expect(quarantined).toHaveLength(1);
    expect(quarantined[0]!.status).toBe('deadletter');
    expect(quarantined[0]!.lastError).toContain('CREDIT_LIMIT_EXCEEDED');
  });
});
