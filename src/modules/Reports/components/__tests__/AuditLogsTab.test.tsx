import React from 'react';
import { render, screen, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { AuditLogsTab } from '../AuditLogsTab';
import { apiFetch } from '../../../../api/client';

vi.mock('../../../../api/client', () => ({
  apiFetch: vi.fn(),
}));

describe('AuditLogsTab', () => {
  it('renders loading state initially and then shows empty state', async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce([]);

    await act(async () => {
      render(<AuditLogsTab />);
    });

    await waitFor(() => {
      expect(screen.getByText(/لا توجد سجلات/i)).toBeDefined();
    });
  });

  it('renders logs correctly', async () => {
    const mockLogs = [
      {
        id: 1,
        timestamp: '2026-08-14T20:00:00Z',
        actor: 'admin',
        action: 'RETURN',
        entity_type: 'document',
        entity_id: 'doc1',
        details: { amount: 1500 },
        ip_address: '127.0.0.1',
      },
    ];
    vi.mocked(apiFetch).mockResolvedValueOnce(mockLogs);

    await act(async () => {
      render(<AuditLogsTab />);
    });

    await waitFor(() => {
      expect(screen.getByText(/إرجاع منتجات/i)).toBeDefined();
      expect(screen.getByText(/500/i)).toBeDefined(); // 1500 cents
    });
  });

  it('renders error state on fetch failure', async () => {
    vi.mocked(apiFetch).mockRejectedValueOnce(new Error('Network error'));

    await act(async () => {
      render(<AuditLogsTab />);
    });

    await waitFor(() => {
      expect(screen.getByText(/Network error/i)).toBeDefined();
    });
  });
});
