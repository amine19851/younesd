import React from 'react';
import { render, fireEvent, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { ShiftOpenModal } from '../ShiftOpenModal';

describe('ShiftOpenModal', () => {
  it('renders correctly when open', () => {
    const { getByText } = render(
      <ShiftOpenModal isOpen={true} onClose={vi.fn()} onOpenShift={vi.fn()} />
    );
    expect(getByText('فتح الوردية')).toBeTruthy();
  });

  it('does not render when closed', () => {
    const { queryByText } = render(
      <ShiftOpenModal isOpen={false} onClose={vi.fn()} onOpenShift={vi.fn()} />
    );
    expect(queryByText('فتح الوردية')).toBeNull();
  });

  it('calls onClose when close button is clicked', () => {
    const onClose = vi.fn();
    render(<ShiftOpenModal isOpen={true} onClose={onClose} onOpenShift={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'إلغاء' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('calls onOpenShift when confirm button is clicked', () => {
    const onOpenShift = vi.fn();
    render(<ShiftOpenModal isOpen={true} onClose={vi.fn()} onOpenShift={onOpenShift} />);
    fireEvent.click(screen.getByRole('button', { name: 'فتح الوردية' }));
    expect(onOpenShift).toHaveBeenCalledWith(0);
  });

  it('opens numpad when cash button is clicked', () => {
    render(<ShiftOpenModal isOpen={true} onClose={vi.fn()} onOpenShift={vi.fn()} />);
    fireEvent.click(screen.getByText('0 دج'));
    expect(screen.getByText('المبلغ الافتتاحي (دج)')).toBeDefined();
  });
});
