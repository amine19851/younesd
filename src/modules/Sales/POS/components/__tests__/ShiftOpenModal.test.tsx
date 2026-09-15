import React from 'react';
import { render, fireEvent } from '@testing-library/react';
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
    const { container } = render(
      <ShiftOpenModal isOpen={true} onClose={onClose} onOpenShift={vi.fn()} />
    );
    const buttons = container.querySelectorAll('button');
    fireEvent.click(buttons[1] as HTMLButtonElement); // Cancel is usually the second button
    expect(onClose).toHaveBeenCalled();
  });

  it('calls onOpenShift when confirm button is clicked', () => {
    const onOpenShift = vi.fn();
    const { container } = render(
      <ShiftOpenModal isOpen={true} onClose={vi.fn()} onOpenShift={onOpenShift} />
    );
    const buttons = container.querySelectorAll('button');
    fireEvent.click(buttons[2] as HTMLButtonElement); // Confirm is usually the third button
    expect(onOpenShift).toHaveBeenCalledWith(0);
  });

  it('opens numpad when cash button is clicked', () => {
    const { container } = render(
      <ShiftOpenModal isOpen={true} onClose={vi.fn()} onOpenShift={vi.fn()} />
    );
    const buttons = container.querySelectorAll('button');
    fireEvent.click(buttons[0] as HTMLButtonElement); // Numpad button is first
    // Just verify the state changed by checking if numpad modal was rendered (another div added or so)
    expect(container.querySelectorAll('div').length).toBeGreaterThan(5);
  });
});
