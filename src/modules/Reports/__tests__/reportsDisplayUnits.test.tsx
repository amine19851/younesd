import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import ReportsPage from '../index';

global.ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};

vi.mock('../../../api/reports', () => ({
  fetchSummary: vi.fn().mockResolvedValue({
    revenue: 50000,
    cogs: 30000,
    profit: 12000,
    margin: 24,
    salesCount: 3,
    returnsTotal: 300,
  }),
  fetchValuation: vi.fn().mockResolvedValue({
    totalValue: 2000000,
    totalQty: 10,
    categoryCount: 1,
    byCategory: {
      عامة: { qty: 10, value: 2000000 },
    },
  }),
  fetchMovements: vi.fn().mockResolvedValue({
    totalIn: 0,
    totalOut: 0,
    count: 0,
    movements: [],
  }),
  fetchTopProducts: vi.fn().mockResolvedValue({
    items: [{ id: 'p1', name: 'Lait', qty: 5, revenue: 25000, profit: 5000 }],
  }),
  fetchLowStock: vi.fn().mockResolvedValue({ items: [] }),
  fetchErpDocuments: vi.fn().mockResolvedValue([]),
}));

vi.mock('dexie-react-hooks', () => ({
  useLiveQuery: vi.fn().mockReturnValue(0),
}));

const normalize = (text: string | null) =>
  (text || '').replace(/[\s\u202f\u00a0\u200e\u200f\u061c]/g, '');

describe('ReportsPage display units (Q-46)', () => {
  it('renders report amounts in full dinars instead of dividing by 100', async () => {
    render(<ReportsPage />);

    await waitFor(() => {
      expect(screen.getByText('التقارير التحليلية')).toBeDefined();
    });
    await screen.findByText('Lait');

    const normalized = normalize(document.body.textContent);

    expect(normalized).toContain('50000,00');
    expect(normalized).toContain('12000,00');
    expect(normalized).toContain('2000000,00');
    expect(normalized).toContain('25000,00');
    expect(normalized).toContain('5000,00');

    expect(normalized).not.toMatch(/(^|\D)500,00/);
    expect(normalized).not.toContain('20000,00');
  });
});
