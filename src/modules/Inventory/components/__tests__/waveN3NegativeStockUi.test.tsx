import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { StockAdjustmentModal } from '../StockAdjustmentModal';
import { apiFetch } from '../../../../api/client';
import { useStore } from '../../../../store/useStore';
import { parseProduct } from '../../../../shared/utils/parseProduct';
import type { Product } from '../../../../shared/types';
import {
  buildNegativeStockDraftItems,
  getNegativeStockDeficitQty,
  hasNegativeStock,
  openPurchaseInvoiceForNegativeStock,
} from '../../utils/negativeStockPurchaseDraft';

vi.mock('../../../../api/client', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../../api/client')>();
  return {
    ...actual,
    apiFetch: vi.fn(),
  };
});

describe('Wave N3 UI — StockAdjustmentModal, Purchase Draft, parseProduct & Settings Merge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useStore.getState().clearPendingPurchaseDraft?.();
  });

  it('parseProduct normalizes allowNegativeStock booleans and numeric 0/1 flags consistently', () => {
    expect(parseProduct({ id: 1, name: 'A', allowNegativeStock: 1 }).allowNegativeStock).toBe(true);
    expect(parseProduct({ id: 2, name: 'B', allowNegativeStock: 'true' }).allowNegativeStock).toBe(
      true
    );
    expect(parseProduct({ id: 3, name: 'C', allowNegativeStock: 0 }).allowNegativeStock).toBe(
      false
    );
    expect(parseProduct({ id: 4, name: 'D', allowNegativeStock: 'false' }).allowNegativeStock).toBe(
      false
    );
    expect(parseProduct({ id: 5, name: 'E' }).allowNegativeStock).toBe(false);
  });

  it('settingsSlice merges partial negativeStockMode and legacy allowNegativeStock updates cleanly', () => {
    const store = useStore.getState();
    store.updateSettings({ negativeStockMode: 'per_product', negativeStockMaxCap: 8 });
    expect(useStore.getState().settings.negativeStockMode).toBe('per_product');
    expect(useStore.getState().settings.allowNegativeStock).toBe(true);
    expect(useStore.getState().settings.negativeStockMaxCap).toBe(8);

    // Partial update of cap keeps existing mode untouched
    store.updateSettings({ negativeStockMaxCap: 12 });
    expect(useStore.getState().settings.negativeStockMode).toBe('per_product');
    expect(useStore.getState().settings.negativeStockMaxCap).toBe(12);

    // Reset back to safe off
    store.updateSettings({ negativeStockMode: 'off', negativeStockMaxCap: 0 });
    expect(useStore.getState().settings.allowNegativeStock).toBe(false);
  });

  it('negativeStockPurchaseDraft computes deficits, deduplicates items, and sets store draft', () => {
    const prod: Product = {
      id: 101,
      name: 'زيت زيتون',
      barcode: '101101',
      category: 'مواد غذائية',
      buyPrice: 250,
      sellPrice: 320,
      shopStock: -3.2,
      warehouseStock: -1,
      minStock: 2,
    };
    expect(hasNegativeStock(prod)).toBe(true);
    expect(getNegativeStockDeficitQty(prod)).toBe(5); // ceil(4.2) = 5

    useStore.getState().setProducts([prod]);
    const drafts = buildNegativeStockDraftItems([prod, prod], [prod]);
    expect(drafts).toEqual([
      {
        productId: 101,
        barcode: '101101',
        productName: 'زيت زيتون',
        qty: 5,
        unitPrice: 250,
      },
    ]);

    const afterMock = vi.fn();
    const ok = openPurchaseInvoiceForNegativeStock([prod], 'unit-test', afterMock);
    expect(ok).toBe(true);
    expect(afterMock).toHaveBeenCalledTimes(1);
    expect(useStore.getState().pendingPurchaseDraft?.items).toHaveLength(1);
    useStore.getState().clearPendingPurchaseDraft?.();
  });

  it('StockAdjustmentModal warns on negative book stock and triggers purchase invoice draft', async () => {
    const negProduct: Product = {
      id: 88,
      name: 'قهوة مطحونة',
      barcode: '888088',
      category: 'مشروبات',
      buyPrice: 150,
      sellPrice: 210,
      shopStock: -4,
      warehouseStock: 0,
      minStock: 2,
    };
    const onClose = vi.fn();
    const onSuccess = vi.fn();

    render(
      <StockAdjustmentModal
        isOpen={true}
        onClose={onClose}
        onSuccess={onSuccess}
        product={negProduct}
      />
    );

    expect(screen.getByText(/هذا الصنف يحتوي على رصيد دفتري سالب/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /تغطية بفاتورة شراء بدلاً من التسوية/ }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(useStore.getState().pendingPurchaseDraft?.items[0]?.qty).toBe(4);
    useStore.getState().clearPendingPurchaseDraft?.();
  });

  it('StockAdjustmentModal allows adjusting shop stock to 0 from negative and prevents reducing changed stock below 0', async () => {
    const negProduct: Product = {
      id: 89,
      name: 'سكر ناعم',
      barcode: '899089',
      category: 'مواد أساسية',
      buyPrice: 80,
      sellPrice: 100,
      shopStock: -2,
      warehouseStock: 5,
      minStock: 2,
    };
    vi.mocked(apiFetch).mockResolvedValueOnce({
      success: true,
      product: { ...negProduct, shopStock: 3, status: 'good' },
    });

    const onClose = vi.fn();
    const onSuccess = vi.fn();
    render(
      <StockAdjustmentModal
        isOpen={true}
        onClose={onClose}
        onSuccess={onSuccess}
        product={negProduct}
      />
    );

    const shopInput = document.querySelector('input[type="number"]') as HTMLInputElement;
    // Try setting shop stock to -1 (different from current -2, negative) -> shows error
    fireEvent.change(shopInput, { target: { value: '-1' } });
    fireEvent.submit(document.getElementById('adjust-form') as HTMLFormElement);
    expect(
      screen.getByText(/لا يمكن تعديل رصيد موقع ليصبح سالباً عبر التسوية/)
    ).toBeInTheDocument();

    // Adjust to +3 -> succeeds via /api/inventory/adjust
    fireEvent.change(shopInput, { target: { value: '3' } });
    fireEvent.submit(document.getElementById('adjust-form') as HTMLFormElement);

    await waitFor(() => {
      expect(apiFetch).toHaveBeenCalledWith(
        '/api/inventory/adjust',
        expect.objectContaining({ method: 'POST' })
      );
      expect(onSuccess).toHaveBeenCalledTimes(1);
    });
  });
});
