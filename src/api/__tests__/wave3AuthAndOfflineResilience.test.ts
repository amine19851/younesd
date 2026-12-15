import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../db/database', () => ({
  db: {
    customers: {
      delete: vi.fn().mockResolvedValue(undefined),
      put: vi.fn().mockResolvedValue(undefined),
      clear: vi.fn().mockResolvedValue(undefined),
      bulkPut: vi.fn().mockResolvedValue(undefined),
    },
    documents: {
      delete: vi.fn().mockResolvedValue(undefined),
      put: vi.fn().mockResolvedValue(undefined),
    },
    ledger: {
      where: () => ({ equals: () => ({ delete: vi.fn().mockResolvedValue(undefined) }) }),
    },
    products: {
      put: vi.fn().mockResolvedValue(undefined),
      bulkPut: vi.fn().mockResolvedValue(undefined),
    },
  },
}));
import {
  apiFetch,
  AuthAPI,
  SystemAPI,
  SyncAPI,
  SuppliersAPI,
  TreasuryAPI,
  LedgerAPI,
  AppError,
} from '../client';
import { syncEngine } from '../../core/sync/syncEngine';
import { useStore } from '../../store/useStore';
import { isTransientNetworkError } from '../../shared/utils/offlineMutation';

describe('Wave 3: Centralized API client, auth mock resilience & sync rollback', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
  });

  it('supports minimal Response mocks, retries: 0 on Auth/Health/Sync APIs, and skipAuthLogout on 401', async () => {
    const forceLogoutSpy = vi.fn();
    window.addEventListener('force-logout', forceLogoutSpy);

    try {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => [{ id: 1, fullName: 'Admin' }],
      });
      const users = await AuthAPI.getUsers();
      expect(users).toEqual([{ id: 1, fullName: 'Admin' }]);
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/auth/users/for-login',
        expect.objectContaining({ method: 'GET' })
      );

      // 401 with AuthAPI (skipAuthLogout: true) must NOT dispatch global force-logout
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({ code: 'INVALID_PIN' }),
      });
      await expect(AuthAPI.loginPin(1, '0000')).rejects.toMatchObject({
        name: 'AppError',
        status: 401,
        payload: { code: 'INVALID_PIN' },
      });
      expect(forceLogoutSpy).not.toHaveBeenCalled();

      // Network rejection with retries: 0 must NOT retry silently
      global.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
      await expect(SystemAPI.health()).rejects.toMatchObject({
        name: 'AppError',
        status: 0,
      });
      expect(global.fetch).toHaveBeenCalledTimes(1);

      // Standard apiFetch without skipAuthLogout MUST still dispatch force-logout on 401
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({ error: 'Unauthorized' }),
      });
      await expect(apiFetch('/api/products', { retries: 0 })).rejects.toBeInstanceOf(AppError);
      expect(forceLogoutSpy).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('force-logout', forceLogoutSpy);
    }
  });

  it('covers SyncAPI, TreasuryAPI, SuppliersAPI, LedgerAPI and client/network classification', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      text: async () => JSON.stringify({ ok: true, assets: [], suppliers: [], products: [] }),
    });

    await SyncAPI.fetchPage('/api/sync/products', new URLSearchParams({ since: '2026-01-01' }));
    await TreasuryAPI.getAssets();
    await TreasuryAPI.getLoans();
    await TreasuryAPI.getExpenses();
    await TreasuryAPI.getExpenseTemplates();
    await SuppliersAPI.getAll();
    await LedgerAPI.getAll();

    expect(global.fetch).toHaveBeenCalledTimes(7);

    expect(isTransientNetworkError(new TypeError('Failed to fetch'))).toBe(true);
    expect(isTransientNetworkError(new AppError('timeout', 0))).toBe(true);
    expect(isTransientNetworkError(new AppError('bad gateway', 502))).toBe(true);
    expect(isTransientNetworkError(new AppError('validation', 400))).toBe(false);
    expect(isTransientNetworkError(new AppError('forbidden', 403))).toBe(false);
  });

  it('rolls back customer_create_optimistic and product_update_optimistic outbox failures', async () => {
    const updateDeltaSpy = vi.fn().mockResolvedValue(undefined);
    useStore.setState({
      customers: [
        { id: 1, name: 'ثابت', phone: '0550', debt: 0, creditLimit: 0, category: 'عادي' },
        { id: 'tmp_c99', name: 'مؤقت', phone: '0551', debt: 0, creditLimit: 0, category: 'عادي' },
      ] as never,
      updateProductsDelta: updateDeltaSpy,
    });

    await syncEngine.rollbackOutboxItem({
      rollback: { type: 'customer_create_optimistic', clientCustomerId: 'tmp_c99' },
    });
    expect(useStore.getState().customers.some(c => c.id === 'tmp_c99')).toBe(false);
    expect(useStore.getState().customers.some(c => c.id === 1)).toBe(true);

    const prevProd = { id: 7, name: 'قديم', sellPrice: 100 };
    await syncEngine.rollbackOutboxItem({
      rollback: { type: 'product_update_optimistic', previousProduct: prevProd },
    });
    expect(updateDeltaSpy).toHaveBeenCalledWith([prevProd]);
  });
});
