import React from 'react';
import { render, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { ShiftCloseModal } from '../ShiftCloseModal';

describe('ShiftCloseModal', () => {
  const mockShift = {
    id: '123',
    cashier: 'admin',
    openedAt: new Date().toISOString(),
    openingCash: 5000,
  };

  it('renders correctly when open', () => {
    const { getByText } = render(
      <ShiftCloseModal
        isOpen={true}
        onClose={vi.fn()}
        onCloseShift={vi.fn()}
        shiftData={mockShift}
      />
    );
    expect(getByText('إغلاق الوردية')).toBeTruthy();
  });

  it('does not render when closed', () => {
    const { queryByText } = render(
      <ShiftCloseModal
        isOpen={false}
        onClose={vi.fn()}
        onCloseShift={vi.fn()}
        shiftData={mockShift}
      />
    );
    expect(queryByText('إغلاق الوردية')).toBeNull();
  });

  it('calls onClose when close button is clicked', () => {
    const onClose = vi.fn();
    const { getByText } = render(
      <ShiftCloseModal
        isOpen={true}
        onClose={onClose}
        onCloseShift={vi.fn()}
        shiftData={mockShift}
      />
    );
    fireEvent.click(getByText('إلغاء'));
    expect(onClose).toHaveBeenCalled();
  });
});
