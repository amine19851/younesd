import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useAuth } from '../auth';
import * as apiClient from '../../api/client';

// Mock dependencies
vi.mock('../../api/client', () => ({
  apiFetch: vi.fn(),
  setApiToken: vi.fn(),
  clearApiToken: vi.fn(),
}));

describe('useAuth Store', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuth.setState({ user: null, loading: false, error: null });
  });

  it('starts with a null user and no error', () => {
    const state = useAuth.getState();
    expect(state.user).toBeNull();
    expect(state.loading).toBe(false);
    expect(state.error).toBeNull();
  });

  it('login success sets user, token, and clears loading/error', async () => {
    // Setup mock
    vi.mocked(apiClient.apiFetch).mockResolvedValueOnce({
      token: 'fake-jwt-token',
      id: 1,
      username: 'admin',
      displayName: 'Admin User',
      role: 'admin',
      mustChangePassword: false,
    });

    const success = await useAuth.getState().login('admin', 'password');

    expect(success).toBe(true);
    expect(apiClient.apiFetch).toHaveBeenCalledWith('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'admin', password: 'password' }),
    });
    expect(apiClient.setApiToken).toHaveBeenCalledWith('fake-jwt-token');

    const state = useAuth.getState();
    expect(state.user).toEqual({
      id: 1,
      username: 'admin',
      display_name: 'Admin User',
      role: 'admin',
      mustChangePassword: false,
    });
    expect(state.loading).toBe(false);
    expect(state.error).toBeNull();
  });

  it('login failure sets error message and returns false', async () => {
    vi.mocked(apiClient.apiFetch).mockRejectedValueOnce(new Error('Invalid credentials'));

    const success = await useAuth.getState().login('wrong', 'pass');

    expect(success).toBe(false);
    expect(apiClient.setApiToken).not.toHaveBeenCalled();

    const state = useAuth.getState();
    expect(state.user).toBeNull();
    expect(state.loading).toBe(false);
    expect(state.error).toBe('Invalid credentials');
  });

  it('logout clears token and sets user to null', () => {
    // Set an initial user
    useAuth.setState({
      user: { id: 1, username: 'admin' },
    });

    useAuth.getState().logout();

    expect(apiClient.clearApiToken).toHaveBeenCalled();

    const state = useAuth.getState();
    expect(state.user).toBeNull();
  });
});
