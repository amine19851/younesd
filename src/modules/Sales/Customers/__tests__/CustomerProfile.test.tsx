import React from 'react';
import { render, screen, getDefaultNormalizer } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { CustomerProfile } from '../components/CustomerProfile';
import type { Customer } from '../../../../shared/types';
import type { LedgerEntry } from '../components/CustomerLedger';
import { formatDZD } from '../../../../shared/utils/format';

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  AreaChart: ({ children }: { children: React.ReactNode }) => <svg>{children}</svg>,
  Area: () => null,
  XAxis: () => null,
  YAxis: () => null,
  CartesianGrid: () => null,
  Tooltip: () => null,
}));

vi.mock('../../../../api/client', () => ({
  CustomersAPI: {
    reconcile: vi.fn(),
  },
}));

vi.mock('../components/ReceiptVoucherModal', () => ({
  ReceiptVoucherModal: () => null,
}));

describe('CustomerProfile display (Q-64)', () => {
  const baseCustomer: Customer = {
    id: 'c1',
    name: 'زبون اختبار',
    phone: '0550123456',
    debt: 2500,
    creditLimit: 10000,
    category: 'VIP',
    creditBalance: 0,
    loyaltyPoints: null,
    lifetimeValue: null,
    balance: 2500,
  };

  const sampleLedgerEntries: LedgerEntry[] = [
    {
      id: 'e1',
      date: '2026-10-16 10:00:00',
      type: 'credit_sale',
      amount: 450,
      description: 'فاتورة بيع آجل',
      balanceAfter: 450,
      details: [{ id: 1, name: 'سلعة اختبار', qty: 3, price: 150 }],
    },
  ];

  it('renders phone, debt, credit limit, and invoice line total', () => {
    render(
      <CustomerProfile
        customer={baseCustomer}
        ledgerEntries={sampleLedgerEntries}
        onBack={vi.fn()}
        onEdit={vi.fn()}
        onCollectPayment={vi.fn()}
      />
    );

    const formatText = (n: number) => getDefaultNormalizer()(formatDZD(n));

    expect(screen.getByText('0550123456')).toBeDefined();
    expect(screen.getByText(formatText(2500))).toBeDefined();
    expect(screen.getByText(formatText(10000))).toBeDefined();
    expect(screen.getAllByText(formatText(450)).length).toBeGreaterThan(0);
  });

  it('renders "غير محدود" when credit limit is null', () => {
    const customerWithNullLimit: Customer = {
      ...baseCustomer,
      creditLimit: null,
    };

    render(
      <CustomerProfile
        customer={customerWithNullLimit}
        ledgerEntries={[]}
        onBack={vi.fn()}
        onEdit={vi.fn()}
        onCollectPayment={vi.fn()}
      />
    );

    expect(screen.getByText('غير محدود')).toBeDefined();
  });

  it('renders "—" when phone is empty', () => {
    const customerWithEmptyPhone: Customer = {
      ...baseCustomer,
      phone: '',
    };

    render(
      <CustomerProfile
        customer={customerWithEmptyPhone}
        ledgerEntries={[]}
        onBack={vi.fn()}
        onEdit={vi.fn()}
        onCollectPayment={vi.fn()}
      />
    );

    expect(screen.getByText('—')).toBeDefined();
  });
});
