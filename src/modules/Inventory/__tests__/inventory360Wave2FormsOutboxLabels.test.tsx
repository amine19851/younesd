import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import 'fake-indexeddb/auto';
import { ProductForm } from '../components/ProductForm';
import { QuickEditProductModal } from '../../Sales/POS/components/QuickEditProductModal';
import { QuickAddProductModal } from '../../Sales/POS/components/QuickAddProductModal';
import { ShelfLabel } from '../components/labels/ShelfLabel';
import { BarcodeLabelsModal } from '../components/labels/BarcodeLabelsModal';
import { InventoryToolsModal } from '../components/InventoryToolsModal';
import { generateBatchesCsv } from '../utils/exportProductsCsv';
import { isLowStock, getProductThreshold } from '../sessions/logic/lowStock';
import { useStore } from '../../../store/useStore';
import { db } from '../../../db/database';
import { enqueue, flushOutbox, __resetForTests } from '../../../db/outbox';
import { ProductsAPI, AppError } from '../../../api/client';
import type { Product } from '../../../shared/types';

vi.mock('../../../shared/notify', () => ({
  notify: {
    warning: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
    confirm: vi.fn().mockResolvedValue(true),
  },
}));

vi.mock('../../../shared/utils/audioUtils', () => ({
  posSounds: {
    playError: vi.fn(),
    playSuccess: vi.fn(),
    playAdd: vi.fn(),
  },
}));

describe('INV-360-W2: Forms, Outbox, Labels & Low-Stock Guards', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    __resetForTests();
    await db.outbox.clear();
    await db.products.clear();
    useStore.setState({
      products: [],
      currentUser: {
        id: 1,
        username: 'admin',
        fullName: 'مدير',
        role: { id: 1, name: 'admin', permissions: ['*'] },
      } as unknown as ReturnType<typeof useStore.getState>['currentUser'],
      settings: { storeName: 'متجر يونس' } as unknown as ReturnType<
        typeof useStore.getState
      >['settings'],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. ProductForm edit mode omits shopStock/warehouseStock/expiryBatches when unchanged and sends explicit 0/null on cleared optional fields', async () => {
    const existing: Product = {
      id: 42,
      name: 'قهوة محمصة',
      barcode: '6130001112223',
      category: 'قهوة وشاي',
      buyPrice: 200,
      sellPrice: 260,
      wholesalePrice: 240,
      semiWholesalePrice: 250,
      creditPrice: 270,
      shopStock: 18,
      warehouseStock: 30,
      minStock: 0,
      expiryBatches: [{ batchNo: 'B-01', qty: 10, expiryDate: '2027-05-01', location: 'shop' }],
      metadata: { taxRatePct: 19 },
    };
    useStore.setState({ products: [existing], upsertProduct: vi.fn() });

    const updateSpy = vi
      .spyOn(ProductsAPI, 'update')
      .mockResolvedValueOnce({ success: true, product: existing });

    render(<ProductForm isOpen={true} productId={42} onClose={vi.fn()} />);

    expect(screen.getByRole('dialog')).toBeDefined();
    // Respects minStock === 0 on load
    const minStockInput = screen.getByDisplayValue('0') as HTMLInputElement;
    expect(minStockInput.value).toBe('0');

    // Clear wholesale price and taxRatePct
    const wholesaleInput = screen.getByDisplayValue('240') as HTMLInputElement;
    fireEvent.change(wholesaleInput, { target: { value: '' } });
    const taxInput = screen.getByDisplayValue('19') as HTMLInputElement;
    fireEvent.change(taxInput, { target: { value: '' } });

    const form = document.getElementById('product-form')!;
    await act(async () => {
      fireEvent.submit(form);
    });

    await waitFor(() => expect(updateSpy).toHaveBeenCalledTimes(1));
    const sentPayload = updateSpy.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(sentPayload).not.toHaveProperty('shopStock');
    expect(sentPayload).not.toHaveProperty('warehouseStock');
    expect(sentPayload).not.toHaveProperty('expiryBatches');
    expect(sentPayload.wholesalePrice).toBe(0);
    expect(sentPayload.wholesalePriceCents).toBe(0);
    expect(sentPayload.minStock).toBe(0);
    expect((sentPayload.metadata as Record<string, unknown>)?.taxRatePct).toBeNull();
  });

  it('2. QuickEditProductModal syncs all 5 *Cents fields and allows clearing imageUrl and optional prices', () => {
    const product: Product = {
      id: 77,
      name: 'زيت نباتي',
      barcode: '6134445556667',
      category: 'مواد أساسية',
      buyPrice: 120,
      sellPrice: 150,
      wholesalePrice: 140,
      semiWholesalePrice: 145,
      creditPrice: 160,
      shopStock: 10,
      warehouseStock: 0,
      minStock: 5,
      imageUrl: 'https://example.com/oil.jpg',
    };
    const onSave = vi.fn();
    render(<QuickEditProductModal product={product} onClose={vi.fn()} onSave={onSave} />);

    fireEvent.click(screen.getByTestId('quick-edit-clear-image-btn'));
    fireEvent.change(screen.getByDisplayValue('140'), { target: { value: '' } });
    fireEvent.submit(document.getElementById('quick-edit-form')!);

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        imageUrl: '',
        wholesalePrice: 0,
        wholesalePriceCents: 0,
        sellPriceCents: 15000,
        buyPriceCents: 12000,
        semiWholesalePriceCents: 14500,
        creditPriceCents: 16000,
      })
    );
  });

  it('3. outbox quarantines 409 DUPLICATE_BARCODE to deadletter and executes product_create_optimistic rollback', async () => {
    const tmpProd: Product = {
      id: 'tmp_dup_1',
      name: 'صنف مكرر',
      barcode: '6139990001112',
      category: 'عام',
      buyPrice: 50,
      sellPrice: 80,
      shopStock: 0,
      warehouseStock: 0,
      minStock: 5,
    };
    await db.products.put(tmpProd);
    const removeSpy = vi.fn().mockImplementation(async (id: string | number) => {
      await db.products.delete(id as never);
      useStore.setState(s => ({
        products: s.products.filter(p => String(p.id) !== String(id)),
      }));
    });
    useStore.setState({ products: [tmpProd], removeProduct: removeSpy });

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({ code: 'DUPLICATE_BARCODE', error: 'الباركود مستخدم بالفعل' }),
    } as unknown as Response);

    await enqueue({
      endpoint: '/api/products',
      method: 'POST',
      payload: tmpProd,
      idempotencyKey: 'idem-dup-barcode-1',
      rollback: { type: 'product_create_optimistic', clientProductId: 'tmp_dup_1' },
    });
    await flushOutbox();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const outboxRows = await db.outbox.toArray();
    expect(outboxRows).toHaveLength(1);
    expect(outboxRows[0]?.status).toBe('deadletter');
    expect(removeSpy).toHaveBeenCalledWith('tmp_dup_1');
    expect(await db.products.get('tmp_dup_1' as never)).toBeUndefined();
  });

  it('4. QuickAddProductModal blocks 409 server error without creating fake local product and preserves centimes', async () => {
    const createSpy = vi
      .spyOn(ProductsAPI, 'create')
      .mockRejectedValueOnce(new AppError('الباركود مكرر', 409, { code: 'DUPLICATE_BARCODE' }));
    const onSuccess = vi.fn();

    render(
      <QuickAddProductModal
        isOpen={true}
        initialBarcode="6131010101010"
        initialName="عصير تفاح"
        onClose={vi.fn()}
        onSuccess={onSuccess}
      />
    );

    fireEvent.change(screen.getByLabelText('سعر البيع'), { target: { value: '125.5' } });
    fireEvent.submit(screen.getByLabelText('سعر البيع').closest('form')!);

    await waitFor(() => expect(createSpy).toHaveBeenCalledTimes(1));
    expect(createSpy.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({ sellPrice: 125.5, sellPriceCents: 12550 })
    );
    expect(onSuccess).not.toHaveBeenCalled();
    expect(await db.outbox.count()).toBe(0);
  });

  it('5. ShelfLabel preserves decimal prices, avoids fake product.id barcode, and A4 print grid uses gap: 0mm & 37.125mm', () => {
    const noBarcodeProduct: Product = {
      id: 999,
      name: 'خبز تقليدي',
      barcode: '',
      category: 'مخبوزات',
      buyPrice: 15,
      sellPrice: 22.5,
      shopStock: 5,
      warehouseStock: 0,
      minStock: 2,
    };

    const { container } = render(
      <ShelfLabel product={noBarcodeProduct} template="thermal_50x30" />
    );
    expect(screen.getByText('بدون باركود')).toBeDefined();
    expect(container.querySelector('svg')).toBeNull();
    expect(container.textContent).toContain('22,50');

    useStore.setState({ products: [noBarcodeProduct] });
    const { container: modalContainer } = render(
      <BarcodeLabelsModal
        isOpen={true}
        onClose={vi.fn()}
        initialSelectedProducts={[noBarcodeProduct]}
      />
    );
    expect(modalContainer.querySelector('[role="dialog"][aria-modal="true"]')).not.toBeNull();
    const templateSelect = modalContainer.querySelector('select')!;
    fireEvent.change(templateSelect, { target: { value: 'a4_24' } });
    const a4Page = modalContainer.querySelector('.a4-print-page') as HTMLElement | null;
    expect(a4Page?.style.gap).toBe('0mm');
    expect(a4Page?.style.gridAutoRows).toBe('37.125mm');

    const { container: toolsContainer } = render(
      <InventoryToolsModal initialTab="categorize" onClose={vi.fn()} />
    );
    expect(toolsContainer.querySelector('[role="dialog"][aria-modal="true"]')).not.toBeNull();
  });

  it('6. lowStock respects minStock=0 disabled + excludes composite & generateBatchesCsv includes location and daysLeft===0', () => {
    expect(
      getProductThreshold({ id: 1, name: 'موسمي', minStock: 0, shopStock: 0, warehouseStock: 0 })
    ).toBe(0);
    expect(isLowStock({ id: 1, name: 'موسمي', minStock: 0, shopStock: 0, warehouseStock: 0 })).toBe(
      false
    );
    expect(
      isLowStock({
        id: 2,
        name: 'وجبة',
        minStock: 5,
        shopStock: 0,
        warehouseStock: 0,
        metadata: { isComposite: true },
      })
    ).toBe(false);

    const csv = generateBatchesCsv([
      {
        productName: 'ياغورت',
        category: 'ألبان',
        batchNo: 'B-TODAY',
        location: 'warehouse',
        qty: 12,
        expiryDate: '2026-12-29',
        daysLeft: 0,
        status: 'critical',
      },
    ]);
    expect(csv).toContain('الموقع');
    expect(csv).toContain('المستودع');
    expect(csv).toContain('تنتهي اليوم');
  });
});
