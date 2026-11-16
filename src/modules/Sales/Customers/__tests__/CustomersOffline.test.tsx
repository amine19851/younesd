import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import CustomersModule from '../index';
import { CustomersAPI } from '../../../../api/client';
import { enqueue } from '../../../../db/outbox';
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
    getAll: vi.fn().mockResolvedValue([]),
    getById: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    getLedger: vi.fn().mockResolvedValue([]),
    pay: vi.fn(),
  },
}));

vi.mock('../../../../db/outbox', () => ({
  enqueue: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../../../db/database', () => ({
  db: {
    customers: {
      put: vi.fn().mockResolvedValue(undefined),
      bulkPut: vi.fn().mockResolvedValue(undefined),
      toArray: vi.fn().mockResolvedValue([]),
      where: vi.fn().mockReturnValue({
        equals: vi.fn().mockReturnValue({
          delete: vi.fn().mockResolvedValue(undefined),
        }),
      }),
    },
    ledger: {
      put: vi.fn().mockResolvedValue(undefined),
      toArray: vi.fn().mockResolvedValue([]),
    },
    errorLog: {
      put: vi.fn().mockResolvedValue(undefined),
    },
  },
}));

vi.mock('../../../../shared/notify', () => ({
  notify: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}));

describe('CustomersModule Offline-First Support (AF-04)', () => {
  const mockCustomer: Customer = {
    id: 'c-offline-1',
    name: 'حكيم بوعلام',
    phone: '0555998877',
    debt: 12000,
    creditLimit: 30000,
    creditBalance: 0,
    balance: -12000,
    loyaltyPoints: 0,
    lifetimeValue: 150000,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    useStore.setState({
      customers: [mockCustomer],
      ledger: [],
    });
  });

  it('1. performs offline payment settlement via enqueue and dexie when navigator is offline', async () => {
    // محاكاة حالة عدم الاتصال بالإنترنت
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

    render(<CustomersModule />);

    // الدخول لملف الزبون
    const customerRow = screen.getByText('حكيم بوعلام');
    fireEvent.click(customerRow);

    await waitFor(() => {
      expect(screen.getByText('تسديد دفعة للزبون')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('تسديد دفعة للزبون'));

    await waitFor(() => {
      expect(screen.getByText('تسوية الديون')).toBeInTheDocument();
    });

    const input = screen.getByPlaceholderText('0');
    fireEvent.change(input, { target: { value: '5000' } });

    const confirmBtn = screen.getByText('تأكيد التسوية');
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      // التأكد من عدم طلب السيرفر أثناء الأوفلاين
      expect(CustomersAPI.pay).not.toHaveBeenCalled();
      // التأكد من ترحيل العملية إلى الـ outbox
      expect(enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          endpoint: '/api/customers/c-offline-1/payment',
          method: 'POST',
          payload: expect.objectContaining({
            amount: 5000,
            amountCents: 500000,
          }),
        })
      );
      // التأكد من حفظ الزبون في Dexie محلياً
      expect(db.customers.put).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'c-offline-1',
          debt: 7000,
        })
      );
    });

    await waitFor(() => {
      expect(notify.success).toHaveBeenCalledWith(
        expect.stringContaining('محلياً وستتم المزامنة تلقائياً')
      );
    });

    // التأكد من تحديث الدين محلياً في الـ Store
    const updatedInStore = useStore.getState().customers.find(c => c.id === 'c-offline-1');
    expect(updatedInStore?.debt).toBe(7000);
  });

  it('2. adds new customer offline and enqueues POST request to outbox', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

    render(<CustomersModule />);

    const addBtn = screen.getByRole('button', { name: /إضافة زبون جديد/ });
    fireEvent.click(addBtn);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /إضافة زبون جديد/ })).toBeInTheDocument();
    });

    const nameInput = screen.getByPlaceholderText('مثال: محمد بن عبد الله');
    fireEvent.change(nameInput, { target: { value: 'سفيان تاجر التجزئة' } });

    const saveBtn = screen.getByRole('button', { name: /إضافة الزبون/ });
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(CustomersAPI.create).not.toHaveBeenCalled();
      expect(enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          endpoint: '/api/customers',
          method: 'POST',
          payload: expect.objectContaining({
            name: 'سفيان تاجر التجزئة',
          }),
        })
      );
      expect(db.customers.put).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'سفيان تاجر التجزئة',
        })
      );
    });

    await waitFor(() => {
      expect(notify.success).toHaveBeenCalledWith(
        expect.stringContaining('تم حفظ الزبون الجديد محلياً')
      );
    });
  });
});
