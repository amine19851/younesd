import React from 'react';
import { render, screen, fireEvent, getDefaultNormalizer } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import '@testing-library/jest-dom';
import { CustomersList } from '../components/CustomersList';
import type { Customer } from '../../../../shared/types';
import { formatDZD } from '../../../../shared/utils/format';

describe('CustomersList display (Q-64)', () => {
  const baseCustomer: Customer = {
    id: 'c1',
    name: 'زبون أول',
    phone: '0550123456',
    debt: 2500,
    creditLimit: 10000,
    category: 'VIP',
    creditBalance: 0,
    loyaltyPoints: null,
    lifetimeValue: null,
    balance: 2500,
  };

  const customers: Customer[] = [
    baseCustomer,
    {
      ...baseCustomer,
      id: 'c2',
      name: 'زبون ثان',
      phone: '',
      debt: 0,
      creditLimit: 5000,
      category: 'عادي',
      balance: 0,
    },
    {
      ...baseCustomer,
      id: 'c3',
      name: 'زبون ثالث',
      phone: '0660123456',
      debt: 700,
      creditLimit: null,
      category: 'زبون حي',
      balance: 700,
    },
  ];

  it('renders phone, debt, and credit limit in GRID mode', () => {
    render(
      <CustomersList
        customers={customers}
        onSelectCustomer={vi.fn()}
        onEditCustomer={vi.fn()}
        onToggleBlacklist={vi.fn()}
        onDeleteCustomer={vi.fn()}
        onViewDetails={vi.fn()}
        onPayment={vi.fn()}
      />
    );

    const formatText = (n: number) => getDefaultNormalizer()(formatDZD(n));

    expect(screen.getByText('0550123456')).toBeDefined();
    expect(screen.getByText(formatText(2500))).toBeDefined();
    expect(screen.getByText(formatText(10000))).toBeDefined();
    expect(screen.getByText('—')).toBeDefined();
    expect(screen.getByText('غير محدود')).toBeDefined();
  });

  it('renders phone, debt, and credit limit in LIST mode', () => {
    const formatText = (n: number) => getDefaultNormalizer()(formatDZD(n));

    render(
      <CustomersList
        customers={customers}
        onSelectCustomer={vi.fn()}
        onEditCustomer={vi.fn()}
        onToggleBlacklist={vi.fn()}
        onDeleteCustomer={vi.fn()}
        onViewDetails={vi.fn()}
        onPayment={vi.fn()}
      />
    );

    const listBtn = screen.getByRole('button', { name: 'عرض قائمة' });
    fireEvent.click(listBtn);

    expect(screen.getByText('0550123456')).toBeDefined();
    expect(screen.getByText(formatText(2500))).toBeDefined();
    expect(screen.getByText(`سقف: ${formatText(10000)}`)).toBeDefined();
    expect(screen.getByText('—')).toBeDefined();
    expect(screen.getByText('سقف: غير محدود')).toBeDefined();
  });

  it('renders pagination controls and navigates between pages when customers exceed items per page', () => {
    // Create 5 dummy customers with defaultItemsPerPage=2 (3 pages total)
    const manyCustomers: Customer[] = Array.from({ length: 5 }, (_, i) => ({
      ...baseCustomer,
      id: `cust-${i}`,
      name: `زبون رقم ${i + 1}`,
      phone: `05500000${String(i).padStart(2, '0')}`,
    }));

    render(
      <CustomersList
        customers={manyCustomers}
        onSelectCustomer={vi.fn()}
        onEditCustomer={vi.fn()}
        onToggleBlacklist={vi.fn()}
        onDeleteCustomer={vi.fn()}
        onViewDetails={vi.fn()}
        onPayment={vi.fn()}
        defaultItemsPerPage={2}
      />
    );

    // defaultItemsPerPage is 2 -> 5 items = 3 pages
    expect(screen.getByText(/إجمالي الزبائن: 5/)).toBeInTheDocument();
    expect(screen.getByText(/صفحة 1 من 3/)).toBeInTheDocument();
    expect(screen.getByText('زبون رقم 1')).toBeInTheDocument();
    expect(screen.queryByText('زبون رقم 3')).not.toBeInTheDocument();

    // Click next -> page 2
    const nextBtn = screen.getByRole('button', { name: 'التالي' });
    fireEvent.click(nextBtn);

    expect(screen.getByText(/صفحة 2 من 3/)).toBeInTheDocument();
    expect(screen.getByText('زبون رقم 3')).toBeInTheDocument();
    expect(screen.queryByText('زبون رقم 1')).not.toBeInTheDocument();

    // Click previous -> page 1
    const prevBtn = screen.getByRole('button', { name: 'السابق' });
    fireEvent.click(prevBtn);
    expect(screen.getByText(/صفحة 1 من 3/)).toBeInTheDocument();
    expect(screen.getByText('زبون رقم 1')).toBeInTheDocument();

    // Change itemsPerPage to 25 -> 5 items = 1 page
    const select = screen.getByLabelText('عدد الزبائن في الصفحة');
    fireEvent.change(select, { target: { value: '25' } });
    expect(screen.queryByRole('button', { name: 'التالي' })).not.toBeInTheDocument();
  }, 15000);

  it('wires onViewDetails, onPayment, and onDeleteCustomer without duplicate confirm dialog', () => {
    const onViewDetails = vi.fn();
    const onPayment = vi.fn();
    const onDeleteCustomer = vi.fn();
    const confirmSpy = vi.spyOn(window, 'confirm');

    render(
      <CustomersList
        customers={[baseCustomer]}
        onSelectCustomer={vi.fn()}
        onEditCustomer={vi.fn()}
        onToggleBlacklist={vi.fn()}
        onDeleteCustomer={onDeleteCustomer}
        onViewDetails={onViewDetails}
        onPayment={onPayment}
      />
    );

    fireEvent.click(screen.getByTitle('عرض التفاصيل'));
    expect(onViewDetails).toHaveBeenCalledWith('c1');

    fireEvent.click(screen.getByTitle('تسديد دفعة'));
    expect(onPayment).toHaveBeenCalledWith('c1');

    // Switch to list mode to test delete button without local confirm()
    fireEvent.click(screen.getByRole('button', { name: 'عرض قائمة' }));
    fireEvent.click(screen.getByTitle('حذف'));

    expect(onDeleteCustomer).toHaveBeenCalledWith('c1');
    expect(confirmSpy).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });
});
