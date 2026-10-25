import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getUnsentCount, useUnsentCount, type OutboxItem } from '../outbox';
import { db } from '../database';

type MockStoredItem = Omit<OutboxItem, 'id'> & { id: number };

vi.mock('../database', () => {
  const store: MockStoredItem[] = [];
  return {
    db: {
      outbox: {
        count: vi.fn(async () => store.length),
        add: vi.fn(async (item: Omit<OutboxItem, 'id'>) => {
          store.push({ ...item, id: store.length + 1 });
        }),
      },
      _store: store,
      _reset: () => {
        store.length = 0;
      },
    },
  };
});

describe('Outbox Counter Unit Tests (ARCH-1 PR1)', () => {
  const mockedDb = db as unknown as { _store: MockStoredItem[]; _reset: () => void };

  beforeEach(() => {
    mockedDb._reset();
    vi.clearAllMocks();
  });

  it('returns 0 when outbox is empty', async () => {
    const count = await getUnsentCount();
    expect(count).toBe(0);
  });

  it('returns N when outbox has N pending items', async () => {
    mockedDb._store.push(
      {
        id: 1,
        endpoint: '/api/checkout',
        method: 'POST',
        payload: { test: 1 },
        idempotencyKey: 'k1',
        status: 'pending',
        retries: 0,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
      {
        id: 2,
        endpoint: '/api/checkout',
        method: 'POST',
        payload: { test: 2 },
        idempotencyKey: 'k2',
        status: 'pending',
        retries: 0,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
      {
        id: 3,
        endpoint: '/api/returns',
        method: 'POST',
        payload: { test: 3 },
        idempotencyKey: 'k3',
        status: 'pending',
        retries: 0,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }
    );

    const count = await getUnsentCount();
    expect(count).toBe(3);
  });

  it('counts items with mixed statuses and ensures failed items are still counted', async () => {
    mockedDb._store.push(
      {
        id: 1,
        endpoint: '/api/checkout',
        method: 'POST',
        payload: {},
        idempotencyKey: 'k1',
        status: 'pending',
        retries: 0,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
      {
        id: 2,
        endpoint: '/api/checkout',
        method: 'POST',
        payload: {},
        idempotencyKey: 'k2',
        status: 'inflight',
        retries: 1,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
      {
        id: 3,
        endpoint: '/api/checkout',
        method: 'POST',
        payload: {},
        idempotencyKey: 'k3',
        status: 'failed',
        retries: 3,
        lastError: 'Server 500',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
      {
        id: 4,
        endpoint: '/api/returns',
        method: 'POST',
        payload: {},
        idempotencyKey: 'k4',
        status: 'blocked',
        retries: 1,
        lastError: 'Auth 401',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
      {
        id: 5,
        endpoint: '/api/checkout',
        method: 'POST',
        payload: {},
        idempotencyKey: 'k5',
        status: 'deadletter',
        retries: 5,
        lastError: 'Forbidden 403',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }
    );

    const count = await getUnsentCount();
    // All 5 items must be counted (including failed, blocked, and deadletter items)
    expect(count).toBe(5);
  });

  it('exports useUnsentCount hook definition', () => {
    expect(typeof useUnsentCount).toBe('function');
  });
});
