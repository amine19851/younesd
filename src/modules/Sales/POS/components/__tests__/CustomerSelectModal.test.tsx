import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import { CustomerSelectModal } from '../CustomerSelectModal';
import type { Customer } from '../../../../../shared/types';
import { notify } from '../../../../../shared/notify';
import { posSounds } from '../../../../../shared/utils/audioUtils';

vi.mock('../../../../../shared/notify', () => ({
  notify: {
    warning: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock('../../../../../shared/utils/audioUtils', () => ({
  posSounds: {
    playSuccess: vi.fn(),
    playError: vi.fn(),
  },
}));

vi.mock('../../../../../lib/uuid', () => ({
  uuid: () => 'test-uuid-456',
}));

// Mock framer-motion
vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, className, ...props }: React.ComponentPropsWithRef<'div'>) => (
      <div className={className} {...props}>
        {children}
      </div>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const mockCustomers: Customer[] = [
  {
    id: 'cust-1',
    name: 'عمر التلمساني',
    phone: '0555112233',
    balance: 10000,
    creditLimit: 50000,
    debt: 10000,
    creditBalance: 0,
    category: 'retail',
    loyaltyPoints: 10,
    lifetimeValue: 15000,
  },
  {
    id: 'cust-2',
    name: 'سفيان البليدي',
    phone: '0777445566',
    balance: 25000,
    creditLimit: 20000,
    debt: 25000, // Over credit limit
    creditBalance: 0,
    category: 'wholesale',
    loyaltyPoints: 50,
    lifetimeValue: 120000,
  },
  {
    id: 'cust-3',
    name: 'بلال العاصمي',
    phone: '0666778899',
    balance: -5000,
    creditLimit: 30000,
    debt: 0,
    creditBalance: 5000,
    category: 'retail',
    loyaltyPoints: 0,
    lifetimeValue: 5000,
  },
];

describe('CustomerSelectModal', () => {
  const onClose = vi.fn();
  const onSelectCustomer = vi.fn();
  const onAddCustomer = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('لا يعرض أي شيء عندما تكون isOpen = false', () => {
    render(
      <CustomerSelectModal
        isOpen={false}
        onClose={onClose}
        customers={mockCustomers}
        onSelectCustomer={onSelectCustomer}
        onAddCustomer={onAddCustomer}
      />
    );

    expect(screen.queryByText('اختيار زبون للكريدي')).not.toBeInTheDocument();
  });

  it('يعرض قائمة الزبائن وعناصر التحكم عند فتح النافذة', () => {
    render(
      <CustomerSelectModal
        isOpen={true}
        onClose={onClose}
        customers={mockCustomers}
        onSelectCustomer={onSelectCustomer}
        onAddCustomer={onAddCustomer}
      />
    );

    expect(screen.getByText('اختيار زبون للكريدي')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('ابحث بالاسم أو رقم الهاتف...')).toBeInTheDocument();
    expect(screen.getByText('عمر التلمساني')).toBeInTheDocument();
    expect(screen.getByText('سفيان البليدي')).toBeInTheDocument();
    expect(screen.getByText('بلال العاصمي')).toBeInTheDocument();
  });

  it('يستدعي onClose عند الضغط على زر الإغلاق X', () => {
    render(
      <CustomerSelectModal
        isOpen={true}
        onClose={onClose}
        customers={mockCustomers}
        onSelectCustomer={onSelectCustomer}
        onAddCustomer={onAddCustomer}
      />
    );

    const closeButtons = screen.getAllByRole('button');
    // First button in the header is the X button
    fireEvent.click(closeButtons[0]!);
    expect(onClose).toHaveBeenCalled();
  });

  it('يقوم بتصفية الزبائن بالاسم ورقم الهاتف ويعرض رسالة عند عدم التطابق', () => {
    render(
      <CustomerSelectModal
        isOpen={true}
        onClose={onClose}
        customers={mockCustomers}
        onSelectCustomer={onSelectCustomer}
        onAddCustomer={onAddCustomer}
      />
    );

    const searchInput = screen.getByPlaceholderText('ابحث بالاسم أو رقم الهاتف...');

    // Search by name
    fireEvent.change(searchInput, { target: { value: 'عمر' } });
    expect(screen.getByText('عمر التلمساني')).toBeInTheDocument();
    expect(screen.queryByText('سفيان البليدي')).not.toBeInTheDocument();

    // Search by phone
    fireEvent.change(searchInput, { target: { value: '0777' } });
    expect(screen.queryByText('عمر التلمساني')).not.toBeInTheDocument();
    expect(screen.getByText('سفيان البليدي')).toBeInTheDocument();

    // Search non-existent
    fireEvent.change(searchInput, { target: { value: 'غير موجود' } });
    expect(screen.getByText('لا يوجد زبون مطابق للبحث')).toBeInTheDocument();
  });

  it('يختار الزبون بنجاح ويشغل صوت النجاح', () => {
    render(
      <CustomerSelectModal
        isOpen={true}
        onClose={onClose}
        customers={mockCustomers}
        onSelectCustomer={onSelectCustomer}
        onAddCustomer={onAddCustomer}
      />
    );

    const customerBtn = screen.getByText('عمر التلمساني').closest('button')!;
    fireEvent.click(customerBtn);

    expect(posSounds.playSuccess).toHaveBeenCalled();
    expect(onSelectCustomer).toHaveBeenCalledWith(mockCustomers[0]);
  });

  it('يُطلق تحذيراً عند اختيار زبون تجاوز سقف الائتمان', () => {
    render(
      <CustomerSelectModal
        isOpen={true}
        onClose={onClose}
        customers={mockCustomers}
        onSelectCustomer={onSelectCustomer}
        onAddCustomer={onAddCustomer}
      />
    );

    const overLimitBtn = screen.getByText('سفيان البليدي').closest('button')!;
    fireEvent.click(overLimitBtn);

    expect(notify.warning).toHaveBeenCalledWith(expect.stringContaining('تجاوز سقف الكريدي'));
    expect(onSelectCustomer).toHaveBeenCalledWith(mockCustomers[1]);
  });

  it('ينتقل لنموذج إضافة زبون جديد ويرفض الحفظ بدون اسم', () => {
    render(
      <CustomerSelectModal
        isOpen={true}
        onClose={onClose}
        customers={mockCustomers}
        onSelectCustomer={onSelectCustomer}
        onAddCustomer={onAddCustomer}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /زبون جديد/i }));

    expect(screen.getByText('إضافة زبون جديد')).toBeInTheDocument();

    // Click save without entering name
    fireEvent.click(screen.getByRole('button', { name: 'حفظ واختيار' }));
    expect(notify.warning).toHaveBeenCalledWith('يرجى إدخال اسم الزبون');
    expect(onAddCustomer).not.toHaveBeenCalled();
  });

  it('يضيف زبوناً جديداً بنجاح ويستدعي onAddCustomer مع المعرف المؤقت', () => {
    render(
      <CustomerSelectModal
        isOpen={true}
        onClose={onClose}
        customers={mockCustomers}
        onSelectCustomer={onSelectCustomer}
        onAddCustomer={onAddCustomer}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /زبون جديد/i }));

    fireEvent.change(screen.getByPlaceholderText('محمد كذا...'), {
      target: { value: 'حمزة وهراني' },
    });
    fireEvent.change(screen.getByPlaceholderText('055...'), {
      target: { value: '0555998877' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'حفظ واختيار' }));

    expect(posSounds.playSuccess).toHaveBeenCalled();
    expect(onAddCustomer).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'tmp_test-uuid-456',
        name: 'حمزة وهراني',
        phone: '0555998877',
        creditLimit: 50000,
        debt: 0,
        creditBalance: 0,
      })
    );
    // Should return back to selection view
    expect(screen.getByText('اختيار زبون للكريدي')).toBeInTheDocument();
  });
});
