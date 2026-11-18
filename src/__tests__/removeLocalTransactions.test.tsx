import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import 'fake-indexeddb/auto';
import React from 'react';
import { render, act, waitFor } from '@testing-library/react';
import App from '../App';
import { useStore } from '../store/useStore';
import { db } from '../db/database';
import type { CurrentUser } from '../store/authSlice';
import type { Transaction } from '../shared/types';

// Mock dependencies to avoid network calls
vi.mock('../api/client', async () => {
  const actual = await vi.importActual<typeof import('../api/client')>('../api/client');
  return {
    ...actual,
    apiFetch: vi.fn().mockImplementation((url: string) => {
      if (url === '/api/ledger' || url.startsWith('/api/ledger')) return Promise.resolve([]);
      if (url === '/api/documents' || url.startsWith('/api/documents')) return Promise.resolve([]);
      if (url === '/api/settings') return Promise.resolve({ success: true, settings: {} });
      return Promise.resolve({});
    }),
    CustomersAPI: {
      getAll: vi.fn().mockResolvedValue([]),
    },
    ProductsAPI: {
      getAll: vi.fn().mockResolvedValue([]),
    },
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

describe('ARCH-1 PR5: Remove legacy localStorage younes_transactions read path', () => {
  const mockUser: CurrentUser = {
    id: 1,
    fullName: 'Admin User',
    role: { id: 1, name: 'admin', permissions: ['*'] },
  };

  const fakeStaleTxs = [
    { id: 99999, totalAmount: 99999, note: 'STALE_ZOMBIE_TX_FROM_LOCALSTORAGE' },
  ];

  beforeEach(async () => {
    vi.clearAllMocks();
    localStorage.clear();
    await db.transactions.clear();
    useStore.setState({ currentUser: null, transactions: [] });

    // Mark dexie migration as completed so migration.ts does not run
    localStorage.setItem('younes_migrated_to_dexie', 'true');
    localStorage.setItem('younes_server_ip', JSON.stringify('http://localhost:3000'));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does NOT read or populate younes_transactions from localStorage into store on app boot', async () => {
    // Seed fake stale transactions into localStorage
    localStorage.setItem('younes_transactions', JSON.stringify(fakeStaleTxs));
    useStore.setState({ currentUser: mockUser });

    render(<App />);

    // Allow effects to settle
    await act(async () => {
      await new Promise(r => setTimeout(r, 100));
    });

    // Verify transactions in store do NOT contain the fake stale transactions
    const currentTransactions = useStore.getState().transactions;
    expect(
      currentTransactions.some(
        (t: Transaction) =>
          t.id === 99999 || (t as { note?: string }).note === 'STALE_ZOMBIE_TX_FROM_LOCALSTORAGE'
      )
    ).toBe(false);
  });

  it('leaves the younes_transactions key untouched in localStorage (no automatic deletion/removeItem)', async () => {
    // Seed fake stale transactions into localStorage
    const rawPayload = JSON.stringify(fakeStaleTxs);
    localStorage.setItem('younes_transactions', rawPayload);
    useStore.setState({ currentUser: mockUser });

    render(<App />);

    // Allow effects to settle
    await act(async () => {
      await new Promise(r => setTimeout(r, 100));
    });

    // Assert key is STILL present in localStorage and has exact same data (not deleted)
    const storedValue = localStorage.getItem('younes_transactions');
    expect(storedValue).toBe(rawPayload);
  });

  it('uses Dexie or server data rather than localStorage for transactions', async () => {
    // Seed Dexie with a legitimate database transaction
    const dexieTx: Transaction = {
      id: 101,
      date: '2026-10-26T10:00:00Z',
      customerId: 1,
      items: [],
      total: 500,
      method: 'cash',
      status: 'completed',
    };
    await db.transactions.put(dexieTx);

    // Seed localStorage with fake stale transaction
    localStorage.setItem('younes_transactions', JSON.stringify(fakeStaleTxs));
    useStore.setState({ currentUser: mockUser });

    render(<App />);

    // The store should reflect Dexie/server data, not the localStorage zombie data
    await waitFor(
      () => {
        const currentTransactions = useStore.getState().transactions;
        expect(
          currentTransactions.some(
            (t: Transaction) =>
              t.id === 99999 ||
              (t as { note?: string }).note === 'STALE_ZOMBIE_TX_FROM_LOCALSTORAGE'
          )
        ).toBe(false);
        expect(currentTransactions.some((t: Transaction) => t.id === 101)).toBe(true);
      },
      { timeout: 3000 }
    );
  });
});
