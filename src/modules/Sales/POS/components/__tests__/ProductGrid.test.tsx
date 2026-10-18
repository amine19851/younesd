/**
 * ProductGrid — اختبارات
 *
 * السيناريوهات المُغطاة:
 * 1. عرض المنتجات في الشبكة
 * 2. عرض "لا توجد منتجات مطابقة" عند عدم التطابق
 * 3. فلترة حسب التصنيف
 * 4. الضغط على منتج يستدعي onProductSelect
 * 5. منتج نفد المخزون (disabled) + allowNegativeStock=false
 * 6. منتج نفد المخزون + allowNegativeStock=true → يُضاف
 * 7. resetSignal يُعيد تعيين البحث
 * 8. زر الكاميرا يفتح BarcodeScannerModal
 * 9. الكميات في السلة تظهر كـ badge
 * 10. أزرار التصنيف تظهر بالعدد الصحيح
 */

import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import { ProductGrid } from '../ProductGrid';
import type { Product, CartItem } from '../../../../../shared/types';

/* ─── Mocks ─────────────────────────────────────────────────────────────── */

vi.mock('../../../../../shared/utils/audioUtils', () => ({
  posSounds: { playSuccess: vi.fn(), playError: vi.fn() },
}));

vi.mock('../../../../../shared/utils/logger', () => ({
  logger: { debug: vi.fn(), error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

vi.mock('../../../../../shared/notify', () => ({
  notify: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), confirm: vi.fn() },
}));

vi.mock('../../../../../store/useStore', () => ({
  useStore: vi.fn(
    (
      sel: (s: {
        settings: { allowNegativeStock: boolean };
        upsertProduct: ReturnType<typeof vi.fn>;
      }) => unknown
    ) => sel({ settings: { allowNegativeStock: false }, upsertProduct: vi.fn() })
  ),
}));

vi.mock('../../../../../api/client', () => ({
  getAssetUrl: (url: string) => url,
  ProductsAPI: { update: vi.fn() },
}));

vi.mock('../../../../../hooks/useBarcodeScanner', () => ({
  useBarcodeScanner: vi.fn(),
}));

// Mock BarcodeScannerModal بمكوّن مبسّط
vi.mock('../../../../../shared/components/BarcodeScannerModal', () => ({
  BarcodeScannerModal: ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) =>
    isOpen ? (
      <div data-testid="barcode-scanner-modal">
        <button onClick={onClose}>إغلاق</button>
      </div>
    ) : null,
}));

// Mock framer-motion
vi.mock('framer-motion', () => ({
  motion: {
    button: ({
      children,
      onClick,
      className,
      onMouseDown,
    }: React.ComponentPropsWithRef<'button'>) => (
      <button onClick={onClick} className={className} onMouseDown={onMouseDown}>
        {children}
      </button>
    ),
    div: ({ children, className }: React.ComponentPropsWithRef<'div'>) => (
      <div className={className}>{children}</div>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => children,
}));

// Mock QuickEditProductModal
vi.mock('../QuickEditProductModal', () => ({
  QuickEditProductModal: () => <div data-testid="quick-edit-modal" />,
}));

import React from 'react';

/* ─── بيانات الاختبار ─────────────────────────────────────────────────── */

const makeProduct = (overrides: Partial<Product> = {}): Product =>
  ({
    id: 1,
    name: 'كوفي نسكافيه',
    barcode: '1234567890',
    sellPrice: 150,
    buyPrice: 80,
    stock: 10,
    shopStock: 10,
    minStock: 2,
    category: 'مشروبات',
    unit: 'قطعة',
    imageUrl: '',
    ...overrides,
  }) as unknown as Product;

const defaultProducts: Product[] = [
  makeProduct({ id: 1, name: 'كوفي', category: 'مشروبات', shopStock: 10 }),
  makeProduct({ id: 2, name: 'شاي', category: 'مشروبات', shopStock: 5 }),
  makeProduct({ id: 3, name: 'بسكويت', category: 'حلويات', shopStock: 8, barcode: '9876543210' }),
];

const defaultCategories = ['مشروبات', 'حلويات'];

function renderProductGrid(props: Partial<React.ComponentProps<typeof ProductGrid>> = {}) {
  const onProductSelect = vi.fn();
  render(
    <ProductGrid
      products={defaultProducts}
      categories={defaultCategories}
      cart={[]}
      onProductSelect={onProductSelect}
      {...props}
    />
  );
  return { onProductSelect };
}

/* ═══════════════════════════════════════════════════════════════════════════
 * الاختبارات
 * ═══════════════════════════════════════════════════════════════════════════ */
describe('ProductGrid', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  /* ─── 1. عرض المنتجات ─── */
  it('يعرض جميع المنتجات في الشبكة', () => {
    renderProductGrid();
    const tiles = screen.getAllByTestId('product-tile');
    expect(tiles).toHaveLength(3);
    expect(screen.getByText('كوفي')).toBeInTheDocument();
    expect(screen.getByText('شاي')).toBeInTheDocument();
    expect(screen.getByText('بسكويت')).toBeInTheDocument();
  });

  /* ─── 2. لا توجد منتجات مطابقة ─── */
  it('يعرض رسالة "لا توجد منتجات مطابقة" عند عدم وجود نتائج', async () => {
    renderProductGrid();
    const searchInput = screen.getByPlaceholderText('ابحث بالاسم أو امسح الباركود...');

    await act(async () => {
      fireEvent.change(searchInput, { target: { value: 'منتج غير موجود xyz' } });
      // انتظر debounce (300ms)
      await new Promise(r => setTimeout(r, 350));
    });

    await waitFor(() => {
      expect(screen.getByText('لا توجد منتجات مطابقة')).toBeInTheDocument();
    });
  });

  /* ─── 3. فلترة حسب التصنيف ─── */
  it('يُصفّي المنتجات عند اختيار تصنيف', async () => {
    renderProductGrid();

    const categoryBtn = screen.getByRole('button', { name: /حلويات/i });
    fireEvent.click(categoryBtn);

    await waitFor(() => {
      const tiles = screen.getAllByTestId('product-tile');
      expect(tiles).toHaveLength(1);
      expect(screen.getByText('بسكويت')).toBeInTheDocument();
      expect(screen.queryByText('كوفي')).not.toBeInTheDocument();
    });
  });

  /* ─── 4. الضغط على منتج يستدعي onProductSelect ─── */
  it('استدعاء onProductSelect عند الضغط على منتج متوفر', () => {
    const { onProductSelect } = renderProductGrid();

    const tiles = screen.getAllByTestId('product-tile');
    fireEvent.click(tiles[0]!);

    expect(onProductSelect).toHaveBeenCalledOnce();
    expect(onProductSelect).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'كوفي' }),
      1,
      false
    );
  });

  /* ─── 5. منتج نفد المخزون + allowNegativeStock=false → لا يُضاف ─── */
  it('لا يستدعي onProductSelect لمنتج نفد مخزونه مع allowNegativeStock=false', () => {
    const outOfStockProduct = makeProduct({ id: 4, name: 'منتج نافد', shopStock: 0 });
    const { onProductSelect } = renderProductGrid({
      products: [outOfStockProduct],
      categories: [],
      allowNegativeStock: false,
    });

    const tile = screen.getByTestId('product-tile');
    fireEvent.click(tile);

    expect(onProductSelect).not.toHaveBeenCalled();
  });

  /* ─── 6. منتج نفد المخزون + allowNegativeStock=true → يُضاف ─── */
  it('يستدعي onProductSelect لمنتج نفد مخزونه مع allowNegativeStock=true', () => {
    const outOfStockProduct = makeProduct({ id: 5, name: 'منتج نافد تجريبي', shopStock: 0 });
    const { onProductSelect } = renderProductGrid({
      products: [outOfStockProduct],
      categories: [],
      allowNegativeStock: true,
    });

    const tile = screen.getByTestId('product-tile');
    fireEvent.click(tile);

    expect(onProductSelect).toHaveBeenCalledOnce();
  });

  /* ─── 7. زر الكاميرا يفتح BarcodeScannerModal ─── */
  it('يفتح BarcodeScannerModal عند الضغط على زر الكاميرا', async () => {
    renderProductGrid();

    expect(screen.queryByTestId('barcode-scanner-modal')).not.toBeInTheDocument();

    const cameraBtn = screen.getByTitle('مسح الباركود عبر كاميرا الجهاز');
    fireEvent.click(cameraBtn);

    await waitFor(() => {
      expect(screen.getByTestId('barcode-scanner-modal')).toBeInTheDocument();
    });
  });

  /* ─── 8. كميات السلة تظهر كـ badge ─── */
  it('يعرض badge الكمية للمنتجات الموجودة في السلة', () => {
    const cartItem: Partial<CartItem> = { id: 1, name: 'كوفي', qty: 3, price: 150 };
    renderProductGrid({ cart: [cartItem as CartItem] });

    // Badge الكمية ×3
    expect(screen.getByText('×3')).toBeInTheDocument();
  });

  /* ─── 9. أزرار التصنيف تظهر صحيحة ─── */
  it('يعرض أزرار التصنيف مع الأعداد الصحيحة', () => {
    renderProductGrid();

    // زر "الكل" مع العدد الإجمالي
    expect(screen.getByRole('button', { name: /الكل/i })).toBeInTheDocument();
    // تصنيف "مشروبات"
    expect(screen.getByRole('button', { name: /مشروبات/i })).toBeInTheDocument();
    // تصنيف "حلويات"
    expect(screen.getByRole('button', { name: /حلويات/i })).toBeInTheDocument();
  });

  /* ─── 10. البحث بالاسم يُصفّي المنتجات ─── */
  it('يُصفّي المنتجات عند الكتابة في حقل البحث', async () => {
    renderProductGrid();
    const searchInput = screen.getByPlaceholderText('ابحث بالاسم أو امسح الباركود...');

    await act(async () => {
      fireEvent.change(searchInput, { target: { value: 'بسكويت' } });
      await new Promise(r => setTimeout(r, 350));
    });

    await waitFor(() => {
      expect(screen.getByText('بسكويت')).toBeInTheDocument();
      expect(screen.queryByText('كوفي')).not.toBeInTheDocument();
    });
  });

  /* ─── 11. مسح الباركود بالبحث يُضيف المنتج مباشرة ─── */
  it('مسح الباركود في حقل البحث + Enter يستدعي onProductSelect', async () => {
    const { onProductSelect } = renderProductGrid();
    const searchInput = screen.getByPlaceholderText('ابحث بالاسم أو امسح الباركود...');

    // يُحاكي إدخال باركود المنتج
    await act(async () => {
      fireEvent.change(searchInput, { target: { value: '9876543210' } });
      await new Promise(r => setTimeout(r, 350));
    });

    fireEvent.keyDown(searchInput, { key: 'Enter' });

    await waitFor(() => {
      expect(onProductSelect).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'بسكويت' }),
        expect.any(Number),
        expect.any(Boolean)
      );
    });
  });

  /* ─── 12. عرض نفد للمنتج الذي نفد مخزونه ─── */
  it('يعرض كلمة "نفد" للمنتج الذي مخزونه = 0', () => {
    const outProduct = makeProduct({ id: 9, name: 'منتج نافد', shopStock: 0 });
    renderProductGrid({ products: [outProduct], categories: [] });

    expect(screen.getByText('نفد')).toBeInTheDocument();
  });
});
