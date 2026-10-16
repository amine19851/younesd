import React from 'react';
import { render, screen, fireEvent, getDefaultNormalizer } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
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
});
