import type { StateCreator } from 'zustand';

export type Role = { id: number; name: string; permissions: string[] };
export type CurrentUser = {
  id: number;
  fullName: string;
  role: Role;
  mustChangeCredentials?: boolean;
};

export type AuthSlice = {
  currentUser: CurrentUser | null;
  loginWithPin: (
    userId: number,
    pin: string
  ) => Promise<{ ok: boolean; code?: string; retryAfterMs?: number }>;
  loginOwner: (pin: string) => Promise<{ ok: boolean; code?: string; retryAfterMs?: number }>;
  recoverOwner: (
    recoveryCode: string,
    newPin: string
  ) => Promise<{ ok: boolean; code?: string; retryAfterMs?: number }>;
  logout: () => Promise<void>;
  fetchSession: () => Promise<void>;
  hasPermission: (permission: string) => boolean;
};

/** يقرأ جسم الخطأ بأمان: الاستجابة غير JSON (502، جسم فارغ) لا يجب أن تتحول إلى استثناء. */
async function readFailure(
  res: Response
): Promise<{ ok: false; code?: string; retryAfterMs?: number }> {
  const body = (await res.json().catch(() => null)) as {
    code?: string;
    retryAfterMs?: number;
  } | null;
  return { ok: false, code: body?.code ?? `HTTP_${res.status}`, retryAfterMs: body?.retryAfterMs };
}

/**
 * @contract UI-only mirror of the server session, for conditional rendering.
 * @invariant Never persisted (no `persist` middleware) — a hard refresh always
 *            re-derives this from the httpOnly cookie via a real network call,
 *            never from localStorage. The cookie is the actual security boundary;
 *            this state is purely a rendering convenience.
 */
export const createAuthSlice: StateCreator<AuthSlice> = (set, get) => ({
  currentUser: null,

  loginWithPin: async (userId, pin) => {
    const res = await fetch('/api/auth/login-pin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ userId, pin }),
    });
    if (!res.ok) {
      return await readFailure(res);
    }
    const body = (await res.json()) as { user: CurrentUser };
    try {
      sessionStorage.setItem('current_pin_temp', pin);
    } catch {
      // ignore
    }
    set({ currentUser: body.user });
    if (!body.user.mustChangeCredentials) {
      import('../db/outbox').then(({ resumeBlockedItems }) => {
        resumeBlockedItems().catch(console.error);
      });
    }
    return { ok: true };
  },

  loginOwner: async pin => {
    const res = await fetch('/api/auth/login-owner', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ pin }),
    });
    if (!res.ok) {
      return await readFailure(res);
    }
    const body = (await res.json()) as { user: CurrentUser };
    try {
      sessionStorage.setItem('current_pin_temp', pin);
    } catch {
      // ignore
    }
    set({ currentUser: body.user });
    if (!body.user.mustChangeCredentials) {
      import('../db/outbox').then(({ resumeBlockedItems }) => {
        resumeBlockedItems().catch(console.error);
      });
    }
    return { ok: true };
  },

  recoverOwner: async (recoveryCode, newPin) => {
    const res = await fetch('/api/auth/recovery/recover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ recoveryCode, newPin }),
    });
    if (!res.ok) {
      return await readFailure(res);
    }
    const body = (await res.json()) as { user: CurrentUser };
    set({ currentUser: body.user });
    if (!body.user.mustChangeCredentials) {
      import('../db/outbox').then(({ resumeBlockedItems }) => {
        resumeBlockedItems().catch(console.error);
      });
    }
    return { ok: true };
  },

  logout: async () => {
    try {
      sessionStorage.removeItem('current_pin_temp');
    } catch {
      // ignore
    }
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
    set({ currentUser: null });
  },

  fetchSession: async () => {
    try {
      const res = await fetch('/api/auth/session', { credentials: 'include' });
      if (res.ok) {
        const body = (await res.json()) as { user: CurrentUser };
        set({ currentUser: body.user });
        if (!body.user.mustChangeCredentials) {
          import('../db/outbox').then(({ resumeBlockedItems }) => {
            resumeBlockedItems().catch(console.error);
          });
        }
      } else {
        set({ currentUser: null });
      }
    } catch {
      set({ currentUser: null });
    }
  },

  hasPermission: permission => {
    const perms = get().currentUser?.role?.permissions;
    if (!perms || !Array.isArray(perms)) return false;
    if (perms.includes('*')) return true;
    return perms.includes(permission);
  },
});
