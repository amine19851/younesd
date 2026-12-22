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
  const result = render(
    <ProductGrid
      products={defaultProducts}
      categories={defaultCategories}
      cart={[]}
      onProductSelect={onProductSelect}
      {...props}
    />
  );
  return { onProductSelect, ...result };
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

  /* ─── 13. التنقل بالأسهم واختيار منتج بـ Enter ─── */
  it('التنقل بـ ArrowDown واختيار المنتج بـ Enter يُضيف المنتج ويُبقي التحديد لإضافة المزيد', () => {
    const { onProductSelect } = renderProductGrid();
    const searchInput = screen.getByPlaceholderText('ابحث بالاسم أو امسح الباركود...');

    // 1. الضغط على ArrowDown لتحديد أول منتج
    fireEvent.keyDown(searchInput, { key: 'ArrowDown' });

    // كارت كوفي يجب أن يحصل على تنسيق التحديد (border-indigo-500/80)
    const tiles = screen.getAllByTestId('product-tile');
    expect(tiles[0]!.className).toContain('border-indigo-500/80');

    // 2. الضغط على Enter لإضافة المنتج المكتشف للسلة
    fireEvent.keyDown(searchInput, { key: 'Enter' });
    expect(onProductSelect).toHaveBeenCalledTimes(1);
    expect(onProductSelect).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: 'كوفي' }),
      1,
      false
    );

    // 3. التحديد يظل نشطاً، وضغط Enter ثانية يُضيف حبة أخرى (+1)
    expect(tiles[0]!.className).toContain('border-indigo-500/80');
    fireEvent.keyDown(searchInput, { key: 'Enter' });
    expect(onProductSelect).toHaveBeenCalledTimes(2);
  });

  /* ─── 14. ArrowUp في الصف الأول يُعيد التركيز لحقل البحث ─── */
  it('ArrowUp في الصف الأول يُعيد التحديد لحقل البحث', () => {
    renderProductGrid();
    const searchInput = screen.getByPlaceholderText('ابحث بالاسم أو امسح الباركود...');

    // النزول لأول عنصر
    fireEvent.keyDown(searchInput, { key: 'ArrowDown' });
    const tiles = screen.getAllByTestId('product-tile');
    expect(tiles[0]!.className).toContain('border-indigo-500/80');

    // الصعود للأعلى بـ ArrowUp يجب أن يلغي التحديد (-1)
    fireEvent.keyDown(searchInput, { key: 'ArrowUp' });
    expect(tiles[0]!.className).not.toContain('border-indigo-500/80');
  });

  /* ─── 15. السهمان يميناً ويساراً لا يعترضان الكتابة عند عدم وجود تحديد ─── */
  it('ArrowLeft و ArrowRight لا يتم اعتراضهما عندما لا يكون هناك منتج محدد', () => {
    renderProductGrid();
    const searchInput = screen.getByPlaceholderText('ابحث بالاسم أو امسح الباركود...');

    const leftEvent = new KeyboardEvent('keydown', { key: 'ArrowLeft', cancelable: true });
    searchInput.dispatchEvent(leftEvent);
    expect(leftEvent.defaultPrevented).toBe(false);

    const rightEvent = new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true });
    searchInput.dispatchEvent(rightEvent);
    expect(rightEvent.defaultPrevented).toBe(false);
  });

  /* ─── 16. Enter مع وجود عدة نتائج بحث يُحدد أول منتج ─── */
  it('الضغط على Enter مع نتائج بحث متعددة وبدون تحديد مسبق يُحدد أول نتيجة', async () => {
    renderProductGrid();
    const searchInput = screen.getByPlaceholderText('ابحث بالاسم أو امسح الباركود...');

    // كتابة نص بحث يطابق أكثر من منتج ('ي' يطابق 'كوفي' و 'شاي')
    await act(async () => {
      fireEvent.change(searchInput, { target: { value: 'ي' } });
      await new Promise(r => setTimeout(r, 350));
    });

    fireEvent.keyDown(searchInput, { key: 'Enter' });

    const tiles = screen.getAllByTestId('product-tile');
    expect(tiles[0]!.className).toContain('border-indigo-500/80');
  });

  /* ─── 17. Enter لمنتج نافد المخزون مع allowNegativeStock=false لا يُضاف ─── */
  it('Enter لمنتج نافد المخزون مع allowNegativeStock=false لا يستدعي onProductSelect', () => {
    const outProduct = makeProduct({ id: 10, name: 'شاي نافد', shopStock: 0 });
    const { onProductSelect } = renderProductGrid({
      products: [outProduct],
      allowNegativeStock: false,
    });
    const searchInput = screen.getByPlaceholderText('ابحث بالاسم أو امسح الباركود...');

    // تحديد المنتج
    fireEvent.keyDown(searchInput, { key: 'ArrowDown' });
    // ضغط Enter
    fireEvent.keyDown(searchInput, { key: 'Enter' });

    expect(onProductSelect).not.toHaveBeenCalled();
  });

  /* ─── 18. التنقل بالأسهم يتوسع تلقائياً عند تجاوز displayLimit المبدئي ─── */
  it('التنقل بـ ArrowDown يتوسع تلقائياً لتحميل المزيد من المنتجات عند الوصول لأسفل الدفعة المعروضة', () => {
    // إنشاء 35 منتجاً (الحد الأولي المعروض هو 25)
    const manyProducts = Array.from({ length: 35 }, (_, i) =>
      makeProduct({ id: i + 1, name: `منتج تجريبي ${i + 1}` })
    );
    renderProductGrid({ products: manyProducts });
    const searchInput = screen.getByPlaceholderText('ابحث بالاسم أو امسح الباركود...');

    // في البداية تُعرض 25 بطاقة فقط
    let tiles = screen.getAllByTestId('product-tile');
    expect(tiles.length).toBe(25);

    // النزول المتكرر بـ ArrowDown حتى تجاوز الحد 25
    for (let i = 0; i < 28; i++) {
      fireEvent.keyDown(searchInput, { key: 'ArrowDown' });
    }

    // الآن توسع displayLimit وتحملت جميع الـ 35 منتجاً
    tiles = screen.getAllByTestId('product-tile');
    expect(tiles.length).toBe(35);
  });

  /* ─── 19. استقبال مسح الباركود المباشر من الهاتف عبر حدث phone_scan_barcode ─── */
  it('يستقبل حدث phone_scan_barcode للمنتج المسجل ويضيفه فوراً للسلة، ويفتح الإضافة السريعة للباركود غير المسجل', async () => {
    const { onProductSelect } = renderProductGrid();

    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('phone_scan_barcode', {
          detail: makeProduct({ id: 1, name: 'كوفي', barcode: '123' }),
        })
      );
    });

    expect(onProductSelect).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1, name: 'كوفي' }),
      1,
      false
    );

    // Unknown barcode triggers Quick Add modal
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('phone_scan_barcode', {
          detail: { barcode: '613999000111', notFound: true },
        })
      );
    });

    expect(screen.getByDisplayValue('613999000111')).toBeInTheDocument();
  });

  /* ─── 20. الحفاظ على البحث الفرنسي ومنع تدميره مع دعم باركود AZERTY ─── */
  it('يحافظ على النص الفرنسي عند البحث العادي ويحوّل رموز AZERTY عند إدخال باركود صريح', async () => {
    const frenchProducts: Product[] = [
      makeProduct({ id: 101, name: 'Café Crème', barcode: '1234567890' }),
    ];
    const { onProductSelect } = renderProductGrid({ products: frenchProducts });
    const searchInput = screen.getByPlaceholderText(
      'ابحث بالاسم أو امسح الباركود...'
    ) as HTMLInputElement;

    fireEvent.change(searchInput, { target: { value: 'café' } });
    expect(searchInput.value).toBe('café');

    await waitFor(
      () => {
        expect(screen.getByText('Café Crème')).toBeInTheDocument();
      },
      { timeout: 1000 }
    );

    fireEvent.change(searchInput, { target: { value: '&é"\'(-è_çà' } });
    expect(searchInput.value).toBe('1234567890');
    fireEvent.keyDown(searchInput, { key: 'Enter' });

    expect(onProductSelect).toHaveBeenCalledWith(
      expect.objectContaining({ id: 101, barcode: '1234567890' }),
      1,
      false
    );
  });

  /* ─── 21. فرز المنتجات (Sort Selector) ─── */
  it('يدعم فرز المنتجات أبجدياً وحسب السعر والمخزون', async () => {
    const sortProducts: Product[] = [
      makeProduct({ id: 1, name: 'موز', sellPrice: 300, shopStock: 5 }),
      makeProduct({ id: 2, name: 'تفاح', sellPrice: 150, shopStock: 20 }),
      makeProduct({ id: 3, name: 'برتقال', sellPrice: 200, shopStock: 12 }),
    ];
    renderProductGrid({ products: sortProducts, categories: ['فواكه'] });

    const sortSelect = screen.getByTestId('product-sort-select') as HTMLSelectElement;
    expect(sortSelect).toBeInTheDocument();

    // الفرز حسب السعر تصاعدياً
    fireEvent.change(sortSelect, { target: { value: 'price-asc' } });
    let cards = screen.getAllByTestId('product-tile');
    expect(cards[0]).toHaveTextContent('تفاح'); // 150
    expect(cards[1]).toHaveTextContent('برتقال'); // 200
    expect(cards[2]).toHaveTextContent('موز'); // 300

    // الفرز حسب السعر تنازلياً
    fireEvent.change(sortSelect, { target: { value: 'price-desc' } });
    cards = screen.getAllByTestId('product-tile');
    expect(cards[0]).toHaveTextContent('موز'); // 300
    expect(cards[1]).toHaveTextContent('برتقال'); // 200
    expect(cards[2]).toHaveTextContent('تفاح'); // 150

    // الفرز حسب المخزون
    fireEvent.change(sortSelect, { target: { value: 'stock-desc' } });
    cards = screen.getAllByTestId('product-tile');
    expect(cards[0]).toHaveTextContent('تفاح'); // stock 20
    expect(cards[1]).toHaveTextContent('برتقال'); // stock 12
    expect(cards[2]).toHaveTextContent('موز'); // stock 5
  });

  /* ─── 22. احترام بادئات الميزان المخصصة وقواعد التدقيق مع phone_scan_barcode ─── */
  it('يمرر إعدادات الميزان المخصصة ويفكك باركود الميزان عبر phone_scan_barcode', async () => {
    const { useStore } = await import('../../../../../store/useStore');
    vi.mocked(useStore).mockImplementation((sel: (s: never) => unknown) =>
      sel({
        settings: {
          allowNegativeStock: false,
          scaleWeightPrefixes: '29',
          scalePricePrefixes: '23',
          scaleValidateChecksum: true,
        },
        upsertProduct: vi.fn(),
      } as never)
    );

    const cheese = makeProduct({ id: 501, name: 'جبن ميزان', barcode: '00123', sellPrice: 1000 });
    const { onProductSelect } = renderProductGrid({ products: [cheese] });

    // Valid prefix 29 + valid EAN-13 checksum (calculate for 290012300500:
    // 2+0+1+3+0+0=6, 9+0+2+0+5+0=16*3=48 -> sum=54 -> check=6)
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('phone_scan_barcode', {
          detail: {
            ...cheese,
            scannedBarcode: '2900123005006',
            scaleParsed: { qty: 0.5, isScale: true, barcode: '2900123005006' },
          },
        })
      );
    });

    expect(onProductSelect).toHaveBeenCalledWith(
      expect.objectContaining({ id: 501, name: 'جبن ميزان' }),
      0.5,
      true
    );

    // Tampered checksum rejected on Enter when scaleValidateChecksum is true
    const searchInput = screen.getByPlaceholderText(
      'ابحث بالاسم أو امسح الباركود...'
    ) as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: '2900123005001' } });
    fireEvent.keyDown(searchInput, { key: 'Enter' });

    expect(onProductSelect).toHaveBeenCalledTimes(1);
  });

  /* ─── 23. مسح باركود الكرتون أو وحدة التعبئة يضيف كمية العبوة وخيارات الجملة ─── */
  it('يمرر كمية العبوة وسعر الجملة عند مسح wholesaleBarcode أو هاتفياً عبر packParsed', async () => {
    const milk = makeProduct({
      id: 601,
      name: 'حليب عبوة',
      barcode: '61370001',
      wholesaleBarcode: '61370006',
      unitsPerPack: 6,
      wholesalePrice: 90,
      sellPrice: 105,
      shopStock: 48,
    });
    const { onProductSelect } = renderProductGrid({ products: [milk] });
    const searchInput = screen.getByPlaceholderText(
      'ابحث بالاسم أو امسح الباركود...'
    ) as HTMLInputElement;

    fireEvent.change(searchInput, { target: { value: '61370006' } });
    fireEvent.keyDown(searchInput, { key: 'Enter' });

    expect(onProductSelect).toHaveBeenCalledWith(
      expect.objectContaining({ id: 601 }),
      6,
      false,
      undefined,
      expect.objectContaining({
        isWholesale: true,
        packUnits: 6,
        packLabel: 'كرتون ×6',
        packBarcode: '61370006',
      })
    );

    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('phone_scan_barcode', {
          detail: {
            ...milk,
            scannedBarcode: '61370006',
            packParsed: {
              qty: 6,
              isWholesale: true,
              packUnits: 6,
              packLabel: 'كرتون ×6',
              packBarcode: '61370006',
            },
          },
        })
      );
    });

    expect(onProductSelect).toHaveBeenCalledTimes(2);
  });

  /* ─── 24. المنتج المركّب يعتمد على مخزون مكوناته وليس shopStock=0 ─── */
  it('يفعّل المنتج المركّب عندما تتوفر مكوناته ويعطّله عند نقص أحدها', () => {
    const sugar = makeProduct({ id: 701, name: 'سكر', shopStock: 6 });
    const tea = makeProduct({ id: 702, name: 'شاي', shopStock: 4 });
    const giftSet = makeProduct({
      id: 703,
      name: 'عرض شاي وسكر',
      barcode: '7770001',
      shopStock: 0,
      metadata: {
        isComposite: true,
        components: [
          { productId: 701, quantity: 2 }, // سعة 3
          { productId: 702, quantity: 2 }, // سعة 2 -> الحد الأدنى 2
        ],
      },
    });
    const depletedSet = makeProduct({
      id: 704,
      name: 'عرض نافد',
      barcode: '7770002',
      shopStock: 0,
      metadata: {
        isComposite: true,
        components: [
          { productId: 701, quantity: 2 },
          { productId: 702, quantity: 5 }, // متاح 4 < 5 -> سعة 0
        ],
      },
    });

    const { onProductSelect } = renderProductGrid({
      products: [sugar, tea, giftSet, depletedSet],
      allowNegativeStock: false,
    });

    const tiles = screen.getAllByTestId('product-tile');
    const activeTile = tiles.find(el => el.textContent?.includes('عرض شاي وسكر'));
    const emptyTile = tiles.find(el => el.textContent?.includes('عرض نافد'));

    expect(activeTile).toHaveTextContent('2');
    expect(emptyTile).toHaveTextContent('نفد');

    fireEvent.click(activeTile!);
    expect(onProductSelect).toHaveBeenCalledTimes(1);
    expect(onProductSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 703 }), 1, false);

    fireEvent.click(emptyTile!);
    expect(onProductSelect).toHaveBeenCalledTimes(1);

    const searchInput = screen.getByPlaceholderText(
      'ابحث بالاسم أو امسح الباركود...'
    ) as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: '7770001' } });
    fireEvent.keyDown(searchInput, { key: 'Enter' });
    expect(onProductSelect).toHaveBeenCalledTimes(2);

    // الفرز حسب المخزون يرتب المركّب حسب سعته الفعلية
    fireEvent.change(searchInput, { target: { value: '' } });
    const sortSelect = screen.getByTestId('product-sort-select') as HTMLSelectElement;
    fireEvent.change(sortSelect, { target: { value: 'stock-desc' } });
    const sortedTiles = screen.getAllByTestId('product-tile');
    expect(sortedTiles[0]).toHaveTextContent('سكر'); // 6
    expect(sortedTiles[1]).toHaveTextContent('شاي'); // 4
    expect(sortedTiles[2]).toHaveTextContent('عرض شاي وسكر'); // effective 2
    expect(sortedTiles[3]).toHaveTextContent('عرض نافد'); // effective 0
  });

  /* ─── 25. وضع المرتجع ومتفرقات 999999999 يسمحان بإضافة منتج رصيده 0 ─── */
  it('يسمح بإضافة منتج رصيده 0 في وضع الإرجاع أو عند باركود 999999999', () => {
    const outItem = makeProduct({ id: 801, name: 'عصير نافد', barcode: '8880001', shopStock: 0 });
    const miscItem = makeProduct({ id: 802, name: 'متفرقات', barcode: '999999999', shopStock: 0 });

    // وضع البيع العادي: المتفرقات مسموحة والنافد ممنوع
    const { onProductSelect, rerender } = renderProductGrid({
      products: [outItem, miscItem],
      allowNegativeStock: false,
      isReturnMode: false,
    });
    const tiles = screen.getAllByTestId('product-tile');
    fireEvent.click(tiles[0]!); // outItem -> blocked
    fireEvent.click(tiles[1]!); // miscItem -> allowed
    expect(onProductSelect).toHaveBeenCalledTimes(1);
    expect(onProductSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 802 }), 1, false);

    // وضع المرتجع: يسمح بإضافة المنتج النافد لإرجاعه
    rerender(
      <ProductGrid
        products={[outItem, miscItem]}
        categories={[]}
        cart={[]}
        onProductSelect={onProductSelect}
        allowNegativeStock={false}
        isReturnMode={true}
      />
    );
    fireEvent.click(screen.getAllByTestId('product-tile')[0]!);
    expect(onProductSelect).toHaveBeenCalledTimes(2);
    expect(onProductSelect).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 801 }),
      1,
      false
    );
  });

  /* ─── 26. شارة الرصيد السالب الفعلي وقواعد per_product و FEFO ─── */
  it('renders actual negative stock badge and respects per_product + FEFO settings from store', async () => {
    const storeMod = await import('../../../../../store/useStore');
    const useStoreMock = vi.mocked(storeMod.useStore);
    useStoreMock.mockImplementation(((sel: (s: Record<string, unknown>) => unknown) =>
      sel({
        settings: {
          allowNegativeStock: true,
          negativeStockMode: 'per_product',
          negativeStockMaxCap: 5,
          negativeStockBlockFefo: true,
        },
        upsertProduct: vi.fn(),
      })) as never);

    try {
      const allowedNegative = makeProduct({
        id: 901,
        name: 'منتج مسموح سالب',
        barcode: '901001',
        shopStock: -3,
        allowNegativeStock: true,
      });
      const blockedNormal = makeProduct({
        id: 902,
        name: 'منتج ممنوع سالب',
        barcode: '902001',
        shopStock: 0,
        allowNegativeStock: false,
      });
      const fefoBlocked = makeProduct({
        id: 903,
        name: 'منتج صلاحية محظور',
        barcode: '903001',
        shopStock: 0,
        allowNegativeStock: true,
        expiryBatches: [{ batchNo: 'B1', qty: 0, expiryDate: '2026-12-30' }],
      });

      const { onProductSelect } = renderProductGrid({
        products: [allowedNegative, blockedNormal, fefoBlocked],
      });

      const tiles = screen.getAllByTestId('product-tile');
      expect(tiles[0]).toHaveTextContent('-3');

      fireEvent.click(tiles[0]!); // allowed -> calls onProductSelect
      fireEvent.click(tiles[1]!); // per_product=false -> blocked
      fireEvent.click(tiles[2]!); // FEFO batch -> blocked

      expect(onProductSelect).toHaveBeenCalledTimes(1);
      expect(onProductSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 901 }), 1, false);
    } finally {
      useStoreMock.mockImplementation(((sel: (s: Record<string, unknown>) => unknown) =>
        sel({
          settings: { allowNegativeStock: false },
          upsertProduct: vi.fn(),
        })) as never);
    }
  });

  /* ─── 27. Cart-First Focus: عدم سرقة التركيز وإرجاعه للسلة عند Esc والنقر والمسح ─── */
  it('does not auto-focus #pos-product-search on mount and returns focus to cart on Escape, tile click, and barcode scan', () => {
    const onProductSelect = vi.fn();
    const onReturnFocusToCart = vi.fn();
    const onBarcodeScanned = vi.fn();
    const item = makeProduct({ id: 950, name: 'زيت إيليو', barcode: '613000950' });

    render(
      <ProductGrid
        products={[item]}
        categories={['زيوت']}
        cart={[]}
        onProductSelect={onProductSelect}
        onReturnFocusToCart={onReturnFocusToCart}
        onBarcodeScanned={onBarcodeScanned}
      />
    );

    const searchInput = document.getElementById('pos-product-search') as HTMLInputElement;
    expect(searchInput).not.toBeNull();
    expect(document.activeElement).not.toBe(searchInput);

    // 1. Typing in search and pressing Escape clears search and returns focus to cart
    searchInput.focus();
    fireEvent.change(searchInput, { target: { value: 'زيت' } });
    fireEvent.keyDown(searchInput, { key: 'Escape' });
    expect(searchInput.value).toBe('');
    expect(onReturnFocusToCart).toHaveBeenCalledTimes(1);

    // 2. Clicking a product tile adds product and returns focus to cart
    fireEvent.click(screen.getAllByTestId('product-tile')[0]!);
    expect(onProductSelect).toHaveBeenCalledTimes(1);
    expect(onReturnFocusToCart).toHaveBeenCalledTimes(2);

    // 3. Barcode submission via Enter notifies onBarcodeScanned and returns focus to cart
    fireEvent.change(searchInput, { target: { value: '613000950' } });
    fireEvent.keyDown(searchInput, { key: 'Enter' });
    expect(onProductSelect).toHaveBeenCalledTimes(2);
    expect(onBarcodeScanned).toHaveBeenCalledTimes(1);
    expect(onReturnFocusToCart).toHaveBeenCalledTimes(3);
  });
});
