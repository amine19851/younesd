import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import Expenses from '../index';
import type { Expense, ExpenseTemplate } from '../../../shared/types/treasury';
import { notify } from '../../../shared/notify';
import { enqueue } from '../../../db/outbox';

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

  it('يسجل مصروفاً جديداً بنجاح مع قالب محدد', () => {
    render(<Expenses />);

    fireEvent.click(screen.getByRole('button', { name: /تسجيل مصروف جديد/i }));
    expect(screen.getByText('تسجيل مصروف')).toBeInTheDocument();

    // Select template
    const select = screen.getByRole('combobox');
    fireEvent.change(select, { target: { value: 'tpl-1' } });

    // Amount is automatically populated from template or can be updated
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الخصم من الصندوق' }));

    expect(mockSetDocuments).toHaveBeenCalled();
    expect(mockSetLedger).toHaveBeenCalled();
    expect(mockSetExpenses).toHaveBeenCalled();
    expect(enqueue).toHaveBeenCalled();
    expect(notify.success).toHaveBeenCalledWith('تم تسجيل المصروف بنجاح وخصم المبلغ من الصندوق.');
  });

  it('يرفض تسجيل المصروف إذا كان المبلغ يحتوي على أرقام عشرية', () => {
    render(<Expenses />);

    fireEvent.click(screen.getByRole('button', { name: /تسجيل مصروف جديد/i }));

    const select = screen.getByRole('combobox');
    fireEvent.change(select, { target: { value: 'tpl-1' } });

    fireEvent.change(screen.getByPlaceholderText('0.00'), {
      target: { value: '5500.50' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الخصم من الصندوق' }));

    expect(notify.warning).toHaveBeenCalledWith('المبلغ يجب أن يكون رقماً صحيحاً (بدون فكة)');
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('يرفض تسجيل المصروف إذا كان التاريخ مقفلاً محاسبياً', () => {
    mockIsDateLocked.mockReturnValue(true);

    render(<Expenses />);

    fireEvent.click(screen.getByRole('button', { name: /تسجيل مصروف جديد/i }));

    const select = screen.getByRole('combobox');
    fireEvent.change(select, { target: { value: 'tpl-1' } });

    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الخصم من الصندوق' }));

    expect(notify.warning).toHaveBeenCalledWith('لا يمكن تسجيل مصروف في تاريخ مقفل محاسبياً.');
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('ينشئ قالب مصروف جديد بنجاح', () => {
    render(<Expenses />);

    // Switch to templates tab
    fireEvent.click(screen.getByRole('button', { name: 'قوالب المصاريف' }));
    fireEvent.click(screen.getByRole('button', { name: /إضافة قالب جديد/i }));

    expect(screen.getByText('قالب مصروف جديد')).toBeInTheDocument();

    const modal = screen.getByText('قالب مصروف جديد').closest('div')!;
    const nameInput = modal.querySelector('input[type="text"]')!;
    fireEvent.change(nameInput, { target: { value: 'اشتراك إنترنت' } });

    const categorySelect = modal.querySelector('select')!;
    fireEvent.change(categorySelect, { target: { value: 'خدمات' } });

    fireEvent.click(screen.getByRole('button', { name: 'حفظ القالب' }));

    expect(mockSetExpenseTemplates).toHaveBeenCalled();
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: '/api/expense-templates',
        method: 'POST',
      })
    );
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

  it('يسجل مصروفاً عاماً بالبيان والمبلغ دون اشتراط اختيار قالب ويعبئ القالب بقيمة صحيحة', () => {
    render(<Expenses />);

    // Switching to templates tab and using template should fill 12000 (not 120)
    fireEvent.click(screen.getByRole('button', { name: 'قوالب المصاريف' }));
    fireEvent.click(screen.getByRole('button', { name: 'استخدام القالب' }));
    const amountInput = screen.getByPlaceholderText('0.00') as HTMLInputElement;
    expect(amountInput.value).toBe('12000');

    // Close modal and open a template-less expense using notes + amount
    fireEvent.click(screen.getByRole('button', { name: 'إلغاء' }));
    fireEvent.click(screen.getByRole('button', { name: 'سجل المصاريف' }));
    fireEvent.click(screen.getByRole('button', { name: /تسجيل مصروف جديد/i }));

    fireEvent.change(screen.getByPlaceholderText('0.00'), { target: { value: '1500' } });
    fireEvent.change(screen.getByPlaceholderText('بيان المصروف...'), {
      target: { value: 'صيانة سريعة' },
    });

    const submitBtn = screen.getByRole('button', { name: 'تأكيد الخصم من الصندوق' });
    expect(submitBtn).not.toBeDisabled();
    fireEvent.click(submitBtn);

    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: '/api/expenses',
        payload: expect.objectContaining({
          amount: 1500,
          category: 'مصروف عام',
          reference: 'صيانة سريعة',
        }),
      })
    );
  });
});
