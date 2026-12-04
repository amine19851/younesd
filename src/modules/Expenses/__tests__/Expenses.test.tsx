import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import Expenses from '../index';
import type { Expense, ExpenseTemplate } from '../../../shared/types/treasury';
import { notify } from '../../../shared/notify';
import { enqueue } from '../../../db/outbox';
import { AiAPI } from '../../../api/client';

vi.mock('../../../shared/notify', () => ({
  notify: {
    warning: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    confirm: vi.fn().mockResolvedValue(true),
  },
}));

vi.mock('../../../db/outbox', () => ({
  enqueue: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../../lib/uuid', () => ({
  uuid: () => 'exp-uuid-333',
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

const mockTemplates: ExpenseTemplate[] = [
  {
    id: 'tpl-1',
    name: 'فاتورة الكهرباء',
    amount: 12000,
    category: 'خدمات',
    frequency: 'monthly',
    isFixed: true,
  },
];

const mockExpenses: Expense[] = [
  {
    id: 'exp-1',
    date: '2026-03-01',
    amount: 12000,
    category: 'خدمات',
    reference: 'فاتورة الكهرباء - شهر فبراير',
    notes: 'شهر فبراير',
    paymentSource: 'cash',
  },
];

const mockSetLedger = vi.fn();
const mockSetDocuments = vi.fn();
const mockSetExpenses = vi.fn();
const mockSetExpenseTemplates = vi.fn();
let mockIsDateLocked = vi.fn(() => false);

vi.mock('../../../store/useStore', () => ({
  useStore: vi.fn((selector: (state: Record<string, unknown>) => unknown) => {
    const state = {
      ledger: [],
      setLedger: mockSetLedger,
      documents: [],
      setDocuments: mockSetDocuments,
      isDateLocked: mockIsDateLocked,
      expenseTemplates: mockTemplates,
      setExpenseTemplates: mockSetExpenseTemplates,
      expenses: mockExpenses,
      setExpenses: mockSetExpenses,
    };
    return selector(state);
  }),
}));

describe('Expenses Module', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSetDocuments.mockResolvedValue(undefined);
    mockSetLedger.mockResolvedValue(undefined);
    mockSetExpenses.mockResolvedValue(undefined);
    mockSetExpenseTemplates.mockResolvedValue(undefined);
    mockIsDateLocked = vi.fn(() => false);
  });

  it('يعرض شاشة إدارة المصاريف وإجمالي المبالغ والقوائم', () => {
    render(<Expenses />);

    expect(screen.getByText('إدارة المصاريف والقوالب')).toBeInTheDocument();
    expect(screen.getByText('إجمالي المصاريف')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'سجل المصاريف' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'قوالب المصاريف' })).toBeInTheDocument();
    expect(screen.getByText('فاتورة الكهرباء - شهر فبراير')).toBeInTheDocument();
  });

  it('يبدل بين تبويبات سجل المصاريف وقوالب المصاريف', () => {
    render(<Expenses />);

    fireEvent.click(screen.getByRole('button', { name: 'قوالب المصاريف' }));
    expect(screen.getByText('فاتورة الكهرباء')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /إضافة قالب جديد/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'سجل المصاريف' }));
    expect(screen.getByText('فاتورة الكهرباء - شهر فبراير')).toBeInTheDocument();
  });

  it('يسجل مصروفاً جديداً بنجاح مع قالب محدد وخصم من الصندوق', async () => {
    render(<Expenses />);

    fireEvent.click(screen.getByRole('button', { name: /تسجيل مصروف جديد/i }));
    expect(screen.getByText('تسجيل قيد المصروف وخصمه محاسبياً')).toBeInTheDocument();

    // Select template inside modal (the second combobox on screen)
    const selects = screen.getAllByRole('combobox');
    const templateSelect = selects[selects.length - 1];
    expect(templateSelect).toBeDefined();
    fireEvent.change(templateSelect!, { target: { value: 'tpl-1' } });

    fireEvent.click(screen.getByRole('button', { name: 'تأكيد خصم المصروف' }));

    await waitFor(() => {
      expect(mockSetDocuments).toHaveBeenCalled();
      expect(mockSetLedger).toHaveBeenCalled();
      expect(mockSetExpenses).toHaveBeenCalled();
      expect(enqueue).toHaveBeenCalled();
      expect(notify.success).toHaveBeenCalledWith(
        expect.stringContaining('تم تسجيل المصروف بنجاح وخصم المبلغ من صندوق الوردية.')
      );
    });
  });

  it('يدعم تغيير مصدر السداد إلى الخزينة المركزية وتسجيل القيد الدائن المناسب', async () => {
    render(<Expenses />);

    fireEvent.click(screen.getByRole('button', { name: /تسجيل مصروف جديد/i }));

    // اختيار قالب
    const selects = screen.getAllByRole('combobox');
    const templateSelect = selects[selects.length - 1];
    expect(templateSelect).toBeDefined();
    fireEvent.change(templateSelect!, { target: { value: 'tpl-1' } });

    // اختيار الخزينة المركزية كمصدر سداد
    const safeSourceBtn = screen.getByRole('button', { name: /الخزينة المركزية/ });
    fireEvent.click(safeSourceBtn);

    fireEvent.click(screen.getByRole('button', { name: 'تأكيد خصم المصروف' }));

    await waitFor(() => {
      expect(mockSetLedger).toHaveBeenCalled();
    });
    const ledgerCalls = mockSetLedger.mock.calls[0]?.[0];
    const creditSafe = ledgerCalls?.find((e: { account: string }) => e.account === 'safe');
    expect(creditSafe).toBeDefined();
    expect(creditSafe!.credit).toBe(12000);

    expect(notify.success).toHaveBeenCalledWith(
      expect.stringContaining('تم تسجيل المصروف بنجاح وخصم المبلغ من الخزينة المركزية.')
    );
  });

  it('يرفض تسجيل المصروف إذا كان المبلغ يحتوي على أرقام عشرية', () => {
    render(<Expenses />);

    fireEvent.click(screen.getByRole('button', { name: /تسجيل مصروف جديد/i }));

    const selects = screen.getAllByRole('combobox');
    const templateSelect = selects[selects.length - 1];
    expect(templateSelect).toBeDefined();
    fireEvent.change(templateSelect!, { target: { value: 'tpl-1' } });

    const amountInput = screen.getByPlaceholderText('0');
    fireEvent.change(amountInput, { target: { value: '5500.50' } });

    fireEvent.click(screen.getByRole('button', { name: 'تأكيد خصم المصروف' }));

    expect(notify.warning).toHaveBeenCalledWith('المبلغ يجب أن يكون رقماً صحيحاً (بدون فكة)');
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('يرفض تسجيل المصروف إذا كان التاريخ مقفلاً محاسبياً', () => {
    mockIsDateLocked.mockReturnValue(true);

    render(<Expenses />);

    fireEvent.click(screen.getByRole('button', { name: /تسجيل مصروف جديد/i }));

    const selects = screen.getAllByRole('combobox');
    const templateSelect = selects[selects.length - 1];
    expect(templateSelect).toBeDefined();
    fireEvent.change(templateSelect!, { target: { value: 'tpl-1' } });

    fireEvent.click(screen.getByRole('button', { name: 'تأكيد خصم المصروف' }));

    expect(notify.warning).toHaveBeenCalledWith('لا يمكن تسجيل مصروف في تاريخ مقفل محاسبياً.');
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('ينشئ قالب مصروف دوري جديد بنجاح', async () => {
    render(<Expenses />);

    // Switch to templates tab
    fireEvent.click(screen.getByRole('button', { name: 'قوالب المصاريف' }));
    fireEvent.click(screen.getByRole('button', { name: /إضافة قالب جديد/i }));

    expect(screen.getByText('قالب مصروف دوري جديد')).toBeInTheDocument();

    const nameInput = screen.getByLabelText(/اسم القالب/i);
    fireEvent.change(nameInput, { target: { value: 'اشتراك إنترنت' } });

    const categorySelect = screen.getByLabelText(/التصنيف المحاسبي/i);
    fireEvent.change(categorySelect, { target: { value: 'خدمات' } });

    fireEvent.click(screen.getByRole('button', { name: 'حفظ القالب' }));

    await waitFor(() => {
      expect(mockSetExpenseTemplates).toHaveBeenCalled();
      expect(enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          endpoint: '/api/expense-templates',
          method: 'POST',
        })
      );
    });
  });

  it('يحذف قالب مصروف بعد التأكيد', async () => {
    render(<Expenses />);

    fireEvent.click(screen.getByRole('button', { name: 'قوالب المصاريف' }));

    const deleteBtn = screen.getByTitle('حذف القالب');
    fireEvent.click(deleteBtn);

    expect(notify.confirm).toHaveBeenCalledWith('هل أنت متأكد من حذف هذا القالب؟');

    await waitFor(() => {
      expect(mockSetExpenseTemplates).toHaveBeenCalled();
    });

    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: '/api/expense-templates/tpl-1',
        method: 'DELETE',
      })
    );
  });

  it('يفتح نافذة معاينة وطباعة سند صرف المصروف عند النقر على طباعة السند', () => {
    render(<Expenses />);

    const printBtn = screen.getByTitle('معاينة وطباعة سند الصرف');
    fireEvent.click(printBtn);

    expect(screen.getByText('معاينة وطباعة سند الصرف المحاسبي المعتمد')).toBeInTheDocument();
    expect(screen.getByText('سند صرف نقدية / إيصال مصروف')).toBeInTheDocument();
    expect(screen.getByText('توقيع المستلم')).toBeInTheDocument();
  });

  it('يمنع التسجيل المزدوج للمصروف ويغير حالة الزر أثناء التنفيذ', async () => {
    let resolveDoc: () => void = () => {};
    mockSetDocuments.mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          resolveDoc = resolve;
        })
    );

    render(<Expenses />);

    fireEvent.click(screen.getByRole('button', { name: /تسجيل مصروف جديد/i }));

    const selects = screen.getAllByRole('combobox');
    const templateSelect = selects[selects.length - 1];
    expect(templateSelect).toBeDefined();
    fireEvent.change(templateSelect!, { target: { value: 'tpl-1' } });

    const submitBtn = screen.getByRole('button', { name: 'تأكيد خصم المصروف' });
    fireEvent.click(submitBtn);

    // أثناء التنفيذ: يجب أن يتغير نص الزر ويصبح معطلاً
    expect(screen.getByText('جاري التسجيل...')).toBeInTheDocument();
    expect(submitBtn).toBeDisabled();

    // محاولة نقر ثانية أثناء المعالجة لا تؤدي إلى استدعاء إضافي
    fireEvent.click(submitBtn);
    expect(mockSetDocuments).toHaveBeenCalledTimes(1);

    // إنهاء المعالجة غير المتزامنة
    resolveDoc();

    await waitFor(() => {
      expect(notify.success).toHaveBeenCalled();
    });
  });

  it('يربط التصنيف ورقم الفاتورة عند مسح إيصال المصروف عبر OCR ويرفقه بالخادم', async () => {
    const scanSpy = vi.spyOn(AiAPI, 'scanExpense').mockResolvedValueOnce({
      success: true,
      data: {
        recipient: 'سونلغاز',
        date: '2026-11-20',
        amount: 4500,
        category: 'فواتير وخدمات',
        invoiceNumber: 'SGZ-2026-88',
        notes: 'فاتورة كهرباء الثلاثي',
      },
    });
    const attachSpy = vi.spyOn(AiAPI, 'attachDocument').mockResolvedValueOnce({ success: true });

    const originalFileReader = window.FileReader;
    class MockFileReader {
      result = 'data:image/jpeg;base64,expenseSlipBase64';
      onload: (() => void) | null = null;
      readAsDataURL() {
        setTimeout(() => this.onload?.(), 5);
      }
    }
    window.FileReader = MockFileReader as unknown as typeof FileReader;

    try {
      render(<Expenses />);
      fireEvent.click(screen.getByRole('button', { name: /تسجيل مصروف جديد/i }));
      fireEvent.click(screen.getByText(/تصوير أو مسح إيصال المصروف \(OCR\)/i));

      const file = new File(['receipt'], 'receipt.jpg', { type: 'image/jpeg' });
      const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
      fireEvent.change(fileInput, { target: { files: [file] } });
      fireEvent.click(await screen.findByText('تأكيد وبدء المسح الذكي'));

      await waitFor(() => {
        expect(scanSpy).toHaveBeenCalledWith('expenseSlipBase64', 'image/jpeg');
        expect(screen.getByDisplayValue('4500')).toBeInTheDocument();
        expect(
          screen.getByDisplayValue('فاتورة كهرباء الثلاثي (فاتورة #SGZ-2026-88)')
        ).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: 'تأكيد خصم المصروف' }));

      await waitFor(() => {
        expect(mockSetExpenses).toHaveBeenCalled();
        expect(attachSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            entityType: 'expense',
            imageBase64: 'expenseSlipBase64',
            mimeType: 'image/jpeg',
          })
        );
      });

      const savedExpenses = mockSetExpenses.mock.calls[0]?.[0] as Expense[];
      expect(savedExpenses[0]?.category).toBe('خدمات');
    } finally {
      window.FileReader = originalFileReader;
      scanSpy.mockRestore();
      attachSpy.mockRestore();
    }
  });

  it('يفتح نافذة المرفقات الرقمية للمصروف ويجلب المرفقات عند النقر على أيقونة المرفقات', async () => {
    const getAttSpy = vi.spyOn(AiAPI, 'getAttachments').mockResolvedValueOnce({
      success: true,
      attachments: [
        {
          id: 'ATT-EXP-1',
          entity_type: 'expense',
          entity_id: 'exp-1',
          file_path: 'attachments/exp-1.jpg',
          file_hash: 'abc',
          mime_type: 'image/jpeg',
          file_size: 2048,
          created_at: '2026-12-01',
        },
      ],
    });

    try {
      render(<Expenses />);
      const attachBtns = screen.getAllByRole('button', { name: 'عرض المرفقات الرقمية للمصروف' });
      expect(attachBtns.length).toBeGreaterThan(0);
      fireEvent.click(attachBtns[0]!);

      await waitFor(() => {
        expect(getAttSpy).toHaveBeenCalledWith('expense', 'exp-1');
        expect(screen.getByText(/image\/jpeg \(2 KB\)/)).toBeInTheDocument();
      });
    } finally {
      getAttSpy.mockRestore();
    }
  });
});
