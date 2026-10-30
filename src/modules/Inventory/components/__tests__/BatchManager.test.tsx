import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { BatchManager } from '../BatchManager';

// Mock useInventory hook
const mockExpirationBatches = [
  {
    productId: 1,
    productName: 'حليب المراعي',
    batchNo: 'B-2026-01',
    qty: 25,
    expiryDate: '2026-12-31',
    daysLeft: 60,
  },
  {
    productId: 2,
    productName: 'جبنة لافاش كيري',
    batchNo: 'B-2026-02',
    qty: 10,
    expiryDate: '2026-11-01',
    daysLeft: 2,
  },
];

vi.mock('../../hooks/useInventory', () => ({
  useInventory: () => ({
    expirationBatches: mockExpirationBatches,
  }),
}));

describe('INV-CLEAN-1: BatchManager tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders batch columns correctly without "إجراءات" column and without any delete button', () => {
    render(<BatchManager />);

    // Table headers that SHOULD exist:
    expect(screen.getByText('المنتج')).toBeDefined();
    expect(screen.getByText('رقم الدفعة')).toBeDefined();
    expect(screen.getByText('الكمية')).toBeDefined();
    expect(screen.getByText('تاريخ الانتهاء')).toBeDefined();
    expect(screen.getByText('الأيام المتبقية')).toBeDefined();
    expect(screen.getByText('الحالة')).toBeDefined();

    // 1. Column header "إجراءات" must NOT exist
    expect(screen.queryByText('إجراءات')).toBeNull();

    // 2. Delete button must NOT exist
    expect(screen.queryByTitle('حذف هذه الدفعة')).toBeNull();
    expect(screen.queryByRole('button', { name: /حذف/i })).toBeNull();

    // Check rows data rendered
    expect(screen.getByText('حليب المراعي')).toBeDefined();
    expect(screen.getByText('B-2026-01')).toBeDefined();
    expect(screen.getByText('25')).toBeDefined();
  });
});
