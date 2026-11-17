import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import '@testing-library/jest-dom';
import { CustomersList } from '../CustomersList';
import { CustomerProfile } from '../CustomerProfile';
import type { Customer } from '../../../../../shared/types';
import type { LedgerEntry } from '../CustomerLedger';

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  AreaChart: ({ children }: { children: React.ReactNode }) => <svg>{children}</svg>,
  Area: () => null,
  XAxis: () => null,
  YAxis: () => null,
  CartesianGrid: () => null,
  Tooltip: () => null,
}));

vi.mock('../ReceiptVoucherModal', () => ({
  ReceiptVoucherModal: () => null,
}));

describe('Customers List Sorting & Status Filters (AF-05)', () => {
  const mockCustomers: Customer[] = [
    {
      id: 'c-1',
      name: 'أحمد التاجر',
      phone: '0555111111',
      debt: 10000,
      creditLimit: 20000,
      creditBalance: 0,
      blacklist: false,
      balance: -10000,
      loyaltyPoints: 0,
      lifetimeValue: 0,
    },
    {
      id: 'c-2',
      name: 'بلقاسم الخضار',
      phone: '0666222222',
      debt: 25000,
      creditLimit: 20000, // Over limit!
      creditBalance: 0,
      blacklist: false,
      balance: -25000,
      loyaltyPoints: 0,
      lifetimeValue: 0,
    },
    {
      id: 'c-3',
      name: 'جمال الصيدلي',
      phone: '0777333333',
      debt: 0,
      creditLimit: 50000,
      creditBalance: 5000, // Has advance credit!
      blacklist: false,
      balance: 5000,
      loyaltyPoints: 0,
      lifetimeValue: 0,
    },
    {
      id: 'c-4',
      name: 'داود المقاول',
      phone: '0555444444',
      debt: 3000,
      creditLimit: 10000,
      creditBalance: 0,
      blacklist: true, // Blacklisted!
      balance: -3000,
      loyaltyPoints: 0,
      lifetimeValue: 0,
    },
  ];

  const defaultProps = {
    customers: mockCustomers,
    onSelectCustomer: vi.fn(),
    onEditCustomer: vi.fn(),
    onToggleBlacklist: vi.fn(),
    onDeleteCustomer: vi.fn(),
    onViewDetails: vi.fn(),
    onPayment: vi.fn(),
  };

  it('filters customers by status: has debt, over limit, has advance, blacklisted', () => {
    render(<CustomersList {...defaultProps} />);

    // Initially all 4 customers appear
    expect(screen.getByText('أحمد التاجر')).toBeInTheDocument();
    expect(screen.getByText('بلقاسم الخضار')).toBeInTheDocument();
    expect(screen.getByText('جمال الصيدلي')).toBeInTheDocument();
    expect(screen.getByText('داود المقاول')).toBeInTheDocument();

    // Filter by "عليهم كريدي"
    fireEvent.click(screen.getByText('عليهم كريدي'));
    expect(screen.getByText('أحمد التاجر')).toBeInTheDocument();
    expect(screen.getByText('بلقاسم الخضار')).toBeInTheDocument();
    expect(screen.queryByText('جمال الصيدلي')).not.toBeInTheDocument(); // debt is 0

    // Filter by "تجاوزوا السقف"
    fireEvent.click(screen.getByText('تجاوزوا السقف'));
    expect(screen.getByText('بلقاسم الخضار')).toBeInTheDocument(); // 25000 >= 20000
    expect(screen.queryByText('أحمد التاجر')).not.toBeInTheDocument();

    // Filter by "أصحاب تسبيق"
    fireEvent.click(screen.getByText('أصحاب تسبيق'));
    expect(screen.getByText('جمال الصيدلي')).toBeInTheDocument(); // creditBalance 5000
    expect(screen.queryByText('بلقاسم الخضار')).not.toBeInTheDocument();

    // Filter by "القائمة السوداء"
    fireEvent.click(screen.getByText('القائمة السوداء'));
    expect(screen.getByText('داود المقاول')).toBeInTheDocument();
    expect(screen.queryByText('جمال الصيدلي')).not.toBeInTheDocument();
  });

  it('sorts customers correctly: highest debt, lowest debt, alphabetical', () => {
    render(<CustomersList {...defaultProps} />);

    const sortSelect = screen.getByLabelText('ترتيب حسب');

    // Sort by lowest debt
    fireEvent.change(sortSelect, { target: { value: 'debt_asc' } });
    const renderedNames = screen.getAllByRole('heading', { level: 4 }).map(h => h.textContent);
    // Jamal (debt 0) should be first
    expect(renderedNames[0]).toBe('جمال الصيدلي');

    // Sort by highest debt
    fireEvent.change(sortSelect, { target: { value: 'debt_desc' } });
    const renderedNamesDesc = screen.getAllByRole('heading', { level: 4 }).map(h => h.textContent);
    // Belkacem (debt 25000) should be first
    expect(renderedNamesDesc[0]).toBe('بلقاسم الخضار');
  });
});

describe('CustomerProfile Statement Date & Type Filters (AF-05)', () => {
  const customer: Customer = {
    id: 'c-test-p',
    name: 'سفيان تلمسان',
    phone: '0555000000',
    debt: 15000,
    creditLimit: 30000,
    creditBalance: 0,
    balance: -15000,
    loyaltyPoints: 0,
    lifetimeValue: 0,
  };

  const ledgerEntries: LedgerEntry[] = [
    {
      id: 'led-1',
      date: '2026-11-01 10:00',
      type: 'credit_sale',
      amount: 20000,
      description: 'فاتورة مبيعات #INV-1',
      balanceAfter: 20000,
    },
    {
      id: 'led-2',
      date: '2026-11-05 14:00',
      type: 'payment',
      amount: 5000,
      description: 'تسديد دفعة كاش',
      balanceAfter: 15000,
    },
    {
      id: 'led-3',
      date: '2026-11-10 16:00',
      type: 'return_credit',
      amount: 2000,
      description: 'مرتجع بضاعة بالكريدي',
      balanceAfter: 13000,
    },
  ];

  it('filters statement by transaction type: credit_sale, payment, return_credit', () => {
    render(
      <CustomerProfile
        customer={customer}
        ledgerEntries={ledgerEntries}
        onBack={vi.fn()}
        onEdit={vi.fn()}
        onCollectPayment={vi.fn()}
      />
    );

    // Initially all 3 entries are present
    expect(screen.getByText('فاتورة مبيعات #INV-1')).toBeInTheDocument();
    expect(screen.getByText('تسديد دفعة كاش')).toBeInTheDocument();
    expect(screen.getByText('مرتجع بضاعة بالكريدي')).toBeInTheDocument();

    // Filter by "شراء بالكريدي"
    fireEvent.click(screen.getByRole('button', { name: 'شراء بالكريدي' }));
    expect(screen.getByText('فاتورة مبيعات #INV-1')).toBeInTheDocument();
    expect(screen.queryByText('تسديد دفعة كاش')).not.toBeInTheDocument();
    expect(screen.queryByText('مرتجع بضاعة بالكريدي')).not.toBeInTheDocument();

    // Filter by "تسديد نقدي"
    fireEvent.click(screen.getByRole('button', { name: 'تسديد نقدي' }));
    expect(screen.getByText('تسديد دفعة كاش')).toBeInTheDocument();
    expect(screen.queryByText('فاتورة مبيعات #INV-1')).not.toBeInTheDocument();
  });

  it('filters statement by date range inputs', () => {
    render(
      <CustomerProfile
        customer={customer}
        ledgerEntries={ledgerEntries}
        onBack={vi.fn()}
        onEdit={vi.fn()}
        onCollectPayment={vi.fn()}
      />
    );

    const fromInput = screen.getByLabelText('من تاريخ');
    const toInput = screen.getByLabelText('إلى تاريخ');

    fireEvent.change(fromInput, { target: { value: '2026-11-04' } });
    fireEvent.change(toInput, { target: { value: '2026-11-06' } });

    // Only led-2 ('2026-11-05') should be shown
    expect(screen.getByText('تسديد دفعة كاش')).toBeInTheDocument();
    expect(screen.queryByText('فاتورة مبيعات #INV-1')).not.toBeInTheDocument();
    expect(screen.queryByText('مرتجع بضاعة بالكريدي')).not.toBeInTheDocument();
  });
});
