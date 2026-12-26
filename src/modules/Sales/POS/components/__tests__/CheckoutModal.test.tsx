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
    expect(screen.getByTestId('checkout-return-cash')).toBeDefined();
    expect(screen.getByText('تأكيد المرتجع وطباعة وصل الإرجاع')).toBeDefined();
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
    expect(screen.getByTestId('checkout-return-credit')).toBeDefined();
    expect(screen.getByText('تأكيد المرتجع وطباعة وصل الإرجاع')).toBeDefined();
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

  it('disables confirmation and warns when selling on credit to a blacklisted customer', () => {
    render(
      <CheckoutModal
        {...defaultProps}
        paymentMethod="credit"
        hasCustomer={true}
        selectedCustomer={{ id: '1', name: 'محظور', debt: 0, blacklist: true }}
      />
    );
    expect(screen.getByText(/الزبون مدرج في القائمة السوداء/)).toBeDefined();
    const confirmBtn = screen
      .getByText('إتمام العملية وطباعة الفاتورة')
      .closest('button') as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true);
  });

  it('allows manager override checkbox when customer exceeds creditLimit', async () => {
    mockOnConfirmSale.mockClear();
    render(
      <CheckoutModal
        {...defaultProps}
        paymentMethod="credit"
        hasCustomer={true}
        canOverrideCreditLimit={true}
        creditMarkupPct={0}
        selectedCustomer={{ id: '2', name: 'تاجر', debt: 500, creditLimit: 550 }}
      />
    );
    const confirmBtn = screen
      .getByText('إتمام العملية وطباعة الفاتورة')
      .closest('button') as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true);

    const overrideCheckbox = screen.getByLabelText(/تجاوز السقف الائتماني بصلاحية المدير/);
    fireEvent.click(overrideCheckbox);
    expect(confirmBtn.disabled).toBe(false);

    await act(async () => {
      fireEvent.click(confirmBtn);
    });
    expect(mockOnConfirmSale).toHaveBeenLastCalledWith({
      sendWhatsApp: false,
      addChangeToCredit: false,
      allowOverCreditLimit: true,
    });
  });

  it('displays oversold warning, preserves supervisor PIN across cash changes, and blocks offline PIN confirm', async () => {
    mockOnConfirmSale.mockClear();
    const { rerender } = render(
      <CheckoutModal
        {...defaultProps}
        cashReceived={100}
        oversoldItems={[
          {
            productId: 10,
            productName: 'سكر أبيض',
            stockBefore: 0,
            requestedQty: 2,
            stockAfter: -2,
            oversoldQty: 2,
            hasMissingCost: true,
          },
        ]}
        requirePinForNegativeStock={true}
        isOnline={true}
      />
    );

    expect(screen.getByText(/تنبيه بيع بالسالب \(1 صنف\)/)).toBeTruthy();
    expect(screen.getByText(/بسعر شراء 0 دج/)).toBeTruthy();

    const confirmBtn = screen
      .getByText('إتمام العملية وطباعة الفاتورة')
      .closest('button') as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true);

    const pinInput = document.getElementById('checkout-supervisor-pin-input') as HTMLInputElement;
    fireEvent.change(pinInput, { target: { value: '9988' } });
    expect(confirmBtn.disabled).toBe(false);

    // Changing cash prop should NOT wipe supervisorPin
    rerender(
      <CheckoutModal
        {...defaultProps}
        cashReceived={600}
        oversoldItems={[
          {
            productId: 10,
            productName: 'سكر أبيض',
            stockBefore: 0,
            requestedQty: 2,
            stockAfter: -2,
            oversoldQty: 2,
            hasMissingCost: true,
          },
        ]}
        requirePinForNegativeStock={true}
        isOnline={true}
      />
    );
    expect(
      (document.getElementById('checkout-supervisor-pin-input') as HTMLInputElement).value
    ).toBe('9988');

    await act(async () => {
      fireEvent.click(confirmBtn);
    });
    expect(mockOnConfirmSale).toHaveBeenLastCalledWith({
      sendWhatsApp: false,
      addChangeToCredit: false,
      supervisorPin: '9988',
    });

    // Offline disables confirmation when negative stock PIN is required
    rerender(
      <CheckoutModal
        {...defaultProps}
        cashReceived={100}
        oversoldItems={[
          {
            productId: 10,
            productName: 'سكر أبيض',
            stockBefore: 0,
            requestedQty: 2,
            stockAfter: -2,
            oversoldQty: 2,
            hasMissingCost: false,
          },
        ]}
        requirePinForNegativeStock={true}
        isOnline={false}
      />
    );
    expect(
      screen.getByText(/يتطلب تأكيد البيع بالسالب برمز المشرف اتصالاً مباشراً بالخادم/)
    ).toBeTruthy();
    expect(
      (screen.getByText('إتمام العملية وطباعة الفاتورة').closest('button') as HTMLButtonElement)
        .disabled
    ).toBe(true);
  });

  it('auto-prefills exact effectiveTotal on open in cash mode and confirms via Enter or F4 (ignoring Alt+F4)', async () => {
    mockOnConfirmSale.mockClear();
    const setCash = vi.fn();

    const StatefulHarness = () => {
      const [cash, setCashState] = React.useState(0);
      const handleSetCash = (val: number) => {
        setCash(val);
        setCashState(val);
      };
      return (
        <CheckoutModal
          {...defaultProps}
          total={450}
          cart={[{ id: '1', name: 'Item', price: 450, qty: 1, stock: 10, total: 450 }]}
          cashReceived={cash}
          setCashReceived={handleSetCash}
        />
      );
    };

    render(<StatefulHarness />);

    // Prefills exact payable total (450) immediately upon opening
    expect(setCash).toHaveBeenCalledWith(450);
    const cashInput = screen.getByTestId('checkout-cash-input') as HTMLInputElement;
    expect(cashInput.value).toBe('450');

    // Alt+F4 must NOT confirm the sale
    await act(async () => {
      fireEvent.keyDown(window, { key: 'F4', altKey: true });
    });
    expect(mockOnConfirmSale).not.toHaveBeenCalled();

    // Bare F4 confirms immediately
    await act(async () => {
      fireEvent.keyDown(window, { key: 'F4' });
    });
    expect(mockOnConfirmSale).toHaveBeenCalledTimes(1);

    // Bare Enter also confirms immediately
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Enter' });
    });
    expect(mockOnConfirmSale).toHaveBeenCalledTimes(2);
  });
});
