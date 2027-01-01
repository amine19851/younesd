import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { apiFetch, AppError, REQUEST_TIMEOUT_CODE, REQUEST_TIMEOUT_MESSAGE } from '../client';
import { isTransientNetworkError } from '../../shared/utils/offlineMutation';
import { resolveOutboxTimeoutMs } from '../../db/outbox';

describe('Wave 1 (TIMEOUT-CORE-W1) — Smart Retries, Split Body Read Timer & Arabic Timeout Errors', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.useRealTimers();
  });

  it('defaults retries to 0 on mutating POST/PUT/DELETE and 1 on GET, throwing structured Arabic REQUEST_TIMEOUT AppError on abort', async () => {
    const abortErr = Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' });
    const fetchMock = vi.fn().mockRejectedValue(abortErr);
    global.fetch = fetchMock;

    // 1. Mutating POST must NOT retry automatically (prevents double-hammering SQLite)
    await expect(
      apiFetch('/api/purchase', { method: 'POST', body: JSON.stringify({ items: [] }) })
    ).rejects.toMatchObject({
      name: 'AppError',
      status: 0,
      code: REQUEST_TIMEOUT_CODE,
      message: REQUEST_TIMEOUT_MESSAGE,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 2. Read-only GET retries once by default (2 calls total)
    fetchMock.mockClear();
    await expect(apiFetch('/api/settings')).rejects.toMatchObject({
      name: 'AppError',
      status: 0,
      code: REQUEST_TIMEOUT_CODE,
      message: REQUEST_TIMEOUT_MESSAGE,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('separates header wait timeoutMs from bodyReadTimeoutMs so large 200 OK payloads do not abort mid-read', async () => {
    global.fetch = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
      await new Promise(resolve => setTimeout(resolve, 20));
      if (init?.signal?.aborted) {
        throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
      }
      return {
        ok: true,
        status: 200,
        headers: {
          get: (k: string) => (k.toLowerCase() === 'content-type' ? 'application/json' : null),
        },
        text: async () => {
          // Body read takes 70ms (> 40ms header timeoutMs, but < 250ms bodyReadTimeoutMs)
          await new Promise(resolve => setTimeout(resolve, 70));
          if (init?.signal?.aborted) {
            throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
          }
          return JSON.stringify({ success: true, rows: 5000 });
        },
      };
    });

    const result = await apiFetch<{ success: boolean; rows: number }>('/api/products', {
      timeoutMs: 40,
      bodyReadTimeoutMs: 250,
      retries: 0,
    });
    expect(result).toEqual({ success: true, rows: 5000 });
  });

  it('classifies REQUEST_TIMEOUT AppError and Arabic timeout text as transient network errors and resolves dynamic outbox timeouts', () => {
    const timeoutErr = new AppError(
      REQUEST_TIMEOUT_MESSAGE,
      0,
      { code: REQUEST_TIMEOUT_CODE },
      REQUEST_TIMEOUT_CODE
    );
    expect(isTransientNetworkError(timeoutErr)).toBe(true);
    expect(isTransientNetworkError(new Error(REQUEST_TIMEOUT_MESSAGE))).toBe(true);
    expect(isTransientNetworkError({ code: REQUEST_TIMEOUT_CODE })).toBe(true);

    expect(resolveOutboxTimeoutMs('/api/purchase')).toBe(45000);
    expect(resolveOutboxTimeoutMs('/api/mobile/counts/bulk-approve')).toBe(45000);
    expect(resolveOutboxTimeoutMs('/api/mobile/receipts/99/approve')).toBe(45000);
    expect(resolveOutboxTimeoutMs('/api/checkout')).toBe(25000);
    expect(resolveOutboxTimeoutMs('/api/customers/12/payment')).toBe(25000);
  });
});
