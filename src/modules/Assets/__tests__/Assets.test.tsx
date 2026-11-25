import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import Assets from '../index';
import type { FixedAsset } from '../../../shared/types/treasury';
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
  uuid: () => 'fixed-uuid-111',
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

const mockAssets: FixedAsset[] = [
  {
    id: 'asset-1',
    name: 'مكيف هوائي LG',
    category: 'معدات وأجهزة',
    purchaseDate: '2026-01-01',
    purchaseValue: 80000,
    salvageValue: 5000,
    usefulLifeMonths: 60,
    accumulatedDepreciation: 10000,
    lastDepreciationDate: '2026-01-01',
    status: 'active',
  },
];

const mockSetLedger = vi.fn();
const mockSetDocuments = vi.fn();
const mockSetFixedAssets = vi.fn();
let mockIsDateLocked = vi.fn(() => false);

vi.mock('../../../store/useStore', () => ({
  useStore: vi.fn((selector: (state: Record<string, unknown>) => unknown) => {
    const state = {
      ledger: [],
      setLedger: mockSetLedger,
      documents: [],
      setDocuments: mockSetDocuments,
      isDateLocked: mockIsDateLocked,
      fixedAssets: mockAssets,
      setFixedAssets: mockSetFixedAssets,
    };
    return selector(state);
  }),
}));

describe('Assets Module', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsDateLocked = vi.fn(() => false);
  });

  it('يعرض شاشات وكروت إحصائيات الأصول وقائمة الأصول الثابتة', () => {
    render(<Assets />);

    expect(screen.getByText('إدارة الأصول والإهلاكات')).toBeInTheDocument();
    expect(screen.getByText('مكيف هوائي LG')).toBeInTheDocument();
    // Check summary headers
    expect(screen.getByText('إجمالي قيمة الأصول')).toBeInTheDocument();
    expect(screen.getAllByText('مجمع الإهلاك').length).toBeGreaterThan(0);
    expect(screen.getByText('صافي القيمة الدفترية')).toBeInTheDocument();
  });

  it('يفتح نموذج تسجيل أصل ثابت جديد ويضيفه بنجاح مع حقول السنتيم', async () => {
    render(<Assets />);

    fireEvent.click(screen.getByRole('button', { name: /تسجيل أصل جديد/i }));
    expect(screen.getByText('تسجيل أصل ثابت جديد')).toBeInTheDocument();

    // Fill form
    fireEvent.change(screen.getByPlaceholderText('مثال: سيارة توصيل بيك أب'), {
      target: { value: 'طابعة فواتير إبسون' },
    });
    const [purchaseValInput] = screen.getAllByRole('spinbutton');
    fireEvent.change(purchaseValInput!, {
      target: { value: '45000' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'تسجيل وخصم القيمة من الصندوق' }));

    await waitFor(() => {
      expect(enqueue).toHaveBeenCalled();
    });
    expect(mockSetDocuments).toHaveBeenCalled();
    expect(mockSetLedger).toHaveBeenCalled();
    expect(mockSetFixedAssets).toHaveBeenCalled();
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: '/api/assets',
        idempotencyKey: 'AST-tmp_fixed-uuid-111',
        payload: expect.objectContaining({
          purchaseValueCents: 4500000,
          newDoc: expect.objectContaining({ amountCents: 4500000 }),
        }),
      })
    );
    expect(notify.success).toHaveBeenCalledWith('تم تسجيل الأصل بنجاح.');
  });

  it('يتيح استبعاد وتكهين أصل نشط ويرسل طلب الاستبعاد ذرياً', async () => {
    render(<Assets />);

    fireEvent.click(screen.getByRole('button', { name: /استبعاد/i }));
    expect(screen.getByText('استبعاد وتكهين أصل ثابت')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText(/تلف نهائي/i), {
      target: { value: 'عطل في الضاغط' },
    });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الاستبعاد' }));

    await waitFor(() => {
      expect(enqueue).toHaveBeenCalled();
    });
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: '/api/assets/asset-1/dispose',
        method: 'POST',
        payload: expect.objectContaining({
          reason: 'عطل في الضاغط',
          writeOffAmount: 70000,
        }),
      })
    );
  });

  it('يرفض تسجيل الأصل إذا كان التاريخ يقع في فترة مقفلة محاسبياً', () => {
    mockIsDateLocked.mockReturnValue(true);

    render(<Assets />);

    fireEvent.click(screen.getByRole('button', { name: /تسجيل أصل جديد/i }));

    fireEvent.change(screen.getByPlaceholderText('مثال: سيارة توصيل بيك أب'), {
      target: { value: 'سيارة نقل' },
    });
    const [purchaseValInput] = screen.getAllByRole('spinbutton');
    fireEvent.change(purchaseValInput!, {
      target: { value: '1500000' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'تسجيل وخصم القيمة من الصندوق' }));

    expect(notify.warning).toHaveBeenCalledWith('تاريخ الشراء يقع في فترة مقفلة محاسبياً.');
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('يرفض احتساب الإهلاك إذا كان تاريخ اليوم يقع في فترة مقفلة', () => {
    mockIsDateLocked.mockReturnValue(true);

    render(<Assets />);

    fireEvent.click(screen.getByRole('button', { name: /احتساب إهلاك الفترة/i }));

    expect(notify.warning).toHaveBeenCalledWith(expect.stringContaining('فترة مقفلة محاسبياً'));
  });

  it('يرفض تسجيل الأصل إذا كان العمر الافتراضي <= 0 أو القيمة التخريدية >= قيمة الشراء', () => {
    render(<Assets />);

    fireEvent.click(screen.getByRole('button', { name: /تسجيل أصل جديد/i }));

    fireEvent.change(screen.getByPlaceholderText('مثال: سيارة توصيل بيك أب'), {
      target: { value: 'جهاز خادم' },
    });
    const [purchaseValInput, usefulLifeInput, salvageValInput] = screen.getAllByRole('spinbutton');

    // Invalid usefulLifeMonths = 0
    fireEvent.change(purchaseValInput!, { target: { value: '50000' } });
    fireEvent.change(usefulLifeInput!, { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل وخصم القيمة من الصندوق' }));

    expect(notify.warning).toHaveBeenCalledWith('العمر الافتراضي يجب أن يكون أكبر من الصفر.');
    expect(enqueue).not.toHaveBeenCalled();

    // Valid life, invalid salvage >= purchaseValue
    fireEvent.change(usefulLifeInput!, { target: { value: '36' } });
    fireEvent.change(salvageValInput!, { target: { value: '50000' } });
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل وخصم القيمة من الصندوق' }));

    expect(notify.warning).toHaveBeenCalledWith(
      'القيمة التخريدية يجب أن تكون موجبة وأقل من قيمة الشراء.'
    );
    expect(enqueue).not.toHaveBeenCalled();
  });
});
