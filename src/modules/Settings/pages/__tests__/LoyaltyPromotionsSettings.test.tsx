import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import LoyaltyPromotionsSettings from '../LoyaltyPromotionsSettings';
import { useStore } from '../../../../store/useStore';
import { DEFAULT_SETTINGS } from '../../parseSettings';
import { PromotionsAPI, type Promotion } from '../../../../api/loyaltyPromoApi';
import { notify } from '../../../../shared/notify';

vi.mock('../../../../api/loyaltyPromoApi', () => ({
  PromotionsAPI: {
    getAll: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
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

const samplePromos: Promotion[] = [
  {
    id: 'promo-1',
    name: 'خصم المشروبات 10%',
    type: 'percent',
    valueCents: 0,
    valueDzd: 0,
    percentBps: 1000,
    percent: 10,
    minQty: 1,
    bundleQty: 1,
    freeQty: 0,
    scope: 'category',
    targetValue: 'مشروبات',
    isActive: true,
    stackable: false,
  },
  {
    id: 'promo-2',
    name: 'خصم 50 دج على القهوة',
    type: 'fixed',
    valueCents: 5000,
    valueDzd: 50,
    percentBps: 0,
    percent: 0,
    minQty: 1,
    bundleQty: 1,
    freeQty: 0,
    scope: 'product',
    targetValue: '613001',
    isActive: false,
    stackable: false,
  },
  {
    id: 'promo-3',
    name: 'اشتري 2 واحصل على 1 مجاناً',
    type: 'bundle_qty',
    valueCents: 0,
    valueDzd: 0,
    percentBps: 0,
    percent: 0,
    minQty: 3,
    bundleQty: 2,
    freeQty: 1,
    scope: 'all',
    targetValue: null,
    isActive: true,
    stackable: false,
  },
];

describe('LoyaltyPromotionsSettings Component', () => {
  const mockSaveSettings = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockSaveSettings.mockResolvedValue({ success: true });
    vi.mocked(PromotionsAPI.getAll).mockResolvedValue({
      success: true,
      promotions: samplePromos,
    });
    useStore.setState({
      currentUser: {
        id: '1',
        username: 'admin',
        fullName: 'المدير',
        isActive: true,
        role: { id: 'admin', name: 'admin', description: 'مدير', permissions: ['*'] },
      } as never,
      settings: {
        ...DEFAULT_SETTINGS,
        loyaltyEnabled: true,
        loyaltyEarnDzdPerPoint: 100,
        loyaltyRedeemDzdPerPoint: 1,
        loyaltyMinRedeemPoints: 10,
      },
      saveSettings: mockSaveSettings,
    });
  });

  const renderPage = async () => {
    let view!: ReturnType<typeof render>;
    await act(async () => {
      view = render(<LoyaltyPromotionsSettings />);
    });
    await waitFor(() => {
      expect(screen.queryByText(/جاري تحميل العروض/)).not.toBeInTheDocument();
    });
    return view;
  };

  it('renders loyalty policy inputs, loads promotions across all types, and handles empty list', async () => {
    await renderPage();

    expect(screen.getByText(/نقاط الولاء والعروض الترويجية/)).toBeInTheDocument();
    expect(screen.getByText('خصم المشروبات 10%')).toBeInTheDocument();
    expect(screen.getByText(/خصم 10% • الفئة: مشروبات/)).toBeInTheDocument();
    expect(screen.getByText(/خصم 50 دج • المنتج: 613001/)).toBeInTheDocument();
    expect(screen.getByText(/اشتري 2 \+ 1 مجاناً • كل المنتجات/)).toBeInTheDocument();

    vi.mocked(PromotionsAPI.getAll).mockResolvedValueOnce({ success: true, promotions: [] });
    await act(async () => {
      render(<LoyaltyPromotionsSettings />);
    });
    await waitFor(() => {
      expect(screen.getByText(/لا توجد عروض ترويجية مسجلة حالياً/)).toBeInTheDocument();
    });
  });

  it('saves loyalty policy settings and reports save errors gracefully', async () => {
    await renderPage();

    const checkbox = screen.getByRole('checkbox');
    fireEvent.click(checkbox);

    const numberInputs = screen.getAllByRole('spinbutton') as HTMLInputElement[];
    fireEvent.change(numberInputs[0]!, { target: { value: '200' } });
    fireEvent.change(numberInputs[1]!, { target: { value: '5' } });
    fireEvent.change(numberInputs[2]!, { target: { value: '25' } });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /حفظ سياسة الولاء/ }));
    });

    expect(mockSaveSettings).toHaveBeenCalledWith({
      loyaltyEnabled: false,
      loyaltyEarnDzdPerPoint: 200,
      loyaltyRedeemDzdPerPoint: 5,
      loyaltyMinRedeemPoints: 25,
    });
    expect(notify.success).toHaveBeenCalledWith('تم حفظ إعدادات نقاط الولاء');

    mockSaveSettings.mockResolvedValueOnce({ success: false, error: 'فشل الاتصال بالخادم' });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /حفظ سياسة الولاء/ }));
    });
    expect(notify.error).toHaveBeenCalledWith('فشل الاتصال بالخادم');
  });

  it('disables loyalty policy controls and blocks submit for non-admin users', async () => {
    useStore.setState({
      currentUser: {
        id: '2',
        username: 'cashier',
        fullName: 'كاشير',
        isActive: true,
        role: { id: 'cashier', name: 'cashier', description: 'كاشير', permissions: [] },
      } as never,
    });

    await renderPage();

    const submitBtn = screen.getByRole('button', { name: /حفظ سياسة الولاء/ });
    expect(submitBtn).toBeDisabled();
    expect(screen.getByRole('checkbox')).toBeDisabled();

    fireEvent.submit(submitBtn.closest('form')!);
    expect(mockSaveSettings).not.toHaveBeenCalled();
  });

  it('validates promo name and creates percent, fixed, and bundle_qty promotions', async () => {
    await renderPage();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /إضافة العرض/ }));
    });
    expect(notify.error).toHaveBeenCalledWith('يرجى إدخال اسم العرض الترويجي');

    const createdFixed: Promotion = {
      ...samplePromos[1]!,
      id: 'promo-fixed-new',
      name: 'تخفيض الصباح',
      type: 'fixed',
      valueDzd: 120,
      valueCents: 12000,
      scope: 'category',
      targetValue: 'ألبان',
      isActive: true,
    };
    vi.mocked(PromotionsAPI.create).mockResolvedValueOnce({
      success: true,
      promotion: createdFixed,
    });

    const nameInput = screen.getByPlaceholderText(/اسم العرض/);
    fireEvent.change(nameInput, { target: { value: 'تخفيض الصباح' } });
    const selects = screen.getAllByRole('combobox');
    fireEvent.change(selects[0]!, { target: { value: 'fixed' } });
    fireEvent.change(screen.getByPlaceholderText(/قيمة الخصم/), { target: { value: '120' } });
    fireEvent.change(selects[1]!, { target: { value: 'category' } });
    fireEvent.change(screen.getByPlaceholderText(/اسم الفئة أو الباركود/), {
      target: { value: 'ألبان' },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /إضافة العرض/ }));
    });

    expect(PromotionsAPI.create).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'تخفيض الصباح',
        type: 'fixed',
        valueDzd: 120,
        scope: 'category',
        targetValue: 'ألبان',
      })
    );
    expect(screen.getByText('تخفيض الصباح')).toBeInTheDocument();
    expect(notify.success).toHaveBeenCalledWith('تم إنشاء العرض الترويجي بنجاح');

    // Bundle promo & error path
    const createdBundle: Promotion = {
      ...samplePromos[2]!,
      id: 'promo-bundle-new',
      name: 'باقة توفير',
      bundleQty: 3,
      freeQty: 2,
    };
    vi.mocked(PromotionsAPI.create).mockResolvedValueOnce({
      success: true,
      promotion: createdBundle,
    });

    fireEvent.change(nameInput, { target: { value: 'باقة توفير' } });
    fireEvent.change(selects[0]!, { target: { value: 'bundle_qty' } });
    fireEvent.change(screen.getByPlaceholderText('اشتري'), { target: { value: '3' } });
    fireEvent.change(screen.getByPlaceholderText('مجاناً'), { target: { value: '2' } });
    fireEvent.change(selects[1]!, { target: { value: 'all' } });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /إضافة العرض/ }));
    });

    expect(PromotionsAPI.create).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'باقة توفير',
        type: 'bundle_qty',
        bundleQty: 3,
        freeQty: 2,
        scope: 'all',
      })
    );
    expect(screen.getByText('باقة توفير')).toBeInTheDocument();

    // Percent promo failure handling
    vi.mocked(PromotionsAPI.create).mockRejectedValueOnce(new Error('قاعدة البيانات مشغولة'));
    fireEvent.change(nameInput, { target: { value: 'عرض نسبة' } });
    fireEvent.change(selects[0]!, { target: { value: 'percent' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /إضافة العرض/ }));
    });
    expect(notify.error).toHaveBeenCalledWith('قاعدة البيانات مشغولة');
  });

  it('toggles promotion active state and deletes promotions with error handling', async () => {
    await renderPage();

    vi.mocked(PromotionsAPI.update).mockResolvedValueOnce({
      success: true,
      promotion: { ...samplePromos[0]!, isActive: false },
    });

    const deactivateButtons = screen.getAllByRole('button', { name: /إيقاف/ });
    await act(async () => {
      fireEvent.click(deactivateButtons[0]!);
    });
    expect(PromotionsAPI.update).toHaveBeenCalledWith('promo-1', { isActive: false });

    vi.mocked(PromotionsAPI.update).mockRejectedValueOnce(new Error('تعذر التحديث'));
    const activateButton = screen.getAllByRole('button', { name: /تفعيل/ })[0]!;
    await act(async () => {
      fireEvent.click(activateButton);
    });
    expect(notify.error).toHaveBeenCalledWith('تعذر التحديث');

    vi.mocked(PromotionsAPI.remove).mockResolvedValueOnce({ success: true });
    const deleteButtons = screen.getAllByLabelText('حذف العرض');
    await act(async () => {
      fireEvent.click(deleteButtons[0]!);
    });
    expect(PromotionsAPI.remove).toHaveBeenCalledWith('promo-1');
    expect(notify.success).toHaveBeenCalledWith('تم حذف العرض الترويجي');
    expect(screen.queryByText('خصم المشروبات 10%')).not.toBeInTheDocument();

    vi.mocked(PromotionsAPI.remove).mockRejectedValueOnce(new Error('فشل الحذف'));
    const remainingDelete = screen.getAllByLabelText('حذف العرض')[0]!;
    await act(async () => {
      fireEvent.click(remainingDelete);
    });
    expect(notify.error).toHaveBeenCalledWith('فشل الحذف');
  });
});
