import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import { QuickPaymentModal } from '../QuickPaymentModal';
import type { Customer } from '../../../../../shared/types';

describe('QuickPaymentModal (AF-02)', () => {
  const mockCustomer: Customer = {
    id: 'c-test-1',
    name: 'أحمد الجزائري',
    phone: '0555123456',
    debt: 5000,
    creditBalance: 0,
    creditLimit: 10000,
    loyaltyPoints: 0,
    lifetimeValue: 0,
    balance: -5000,
  };

  const defaultProps = {
    isOpen: true,
    onClose: vi.fn(),
    customer: mockCustomer,
    onConfirmPayment: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('1. pay rejects with an error -> modal stays open, amount preserved, onClose not called', async () => {
    const onClose = vi.fn();
    const onConfirmPayment = vi.fn().mockRejectedValue(new Error('Network payment failed'));

    render(
      <QuickPaymentModal {...defaultProps} onClose={onClose} onConfirmPayment={onConfirmPayment} />
    );

    const input = screen.getByPlaceholderText('0') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '2000' } });
    expect(input.value).toBe('2000');

    const confirmBtn = screen.getByText('تأكيد التسوية');
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(onConfirmPayment).toHaveBeenCalledTimes(1);
    });

    // Modal stays open, amount is preserved
    expect(onClose).not.toHaveBeenCalled();
    expect(input.value).toBe('2000');
  });

  it('2. pay resolves -> modal closes', async () => {
    const onClose = vi.fn();
    const onConfirmPayment = vi.fn().mockResolvedValue(undefined);

    render(
      <QuickPaymentModal {...defaultProps} onClose={onClose} onConfirmPayment={onConfirmPayment} />
    );

    const input = screen.getByPlaceholderText('0') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '1500' } });

    const confirmBtn = screen.getByText('تأكيد التسوية');
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(onConfirmPayment).toHaveBeenCalledWith('c-test-1', 1500, expect.any(String));
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('3. double click while pending -> exactly ONE request sent', async () => {
    let resolvePromise: () => void = () => {};
    const pendingPromise = new Promise<void>(resolve => {
      resolvePromise = resolve;
    });
    const onConfirmPayment = vi.fn().mockReturnValue(pendingPromise);

    render(<QuickPaymentModal {...defaultProps} onConfirmPayment={onConfirmPayment} />);

    const input = screen.getByPlaceholderText('0') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '3000' } });

    const confirmBtn = screen.getByText('تأكيد التسوية');
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn); // Second click while isSubmitting is true

    expect(onConfirmPayment).toHaveBeenCalledTimes(1);

    // Resolve
    resolvePromise();
    await waitFor(() => {
      expect(defaultProps.onClose).toHaveBeenCalled();
    });
  });

  it('4. retry after failure -> the SAME idempotencyKey is sent', async () => {
    const onConfirmPayment = vi
      .fn()
      .mockRejectedValueOnce(new Error('Server error'))
      .mockResolvedValueOnce(undefined);

    render(<QuickPaymentModal {...defaultProps} onConfirmPayment={onConfirmPayment} />);

    const input = screen.getByPlaceholderText('0') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '2500' } });

    const confirmBtn = screen.getByText('تأكيد التسوية');
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(onConfirmPayment).toHaveBeenCalledTimes(1);
    });

    const firstKey = onConfirmPayment.mock.calls[0]?.[2];
    expect(firstKey).toBeDefined();

    // Click confirm again without changing amount (retry)
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(onConfirmPayment).toHaveBeenCalledTimes(2);
    });

    const secondKey = onConfirmPayment.mock.calls[1]?.[2];
    expect(secondKey).toBe(firstKey);
  });

  it('5. after success or reopen a new attempt gets a NEW key', async () => {
    const onConfirmPayment = vi.fn().mockResolvedValue(undefined);

    const { rerender } = render(
      <QuickPaymentModal {...defaultProps} isOpen={true} onConfirmPayment={onConfirmPayment} />
    );

    const input = screen.getByPlaceholderText('0') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '1000' } });

    const confirmBtn = screen.getByText('تأكيد التسوية');
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(onConfirmPayment).toHaveBeenCalledTimes(1);
    });
    const key1 = onConfirmPayment.mock.calls[0]?.[2];

    // Close and reopen modal for next payment
    rerender(
      <QuickPaymentModal {...defaultProps} isOpen={false} onConfirmPayment={onConfirmPayment} />
    );

    rerender(
      <QuickPaymentModal {...defaultProps} isOpen={true} onConfirmPayment={onConfirmPayment} />
    );

    const input2 = screen.getByPlaceholderText('0') as HTMLInputElement;
    fireEvent.change(input2, { target: { value: '1000' } });
    const confirmBtn2 = screen.getByText('تأكيد التسوية');
    fireEvent.click(confirmBtn2);

    await waitFor(() => {
      expect(onConfirmPayment).toHaveBeenCalledTimes(2);
    });
    const key2 = onConfirmPayment.mock.calls[1]?.[2];

    expect(key2).not.toBe(key1);
  });

  it('6. clicking Algerian denominations and credit ratio buttons updates amount correctly', async () => {
    render(<QuickPaymentModal {...defaultProps} isOpen={true} />);

    const input = screen.getByPlaceholderText('0') as HTMLInputElement;

    // Click full credit button (debt is 5000 in defaultProps)
    const fullCreditBtn = screen.getByText(/كامل الكريدي/);
    fireEvent.click(fullCreditBtn);
    expect(input.value).toBe('5000');

    // Click half credit button
    const halfCreditBtn = screen.getByText(/نصف الكريدي/);
    fireEvent.click(halfCreditBtn);
    expect(input.value).toBe('2500');

    // Click reset / clear button
    const resetBtn = screen.getByText(/مسح \(0\)/);
    fireEvent.click(resetBtn);
    expect(input.value).toBe('');

    // Click +1,000 denomination
    const plus1000Btn = screen.getByText('+1,000');
    fireEvent.click(plus1000Btn);
    expect(input.value).toBe('1000');

    // Click +2,000 denomination
    const plus2000Btn = screen.getByText('+2,000');
    fireEvent.click(plus2000Btn);
    expect(input.value).toBe('3000');
  });

  it('7. clicking confirm and print passes shouldPrintReceipt=true to onConfirmPayment', async () => {
    const onConfirmPayment = vi.fn().mockResolvedValue(undefined);
    render(
      <QuickPaymentModal {...defaultProps} isOpen={true} onConfirmPayment={onConfirmPayment} />
    );

    const input = screen.getByPlaceholderText('0') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '2500' } });

    const printBtn = screen.getByText('تأكيد وطباعة سند القبض');
    fireEvent.click(printBtn);

    await waitFor(() => {
      expect(onConfirmPayment).toHaveBeenCalledWith(
        'c-test-1',
        2500,
        expect.any(String),
        true
      );
    });
  });
});
