import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { MobileAuditReview } from '../MobileAuditReview';
import { MobileAPI } from '../../../../api/client';

vi.mock('../../../../api/client', () => ({
  MobileAPI: {
    getPendingCounts: vi.fn(),
    approveCount: vi.fn(),
    rejectCount: vi.fn(),
  },
}));

vi.mock('../../../../shared/notify', () => ({
  notify: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    confirm: vi.fn().mockResolvedValue(true),
  },
  notifyError: vi.fn(),
}));

const mockPendingCounts = [
  {
    id: 101,
    event_id: 'EVT-101',
    product_id: 1,
    product_name: 'حليب معقم 1 لتر',
    barcode: '6130001001',
    counted_quantity: 15,
    current_stock: 10,
    device_id: 'HANDHELD-ZEBRA-01',
    device_name: 'جهاز المستودع 1',
    created_at: Date.now(),
    status: 'pending' as const,
  },
  {
    id: 102,
    event_id: 'EVT-102',
    product_id: 2,
    product_name: 'زيت نباتي 5 لتر',
    barcode: '6130001002',
    counted_quantity: 8,
    current_stock: 12,
    device_id: 'HANDHELD-ZEBRA-01',
    device_name: 'جهاز المستودع 1',
    created_at: Date.now(),
    status: 'pending' as const,
  },
  {
    id: 103,
    event_id: 'EVT-103',
    product_id: 3,
    product_name: 'سكر أبيض 1 كغ',
    barcode: '6130001003',
    counted_quantity: 20,
    current_stock: 20,
    device_id: 'HANDHELD-ZEBRA-02',
    device_name: 'جهاز الصالة 2',
    created_at: Date.now(),
    status: 'pending' as const,
  },
];

describe('MobileAuditReview UI Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(MobileAPI.getPendingCounts).mockResolvedValue({
      success: true,
      counts: mockPendingCounts,
    });
  });

  it('renders pending mobile counts and summary cards correctly', async () => {
    render(<MobileAuditReview lang="ar" />);

    expect(screen.getByText(/قراءات جرد الهاتف المعلقة/i)).toBeDefined();

    await waitFor(() => {
      expect(screen.getByText('حليب معقم 1 لتر')).toBeDefined();
      expect(screen.getByText('زيت نباتي 5 لتر')).toBeDefined();
      expect(screen.getByText('سكر أبيض 1 كغ')).toBeDefined();
    });

    // Check summary metrics
    expect(screen.getAllByText('3').length).toBeGreaterThan(0);
    expect(screen.getByText(/أصناف بها زيادة/i)).toBeDefined();
    expect(screen.getByText(/أصناف بها عجز/i)).toBeDefined();
    expect(screen.getByText(/أصناف مطابقة تماماً/i)).toBeDefined();
  });

  it('filters rows based on search input', async () => {
    render(<MobileAuditReview lang="ar" />);

    await waitFor(() => {
      expect(screen.getByText('حليب معقم 1 لتر')).toBeDefined();
    });

    const searchInput = screen.getByPlaceholderText(/البحث باسم المنتج/i);
    fireEvent.change(searchInput, { target: { value: 'سكر' } });

    expect(screen.getByText('سكر أبيض 1 كغ')).toBeDefined();
    expect(screen.queryByText('حليب معقم 1 لتر')).toBeNull();
    expect(screen.queryByText('زيت نباتي 5 لتر')).toBeNull();
  });

  it('handles approve action successfully and removes row from list', async () => {
    vi.mocked(MobileAPI.approveCount).mockResolvedValue({
      success: true,
      approved: true,
      newStock: 15,
    });

    render(<MobileAuditReview lang="ar" />);

    await waitFor(() => {
      expect(screen.getByText('حليب معقم 1 لتر')).toBeDefined();
    });

    const approveButtons = screen.getAllByTitle('اعتماد القراءة وتحديث المخزون');
    expect(approveButtons.length).toBeGreaterThan(0);

    fireEvent.click(approveButtons[0]!);

    await waitFor(() => {
      expect(MobileAPI.approveCount).toHaveBeenCalledWith(101);
      expect(screen.queryByText('حليب معقم 1 لتر')).toBeNull();
    });
  });

  it('handles reject action successfully and removes row from list', async () => {
    vi.mocked(MobileAPI.rejectCount).mockResolvedValue({
      success: true,
      rejected: true,
    });

    render(<MobileAuditReview lang="ar" />);

    await waitFor(() => {
      expect(screen.getByText('زيت نباتي 5 لتر')).toBeDefined();
    });

    const rejectButtons = screen.getAllByTitle('رفض القراءة');
    expect(rejectButtons.length).toBeGreaterThan(0);

    fireEvent.click(rejectButtons[1]!); // reject second item (id: 102)

    await waitFor(() => {
      expect(MobileAPI.rejectCount).toHaveBeenCalledWith(102);
      expect(screen.queryByText('زيت نباتي 5 لتر')).toBeNull();
    });
  });
});
