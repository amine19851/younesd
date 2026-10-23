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

  it('displays server error message when serverError prop is provided', () => {
    const { getByText } = render(
      <ShiftCloseModal
        isOpen={true}
        onClose={vi.fn()}
        onCloseShift={vi.fn()}
        shiftData={mockShift}
        serverError="INVALID_AMOUNT"
      />
    );
    expect(getByText(/INVALID_AMOUNT/)).toBeTruthy();
  });

  it('blocks submit when entered value exceeds 10,000,000 DZD', () => {
    const onCloseShift = vi.fn();
    const { getByText } = render(
      <ShiftCloseModal
        isOpen={true}
        onClose={vi.fn()}
        onCloseShift={onCloseShift}
        shiftData={mockShift}
        initialCash={10_000_001}
      />
    );
    fireEvent.click(getByText('إغلاق الوردية'));
    expect(onCloseShift).not.toHaveBeenCalled();
    expect(getByText(/المبلغ يتجاوز الحد الأقصى/)).toBeTruthy();
  });

  it('blocks submit when entered value is negative', () => {
    const onCloseShift = vi.fn();
    const { getByText } = render(
      <ShiftCloseModal
        isOpen={true}
        onClose={vi.fn()}
        onCloseShift={onCloseShift}
        shiftData={mockShift}
        initialCash={-1}
      />
    );
    fireEvent.click(getByText('إغلاق الوردية'));
    expect(onCloseShift).not.toHaveBeenCalled();
    expect(getByText(/المبلغ لا يمكن أن يكون سالباً/)).toBeTruthy();
  });
});
