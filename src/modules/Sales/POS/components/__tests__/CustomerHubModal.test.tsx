import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { CustomerHubModal } from '../CustomerHubModal';
import type { Customer } from '../../../../../shared/types';

describe('CustomerHubModal (Unified Customer & Credit Hub)', () => {
  const mockCustomers: Customer[] = [
    {
      id: 'cust-1',
      name: 'محمد بن علي',
      phone: '0555112233',
      debt: 15000,
      currentDebt: 15000,
      creditBalance: 0,
      balance: -15000,
      creditLimit: 50000,
      category: 'retail',
      loyaltyPoints: 0,
      lifetimeValue: 0,
    },
    {
      id: 'cust-2',
      name: 'ياسين قادري',
      phone: '0666445566',
      debt: 0,
      currentDebt: 0,
      creditBalance: 2000,
      balance: 2000,
      creditLimit: 30000,
      category: 'wholesale',
      loyaltyPoints: 0,
      lifetimeValue: 0,
    },
  ];

  const defaultProps = {
    isOpen: true,
    onClose: vi.fn(),
    customers: mockCustomers,
    selectedCustomerId: null,
    onSelectCustomer: vi.fn(),
    onAddCustomer: vi.fn(),
    onCollectPayment: vi.fn().mockResolvedValue(undefined),
  };

  it('يعرض النافذة الموحدة وقائمة الزبائن بشكل صحيح', () => {
    render(<CustomerHubModal {...defaultProps} />);
    expect(screen.getByTestId('customer-hub-modal')).toBeDefined();
    expect(screen.getAllByText('محمد بن علي').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('ياسين قادري')).toBeDefined();
  });

  it('يقوم بالبحث السريع عن الزبون وتصفية القائمة', () => {
    render(<CustomerHubModal {...defaultProps} />);
    const searchInput = screen.getByTestId('customer-search-input');
    fireEvent.change(searchInput, { target: { value: 'ياسين' } });

    expect(screen.getByTestId('customer-row-cust-2')).toBeDefined();
    expect(screen.queryByTestId('customer-row-cust-1')).toBeNull();
  });

  it('يتيح اختيار الزبون للبيع بالكريدي وإغلاق النافذة', () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    render(<CustomerHubModal {...defaultProps} onSelectCustomer={onSelect} onClose={onClose} />);

    // Click on cust-1
    fireEvent.click(screen.getByTestId('customer-row-cust-1'));

    // Click assign credit button
    const creditBtn = screen.getByTestId('assign-credit-btn');
    fireEvent.click(creditBtn);

    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'cust-1', name: 'محمد بن علي' }),
      'credit'
    );
    expect(onClose).toHaveBeenCalled();
  });

  it('يتيح اختيار الزبون للبيع نقداً (كاش)', () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    render(<CustomerHubModal {...defaultProps} onSelectCustomer={onSelect} onClose={onClose} />);

    // Click on cust-1
    fireEvent.click(screen.getByTestId('customer-row-cust-1'));

    // Click assign cash button
    const cashBtn = screen.getByTestId('assign-cash-btn');
    fireEvent.click(cashBtn);

    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'cust-1', name: 'محمد بن علي' }),
      'cash'
    );
    expect(onClose).toHaveBeenCalled();
  });

  it('يتيح تسديد دفعة مالية من الدين مباشرة وتحديث الحساب', async () => {
    const onCollect = vi.fn().mockResolvedValue(undefined);
    render(<CustomerHubModal {...defaultProps} onCollectPayment={onCollect} />);

    // Select cust-1 who has 15,000 DZD debt
    fireEvent.click(screen.getByTestId('customer-row-cust-1'));

    // Switch to settle tab
    fireEvent.click(screen.getByText('تسديد الديون وتبرئة الذمة'));

    // Enter payment amount
    const amountInput = screen.getByTestId('payment-amount-input');
    fireEvent.change(amountInput, { target: { value: '5000' } });

    // Confirm payment button
    const confirmBtn = screen.getByTestId('confirm-payment-btn');
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(onCollect).toHaveBeenCalledWith('cust-1', 5000);
    });
  });

  it('يتيح استخدام زر تسديد كامل الدين لتعبئة المبلغ المطلوب تلقائياً', () => {
    render(<CustomerHubModal {...defaultProps} />);

    // Select cust-1 (debt = 15,000 DZD)
    fireEvent.click(screen.getByTestId('customer-row-cust-1'));
    fireEvent.click(screen.getByText('تسديد الديون وتبرئة الذمة'));

    const fullDebtBtn = screen.getByText('تسديد كامل الدين:');
    fireEvent.click(fullDebtBtn);

    const amountInput = screen.getByTestId('payment-amount-input') as HTMLInputElement;
    expect(amountInput.value).toBe('15000');
  });

  it('لا يعرض أي محتوى إذا كانت النافذة مغلقة (isOpen = false)', () => {
    const { container } = render(<CustomerHubModal {...defaultProps} isOpen={false} />);
    expect(container.innerHTML).toBe('');
  });
});
