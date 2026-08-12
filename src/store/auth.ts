import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { apiFetch, setApiToken, clearApiToken } from '../api/client';

type AuthLoginResponse = {
  token: string;
  id: number;
  username: string;
  displayName?: string;
  role?: string;
  mustChangePassword?: boolean;
};

export interface AuthUser {
  id: number;
  username: string;
  display_name?: string;
  role?: string;
  mustChangePassword?: boolean;
}

interface AuthState {
  user: AuthUser | null;
  loading: boolean;
  error: string | null;
  login: (username: string, password: string) => Promise<boolean>;
  logout: () => void;
}

export const useAuth = create<AuthState>()(
  persist(
    (set: (partial: Partial<AuthState>) => void) => ({
      user: null,
      loading: false,
      error: null,
      async login(username: string, password: string) {
        set({ loading: true, error: null });
        try {
          const res = await apiFetch<AuthLoginResponse>('/api/auth/login', {
            method: 'POST',
            body: JSON.stringify({ username, password }),
          });
          setApiToken(res.token);
          const userObj: AuthUser = {
            id: res.id,
            username: res.username,
            display_name: res.displayName,
            role: res.role,
            mustChangePassword: res.mustChangePassword,
          };
          set({ user: userObj, loading: false });
          return true;
        } catch (e: unknown) {
          const message = e instanceof Error ? e.message : 'فشل تسجيل الدخول';
          set({ error: message, loading: false });
          return false;
        }
      },
      logout() {
        clearApiToken();
        set({ user: null });
      },
    }),
    { name: 'superpos_auth', partialize: (s: AuthState) => ({ user: s.user }) }
  )
);
