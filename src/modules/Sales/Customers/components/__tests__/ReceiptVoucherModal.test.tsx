import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { ReceiptVoucherModal } from '../ReceiptVoucherModal';

describe('ReceiptVoucherModal', () => {
  it('renders nothing if not open', () => {
    const { container } = render(
      <ReceiptVoucherModal
        isOpen={false}
        onClose={() => {}}
        document={null}
        customerName="Test Customer"
      />
    );
    expect(container.innerHTML).toBe('');
  });

  it('renders correctly when open', () => {
    const onClose = vi.fn();
    const doc = {
      id: 'DOC-123',
      date: '2023-10-27 15:30:00',
      amount: 1500.5,
    };

    render(
      <ReceiptVoucherModal
        isOpen={true}
        onClose={onClose}
        document={doc}
        customerName="Test Customer"
      />
    );

    expect(screen.getAllByText(/سند قبض/).length).toBeGreaterThan(0);
    expect(screen.getByText('Test Customer')).toBeDefined();
    expect(screen.getByText('DOC-123')).toBeDefined();
  });

  it('calls window.print when print button is clicked', () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});
    const doc = { id: 'DOC-1', date: '2023-10-27', amount: 100 };
    render(
      <ReceiptVoucherModal isOpen={true} onClose={() => {}} document={doc} customerName="Test" />
    );

    // Find the print button (it has a Printer icon inside)
    const buttons = screen.getAllByRole('button');
    // First button is print, second is close
    fireEvent.click(buttons[0] as HTMLElement);

    expect(printSpy).toHaveBeenCalled();
    printSpy.mockRestore();
  });

  it('calls onClose when close button is clicked', () => {
    const onClose = vi.fn();
    const doc = { id: 'DOC-1', date: '2023-10-27', amount: 100 };
    render(
      <ReceiptVoucherModal isOpen={true} onClose={onClose} document={doc} customerName="Test" />
    );

    const buttons = screen.getAllByRole('button');
    fireEvent.click(buttons[1] as HTMLElement);

    expect(onClose).toHaveBeenCalled();
  });

  it('calls onClose when backdrop is clicked', () => {
    const onClose = vi.fn();
    const doc = { id: 'DOC-1', date: '2023-10-27', amount: 100 };
    const { container } = render(
      <ReceiptVoucherModal isOpen={true} onClose={onClose} document={doc} customerName="Test" />
    );

    // The backdrop is the first div with onClick={onClose}
    const backdrop = container.querySelector('.bg-slate-900\\/40');
    if (backdrop) {
      fireEvent.click(backdrop);
    }

    expect(onClose).toHaveBeenCalled();
  });
});
