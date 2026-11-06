import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import CustomersModule from '../index';
import { CustomersAPI } from '../../../../api/client';
import { notify } from '../../../../shared/notify';
import { db } from '../../../../db/database';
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
    pay: vi.fn(),
    getLedger: vi.fn().mockResolvedValue([]),
    update: vi.fn(),
  },
}));

vi.mock('../../../../shared/notify', () => ({
  notify: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
  },
}));

vi.mock('../../../../db/database', () => ({
  db: {
    customers: {
      put: vi.fn().mockResolvedValue(undefined),
      bulkPut: vi.fn().mockResolvedValue(undefined),
      toArray: vi.fn().mockResolvedValue([]),
    },
    errorLog: {
      put: vi.fn().mockResolvedValue(undefined),
    },
  },
}));

describe('CustomerPaymentFeedback in CustomersModule (AF-02 & Step 2)', () => {
  const mockCustomer: Customer = {
    id: 'c-test-1',
    name: 'عمر التاجر',
    phone: '0555123456',
    debt: 5000,
    currentDebt: 5000,
    currentDebtCents: 500000,
    creditBalance: 0,
    creditBalanceCents: 0,
    creditLimit: 10000,
    loyaltyPoints: 0,
    lifetimeValue: 0,
    balance: -5000,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    useStore.setState({
      customers: [mockCustomer],
      ledger: [],
    });
  });

  const openPaymentModal = async () => {
    render(<CustomersModule />);

    // Click customer row to navigate to CustomerProfile
    const customerRow = screen.getByText('عمر التاجر');
    fireEvent.click(customerRow);

    await waitFor(() => {
      expect(screen.getByText('تسديد دفعة للزبون')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('تسديد دفعة للزبون'));

    await waitFor(() => {
      expect(screen.getByText('تسوية الديون')).toBeInTheDocument();
    });
  };

  it('1. when CustomersAPI.pay rejects -> notify.error called, notify.success NOT called, modal stays open', async () => {
    vi.mocked(CustomersAPI.pay).mockRejectedValueOnce(
      new Error('خطأ في الشبكة: تعذر الاتصال بالخادم')
    );

    await openPaymentModal();

    const input = screen.getByPlaceholderText('0');
    fireEvent.change(input, { target: { value: '1000' } });

    const confirmBtn = screen.getByText('تأكيد التسوية');
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(CustomersAPI.pay).toHaveBeenCalledTimes(1);
    });

    await waitFor(() => {
      expect(notify.error).toHaveBeenCalledWith('خطأ في الشبكة: تعذر الاتصال بالخادم');
      expect(notify.success).not.toHaveBeenCalled();
    });

    // The handler rethrows, so QuickPaymentModal stays open with entered amount intact
    expect(screen.getByText('تسوية الديون')).toBeInTheDocument();
    expect((screen.getByPlaceholderText('0') as HTMLInputElement).value).toBe('1000');
  });

  it('2. when CustomersAPI.pay succeeds -> notify.success called, modal closes', async () => {
    vi.mocked(CustomersAPI.pay).mockResolvedValueOnce({
      success: true,
      document: { id: 'doc-payment-1' },
    });

    await openPaymentModal();

    const input = screen.getByPlaceholderText('0');
    fireEvent.change(input, { target: { value: '1000' } });

    const confirmBtn = screen.getByText('تأكيد التسوية');
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(CustomersAPI.pay).toHaveBeenCalledTimes(1);
    });

    await waitFor(() => {
      expect(notify.success).toHaveBeenCalledWith(
        expect.stringMatching(/تم بنجاح تسجيل دفعة بقيمة.*من الزبون عمر التاجر/)
      );
      expect(notify.error).not.toHaveBeenCalled();
    });

    // Modal closes on successful payment
    await waitFor(() => {
      expect(screen.queryByText('تسوية الديون')).not.toBeInTheDocument();
    });
  });

  it('3. when CustomersAPI.pay succeeds but local db.customers.put fails -> shows local error message, does NOT rethrow, closes modal', async () => {
    vi.mocked(CustomersAPI.pay).mockResolvedValueOnce({
      success: true,
      document: { id: 'doc-payment-2' },
    });
    vi.mocked(db.customers.put).mockRejectedValueOnce(new Error('IndexedDB quota exceeded'));

    await openPaymentModal();

    const input = screen.getByPlaceholderText('0');
    fireEvent.change(input, { target: { value: '1500' } });

    const confirmBtn = screen.getByText('تأكيد التسوية');
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(CustomersAPI.pay).toHaveBeenCalledTimes(1);
      expect(db.customers.put).toHaveBeenCalledTimes(1);
    });

    await waitFor(() => {
      // Must show the specialized message indicating server success but local cache error
      expect(notify.error).toHaveBeenCalledWith(
        'تم تسجيل الدفعة في الخادم لكن تعذر تحديث العرض المحلي، أعد تحميل الصفحة'
      );
      expect(notify.success).not.toHaveBeenCalled();
    });

    // Since it did NOT rethrow, QuickPaymentModal closes (server has accepted the payment)
    await waitFor(() => {
      expect(screen.queryByText('تسوية الديون')).not.toBeInTheDocument();
    });
  });
});
