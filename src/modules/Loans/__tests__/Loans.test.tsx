import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import Loans from '../index';
import type { Loan } from '../../../shared/types/treasury';
import { notify } from '../../../shared/notify';
import { enqueue } from '../../../db/outbox';

vi.mock('../../../api/client', () => ({
  apiFetch: vi.fn().mockResolvedValue({ success: true, payments: [] }),
}));

vi.mock('../../../shared/notify', () => ({
  notify: {
    warning: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock('../../../db/outbox', () => ({
  enqueue: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../../lib/uuid', () => ({
  uuid: () => 'loan-uuid-222',
}));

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

const mockLoans: Loan[] = [
  {
    id: 'loan-1',
    employeeName: 'رياض محرز',
    issueDate: '2026-02-01',
    totalAmount: 30000,
    paidAmount: 10000,
    status: 'active',
    notes: 'سلفة إيجار',
  },
];

const mockSetLedger = vi.fn();
const mockSetDocuments = vi.fn();
const mockSetLoans = vi.fn();
let mockIsDateLocked = vi.fn(() => false);

vi.mock('../../../store/useStore', () => ({
  useStore: vi.fn((selector: (state: Record<string, unknown>) => unknown) => {
    const state = {
      ledger: [],
      setLedger: mockSetLedger,
      documents: [],
      setDocuments: mockSetDocuments,
      isDateLocked: mockIsDateLocked,
      loans: mockLoans,
      setLoans: mockSetLoans,
    };
    return selector(state);
  }),
}));

describe('Loans Module', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsDateLocked = vi.fn(() => false);
  });

  it('يعرض بطاقات الإحصائيات وجدول السلف والقروض', () => {
    render(<Loans />);

    expect(screen.getByText('السلف والقروض')).toBeInTheDocument();
    expect(screen.getByText('رياض محرز')).toBeInTheDocument();
    expect(screen.getByText('إجمالي السلف المنصرفة')).toBeInTheDocument();
    expect(screen.getByText('السلف المستردة')).toBeInTheDocument();
    expect(screen.getByText('الرصيد المتبقي (الذمم)')).toBeInTheDocument();
  });

  it('يفتح نموذج صرف سلفة جديدة ويحفظها بنجاح مع حقول السنتيم', async () => {
    render(<Loans />);

    fireEvent.click(screen.getByRole('button', { name: /صرف سلفة جديدة/i }));
    expect(screen.getByText('صرف سلفة للموظفين')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('مثال: أحمد محمد'), {
      target: { value: 'إسماعيل بن ناصر' },
    });
    fireEvent.change(screen.getByRole('spinbutton'), {
      target: { value: '25000' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'تأكيد صرف السلفة' }));

    await waitFor(() => {
      expect(enqueue).toHaveBeenCalled();
    });
    expect(mockSetDocuments).toHaveBeenCalled();
    expect(mockSetLedger).toHaveBeenCalled();
    expect(mockSetLoans).toHaveBeenCalled();
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: '/api/loans',
        idempotencyKey: 'LNI-tmp_loan-uuid-222',
        payload: expect.objectContaining({
          totalAmountCents: 2500000,
          paidAmountCents: 0,
          paymentSource: 'cash',
          newDoc: expect.objectContaining({ amountCents: 2500000 }),
        }),
      })
    );
    expect(notify.success).toHaveBeenCalledWith('تم صرف السلفة وخصم المبلغ من الصندوق بنجاح.');
  });

  it('يرفض السلفة إذا كان المبلغ يحتوي على فكة (أرقام عشرية)', () => {
    render(<Loans />);

    fireEvent.click(screen.getByRole('button', { name: /صرف سلفة جديدة/i }));

    fireEvent.change(screen.getByPlaceholderText('مثال: أحمد محمد'), {
      target: { value: 'يوسف بلايلي' },
    });
    fireEvent.change(screen.getByRole('spinbutton'), {
      target: { value: '15000.75' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'تأكيد صرف السلفة' }));

    expect(notify.warning).toHaveBeenCalledWith('المبلغ يجب أن يكون رقماً صحيحاً (بدون فكة)');
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('يرفض السلفة إذا كان التاريخ مقفلاً محاسبياً', () => {
    mockIsDateLocked.mockReturnValue(true);

    render(<Loans />);

    fireEvent.click(screen.getByRole('button', { name: /صرف سلفة جديدة/i }));

    fireEvent.change(screen.getByPlaceholderText('مثال: أحمد محمد'), {
      target: { value: 'بغداد بونجاح' },
    });
    fireEvent.change(screen.getByRole('spinbutton'), {
      target: { value: '10000' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'تأكيد صرف السلفة' }));

    expect(notify.warning).toHaveBeenCalledWith('لا يمكن منح سلفة في تاريخ مقفل محاسبياً.');
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('يفتح نموذج استرداد سلفة ويسجل السداد بنجاح', async () => {
    render(<Loans />);

    fireEvent.click(screen.getByRole('button', { name: 'تسجيل سداد' }));
    expect(screen.getByText('استرداد سلفة')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'تأكيد دخول المبلغ للصندوق' }));

    await waitFor(() => {
      expect(enqueue).toHaveBeenCalled();
    });
    expect(mockSetDocuments).toHaveBeenCalled();
    expect(mockSetLedger).toHaveBeenCalled();
    expect(mockSetLoans).toHaveBeenCalled();
    expect(notify.success).toHaveBeenCalledWith('تم تسجيل السداد وإضافة المبلغ للصندوق بنجاح.');
  });

  it('يرحل السلفة إلى الخزنة الرئيسية ويعرض رسالة المصدر الصحيحة ويصفي الجدول بالبحث', async () => {
    render(<Loans />);

    const searchInput = screen.getByPlaceholderText(/ابحث باسم الموظف/i);
    fireEvent.change(searchInput, { target: { value: 'غير موجود' } });
    expect(screen.getByText('لا توجد نتائج مطابقة لمعايير البحث')).toBeInTheDocument();
    fireEvent.change(searchInput, { target: { value: '' } });

    fireEvent.click(screen.getByRole('button', { name: /صرف سلفة جديدة/i }));
    fireEvent.change(screen.getByPlaceholderText('مثال: أحمد محمد'), {
      target: { value: 'سفيان فيغولي' },
    });
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '12000' } });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'safe' } });

    fireEvent.click(screen.getByRole('button', { name: 'تأكيد صرف السلفة' }));

    await waitFor(() => {
      expect(enqueue).toHaveBeenCalled();
    });
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({
          paymentSource: 'safe',
          entries: expect.arrayContaining([
            expect.objectContaining({ account: 'safe', creditCents: 1200000 }),
          ]),
        }),
      })
    );
    expect(notify.success).toHaveBeenCalledWith(
      'تم صرف السلفة وخصم المبلغ من الخزنة الرئيسية بنجاح.'
    );
  });
});
