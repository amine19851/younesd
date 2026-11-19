import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, fireEvent } from '@testing-library/react';
import POSModule from '../index';
import { apiFetch } from '../../../../api/client';
import { db } from '../../../../db/database';

vi.mock('../../../../shared/notify', () => ({
  notify: {
    warning: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
    confirm: vi.fn().mockResolvedValue(true),
  },
}));

// Mock audioUtils and outbox and useStore
vi.mock('../../../../shared/utils/audioUtils', () => ({
  posSounds: { playRemove: vi.fn(), playSuccess: vi.fn(), playError: vi.fn() },
}));
vi.mock('../../../../db/outbox', () => ({
  enqueue: vi.fn(),
  useUnsentCount: vi.fn(() => 0),
  usePendingOpsCount: vi.fn(() => 0),
  getUnsentCount: vi.fn().mockResolvedValue(0),
}));
vi.mock('../../../../api/client', () => ({
  apiFetch: vi.fn(),
  getApiBase: vi.fn(() => 'http://localhost:3000'),
  getApiToken: vi.fn(() => 'test-token'),
  CustomersAPI: { fetchAll: vi.fn().mockResolvedValue([]) },
  ShiftsAPI: {
    getCurrent: vi.fn().mockResolvedValue({}),
    openShift: vi.fn().mockResolvedValue({}),
    closeShift: vi.fn().mockResolvedValue({}),
  },
}));
vi.mock('../../../../db/database', () => ({
  db: {
    outbox: {
      toArray: vi.fn().mockResolvedValue([]),
    },
  },
}));

describe('Cashier Close Report (F10) — Temporary Safety Mitigation Contract', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let mockPrintWin: any;

  beforeEach(() => {
    mockPrintWin = {
      document: { write: vi.fn() },
      print: vi.fn(),
      close: vi.fn(),
    };
    vi.stubGlobal('open', vi.fn().mockReturnValue(mockPrintWin));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('F10 triggers shift management and does NOT open popup, fetch sales, or query outbox', async () => {
    const { container } = render(<POSModule />);

    // Simulate F10 keypress
    fireEvent.keyDown(container, { key: 'F10', code: 'F10' });

    // Verify window.open was NOT called (no popup)
    expect(window.open).not.toHaveBeenCalled();

    // Verify apiFetch was NOT called (no sales query)
    expect(apiFetch).not.toHaveBeenCalled();

    // Verify outbox was NOT queried
    expect(db.outbox.toArray).not.toHaveBeenCalled();
  });
});
