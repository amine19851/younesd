import React, { act } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { CustomerProfile } from '../CustomerProfile';
import type { LedgerEntry } from '../CustomerLedger';

vi.mock('../../../../../shared/utils/format', () => ({
  formatDZD: (n: number) => `DZD ${n}`,
}));

vi.mock('../../../../../api/client', () => ({
  CustomersAPI: {
    reconcile: vi.fn().mockResolvedValue({ reconciled: true, discrepancyCents: 0 }),
  },
  api: {
    customers: {
      getLedger: vi.fn().mockResolvedValue([]),
    },
  },
}));

describe('CustomerProfile', () => {
  it('renders customer info and handles reconcile click', async () => {
    const customer = {
      id: '1',
      name: 'Test Customer',
      debt: 0,
      creditBalanceCents: 500,
      creditBalance: 5,
      loyaltyPoints: null,
      lifetimeValue: null,
      creditLimit: null,
      balance: 0,
    };

    render(
      <CustomerProfile
        customer={customer}
        ledgerEntries={[]}
        onBack={vi.fn()}
        onEdit={vi.fn()}
        onCollectPayment={vi.fn()}
      />
    );

    expect(screen.getByText('Test Customer')).toBeDefined();

    const reconcileBtn = screen.getByText('تسوية الرصيد');
    expect(reconcileBtn).toBeDefined();

    await act(async () => {
      fireEvent.click(reconcileBtn);
    });
  });

  it('renders ledger entries correctly', () => {
    const customer = {
      id: '2',
      name: 'Ledger Customer',
      debt: 100,
      creditBalanceCents: 0,
      creditBalance: 0,
      loyaltyPoints: null,
      lifetimeValue: null,
      creditLimit: null,
      balance: 100,
    };

    const ledgerEntries = [
      {
        id: 'e1',
        documentRef: 'doc-sale-1',
        date: '2023-01-01T10:00:00.000Z',
        type: 'credit_sale',
        amount: 100,
        description: 'Test sale',
        balanceAfter: 100,
      },
      {
        id: 'e2',
        documentRef: 'doc-pay-1',
        date: '2023-01-02T10:00:00.000Z',
        type: 'payment',
        amount: 50,
        description: 'Test payment',
        balanceAfter: 50,
      },
    ];

    render(
      <CustomerProfile
        customer={customer}
        ledgerEntries={ledgerEntries as LedgerEntry[]}
        onBack={vi.fn()}
        onEdit={vi.fn()}
        onCollectPayment={vi.fn()}
      />
    );

    expect(screen.getByText('Ledger Customer')).toBeDefined();
    expect(screen.getByText('2023-01-01T10:00:00.000Z')).toBeDefined();
    expect(screen.getByText('2023-01-02T10:00:00.000Z')).toBeDefined();

    // Click the receipt button for the payment entry to open ReceiptVoucherModal
    const receiptBtn = screen.getAllByText('doc-pay-1')[0]!;
    fireEvent.click(receiptBtn);

    // ReceiptVoucherModal should be opened
    expect(screen.getAllByText('doc-pay-1').length).toBeGreaterThan(1);
  });

  it('renders return_credit as a distinct return entry and shows returns total', () => {
    const customer = {
      id: '3',
      name: 'Return Customer',
      debt: 100,
      creditBalanceCents: 0,
      creditBalance: 0,
      loyaltyPoints: null,
      lifetimeValue: null,
      creditLimit: null,
      balance: 100,
    };

    const ledgerEntries = [
      {
        id: 'e1',
        documentRef: 'RET-101',
        date: '2026-11-16 10:00:00',
        type: 'return_credit',
        amount: 300,
        description: 'إرجاع بضاعة تالفة',
        balanceAfter: 100,
      },
    ];

    render(
      <CustomerProfile
        customer={customer}
        ledgerEntries={ledgerEntries as LedgerEntry[]}
        onBack={vi.fn()}
        onEdit={vi.fn()}
        onCollectPayment={vi.fn()}
      />
    );

    expect(screen.getAllByText('مرتجع بيع آجل').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('إجمالي المرتجعات الدائنة')).toBeDefined();
    expect(screen.getByText('DZD 300')).toBeDefined();
  });
});
