import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { ReceivablesPayablesCard } from '../ReceivablesPayablesCard';
import { CustomersAPI, apiFetch } from '../../../../api/client';
import type { Customer } from '../../../../shared/types';
import type { Supplier } from '../../../../data/procurementTypes';

vi.mock('../../../../api/client', () => ({
  CustomersAPI: {
    getAll: vi.fn(),
  },
  apiFetch: vi.fn(),
}));

describe('ReceivablesPayablesCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('fetches and calculates customer receivables and supplier payables accurately', async () => {
    vi.mocked(CustomersAPI.getAll).mockResolvedValue([
      { id: '1', name: 'زبون 1', currentDebt: 12000 },
      { id: '2', name: 'زبون 2', currentDebt: 8000 },
    ] as unknown as Customer[]);

    vi.mocked(apiFetch).mockResolvedValue([
      { id: '10', name: 'مورد الألبان', debt: 5000, outstandingBalance: 5000 },
    ] as unknown as Supplier[]);

    render(<ReceivablesPayablesCard />);

    await waitFor(() => {
      expect(screen.getByText('المركز المالي للذمم والمديونيات')).toBeDefined();
    });

    expect(screen.getByText('ديون الزبائن المستحقة (AR)')).toBeDefined();
    expect(screen.getByText('مستحقات الموردين (AP)')).toBeDefined();
    expect(screen.getByText(/2 زبون مدين/)).toBeDefined();
    expect(screen.getByText(/1 مورد مستحق/)).toBeDefined();
    expect(screen.getByText(/فائض مستحقات لصالح المتجر/)).toBeDefined();
  });
});
