import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import Treasury from '../index';
import type { LedgerEntry, ErpDocument } from '../../../shared/types';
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
  uuid: () => 'mock-uuid-trf-999',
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

const mockLedger: LedgerEntry[] = [
  {
    id: 'led-1',
    date: '2026-11-15 10:00',
    account: 'cash',
    debit: 50000,
    debitCents: 5000000,
    credit: 0,
    creditCents: 0,
    description: 'مبيعات نقدية',
  },
  {
    id: 'led-2',
    date: '2026-11-15 11:00',
    account: 'safe',
    debit: 150000,
    debitCents: 15000000,
    credit: 0,
    creditCents: 0,
    description: 'رصيد سابق بالخزينة',
  },
  {
    id: 'led-3',
    date: '2026-11-15 12:00',
    account: 'bank',
    debit: 300000,
    debitCents: 30000000,
    credit: 0,
    creditCents: 0,
    description: 'رصيد بنكي',
  },
];

const mockDocuments: ErpDocument[] = [
  {
    id: 'TRF-101',
    type: 'safe_deposit',
    date: '2026-11-15 14:00',
    amount: 20000,
    amountCents: 2000000,
    status: 'مكتملة',
    details: 'توريد نقدية إلى الخزينة المركزية',
    reference: 'توريد نقدية إلى الخزينة المركزية',
  },
  {
    id: 'TRF-102',
    type: 'cash_deposit',
    date: '2026-11-15 15:00',
    amount: 10000,
    amountCents: 1000000,
    status: 'مكتملة',
    details: 'إيداع بنكي نقدي',
    reference: 'إيداع بنكي نقدي',
  },
];

const mockSetLedger = vi.fn();
const mockSetDocuments = vi.fn();

vi.mock('../../../store/useStore', () => ({
  useStore: vi.fn((selector: (state: Record<string, unknown>) => unknown) => {
    const state = {
      ledger: mockLedger,
      setLedger: mockSetLedger,
      documents: mockDocuments,
      setDocuments: mockSetDocuments,
    };
    return selector(state);
  }),
}));

describe('Treasury Module - Tri-Balance & Multi-direction Transfers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('يحسب ويعرض أرصدة الصندوق والخزينة المركزية والبنك وإجمالي السيولة بدقة', () => {
    render(<Treasury />);

    expect(screen.getByText('الخزينة والسيولة النقدية')).toBeInTheDocument();
    expect(screen.getByText('صندوق الوردية (Cash)')).toBeInTheDocument();
    expect(screen.getByText('الخزينة المركزية (Safe)')).toBeInTheDocument();
    expect(screen.getByText('الحساب البنكي (Bank)')).toBeInTheDocument();
    expect(screen.getByText('إجمالي السيولة المتاحة')).toBeInTheDocument();

    // فحص ظهور الأرقام عبر getAllByText
    expect(screen.getAllByText(/50[\s\u202f]*000/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/150[\s\u202f]*000/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/300[\s\u202f]*000/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/500[\s\u202f]*000/).length).toBeGreaterThan(0);
  });

  it('يعرض قائمة التحويلات السابقة ووسوم أنواع المعاملات', () => {
    render(<Treasury />);

    expect(screen.getByText('سجل التحويلات والإيداعات')).toBeInTheDocument();
    expect(screen.getAllByText('توريد للخزينة المركزية').length).toBeGreaterThan(0);
    expect(screen.getAllByText('إيداع بنكي نقدي').length).toBeGreaterThan(0);
  });

  it('يفتح نافذة التحويل المالي ويقوم بتسجيل توريد للخزينة المركزية بالقيد المزدوج', async () => {
    render(<Treasury />);

    const openBtn = screen.getByRole('button', { name: /تحويل مالي جديد/ });
    fireEvent.click(openBtn);

    expect(screen.getByText('تحويل مالي بين الخزائن والحسابات')).toBeInTheDocument();

    // اختيار توريد للخزينة
    const safeDepositOption = screen.getByRole('button', { name: /توريد للخزينة المركزية/ });
    fireEvent.click(safeDepositOption);

    // إدخال المبلغ 15000
    const amountInput = screen.getByPlaceholderText('0');
    fireEvent.change(amountInput, { target: { value: '15000' } });

    // إدخال ملاحظات
    const notesInput = screen.getByPlaceholderText('مثال: توريد إيراد الفترة المسائية');
    fireEvent.change(notesInput, { target: { value: 'إيراد الوردية الأولى' } });

    // تأكيد التحويل
    const confirmBtn = screen.getByRole('button', { name: /تأكيد المعاملة/ });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(mockSetDocuments).toHaveBeenCalled();
      expect(mockSetLedger).toHaveBeenCalled();
      expect(enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          endpoint: '/api/documents/deposit',
          method: 'POST',
        })
      );
      expect(notify.success).toHaveBeenCalledWith(
        expect.stringContaining('تم تسجيل التحويل المالي')
      );
    });

    // فحص محتوى القيد المزدوج
    const ledgerCalls = mockSetLedger.mock.calls[0]?.[0];
    const debitEntry = ledgerCalls?.find((e: LedgerEntry) => e.account === 'safe');
    const creditEntry = ledgerCalls?.find((e: LedgerEntry) => e.account === 'cash');

    expect(debitEntry).toBeDefined();
    expect(debitEntry!.debit).toBe(15000);
    expect(debitEntry!.debitCents).toBe(1500000);

    expect(creditEntry).toBeDefined();
    expect(creditEntry!.credit).toBe(15000);
    expect(creditEntry!.creditCents).toBe(1500000);
  });

  it('يسمح بتسجيل تغذية الصندوق من الخزينة المركزية (safe_withdrawal)', async () => {
    render(<Treasury />);

    fireEvent.click(screen.getByRole('button', { name: /تحويل مالي جديد/ }));

    // اختيار تغذية الصندوق
    const replenishOption = screen.getByRole('button', { name: /تغذية الصندوق بالسيولة/ });
    fireEvent.click(replenishOption);

    const amountInput = screen.getByPlaceholderText('0');
    fireEvent.change(amountInput, { target: { value: '5000' } });

    fireEvent.click(screen.getByRole('button', { name: /تأكيد المعاملة/ }));

    await waitFor(() => {
      expect(mockSetLedger).toHaveBeenCalled();
    });

    const ledgerCalls = mockSetLedger.mock.calls[0]?.[0];
    const debitCash = ledgerCalls?.find((e: LedgerEntry) => e.account === 'cash');
    const creditSafe = ledgerCalls?.find((e: LedgerEntry) => e.account === 'safe');

    expect(debitCash).toBeDefined();
    expect(creditSafe).toBeDefined();
    expect(debitCash!.debit).toBe(5000);
    expect(creditSafe!.credit).toBe(5000);
  });

  it('يصفي جدول التحويلات بالبحث النصي', () => {
    render(<Treasury />);

    const searchInput = screen.getByPlaceholderText('بحث في البيان أو الرقم...');
    fireEvent.change(searchInput, { target: { value: 'بنكي' } });

    // التحقق من ظهور الحركة المطابقة
    expect(screen.getAllByText('إيداع بنكي نقدي').length).toBeGreaterThan(0);
    // حركة توريد للخزينة في الجدول اختفت (فقط خيار الفلتر موجود في القائمة)
    const rows = screen.getAllByRole('row');
    const rowTexts = rows.map(r => r.textContent);
    expect(rowTexts.some(t => t?.includes('TRF-102'))).toBe(true);
    expect(rowTexts.some(t => t?.includes('TRF-101'))).toBe(false);
  });

  it('يظهر تحذيراً عند تجاوز الرصيد المتاح ويلغي العملية إذا رفض المستخدم التأكيد', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);

    render(<Treasury />);

    fireEvent.click(screen.getByRole('button', { name: /تحويل مالي جديد/ }));

    // رصيد الصندوق هو 50000 د.ج
    // نحاول تحويل 70000 د.ج
    const amountInput = screen.getByPlaceholderText('0');
    fireEvent.change(amountInput, { target: { value: '70000' } });

    // ظهور رسالة تحذير في الواجهة
    expect(
      screen.getByText('المبلغ المطلوب أكبر من الرصيد المتوفر في الحساب المصدر.')
    ).toBeInTheDocument();

    const confirmBtn = screen.getByRole('button', { name: /تأكيد المعاملة/ });
    fireEvent.click(confirmBtn);

    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining('أكبر من الرصيد المتوفر'));
    expect(mockSetDocuments).not.toHaveBeenCalled();
    expect(mockSetLedger).not.toHaveBeenCalled();

    confirmSpy.mockRestore();
  });
});
