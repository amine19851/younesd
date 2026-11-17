/* eslint-disable @typescript-eslint/no-explicit-any */
import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { CheckoutModal } from '../CheckoutModal';

describe('CheckoutModal', () => {
  const mockOnConfirmSale = vi.fn().mockResolvedValue(undefined);
  const mockSetCashReceived = vi.fn();
  const mockSetPaymentMethod = vi.fn();

  const defaultProps: any = {
    isOpen: true,
    onClose: vi.fn(),
    cart: [{ id: '1', name: 'Item', price: 100, qty: 1, stock: 10, total: 100 }],
    total: 100,
    cashReceived: 0,
    setCashReceived: mockSetCashReceived,
    paymentMethod: 'cash' as const,
    setPaymentMethod: mockSetPaymentMethod,
    onConfirmSale: mockOnConfirmSale,
    hasCustomer: false,
    selectedCustomer: null,
    customers: [],
    creditMarkupPct: 0.05,
  };

  it('renders the modal when isOpen is true', () => {
    render(<CheckoutModal {...(defaultProps as any)} />);
    expect(screen.getByText('إتمام الدفع')).toBeDefined();
  });

  it('renders with credit payment method', () => {
    const customProps: unknown = {
      ...defaultProps,
      paymentMethod: 'credit',
      hasCustomer: true,
      selectedCustomer: { id: '1', name: 'Zob', debt: 100 },
    };
    render(<CheckoutModal {...(customProps as any)} />);
    expect(screen.getByText('رصيد الزبون السابق:')).toBeDefined();
  });

  it('renders with cash payment method and extra cash (change)', () => {
    const customProps: any = {
      ...defaultProps,
      cashReceived: 150,
      hasCustomer: true,
      selectedCustomer: { id: '1', name: 'Zob', debt: 100, creditBalance: 0 },
    };
    render(<CheckoutModal {...customProps} />);
    expect(screen.getByText('إتمام العملية وطباعة الفاتورة')).toBeDefined();
  });

  it('renders with net return (total < 0)', () => {
    const customProps: any = { ...defaultProps, total: -100, paymentMethod: 'cash' };
    render(<CheckoutModal {...customProps} />);
    expect(screen.getByText('إتمام العملية وطباعة الفاتورة')).toBeDefined();
  });

  it('renders with net return credit', () => {
    const customProps: any = {
      ...defaultProps,
      total: -100,
      paymentMethod: 'credit',
      hasCustomer: true,
      selectedCustomer: { id: '1', name: 'Zob', debt: 0, creditBalance: 50 },
    };
    render(<CheckoutModal {...customProps} />);
    expect(screen.getByText('إتمام العملية وطباعة الفاتورة')).toBeDefined();
  });

  it('renders with exact cash', async () => {
    const customProps: any = { ...defaultProps, cashReceived: 100 };
    const { getByText } = render(<CheckoutModal {...customProps} />);
    const confirmBtn = getByText('إتمام العملية وطباعة الفاتورة');
    await act(async () => {
      fireEvent.click(confirmBtn);
    });
    expect(mockOnConfirmSale).toHaveBeenCalled();
  });

  it('handles payment method change click', () => {
    const { getByText } = render(<CheckoutModal {...(defaultProps as any)} />);
    const creditBtn = getByText('تسجيل آجل');
    fireEvent.click(creditBtn);
    expect(mockSetPaymentMethod).toHaveBeenCalledWith('credit');
  });

  it('returns null when isOpen is false', () => {
    const { container } = render(<CheckoutModal {...(defaultProps as any)} isOpen={false} />);
    expect(container.innerHTML).toBe('');
  });

  it('requires explicit opt-in checkbox before transferring overpayment change to customer credit', async () => {
    mockOnConfirmSale.mockClear();
    const customProps: any = {
      ...defaultProps,
      cashReceived: 150,
      hasCustomer: true,
      selectedCustomer: { id: '1', name: 'Zob', debt: 0, creditBalance: 0 },
    };
    render(<CheckoutModal {...customProps} />);

    const checkbox = screen.getByRole('checkbox');
    expect((checkbox as HTMLInputElement).checked).toBe(false);

    // Default confirm keeps addChangeToCredit false
    await act(async () => {
      fireEvent.click(screen.getByText('إتمام العملية وطباعة الفاتورة'));
    });
    expect(mockOnConfirmSale).toHaveBeenLastCalledWith({
      sendWhatsApp: false,
      addChangeToCredit: false,
    });

    // Opting in sets addChangeToCredit true
    fireEvent.click(checkbox);
    expect((checkbox as HTMLInputElement).checked).toBe(true);
    await act(async () => {
      fireEvent.click(screen.getByText('إتمام العملية وطباعة الفاتورة'));
    });
    expect(mockOnConfirmSale).toHaveBeenLastCalledWith({
      sendWhatsApp: false,
      addChangeToCredit: true,
    });
  });
});
