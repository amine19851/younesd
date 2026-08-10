import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SyncIndicator } from '../SyncIndicator';
import * as serverConnection from '../../hooks/useServerConnection';

// Mock the hook
vi.mock('../../hooks/useServerConnection', () => ({
  useServerConnection: vi.fn(),
}));

describe('SyncIndicator', () => {
  const useServerConnectionMock = vi.mocked(serverConnection.useServerConnection);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders nothing (hidden) when online with 0 pending ops', () => {
    useServerConnectionMock.mockReturnValue({
      isOnline: true,
      pendingOps: 0,
      isSyncing: false,
      lastSync: null,
      syncNow: vi.fn(),
      hostname: 'localhost',
      refreshPending: vi.fn(),
    });

    const { container } = render(<SyncIndicator />);
    expect(container.innerHTML).toBe('');
  });

  it('renders offline indicator when offline', () => {
    useServerConnectionMock.mockReturnValue({
      isOnline: false,
      pendingOps: 3,
      isSyncing: false,
      lastSync: null,
      syncNow: vi.fn(),
      hostname: 'localhost',
      refreshPending: vi.fn(),
    });

    render(<SyncIndicator />);
    expect(screen.getByText('وضع عدم الاتصال')).toBeDefined();
    expect(screen.getByText('3 عمليات قيد الانتظار')).toBeDefined();
  });

  it('renders syncing indicator when syncing or has pending ops', () => {
    useServerConnectionMock.mockReturnValue({
      isOnline: true,
      pendingOps: 2,
      isSyncing: false,
      lastSync: null,
      syncNow: vi.fn(),
      hostname: 'localhost',
      refreshPending: vi.fn(),
    });

    render(<SyncIndicator />);
    expect(screen.getByText('جاري المزامنة...')).toBeDefined();
    expect(screen.getByText('2 متبقية')).toBeDefined();
  });
});
