import React from 'react';
import { render, fireEvent, screen, act } from '@testing-library/react';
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

  it('calls onOpenShift when confirm button is clicked', async () => {
    const onOpenShift = vi.fn();
    render(<ShiftOpenModal isOpen={true} onClose={vi.fn()} onOpenShift={onOpenShift} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'فتح الوردية' }));
    });
    expect(onOpenShift).toHaveBeenCalledWith(0);
  });

  it('opens numpad when cash button is clicked', () => {
    render(<ShiftOpenModal isOpen={true} onClose={vi.fn()} onOpenShift={vi.fn()} />);
    fireEvent.click(screen.getByText('0 دج'));
    expect(screen.getByText('المبلغ الافتتاحي (دج)')).toBeDefined();
  });

  it('disables buttons and displays loading text when isSubmitting is true', () => {
    render(
      <ShiftOpenModal isOpen={true} isSubmitting={true} onClose={vi.fn()} onOpenShift={vi.fn()} />
    );
    const confirmBtn = screen.getByRole('button', { name: 'جاري فتح الوردية...' });
    const cancelBtn = screen.getByRole('button', { name: 'إلغاء' });
    expect(confirmBtn).toBeTruthy();
    expect((confirmBtn as HTMLButtonElement).disabled).toBe(true);
    expect((cancelBtn as HTMLButtonElement).disabled).toBe(true);
  });

  it('prevents duplicate submissions when clicking confirm button repeatedly', async () => {
    let resolveOpen: () => void = () => {};
    const onOpenShift = vi.fn().mockImplementation(
      () =>
        new Promise<void>(resolve => {
          resolveOpen = resolve;
        })
    );

    render(<ShiftOpenModal isOpen={true} onClose={vi.fn()} onOpenShift={onOpenShift} />);
    const confirmBtn = screen.getByRole('button', { name: 'فتح الوردية' });

    await act(async () => {
      fireEvent.click(confirmBtn);
      fireEvent.click(confirmBtn); // immediate second click while async
    });

    expect(onOpenShift).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveOpen();
    });
  });
});
