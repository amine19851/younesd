import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getSmartCashPresets } from '../components/CheckoutModal';
import { QuickAddProductModal } from '../components/QuickAddProductModal';
import { posSounds } from '../../../../shared/utils/audioUtils';
import { notify } from '../../../../shared/notify';
import { ProductsAPI } from '../../../../api/client';
import { useStore } from '../../../../store/useStore';

vi.mock('../../../../shared/notify', () => ({
  notify: {
    info: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('../../../../shared/utils/audioUtils', () => ({
  posSounds: {
    playAdd: vi.fn(),
    playRemove: vi.fn(),
    playSuccess: vi.fn(),
    playError: vi.fn(),
    isMuted: false,
    toggleMute: vi.fn().mockReturnValue(true),
  },
}));

vi.mock('../../../../api/client', () => ({
  ProductsAPI: {
    create: vi.fn(),
  },
  getAssetUrl: vi.fn((url: string) => url),
}));

describe('POS Modernization Wave 5 Suite (Smart Cash Presets & Unknown Barcode Quick Add)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('getSmartCashPresets algorithm', () => {
    it('returns standard denominations when effectiveTotal <= 0', () => {
      expect(getSmartCashPresets(0)).toEqual([500, 1000, 2000, 5000]);
      expect(getSmartCashPresets(-150)).toEqual([500, 1000, 2000, 5000]);
    });

    it('generates accurate rounded presets for small amounts (e.g. 320 DZD)', () => {
      const presets = getSmartCashPresets(320);
      expect(presets).toEqual([400, 500, 1000, 2000]);
      presets.forEach(p => expect(p).toBeGreaterThan(320));
    });

    it('generates accurate rounded presets for 650 DZD', () => {
      const presets = getSmartCashPresets(650);
      expect(presets).toEqual([700, 1000, 1500, 2000]);
      presets.forEach(p => expect(p).toBeGreaterThan(650));
    });

    it('generates accurate rounded presets for exact 1500 DZD', () => {
      const presets = getSmartCashPresets(1500);
      expect(presets).toEqual([2000, 2500, 3000, 5000]);
      presets.forEach(p => expect(p).toBeGreaterThan(1500));
    });

    it('generates higher tier presets for large amounts (e.g. 7350 DZD)', () => {
      const presets = getSmartCashPresets(7350);
      expect(presets.length).toBeLessThanOrEqual(4);
      expect(presets).toEqual([7400, 7500, 8000, 9000]);
      presets.forEach(p => expect(p).toBeGreaterThan(7350));
    });
  });

  describe('QuickAddProductModal component', () => {
    it('renders with initial barcode and inputs', () => {
      render(
        <QuickAddProductModal
          isOpen={true}
          initialBarcode="6131234567890"
          onClose={vi.fn()}
          onSuccess={vi.fn()}
        />
      );

      expect(screen.getByText('إضافة سريعة لصنف مجهول')).toBeDefined();
      expect(screen.getByDisplayValue('6131234567890')).toBeDefined();
      expect(screen.getByLabelText('اسم المنتج')).toBeDefined();
    });

    it('closes on Escape key press', () => {
      const onClose = vi.fn();
      render(
        <QuickAddProductModal
          isOpen={true}
          initialBarcode="12345"
          onClose={onClose}
          onSuccess={vi.fn()}
        />
      );

      fireEvent.keyDown(window, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('validates required name field before submitting', async () => {
      render(
        <QuickAddProductModal
          isOpen={true}
          initialBarcode="12345"
          onClose={vi.fn()}
          onSuccess={vi.fn()}
        />
      );

      const submitButton = screen.getByRole('button', { name: /حفظ وإدراج بالسلة/i });
      fireEvent.click(submitButton);

      expect(await screen.findByText('يرجى إدخال اسم المنتج')).toBeDefined();
      expect(posSounds.playError).toHaveBeenCalled();
    });

    it('validates sell price must be positive number', async () => {
      render(
        <QuickAddProductModal
          isOpen={true}
          initialBarcode="12345"
          initialName="منتج تجريبي"
          onClose={vi.fn()}
          onSuccess={vi.fn()}
        />
      );

      const submitButton = screen.getByRole('button', { name: /حفظ وإدراج بالسلة/i });
      fireEvent.click(submitButton);

      expect(await screen.findByText('يرجى إدخال سعر بيع صحيح أكبر من 0')).toBeDefined();
      expect(posSounds.playError).toHaveBeenCalled();
    });

    it('validates buy price cannot exceed sell price', async () => {
      render(
        <QuickAddProductModal
          isOpen={true}
          initialBarcode="12345"
          initialName="منتج تجريبي"
          onClose={vi.fn()}
          onSuccess={vi.fn()}
        />
      );

      const sellPriceInput = screen.getByLabelText('سعر البيع');
      fireEvent.change(sellPriceInput, { target: { value: '200' } });

      const buyPriceInput = screen.getByLabelText('سعر الشراء');
      fireEvent.change(buyPriceInput, { target: { value: '300' } });

      const submitButton = screen.getByRole('button', { name: /حفظ وإدراج بالسلة/i });
      fireEvent.click(submitButton);

      expect(await screen.findByText('سعر الشراء لا يمكن أن يكون أكبر من سعر البيع')).toBeDefined();
      expect(posSounds.playError).toHaveBeenCalled();
    });

    it('successfully creates product with integer cents and adds to cart', async () => {
      const onSuccess = vi.fn();
      const onClose = vi.fn();
      const mockUpsert = vi.fn();
      useStore.setState({ upsertProduct: mockUpsert });

      vi.mocked(ProductsAPI.create).mockResolvedValueOnce({
        success: true,
        product: {
          id: 'prod_123',
          name: 'عصير برتقال 1ل',
          barcode: '613999999',
          sellPrice: 250,
          sellPriceCents: 25000,
          buyPrice: 180,
          buyPriceCents: 18000,
          category: 'مشروبات',
          shopStock: 50,
          warehouseStock: 0,
          minStock: 5,
          unitType: 'piece',
          metadata: {},
        },
      });

      render(
        <QuickAddProductModal
          isOpen={true}
          initialBarcode="613999999"
          initialName="عصير برتقال 1ل"
          onClose={onClose}
          onSuccess={onSuccess}
        />
      );

      const sellPriceInput = screen.getByLabelText('سعر البيع');
      fireEvent.change(sellPriceInput, { target: { value: '250' } });

      const submitButton = screen.getByRole('button', { name: /حفظ وإدراج بالسلة/i });
      fireEvent.click(submitButton);

      await waitFor(() => {
        expect(ProductsAPI.create).toHaveBeenCalled();
        expect(onSuccess).toHaveBeenCalledWith(
          expect.objectContaining({
            name: 'عصير برتقال 1ل',
            barcode: '613999999',
            sellPrice: 250,
            sellPriceCents: 25000,
          })
        );
        expect(posSounds.playSuccess).toHaveBeenCalled();
        expect(notify.success).toHaveBeenCalled();
        expect(onClose).toHaveBeenCalled();
      });
    });
  });
});
