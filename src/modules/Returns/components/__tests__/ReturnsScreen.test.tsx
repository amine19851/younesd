import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ReturnsScreen } from '../ReturnsScreen';

vi.mock('../../../../api/client', () => ({
  DocumentsAPI: {
    getById: vi.fn(),
    getAll: vi.fn().mockResolvedValue([]),
  },
  ReturnsAPI: {
    submitReturn: vi.fn(),
  },
  CustomersAPI: {
    getById: vi.fn(),
  },
}));

describe('ReturnsScreen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders tab navigation and modal title when open', async () => {
    await act(async () => {
      render(<ReturnsScreen isOpen={true} onClose={vi.fn()} />);
    });

    expect(screen.getByText('إدارة ومرتجعات المبيعات')).toBeDefined();
    expect(screen.getByText('إرجاع مبيعات جديد')).toBeDefined();
    expect(screen.getByText('سجل ومتابعة المرتجعات')).toBeDefined();
    expect(screen.getByPlaceholderText(/أدخل أو امسح رقم الفاتورة/)).toBeDefined();
  });

  it('switches to history tab when clicked', async () => {
    await act(async () => {
      render(<ReturnsScreen isOpen={true} onClose={vi.fn()} />);
    });

    const historyTabBtn = screen.getByText('سجل ومتابعة المرتجعات');
    await act(async () => {
      fireEvent.click(historyTabBtn);
    });

    await waitFor(() => {
      expect(screen.getByText('إجمالي المرتجعات')).toBeDefined();
      expect(screen.getByText('إجمالي القطع المستردة')).toBeDefined();
    });
  });

  it('calls onClose when clicking close button', async () => {
    const handleClose = vi.fn();
    await act(async () => {
      render(<ReturnsScreen isOpen={true} onClose={handleClose} />);
    });

    const closeBtn = screen.getByLabelText('إغلاق');
    await act(async () => {
      fireEvent.click(closeBtn);
    });

    expect(handleClose).toHaveBeenCalled();
  });
});
