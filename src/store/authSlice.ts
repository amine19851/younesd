import type { StateCreator } from 'zustand';
import { resumeBlockedItems } from '../db/outbox';
import { AuthAPI } from '../api/client';
import { getErrorStatus } from '../shared/utils/offlineMutation';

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

/** يحوّل أخطاء HTTP من client إلى نتيجة فشل مصادقة موحدة مع ترك أخطاء الشبكة لإعادة التمرير. */
function toAuthFailure(err: unknown): { ok: false; code?: string; retryAfterMs?: number } | null {
  const status = getErrorStatus(err);
  if (typeof status !== 'number' || status <= 0) {
    return null;
  }
  const payload =
    err && typeof err === 'object' && 'payload' in err
      ? ((err as { payload?: { code?: string; retryAfterMs?: number } | null }).payload ?? null)
      : null;
  const code = typeof payload === 'object' && payload !== null ? payload.code : undefined;
  const retryAfterMs =
    typeof payload === 'object' && payload !== null ? payload.retryAfterMs : undefined;
  return { ok: false, code: code ?? `HTTP_${status}`, retryAfterMs };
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
    try {
      const body = await AuthAPI.loginPin<{ user: CurrentUser }>(userId, pin);
      set({ currentUser: body.user });
      if (!body.user.mustChangeCredentials) {
        resumeBlockedItems().catch(console.error);
      }
      return { ok: true };
    } catch (err) {
      const failure = toAuthFailure(err);
      if (failure) return failure;
      throw err;
    }
  },

  loginOwner: async pin => {
    try {
      const body = await AuthAPI.loginOwner<{ user: CurrentUser }>(pin);
      set({ currentUser: body.user });
      if (!body.user.mustChangeCredentials) {
        resumeBlockedItems().catch(console.error);
      }
      return { ok: true };
    } catch (err) {
      const failure = toAuthFailure(err);
      if (failure) return failure;
      throw err;
    }
  },

  recoverOwner: async (recoveryCode, newPin) => {
    try {
      const body = await AuthAPI.recoverOwner<{ user: CurrentUser }>(recoveryCode, newPin);
      set({ currentUser: body.user });
      if (!body.user.mustChangeCredentials) {
        resumeBlockedItems().catch(console.error);
      }
      return { ok: true };
    } catch (err) {
      const failure = toAuthFailure(err);
      if (failure) return failure;
      throw err;
    }
  },

  logout: async () => {
    await AuthAPI.logout();
    set({ currentUser: null });
  },

  fetchSession: async () => {
    try {
      const body = await AuthAPI.getSession<{ user: CurrentUser }>();
      set({ currentUser: body.user });
      if (!body.user.mustChangeCredentials) {
        resumeBlockedItems().catch(console.error);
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
