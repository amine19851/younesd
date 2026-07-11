import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import 'fake-indexeddb/auto';
import React from 'react';
import { render, act } from '@testing-library/react';
import App from '../App';
import * as apiClient from '../api/client';
import { useStore } from '../store/useStore';
import { io } from 'socket.io-client';

// Mock dependencies
vi.mock('../api/client', async () => {
  const actual = await vi.importActual<typeof import('../api/client')>('../api/client');
  return {
    ...actual,
    apiFetch: vi.fn().mockResolvedValue({}),
  };
});

vi.mock('socket.io-client', () => ({
  io: vi.fn(() => ({
    on: vi.fn(),
    disconnect: vi.fn(),
    io: { on: vi.fn() },
  })),
}));

// Provide an empty mock for modules we don't care about rendering
vi.mock('../modules/Sales/POS', () => ({ default: () => <div>POS</div> }));
vi.mock('../components/Login', () => ({ default: () => <div>Login</div> }));

describe('App Boot Auth Gate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useStore.setState({
      isAuthenticated: false,
      serverIp: 'http://localhost:3000', // ensure serverIp is set to trigger realtime sync if unguarded
      effectiveIp: 'http://localhost:3000',
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does not issue protected /api calls when isAuthenticated is false', async () => {
    render(<App />);

    // Allow effects to settle
    await act(async () => {
      await new Promise(r => setTimeout(r, 100));
    });

    // Check calls to apiFetch
    const calls = vi.mocked(apiClient.apiFetch).mock.calls;

    // We expect ZERO calls to protected routes (like /api/phone/remote-status or others)
    const protectedCalls = calls.filter((call: unknown[]) => {
      const endpoint = call[0] as string;
      // If there are public paths fetched on boot, we ignore them
      return endpoint !== '/api/heartbeat';
    });

    expect(protectedCalls.length).toBe(0);

    // Also assert that socket.io wasn't initialized
    expect(io).not.toHaveBeenCalled();
  });
});
