import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { QuickEditProductModal } from '../QuickEditProductModal';
import type { Product } from '../../../../../shared/types';
import { notify } from '../../../../../shared/notify';

vi.mock('../../../../../shared/notify', () => ({
  notify: {
    warning: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
    confirm: vi.fn().mockResolvedValue(true),
  },
}));

const mockProduct: Product = {
  id: 'prod-1',
  name: 'Test Product',
  barcode: '123456789',
  category: 'Test Category',
  shopStock: 10,
  warehouseStock: 5,
  minStock: 2,
  buyPrice: 10,
  sellPrice: 15,
  wholesalePrice: 12,
  semiWholesalePrice: 13,
  creditPrice: 16,
  metadata: { additionalBarcodes: ['111', '222'] },
};

describe('QuickEditProductModal Smoke Test', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  it('renders correctly and handles all inputs and branches', async () => {
    const onClose = vi.fn();
    const onSave = vi.fn();

    render(<QuickEditProductModal product={mockProduct} onClose={onClose} onSave={onSave} />);

    // Basic renders
    expect(screen.getByText('تعديل سريع')).toBeDefined();

    // Test Name Change
    const nameInput = screen.getByDisplayValue('Test Product');
    fireEvent.change(nameInput, { target: { value: 'Updated Name', name: 'name' } });
    expect((nameInput as HTMLInputElement).value).toBe('Updated Name');

    // Test Price Changes
    const sellPriceInput = screen.getByDisplayValue('15');
    fireEvent.change(sellPriceInput, { target: { value: '20', name: 'sellPrice' } });

    // Empty price sets to 0
    fireEvent.change(sellPriceInput, { target: { value: '', name: 'sellPrice' } });
    fireEvent.change(sellPriceInput, { target: { value: '25', name: 'sellPrice' } });

    // Test Auto Barcode Generation
    // The button has a title "توليد باركود تلقائي"
    const autoBarcodeBtn = screen.getByTitle('توليد باركود تلقائي');
    fireEvent.click(autoBarcodeBtn);

    // Test Adding Additional Barcode via Enter
    const addBarcodeBtn = screen.getByPlaceholderText('أدخل باركود إضافي');
    fireEvent.change(addBarcodeBtn, { target: { value: '333' } });
    fireEvent.keyDown(addBarcodeBtn, { key: 'Enter', code: 'Enter' });

    // Try adding empty barcode
    fireEvent.change(addBarcodeBtn, { target: { value: '   ' } });
    fireEvent.keyDown(addBarcodeBtn, { key: 'Enter', code: 'Enter' });

    // Try adding duplicate barcode
    fireEvent.change(addBarcodeBtn, { target: { value: '111' } });
    fireEvent.keyDown(addBarcodeBtn, { key: 'Enter', code: 'Enter' });

    // Delete a barcode
    const deleteBtns = screen
      .getAllByRole('button')
      .filter(btn => btn.className.includes('text-slate-400 hover:text-red-500'));
    if (deleteBtns.length > 0) {
      fireEvent.click(deleteBtns[0]!);
    }

    // Submit form
    const form = document.getElementById('quick-edit-form');
    if (form) {
      fireEvent.submit(form as HTMLFormElement);
    }

    expect(onSave).toHaveBeenCalled();
    const savedProduct = onSave.mock.calls[0]?.[0] as Product;
    expect(savedProduct.name).toBe('Updated Name');
    expect(savedProduct.sellPrice).toBe(25);
    const meta = savedProduct.metadata as Record<string, unknown> | undefined;
    expect(meta?.additionalBarcodes).toBeDefined();
  });

  it('generates barcode if empty on submit', () => {
    const onSave = vi.fn();
    const p: Product = { ...mockProduct, barcode: '', metadata: {} };
    render(<QuickEditProductModal product={p} onClose={vi.fn()} onSave={onSave} />);

    const form = document.getElementById('quick-edit-form');
    if (form) fireEvent.submit(form as HTMLFormElement);

    const savedProduct = onSave.mock.calls[0]?.[0] as Product;
    expect(savedProduct.barcode).toBeTruthy();
    expect(savedProduct.barcode).not.toBe('');
  });

  it('clears optional prices correctly', () => {
    const onSave = vi.fn();
    render(<QuickEditProductModal product={mockProduct} onClose={vi.fn()} onSave={onSave} />);

    const wholesalePriceInput = screen.getByDisplayValue('12');
    fireEvent.change(wholesalePriceInput, { target: { value: '', name: 'wholesalePrice' } });

    const semiWholesalePriceInput = screen.getByDisplayValue('13');
    fireEvent.change(semiWholesalePriceInput, {
      target: { value: '', name: 'semiWholesalePrice' },
    });

    const creditPriceInput = screen.getByDisplayValue('16');
    fireEvent.change(creditPriceInput, { target: { value: '', name: 'creditPrice' } });

    const form = document.getElementById('quick-edit-form');
    if (form) fireEvent.submit(form as HTMLFormElement);

    const savedProduct = onSave.mock.calls[0]?.[0] as Product;
    expect(savedProduct.wholesalePrice).toBe(0);
    expect(savedProduct.wholesalePriceCents).toBe(0);
    expect(savedProduct.semiWholesalePrice).toBe(0);
    expect(savedProduct.semiWholesalePriceCents).toBe(0);
    expect(savedProduct.creditPrice).toBe(0);
    expect(savedProduct.creditPriceCents).toBe(0);
  });

  it('closes when Escape key is pressed', () => {
    const onClose = vi.fn();
    render(<QuickEditProductModal product={mockProduct} onClose={onClose} onSave={vi.fn()} />);
    fireEvent.keyDown(window, { key: 'Escape', code: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Phase 1: disables submit and displays warning if current user is cashier', async () => {
    const { useStore } = await import('../../../../../store/useStore');
    act(() => {
      useStore.setState({
        currentUser: {
          id: 99,
          fullName: 'Cashier User',
          role: { id: 2, name: 'cashier', permissions: ['sales'] },
        },
      });
    });

    const onSave = vi.fn();
    const { unmount } = render(
      <QuickEditProductModal product={mockProduct} onClose={vi.fn()} onSave={onSave} />
    );

    expect(screen.getByText(/تعديل بيانات وأسعار المنتجات يتطلب صلاحية المدير/i)).toBeDefined();

    const saveBtn = screen.getByRole('button', { name: /حفظ التعديلات/i });
    expect(saveBtn.hasAttribute('disabled')).toBe(true);

    const form = document.getElementById('quick-edit-form');
    if (form) fireEvent.submit(form as HTMLFormElement);

    expect(onSave).not.toHaveBeenCalled();

    unmount();
    act(() => {
      useStore.setState({ currentUser: null });
    });
  });

  it('Phase 2: validates barcode uniqueness and prevents duplicate barcode on submit', async () => {
    const { useStore } = await import('../../../../../store/useStore');
    act(() => {
      useStore.setState({
        currentUser: null,
        products: [
          mockProduct,
          {
            id: 'other-prod',
            name: 'سلعة أخرى',
            barcode: 'OTHER_BARCODE_777',
            category: 'عام',
            shopStock: 10,
            warehouseStock: 0,
            minStock: 2,
            buyPrice: 10,
            sellPrice: 20,
          },
        ],
      });
    });

    const onSave = vi.fn();
    const { unmount } = render(
      <QuickEditProductModal product={mockProduct} onClose={vi.fn()} onSave={onSave} />
    );

    const barcodeInput = screen.getByDisplayValue('123456789');
    fireEvent.change(barcodeInput, { target: { value: 'OTHER_BARCODE_777', name: 'barcode' } });

    const form = document.getElementById('quick-edit-form');
    if (form) fireEvent.submit(form as HTMLFormElement);

    expect(onSave).not.toHaveBeenCalled();

    unmount();
    act(() => {
      useStore.setState({ products: [] });
    });
  });

  it('Phase 3: closes without confirmation when untouched', () => {
    const onClose = vi.fn();
    const { unmount } = render(
      <QuickEditProductModal product={mockProduct} onClose={onClose} onSave={vi.fn()} />
    );

    const cancelBtn = screen.getByRole('button', { name: 'إلغاء' });
    fireEvent.click(cancelBtn);

    expect(onClose).toHaveBeenCalled();
    expect(notify.confirm).not.toHaveBeenCalled();
    unmount();
  });

  it('Phase 3: warns before closing when dirty and confirms cancellation', async () => {
    const onClose = vi.fn();
    const { unmount } = render(
      <QuickEditProductModal product={mockProduct} onClose={onClose} onSave={vi.fn()} />
    );

    const nameInput = screen.getByDisplayValue('Test Product');
    fireEvent.change(nameInput, { target: { value: 'Modified Name', name: 'name' } });

    vi.mocked(notify.confirm).mockResolvedValueOnce(false);
    const cancelBtn = screen.getByRole('button', { name: 'إلغاء' });
    await act(async () => {
      fireEvent.click(cancelBtn);
    });

    expect(notify.confirm).toHaveBeenCalledWith(expect.stringContaining('توجد تعديلات غير محفوظة'));
    expect(onClose).not.toHaveBeenCalled();

    vi.mocked(notify.confirm).mockResolvedValueOnce(true);
    await act(async () => {
      fireEvent.click(cancelBtn);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount();
  });
});
