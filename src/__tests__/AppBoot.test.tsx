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

vi.mock('../components/PinLogin', () => ({
  default: () => <div data-testid="login-screen">PinLogin Screen</div>,
}));
vi.mock('../components/Layout', () => ({
  default: () => <div data-testid="layout">App Layout</div>,
}));
vi.mock('../components/SystemDiagnostic', () => ({
  default: () => <div data-testid="diagnostic">SystemDiagnostic</div>,
}));
vi.mock('../components/CommandPalette', () => ({
  CommandPalette: () => null,
}));
vi.mock('../components/DataDoctor', () => ({
  DataDoctor: () => null,
}));
vi.mock('../components/ErrorBoundary', () => ({
  ErrorBoundary: ({ children }: { children: React.ReactNode }) => children,
}));

describe('App Boot Auth Gate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useStore.setState({ currentUser: null });
    localStorage.setItem('younes_server_ip', JSON.stringify('http://localhost:3000'));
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
