import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { SmartMergeModal } from '../tools/SmartMergeModal';
import { InventoryAPI } from '../../../../api/client';
import { notify } from '../../../../shared/notify';
import type { Product } from '../../../../shared/types';

vi.mock('../../../../shared/notify', () => ({
  notify: {
    error: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}));

const sampleProducts: Product[] = [
  {
    id: 1,
    name: 'حليب 1 لتر (أساسي)',
    barcode: '6130001',
    category: 'ألبان',
    buyPrice: 90,
    sellPrice: 115,
    shopStock: 5,
    warehouseStock: 10,
    minStock: 5,
  },
  {
    id: 2,
    name: 'حليب 1 لتر (مكرر)',
    barcode: '6130002',
    category: 'ألبان',
    buyPrice: 95,
    sellPrice: 115,
    shopStock: 3,
    warehouseStock: 2,
    minStock: 5,
  },
];

describe('SmartMergeModal (INV-360-W4)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('merges selected primary product with duplicates and calls onMergeComplete', async () => {
    const mergeSpy = vi.spyOn(InventoryAPI, 'merge').mockResolvedValue({ success: true });
    const onClose = vi.fn();
    const onMergeComplete = vi.fn();

    render(
      <SmartMergeModal
        products={sampleProducts}
        onClose={onClose}
        onMergeComplete={onMergeComplete}
      />
    );

    expect(screen.getByText(/الدمج الذكي/)).toBeDefined();
    // Switch primary to second product
    fireEvent.click(screen.getByText('حليب 1 لتر (مكرر)'));
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الدمج' }));

    await waitFor(() => {
      expect(mergeSpy).toHaveBeenCalledWith({
        targetProductId: 2,
        sourceProductIds: [1],
        masterId: 2,
        duplicateIds: [1],
      });
      expect(onMergeComplete).toHaveBeenCalledTimes(1);
    });
    mergeSpy.mockRestore();
  });

  it('displays actual server Error message on merge failure and handles cancel button', async () => {
    const mergeSpy = vi
      .spyOn(InventoryAPI, 'merge')
      .mockRejectedValueOnce(new Error('لا يمكن دمج المنتجات المركّبة (Composite)'))
      .mockResolvedValueOnce({ success: false, error: 'المنتج مقفل محاسبياً' });
    const onClose = vi.fn();

    render(
      <SmartMergeModal products={sampleProducts} onClose={onClose} onMergeComplete={vi.fn()} />
    );

    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الدمج' }));
    await waitFor(() => {
      expect(notify.error).toHaveBeenCalledWith('لا يمكن دمج المنتجات المركّبة (Composite)');
    });

    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الدمج' }));
    await waitFor(() => {
      expect(notify.error).toHaveBeenCalledWith('فشل الدمج: المنتج مقفل محاسبياً');
    });

    fireEvent.click(screen.getByRole('button', { name: 'إلغاء' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    mergeSpy.mockRestore();
  });

  it('sends keep_max strategy options when user selects mirrored stock mode', async () => {
    const mergeSpy = vi.spyOn(InventoryAPI, 'merge').mockResolvedValue({ success: true });
    const onMergeComplete = vi.fn();

    render(
      <SmartMergeModal
        products={sampleProducts}
        onClose={vi.fn()}
        onMergeComplete={onMergeComplete}
      />
    );

    fireEvent.click(screen.getByText(/keep_max/));
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الدمج' }));

    await waitFor(() => {
      expect(mergeSpy).toHaveBeenCalledWith({
        targetProductId: 1,
        sourceProductIds: [2],
        masterId: 1,
        duplicateIds: [2],
        stockStrategy: 'keep_max',
        preferStandardBarcode: true,
        ignoreShortSerialBarcodes: true,
      });
      expect(onMergeComplete).toHaveBeenCalledTimes(1);
    });
    mergeSpy.mockRestore();
  });
});
