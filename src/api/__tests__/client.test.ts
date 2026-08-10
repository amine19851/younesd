import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  apiFetch,
  AppError,
  ProductsAPI,
  CustomersAPI,
  getApiToken,
  setApiToken,
  clearApiToken,
  UsersAPI,
} from '../client';

describe('client.ts', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    localStorage.clear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('apiFetch succeeds on valid JSON response', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      text: async () => JSON.stringify({ success: true, data: 123 }),
    });

    const res = await apiFetch('/test', { retries: 0 });
    expect(res).toEqual({ success: true, data: 123 });
    expect(global.fetch).toHaveBeenCalled();
  });

  it('apiFetch handles non-JSON response', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'text/plain' }),
      text: async () => 'hello world',
    });

    const res = await apiFetch('/test', { retries: 0 });
    expect(res).toBe('hello world');
  });

  it('apiFetch throws AppError on failure', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      headers: new Headers({ 'content-type': 'application/json' }),
      text: async () => JSON.stringify({ error: 'Bad Request' }),
    });

    await expect(apiFetch('/test', { retries: 0 })).rejects.toThrow(AppError);
  });

  it('tests token management', () => {
    setApiToken('my-token');
    expect(getApiToken()).toBe('my-token');
    clearApiToken();
    expect(getApiToken()).toBeNull();
  });

  it('wrappers call apiFetch correctly', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      text: async () => JSON.stringify([{ id: 1 }]),
    });

    const products = await ProductsAPI.getAll();
    expect(products).toEqual([{ id: 1 }]);

    const customers = await CustomersAPI.getAll();
    expect(customers).toEqual([{ id: 1 }]);
  });

  it('UsersAPI wrappers call apiFetch correctly', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      text: async () => JSON.stringify({ success: true }),
    });

    await UsersAPI.getAll();
    await UsersAPI.create({ username: 'test' });
    await UsersAPI.update(1, { password: 'new' });
    await UsersAPI.delete(1);
    await UsersAPI.generateRecoveryKey();
    await UsersAPI.recoverPassword({ recoveryKey: '123', newPassword: 'abc' });

    expect(global.fetch).toHaveBeenCalledTimes(6);
  });
});
