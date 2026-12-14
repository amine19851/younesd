import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { ProductForm } from '../ProductForm';
import type { Product } from '../../../../shared/types';
import { notify } from '../../../../shared/notify';

vi.mock('../../../../shared/notify', () => ({
  notify: {
    warning: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
    confirm: vi.fn().mockResolvedValue(true),
  },
}));

const mockProducts: Product[] = [];
const mockUpsert = vi.fn();

// Mock the store hook
vi.mock('../../../../store/useStore', () => ({
  useStore: vi.fn(selector => {
    const state = {
      products: mockProducts,
      upsertProduct: mockUpsert,
    };
    return selector(state);
  }),
}));

vi.mock('../../../../api/client', () => ({
  ProductsAPI: {
    create: vi.fn().mockResolvedValue({ product: { id: 'new-123' } }),
    update: vi.fn().mockResolvedValue({ product: { id: 'prod-1' } }),
  },
  AiAPI: {
    scanProductLabel: vi.fn().mockResolvedValue({
      success: true,
      data: {
        productName: 'حليب كانديا 1 لتر',
        barcode: '6131234567890',
        expiryDate: '2026-12-31',
        batchNumber: 'LOT-9988',
        suggestedCategory: 'ألبان',
      },
    }),
    extractDate: vi.fn().mockResolvedValue({
      success: true,
      data: {
        expiryDate: '2027-06-15',
        batchNumber: 'LOT-EXP-77',
      },
    }),
  },
}));

vi.mock('../../../../shared/components/ocr/UnifiedCameraCapture', () => ({
  UnifiedCameraCapture: ({
    onCapture,
    onCancel,
    acceptPdf,
  }: {
    onCapture: (img: string) => void;
    onCancel?: () => void;
    acceptPdf?: boolean;
  }) => (
    <div data-testid="unified-camera-capture" data-accept-pdf={String(Boolean(acceptPdf))}>
      <button onClick={() => onCapture('data:image/jpeg;base64,mockProductLabelBase64')}>
        التقاط ومسح الوصل
      </button>
      <button onClick={() => onCapture('data:application/pdf;base64,JVBERi0x')}>
        التقاط PDF تجريبي
      </button>
      {onCancel && <button onClick={onCancel}>إلغاء</button>}
    </div>
  ),
}));

describe('ProductForm Smoke Test', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders nothing when isOpen is false', () => {
    const { container } = render(<ProductForm isOpen={false} onClose={() => {}} />);
    expect(container.firstChild).toBeNull();
  });

  it('renders correctly when isOpen is true', () => {
    render(<ProductForm isOpen={true} onClose={() => {}} />);
    expect(screen.getByText(/المعلومات الأساسية/i)).toBeDefined();
    expect(screen.getByText(/التسعير/i)).toBeDefined();
    expect(screen.getAllByText(/المخزون/i).length).toBeGreaterThan(0);
  });

  it('handles input changes', async () => {
    const onClose = vi.fn();
    render(<ProductForm isOpen={true} onClose={onClose} />);

    // Name
    const nameInput = screen.getByPlaceholderText(/عصير برتقال/i);
    fireEvent.change(nameInput, { target: { value: 'Test Product' } });
    expect((nameInput as HTMLInputElement).value).toBe('Test Product');

    // Buy Price
    const buyPriceLabel = screen.getByText(/سعر الشراء \(التكلفة\)/i);
    const buyPriceInput = buyPriceLabel.nextElementSibling?.querySelector('input');
    if (buyPriceInput) {
      fireEvent.change(buyPriceInput, { target: { value: '10' } });
    }

    // Units per pack
    const unitsLabel = screen.getByText(/الوحدات في الكرتون/i);
    const unitsInput = unitsLabel.nextElementSibling;
    if (unitsInput) {
      fireEvent.change(unitsInput, { target: { value: '24' } });
    }

    // Carton Buy Price
    const cartonLabel = screen.getByText(/سعر الكرتونة/i);
    const cartonInput = cartonLabel.nextElementSibling?.querySelector('input');
    if (cartonInput) {
      fireEvent.change(cartonInput, { target: { value: '240' } });
    }

    // Sell Price
    const sellLabel = screen.getByText(/سعر البيع \(تجزئة\)/i);
    const sellInput = sellLabel.nextElementSibling?.querySelector('input');
    if (sellInput) {
      fireEvent.change(sellInput, { target: { value: '15' } });
      fireEvent.blur(sellInput);
    }

    // Stock
    const shopStockLabel = screen.getByText(/مخزون المحل/i);
    const shopStockInput = shopStockLabel.nextElementSibling?.querySelector('input');
    if (shopStockInput) {
      fireEvent.change(shopStockInput, { target: { value: '100' } });
    }

    // AI Fill
    const aiButton = document.querySelector('button[title="إكمال تلقائي ذكي للتصنيف"]');
    if (aiButton) {
      fireEvent.click(aiButton);
    }

    // Close button
    const closeButton =
      document.querySelector('button.lucide-x') || document.querySelector('button[type="button"]');
    if (closeButton) {
      await act(async () => {
        fireEvent.click(closeButton);
      });
      expect(onClose).toHaveBeenCalled();
    }
  });

  it('updates category via auto fill button without generating fake external images', () => {
    render(<ProductForm isOpen={true} onClose={() => {}} />);

    const nameInput = screen.getByPlaceholderText(/عصير برتقال/i);
    fireEvent.change(nameInput, { target: { value: 'حليب كانديا 1 لتر' } });

    const aiButton = screen.getByTitle('إكمال تلقائي ذكي للتصنيف');
    fireEvent.click(aiButton);

    const imageInput = screen.getByPlaceholderText(/رابط الصورة/i) as HTMLInputElement;
    expect(imageInput.value).toBe('');
  });

  it('allows entering image URL and clearing it', () => {
    render(<ProductForm isOpen={true} onClose={() => {}} />);

    const imageInput = screen.getByPlaceholderText(/رابط الصورة/i) as HTMLInputElement;
    fireEvent.change(imageInput, { target: { value: 'https://example.com/item.png' } });
    expect(imageInput.value).toBe('https://example.com/item.png');

    const clearButton = screen.getByTitle('حذف الصورة');
    fireEvent.click(clearButton);
    expect(imageInput.value).toBe('');
  });

  it('auto-focuses name input, maps لحم to valid category, and preserves creditPrice on edit', async () => {
    const { ProductsAPI } = await import('../../../../api/client');
    mockProducts.length = 0;
    mockProducts.push({
      id: 'prod-edit-1',
      barcode: '111222',
      name: 'سلعة محفوظة',
      category: 'مواد أساسية',
      shopStock: 10,
      warehouseStock: 5,
      minStock: 2,
      buyPrice: 80,
      sellPrice: 100,
      creditPrice: 115,
      creditPriceCents: 11500,
      wholesalePrice: 90,
      wholesalePriceCents: 9000,
    });

    const { rerender } = render(<ProductForm isOpen={true} onClose={() => {}} />);

    // Name input has focus instead of barcode
    const nameInput = screen.getByPlaceholderText(/عصير برتقال/i) as HTMLInputElement;
    expect(document.activeElement).toBe(nameInput);

    // Switch category away from مواد أساسية first, then AI fill with 'لحم بقري طازج'
    fireEvent.click(screen.getByRole('button', { name: /ألبان/i }));
    fireEvent.change(nameInput, { target: { value: 'لحم بقري طازج' } });
    fireEvent.click(screen.getByTitle('إكمال تلقائي ذكي للتصنيف'));
    expect(screen.getByRole('button', { name: /مواد أساسية/i }).className).toContain(
      'bg-indigo-50'
    );

    // Switch to edit mode & submit -> must preserve creditPrice/creditPriceCents and set wholesalePriceCents
    rerender(<ProductForm isOpen={true} productId="prod-edit-1" onClose={() => {}} />);
    await screen.findByDisplayValue('سلعة محفوظة');
    const form = document.querySelector('form')!;
    await act(async () => {
      fireEvent.submit(form);
    });

    await vi.waitFor(() => {
      expect(ProductsAPI.update).toHaveBeenCalledWith(
        'prod-edit-1',
        expect.objectContaining({
          creditPrice: 115,
          creditPriceCents: 11500,
          wholesalePriceCents: 9000,
        })
      );
    });
    mockProducts.length = 0;
  });

  it('Phase 1: allows editing expiry batch and triggers stock operations callback on edit', async () => {
    const { ProductsAPI } = await import('../../../../api/client');
    const onOpenStockOperations = vi.fn();
    mockProducts.length = 0;
    mockProducts.push({
      id: 'prod-batch-1',
      barcode: '999888',
      name: 'منتج بالدفعة',
      category: 'مواد أساسية',
      shopStock: 15,
      warehouseStock: 5,
      minStock: 3,
      buyPrice: 50,
      sellPrice: 70,
      expiryBatches: [{ batchNo: 'B-OLD', qty: 20, expiryDate: '2026-12-31' }],
    });

    render(
      <ProductForm
        isOpen={true}
        productId="prod-batch-1"
        onClose={() => {}}
        onOpenStockOperations={onOpenStockOperations}
      />
    );

    // Verify stock adjustment button exists and calls onOpenStockOperations
    const adjustButton = screen.getByRole('button', { name: /تسوية الرصيد/i });
    expect(adjustButton).toBeDefined();
    fireEvent.click(adjustButton);
    expect(onOpenStockOperations).toHaveBeenCalledWith('prod-batch-1');

    // Verify expiry date section is visible and editable
    const expiryInput = document.querySelector('input[type="date"]') as HTMLInputElement;
    expect(expiryInput).toBeDefined();
    expect(expiryInput.value).toBe('2026-12-31');

    fireEvent.change(expiryInput, { target: { value: '2027-06-30' } });

    // Submit form and verify updated expiryBatches is sent to ProductsAPI.update
    const form = document.querySelector('form')!;
    await act(async () => {
      fireEvent.submit(form);
    });

    await vi.waitFor(() => {
      expect(ProductsAPI.update).toHaveBeenCalledWith(
        'prod-batch-1',
        expect.objectContaining({
          expiryBatches: [
            expect.objectContaining({
              expiryDate: '2027-06-30',
              batchNo: 'B-OLD',
            }),
          ],
        })
      );
    });
    mockProducts.length = 0;
  });

  it('Phase 2: excludes self from composite products options and prevents circular component reference', () => {
    mockProducts.length = 0;
    mockProducts.push(
      {
        id: 'comp-prod-1',
        barcode: 'comp-bc-1',
        name: 'وجبة عائلية',
        category: 'وجبات',
        shopStock: 10,
        warehouseStock: 0,
        minStock: 2,
        buyPrice: 100,
        sellPrice: 150,
      },
      {
        id: 'comp-prod-2',
        barcode: 'comp-bc-2',
        name: 'عصير برتقال',
        category: 'مشروبات',
        shopStock: 50,
        warehouseStock: 0,
        minStock: 5,
        buyPrice: 20,
        sellPrice: 30,
      }
    );

    render(<ProductForm isOpen={true} productId="comp-prod-1" onClose={() => {}} />);

    // Enable composite toggle
    const compositeCheckbox = document.querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(compositeCheckbox).toBeDefined();
    fireEvent.click(compositeCheckbox);

    // Check options in comp-select: comp-prod-1 must NOT be in options, comp-prod-2 must be
    const select = document.getElementById('comp-select') as HTMLSelectElement;
    expect(select).toBeDefined();
    const optionValues = Array.from(select.options).map(o => o.value);
    expect(optionValues).not.toContain('comp-prod-1');
    expect(optionValues).toContain('comp-prod-2');

    mockProducts.length = 0;
  });

  it('Phase 2: validates barcode uniqueness and warns on duplicate barcode', async () => {
    const { ProductsAPI } = await import('../../../../api/client');
    mockProducts.length = 0;
    mockProducts.push({
      id: 'existing-prod',
      name: 'منتج موجود مسبقاً',
      barcode: 'DUPLICATE_BC_123',
      category: 'مواد أساسية',
      shopStock: 10,
      warehouseStock: 0,
      minStock: 2,
      buyPrice: 10,
      sellPrice: 20,
    });

    render(<ProductForm isOpen={true} productId={null} onClose={() => {}} />);

    const barcodeInput = screen.getAllByPlaceholderText(/مسح الباركود.../i)[0]!;
    fireEvent.change(barcodeInput, { target: { value: 'DUPLICATE_BC_123' } });

    const nameInput = screen.getByPlaceholderText(/عصير برتقال/i);
    fireEvent.change(nameInput, { target: { value: 'منتج جديد مكرر' } });

    const form = document.querySelector('form')!;
    await act(async () => {
      fireEvent.submit(form);
    });

    // ProductsAPI.create must NOT have been called due to duplicate barcode
    expect(ProductsAPI.create).not.toHaveBeenCalled();
    mockProducts.length = 0;
  });

  it('Phase 2: allows auto calculating wholesale prices with dedicated button', () => {
    render(<ProductForm isOpen={true} onClose={() => {}} />);

    const sellLabel = screen.getByText(/سعر البيع \(تجزئة\)/i);
    const sellInput = sellLabel.nextElementSibling?.querySelector('input');
    if (sellInput) {
      fireEvent.change(sellInput, { target: { value: '200' } });
    }

    const calcBtn = screen.getByRole('button', { name: /احتساب أسعار الجملة تلقائياً/i });
    expect(calcBtn).toBeDefined();
    fireEvent.click(calcBtn);

    const wholesaleLabel = screen.getByText(/^جملة$/i);
    const wholesaleInput = wholesaleLabel.nextElementSibling?.querySelector(
      'input'
    ) as HTMLInputElement;
    expect(wholesaleInput.value).toBe('190'); // 200 * 0.95 = 190

    const semiLabel = screen.getByText(/^نصف جملة$/i);
    const semiInput = semiLabel.nextElementSibling?.querySelector('input') as HTMLInputElement;
    expect(semiInput.value).toBe('195'); // 200 * 0.97 = 194 -> rounded to 5 = 195
  });

  it('Phase 3: closes immediately on Escape when form has no changes', () => {
    const onClose = vi.fn();
    render(<ProductForm isOpen={true} onClose={onClose} />);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
    expect(notify.confirm).not.toHaveBeenCalled();
  });

  it('Phase 3: warns on Escape or backdrop click when form is dirty and respects confirmation', async () => {
    const onClose = vi.fn();
    render(<ProductForm isOpen={true} onClose={onClose} />);

    // Make dirty by typing in name input
    const nameInput = screen.getByPlaceholderText(/عصير برتقال/i);
    fireEvent.change(nameInput, { target: { value: 'منتج معدل' } });

    // When confirm resolves false (user cancels exit)
    vi.mocked(notify.confirm).mockResolvedValueOnce(false);
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(notify.confirm).toHaveBeenCalledWith(expect.stringContaining('توجد تعديلات غير محفوظة'));
    expect(onClose).not.toHaveBeenCalled();

    // When confirm resolves true (user agrees to discard)
    vi.mocked(notify.confirm).mockResolvedValueOnce(true);
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Phase 3: includes dark mode classes on container, inputs and sections', () => {
    const { container } = render(<ProductForm isOpen={true} onClose={() => {}} />);

    // Check dark class presence on modal container
    const modalContainer = container.querySelector('.dark\\:bg-slate-900');
    expect(modalContainer).not.toBeNull();

    // Check dark class on inputs
    const inputs = container.querySelectorAll('input.dark\\:bg-slate-800');
    expect(inputs.length).toBeGreaterThan(0);
  });

  it('Phase 4: compresses uploaded product image and allows clearing image', async () => {
    render(<ProductForm isOpen={true} onClose={() => {}} />);

    const fileInput = screen.getByTestId('product-image-upload') as HTMLInputElement;
    expect(fileInput).not.toBeNull();

    const file = new File(['fake-image-bits-for-upload'], 'product.png', {
      type: 'image/png',
    });

    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [file] } });
    });

    // Check that preview is shown after compression completes
    await waitFor(
      () => {
        expect(screen.getByAltText(/معاينة صورة المنتج/i)).not.toBeNull();
      },
      { timeout: 5000 }
    );

    // Check clear image button
    const clearBtn = screen.getByRole('button', { name: /حذف الصورة/i });
    expect(clearBtn).not.toBeNull();

    await act(async () => {
      fireEvent.click(clearBtn);
    });

    await waitFor(
      () => {
        expect(screen.queryByAltText(/معاينة صورة المنتج/i)).toBeNull();
      },
      { timeout: 5000 }
    );
  });

  it('Phase 4: rejects non-image files and oversized files (> 5MB)', async () => {
    render(<ProductForm isOpen={true} onClose={() => {}} />);
    const fileInput = screen.getByTestId('product-image-upload') as HTMLInputElement;

    // 1. Non-image file
    const txtFile = new File(['hello'], 'info.txt', { type: 'text/plain' });
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [txtFile] } });
    });
    expect(notify.error).toHaveBeenCalledWith(expect.stringContaining('يرجى اختيار ملف صورة صالح'));

    // 2. Oversized file (> 5MB)
    const bigFile = new File(['x'], 'huge.jpg', { type: 'image/jpeg' });
    Object.defineProperty(bigFile, 'size', { value: 6 * 1024 * 1024 });
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [bigFile] } });
    });
    expect(notify.error).toHaveBeenCalledWith(expect.stringContaining('5 ميجابايت'));
  });

  it('Phase 3: opens OCR capture modal and populates product details when scanned', async () => {
    render(<ProductForm isOpen={true} onClose={() => {}} />);

    const ocrButton = screen.getByTitle(/مسح وتصوير عبوة المنتج بالذكاء الاصطناعي/i);
    expect(ocrButton).toBeDefined();

    fireEvent.click(ocrButton);
    expect(screen.getByText(/مسح عبوة المنتج بالذكاء الاصطناعي \(OCR\)/i)).toBeDefined();

    // Trigger capture from camera component
    const captureButton = screen.getByText(/التقاط ومسح الوصل/i);
    await act(async () => {
      fireEvent.click(captureButton);
    });

    await waitFor(() => {
      const nameInput = screen.getByPlaceholderText(/عصير برتقال/i) as HTMLInputElement;
      expect(nameInput.value).toBe('حليب كانديا 1 لتر');
    });

    expect(notify.success).toHaveBeenCalledWith(
      expect.stringContaining('تم استخراج بيانات عبوة المنتج والصلاحية بنجاح عبر OCR')
    );
  });

  it('Phase 3 OCR: scans expiry date with AiAPI.extractDate without overwriting product name', async () => {
    render(<ProductForm isOpen={true} onClose={() => {}} />);

    const nameInput = screen.getByPlaceholderText(/عصير برتقال/i) as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: 'منتج محفوظ الاسم' } });

    const expiryBtn = screen.getByTitle('تصوير تاريخ الصلاحية فقط');
    fireEvent.click(expiryBtn);
    expect(screen.getByText(/مسح تاريخ الصلاحية ورقم الدفعة \(OCR\)/i)).toBeDefined();

    await act(async () => {
      fireEvent.click(screen.getByText(/التقاط ومسح الوصل/i));
    });

    await waitFor(() => {
      expect(screen.getByDisplayValue('2027-06-15')).toBeDefined();
      expect(screen.getByDisplayValue('LOT-EXP-77')).toBeDefined();
      expect(nameInput.value).toBe('منتج محفوظ الاسم');
    });
  });

  it('Wave 4 OCR: disables acceptPdf and never sets non-image PDF dataUrl as product imageUrl', async () => {
    render(<ProductForm isOpen={true} onClose={() => {}} />);

    fireEvent.click(screen.getByTitle(/مسح وتصوير عبوة المنتج بالذكاء الاصطناعي/i));
    expect(screen.getByTestId('unified-camera-capture').getAttribute('data-accept-pdf')).toBe(
      'false'
    );

    await act(async () => {
      fireEvent.click(screen.getByText('التقاط PDF تجريبي'));
    });

    await waitFor(() => {
      const nameInput = screen.getByPlaceholderText(/عصير برتقال/i) as HTMLInputElement;
      expect(nameInput.value).toBe('حليب كانديا 1 لتر');
    });

    const previewImg = document.querySelector('img[alt="صورة المنتج"]');
    expect(previewImg).toBeNull();
  });

  it('[Wave N3] persists per-product allowNegativeStock toggle cleanly on product creation', async () => {
    const { ProductsAPI } = await import('../../../../api/client');
    vi.mocked(ProductsAPI.create).mockResolvedValueOnce({
      success: true,
      product: {
        id: 'prod-neg-99',
        name: 'قهوة مخول بالسالب',
        barcode: '99112233',
        category: 'مواد أساسية',
        buyPrice: 120,
        sellPrice: 180,
        shopStock: 0,
        warehouseStock: 0,
        minStock: 2,
        allowNegativeStock: true,
        status: 'out',
      },
    });

    render(<ProductForm isOpen={true} onClose={() => {}} />);

    fireEvent.change(screen.getByPlaceholderText(/عصير برتقال/i), {
      target: { value: 'قهوة مخول بالسالب' },
    });
    const negToggle = document.getElementById('product-allow-negative-stock') as HTMLInputElement;
    expect(negToggle).not.toBeNull();
    expect(negToggle.checked).toBe(false);
    fireEvent.click(negToggle);
    expect(negToggle.checked).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: /حفظ|إضافة المنتج|تحديث المنتج/i }));
    await waitFor(() => {
      expect(ProductsAPI.create).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'قهوة مخول بالسالب',
          allowNegativeStock: true,
        })
      );
    });
  });
});
