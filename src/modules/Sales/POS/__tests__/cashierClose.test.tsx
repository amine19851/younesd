import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react';
import POSModule from '../index';
import { apiFetch } from '../../../../api/client';

// Mock audioUtils and outbox and useStore
vi.mock('../../../../shared/utils/audioUtils', () => ({
  posSounds: { playRemove: vi.fn(), playSuccess: vi.fn(), playError: vi.fn() },
}));
vi.mock('../../../../db/outbox', () => ({
  enqueue: vi.fn(),
  useUnsentCount: vi.fn(() => 0),
  getUnsentCount: vi.fn().mockResolvedValue(0),
}));
vi.mock('../../../../api/client', () => ({
  apiFetch: vi.fn(),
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

describe('Cashier Close Report (F10)', () => {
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

  it('calls apiFetch with /sales/today and renders non-zero totals on F10', async () => {
    // Mock the apiFetch response
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (apiFetch as any).mockResolvedValueOnce({ total: 15000, count: 12, returns: 1 });

    const { container } = render(<POSModule />);

    // Simulate F10 keypress
    fireEvent.keyDown(container, { key: 'F10', code: 'F10' });

    // Wait for the window.open call and apiFetch
    await waitFor(() => {
      expect(window.open).toHaveBeenCalledWith('', '_blank', 'width=320,height=600');
    });

    expect(apiFetch).toHaveBeenCalledWith('/sales/today');

    // Wait for the document to be written
    await waitFor(() => {
      expect(mockPrintWin.document.write).toHaveBeenCalled();
    });

    const writtenHtml = mockPrintWin.document.write.mock.calls[0][0];

    // Verify the totals are rendered in the HTML
    expect(writtenHtml).toContain('12'); // count
    expect(writtenHtml).toContain('1'); // returns
    expect(writtenHtml).toContain('15');
    expect(writtenHtml).toContain('000'); // total is formatted so no comma
  });
});
