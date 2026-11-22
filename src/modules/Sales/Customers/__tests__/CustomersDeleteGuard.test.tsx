import React, { act } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import CustomersModule from '../index';
import { CustomersAPI } from '../../../../api/client';
import { notify } from '../../../../shared/notify';
import { useStore } from '../../../../store/useStore';
import type { Customer } from '../../../../shared/types';

vi.mock('../../../../shared/utils/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  AreaChart: ({ children }: { children: React.ReactNode }) => <svg>{children}</svg>,
  Area: () => null,
  XAxis: () => null,
  YAxis: () => null,
  CartesianGrid: () => null,
  Tooltip: () => null,
}));

vi.mock('../components/ReceiptVoucherModal', () => ({
  ReceiptVoucherModal: () => null,
}));

vi.mock('../../../../api/client', () => ({
  CustomersAPI: {
    remove: vi.fn().mockResolvedValue({ success: true }),
    pay: vi.fn().mockResolvedValue({ success: true }),
    getLedger: vi.fn().mockResolvedValue([]),
    create: vi.fn().mockResolvedValue({ success: true }),
    update: vi.fn().mockResolvedValue({ success: true }),
    reconcile: vi.fn().mockResolvedValue({ reconciled: true, discrepancyCents: 0 }),
  },
}));

vi.mock('../../../../shared/notify', () => ({
  notify: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    confirm: vi.fn().mockResolvedValue(true),
  },
}));

vi.mock('../../../../db/database', () => ({
  db: {
    customers: {
      put: vi.fn().mockResolvedValue(undefined),
      bulkPut: vi.fn().mockResolvedValue(undefined),
      toArray: vi.fn().mockResolvedValue([]),
      where: vi.fn().mockReturnValue({
        equals: vi.fn().mockReturnValue({
          delete: vi.fn().mockResolvedValue(1),
        }),
      }),
    },
    errorLog: {
      put: vi.fn().mockResolvedValue(undefined),
    },
  },
}));

describe('CustomersModule Phase 3 - Debt Guard & Touch & Performance (BUG-CUST-03 & BUG-CUST-07)', () => {
  const customerWithDebt: Customer = {
    id: 'c-debt-1',
    name: 'عميل مدين',
    phone: '0555001122',
    debt: 1500,
    currentDebt: 1500,
    currentDebtCents: 150000,
    creditBalance: 0,
    creditLimit: 5000,
    loyaltyPoints: 0,
    lifetimeValue: 0,
    balance: -1500,
  };

  const customerClean: Customer = {
    id: 'c-clean-2',
    name: 'عميل خالص',
    phone: '0555998877',
    debt: 0,
    currentDebt: 0,
    currentDebtCents: 0,
    creditBalance: 0,
    creditLimit: 5000,
    loyaltyPoints: 0,
    lifetimeValue: 0,
    balance: 0,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    useStore.setState({
      customers: [customerWithDebt, customerClean],
      ledger: [],
    });
  });

  it('blocks deleting customer with active debt and alerts user (BUG-CUST-03)', async () => {
    render(<CustomersModule />);

    // Switch to list view to find delete button
    const listBtn = screen.getByRole('button', { name: 'عرض قائمة' });
    fireEvent.click(listBtn);

    // Get all delete buttons in table
    const deleteButtons = screen.getAllByTitle('حذف');
    expect(deleteButtons.length).toBeGreaterThan(0);

    // Click delete on first customer (who has 1500 debt)
    await act(async () => {
      fireEvent.click(deleteButtons[0]!);
    });

    expect(notify.error).toHaveBeenCalledWith(
      'لا يمكن حذف الزبون لوجود رصيد مالي قائم (ديون أو رصيد دائن). يرجى تسوية الحساب أولاً.'
    );
    expect(notify.confirm).not.toHaveBeenCalled();
    expect(CustomersAPI.remove).not.toHaveBeenCalled();
  });

  it('allows deleting customer with zero debt after confirmation', async () => {
    render(<CustomersModule />);

    const listBtn = screen.getByRole('button', { name: 'عرض قائمة' });
    fireEvent.click(listBtn);

    const deleteButtons = screen.getAllByTitle('حذف');
    // Second customer is clean (debt = 0)
    await act(async () => {
      fireEvent.click(deleteButtons[1]!);
    });

    expect(notify.confirm).toHaveBeenCalledWith('هل أنت متأكد من حذف هذا الزبون بالكامل من السجل؟');
    expect(CustomersAPI.remove).toHaveBeenCalledWith('c-clean-2');
    expect(notify.success).toHaveBeenCalledWith('تم حذف الزبون بنجاح');
  });

  it('does NOT fetch ledger over the network when opening quick payment modal from list (BUG-CUST-07)', async () => {
    render(<CustomersModule />);

    // Click payment button directly from grid/list
    const payButtons = screen.getAllByTitle('تسديد دفعة');
    await act(async () => {
      fireEvent.click(payButtons[0]!);
    });

    // Payment modal opens
    expect(screen.getByText('تسوية الديون')).toBeInTheDocument();

    // CustomersAPI.getLedger should NOT have been called!
    expect(CustomersAPI.getLedger).not.toHaveBeenCalled();
  });
});
