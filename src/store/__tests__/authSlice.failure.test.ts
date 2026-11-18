import { describe, it, expect, vi, afterEach } from 'vitest';
import { createAuthSlice, type AuthSlice } from '../authSlice';

vi.mock('../../db/outbox', () => ({
  resumeBlockedItems: vi.fn(() => Promise.resolve()),
}));

function makeSlice(): AuthSlice {
  let state = {} as AuthSlice;
  const set = (p: Partial<AuthSlice> | ((s: AuthSlice) => Partial<AuthSlice>)) => {
    state = { ...state, ...(typeof p === 'function' ? p(state) : p) };
  };
  const get = () => state;
  state = (createAuthSlice as unknown as (s: unknown, g: unknown, a: unknown) => AuthSlice)(
    set,
    get,
    {}
  );
  return state;
}

describe('authSlice failure parsing', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps server code and retryAfterMs for JSON errors', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        json: async () => ({ code: 'TOO_MANY_ATTEMPTS', retryAfterMs: 5000 }),
      })
    );
    const res = await makeSlice().loginWithPin(1, '123456');
    expect(res).toEqual({ ok: false, code: 'TOO_MANY_ATTEMPTS', retryAfterMs: 5000 });
  });

  it('does not throw on non-JSON error bodies (e.g. 502) and reports HTTP status code', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 502,
        json: async () => {
          throw new SyntaxError('Unexpected token <');
        },
      })
    );
    const slice = makeSlice();
    await expect(slice.loginOwner('123456')).resolves.toMatchObject({
      ok: false,
      code: 'HTTP_502',
    });
    await expect(slice.recoverOwner('REC-AAAA-BBBB-CCCC-DDDD', '482915')).resolves.toMatchObject({
      ok: false,
      code: 'HTTP_502',
    });
  });

  it('supports login success, fetchSession, logout, and hasPermission checks', async () => {
    let currentState = {} as AuthSlice;
    const set = (p: Partial<AuthSlice> | ((s: AuthSlice) => Partial<AuthSlice>)) => {
      currentState = { ...currentState, ...(typeof p === 'function' ? p(currentState) : p) };
    };
    const get = () => currentState;
    currentState = (
      createAuthSlice as unknown as (s: unknown, g: unknown, a: unknown) => AuthSlice
    )(set, get, {});

    const adminUser = {
      id: 1,
      fullName: 'Owner',
      mustChangeCredentials: false,
      role: { id: 3, name: 'admin', permissions: ['*'] },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ user: adminUser }),
      })
    );

    await expect(currentState.loginWithPin(1, '482915')).resolves.toEqual({ ok: true });
    expect(currentState.hasPermission('sale:create')).toBe(true);

    await expect(currentState.loginOwner('482915')).resolves.toEqual({ ok: true });
    await expect(currentState.recoverOwner('REC-1', '482915')).resolves.toEqual({ ok: true });
    await currentState.fetchSession();
    expect(currentState.currentUser?.id).toBe(1);

    await currentState.logout();
    expect(currentState.currentUser).toBeNull();
    expect(currentState.hasPermission('sale:create')).toBe(false);

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await currentState.fetchSession();
    expect(currentState.currentUser).toBeNull();
  });
});
