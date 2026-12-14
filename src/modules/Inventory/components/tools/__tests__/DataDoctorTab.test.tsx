import 'fake-indexeddb/auto';
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { DataDoctorTab } from '../DataDoctorTab';
import { InventoryAPI } from '../../../../../api/client';

vi.mock('../../../../../api/client', () => ({
  InventoryAPI: {
    diagnose: vi.fn(),
    fix: vi.fn(),
    merge: vi.fn(),
  },
  ProductsAPI: {
    getAll: vi.fn().mockResolvedValue([]),
    update: vi.fn(),
  },
  getApiBase: () => 'http://localhost:3001',
  getApiToken: () => 'test-token',
}));

// Mock unrelated child modals outside the diagnose response envelope workflow
vi.mock('../SmartMergeModal', () => ({
  SmartMergeModal: () => null,
}));

vi.mock('../../../Sales/POS/components/QuickEditProductModal', () => ({
  QuickEditProductModal: () => null,
}));

describe('INV-CLEAN-1: DataDoctorTab diagnose response envelope unwrapping', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders counts when diagnose() returns enveloped response {success: true, data: {...}}', async () => {
    vi.mocked(InventoryAPI.diagnose).mockResolvedValueOnce({
      success: true,
      data: {
        negativeStock: [
          { id: 1, name: 'منتج سالب 1', shopStock: -2, warehouseStock: 0 },
          { id: 2, name: 'منتج سالب 2', shopStock: 0, warehouseStock: -5 },
        ],
        barcode: [{ id: 3, name: 'منتج بدون باركود', barcode: '' }],
        loss: [],
        zeroPrice: [],
        zeroCost: [],
        uncategorized: [],
        missingImages: [],
        duplicateNames: [],
      },
    });

    render(<DataDoctorTab />);

    // Wait until diagnosis is fetched and loading spinner disappears
    await waitFor(() => {
      expect(screen.getByText('مؤشر صحة النظام')).toBeDefined();
    });

    // 2 negative stock items -> should display '2 أخطاء'
    expect(screen.getByText('2 أخطاء')).toBeDefined();

    // 1 barcode issue item -> should display '1 أخطاء'
    expect(screen.getByText('1 أخطاء')).toBeDefined();
  });

  it('does not crash and renders correctly when diagnose() returns legacy flat response without data envelope', async () => {
    vi.mocked(InventoryAPI.diagnose).mockResolvedValueOnce({
      negativeStock: [{ id: 10, name: 'منتج قديم سالب', shopStock: -1 }],
      barcode: [],
      loss: [{ id: 11, name: 'منتج خاسر', buyPrice: 500, sellPrice: 400 }],
      zeroPrice: [],
      zeroCost: [],
      uncategorized: [],
      missingImages: [],
      duplicateNames: [],
    });

    render(<DataDoctorTab />);

    await waitFor(() => {
      expect(screen.getByText('مؤشر صحة النظام')).toBeDefined();
    });

    // 1 negative stock and 1 loss -> each should display '1 أخطاء'
    const errorBadges = screen.getAllByText('1 أخطاء');
    expect(errorBadges.length).toBe(2);
  });

  it('triggers barcode auto-fix with type: barcode when clicked in drill-down view', async () => {
    const { fireEvent } = await import('@testing-library/react');
    vi.mocked(InventoryAPI.diagnose).mockResolvedValue({
      success: true,
      data: {
        negativeStock: [],
        barcode: [{ id: 99, name: 'منتج يحتاج باركود', barcode: '' }],
        loss: [],
        zeroPrice: [],
        zeroCost: [],
        uncategorized: [],
        missingImages: [],
        duplicateNames: [],
      },
    });
    vi.mocked(InventoryAPI.fix).mockResolvedValueOnce({ success: true });

    render(<DataDoctorTab />);

    await waitFor(() => {
      expect(screen.getByText('مشاكل الباركود')).toBeDefined();
    });

    // Click on the barcode card to drill down
    fireEvent.click(screen.getByText('مشاكل الباركود'));

    // Check button exists
    const fixButton = await screen.findByText('إصلاح وتوليد الباركودات آلياً');
    expect(fixButton).toBeDefined();

    // Click fix
    fireEvent.click(fixButton);

    await waitFor(() => {
      expect(InventoryAPI.fix).toHaveBeenCalledWith({ type: 'barcode' });
    });
  });

  it('virtualizes large drill-down lists instead of rendering all rows in DOM', async () => {
    const { fireEvent } = await import('@testing-library/react');
    const manyNegative = Array.from({ length: 160 }, (_, idx) => ({
      id: idx + 1000,
      name: `منتج سالب ${idx + 1}`,
      barcode: `61399${String(idx + 1).padStart(4, '0')}`,
      buyPrice: 100,
      sellPrice: 120,
      shopStock: -1,
      warehouseStock: 0,
    }));

    vi.mocked(InventoryAPI.diagnose).mockResolvedValueOnce({
      success: true,
      data: {
        negativeStock: manyNegative,
        barcode: [],
        loss: [],
        zeroPrice: [],
        zeroCost: [],
        uncategorized: [],
        missingImages: [],
        duplicateNames: [],
      },
    });

    const { container } = render(<DataDoctorTab />);
    await waitFor(() => {
      expect(screen.getByText('160 أخطاء')).toBeDefined();
    });

    fireEvent.click(screen.getByText('مخزون بالسالب'));

    await waitFor(() => {
      expect(screen.getByText('تم العثور على 160 منتج متضرر')).toBeDefined();
    });

    const renderedRows = container.querySelectorAll('tbody tr[data-index]');
    expect(renderedRows.length).toBeGreaterThan(0);
    expect(renderedRows.length).toBeLessThan(160);
  });

  it('[Wave N3] surfaces negativeStockPolicyActive warning, handles 409 confirmation, and covers deficit with purchase invoice', async () => {
    const { fireEvent } = await import('@testing-library/react');
    const { notify } = await import('../../../../../shared/notify');
    const { useStore } = await import('../../../../../store/useStore');
    const confirmSpy = vi.spyOn(notify, 'confirm').mockResolvedValueOnce(true);

    vi.mocked(InventoryAPI.diagnose).mockResolvedValue({
      success: true,
      negativeStockPolicyActive: true,
      data: {
        negativeStock: [
          {
            id: 501,
            name: 'عصير تفاح',
            barcode: '501001',
            buyPrice: 90,
            sellPrice: 120,
            shopStock: -4,
            warehouseStock: 0,
          },
        ],
        barcode: [],
        loss: [],
        zeroPrice: [],
        zeroCost: [],
        uncategorized: [],
        missingImages: [],
        duplicateNames: [],
      },
    });

    vi.mocked(InventoryAPI.fix)
      .mockRejectedValueOnce({
        status: 409,
        payload: {
          code: 'NEGATIVE_STOCK_POLICY_ACTIVE',
          error: 'سياسة البيع بالسالب مفعّلة',
        },
      })
      .mockResolvedValueOnce({ success: true });

    const onCloseModal = vi.fn();
    render(<DataDoctorTab onCloseModal={onCloseModal} />);

    await waitFor(() => {
      expect(screen.getByText('مخزون بالسالب')).toBeDefined();
    });
    fireEvent.click(screen.getByText('مخزون بالسالب'));

    await waitFor(() => {
      expect(screen.getByText(/سياسة البيع بالسالب مفعّلة في المتجر حالياً/)).toBeDefined();
    });

    // Clicking fix -> receives 409 -> confirms -> retries with confirmAccountingVariance: true
    fireEvent.click(screen.getByRole('button', { name: /الإصلاح السحري الجماعي/ }));
    await waitFor(() => {
      expect(confirmSpy).toHaveBeenCalledTimes(1);
      expect(InventoryAPI.fix).toHaveBeenNthCalledWith(2, {
        type: 'negativeStock',
        confirmAccountingVariance: true,
      });
    });

    // Clicking "تغطية بفاتورة شراء" populates pendingPurchaseDraft & closes modal
    fireEvent.click(screen.getByRole('button', { name: 'تغطية بفاتورة شراء' }));
    expect(useStore.getState().pendingPurchaseDraft?.items).toEqual([
      expect.objectContaining({
        productId: 501,
        productName: 'عصير تفاح',
        qty: 4,
        unitPrice: 90,
      }),
    ]);
    expect(onCloseModal).toHaveBeenCalledTimes(1);
    useStore.getState().clearPendingPurchaseDraft?.();
    confirmSpy.mockRestore();
  });
});
