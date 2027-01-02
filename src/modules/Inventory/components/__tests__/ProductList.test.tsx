import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { ProductList } from '../ProductList';
import type { Product } from '../../../../shared/types';
import * as exportUtils from '../../utils/exportProductsCsv';

const mockProducts: Product[] = [
  {
    id: 'prod-1',
    name: 'حليب البقرة',
    barcode: '111111',
    category: 'ألبان وأجبان',
    buyPrice: 80,
    wholesalePrice: 90,
    sellPrice: 100,
    shopStock: 10,
    warehouseStock: 25,
    minStock: 5,
    unitsPerPack: 12,
    status: 'good',
  },
  {
    id: 'prod-2',
    name: 'زيت الزيتون',
    barcode: '222222',
    category: 'زيوت ودهون',
    buyPrice: 600,
    wholesalePrice: 750,
    sellPrice: 850,
    shopStock: 2,
    warehouseStock: 15,
    minStock: 20,
    unitsPerPack: 1,
    status: 'low',
  },
];

const mockSaveCellEdit = vi.fn();
const mockHandleUnpack = vi.fn();
const mockOnEditProduct = vi.fn();
const mockOnDeleteProduct = vi.fn();
const mockOnAddBatch = vi.fn();

vi.mock('../../hooks/useInventory', () => ({
  useInventory: () => ({
    products: mockProducts,
    lang: 'ar',
    saveCellEdit: mockSaveCellEdit,
    handleUnpack: mockHandleUnpack,
  }),
}));

vi.mock('../../../../hooks/useBarcodeScanner', () => ({
  useBarcodeScanner: vi.fn(),
}));

vi.mock('../../../../shared/components/modals/ConfirmDialogProvider', () => ({
  useConfirmDialog: () => vi.fn().mockResolvedValue(true),
}));

vi.mock('../StockAdjustmentModal', () => ({
  StockAdjustmentModal: () => <div data-testid="stock-adjustment-modal">مودال تسوية</div>,
}));

vi.mock('framer-motion', () => ({
  motion: {
    tr: ({
      children,
      layoutId: _layoutId,
      ...props
    }: React.HTMLAttributes<HTMLTableRowElement> & { layoutId?: string }) => (
      <tr {...props}>{children}</tr>
    ),
    div: ({
      children,
      layoutId: _layoutId,
      ...props
    }: React.HTMLAttributes<HTMLDivElement> & { layoutId?: string }) => (
      <div {...props}>{children}</div>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

describe('ProductList Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders products table with warehouseStock and totalStock columns', () => {
    render(
      <ProductList
        onEditProduct={mockOnEditProduct}
        onDeleteProduct={mockOnDeleteProduct}
        onAddBatch={mockOnAddBatch}
      />
    );

    // Verify table headers exist
    expect(screen.getByText('المستودع')).toBeDefined();
    expect(screen.getByText('الإجمالي')).toBeDefined();

    // Verify product rows exist
    expect(screen.getByText('حليب البقرة')).toBeDefined();
    expect(screen.getByText('زيت الزيتون')).toBeDefined();

    // Verify warehouse stock values
    expect(screen.getByText('25')).toBeDefined();
    expect(screen.getByText('15')).toBeDefined();

    // Verify total stock values: 10+25=35 and 2+15=17
    expect(screen.getByText('35')).toBeDefined();
    expect(screen.getByText('17')).toBeDefined();
  });

  it('switches to grid view and renders shop, warehouse, and total stock', () => {
    render(
      <ProductList
        onEditProduct={mockOnEditProduct}
        onDeleteProduct={mockOnDeleteProduct}
        onAddBatch={mockOnAddBatch}
      />
    );

    // Switch to grid view
    const gridBtn = screen.getByTitle('عرض الشبكة');
    fireEvent.click(gridBtn);

    expect(screen.getAllByText('المستودع').length).toBeGreaterThan(0);
    expect(screen.getAllByText('الإجمالي').length).toBeGreaterThan(0);
  });

  it('sorts products across multiple column headers', () => {
    render(
      <ProductList
        onEditProduct={mockOnEditProduct}
        onDeleteProduct={mockOnDeleteProduct}
        onAddBatch={mockOnAddBatch}
      />
    );

    const sortFields = ['ترتيب حسب الاسم', 'ترتيب حسب سعر البيع', 'ترتيب حسب المخزون الإجمالي'];

    sortFields.forEach(title => {
      const btn = screen.getByTitle(title);
      fireEvent.click(btn);
    });
  });

  it('calls exportProductsToCSV when export button is clicked', () => {
    const exportSpy = vi.spyOn(exportUtils, 'exportProductsToCSV').mockImplementation(() => {});

    render(
      <ProductList
        onEditProduct={mockOnEditProduct}
        onDeleteProduct={mockOnDeleteProduct}
        onAddBatch={mockOnAddBatch}
      />
    );

    const exportBtn = screen.getByTitle(/تصدير القائمة/i);
    fireEvent.click(exportBtn);

    expect(exportSpy).toHaveBeenCalledTimes(1);
    expect(exportSpy).toHaveBeenCalledWith(
      expect.arrayContaining(mockProducts),
      'superpos_products.csv'
    );
  });

  it('changes itemsPerPage and updates pagination', () => {
    render(
      <ProductList
        onEditProduct={mockOnEditProduct}
        onDeleteProduct={mockOnDeleteProduct}
        onAddBatch={mockOnAddBatch}
      />
    );

    const select = screen.getByLabelText('عدد المنتجات في الصفحة') as HTMLSelectElement;
    expect(select.value).toBe('50');

    fireEvent.change(select, { target: { value: '100' } });
    expect(select.value).toBe('100');
  });

  it('filters by search keyword and category', () => {
    render(
      <ProductList
        onEditProduct={mockOnEditProduct}
        onDeleteProduct={mockOnDeleteProduct}
        onAddBatch={mockOnAddBatch}
      />
    );

    const searchInput = screen.getByPlaceholderText(/البحث بالاسم/i);
    fireEvent.change(searchInput, { target: { value: 'زيت' } });
    expect(screen.getByText('زيت الزيتون')).toBeDefined();
    expect(screen.queryByText('حليب البقرة')).toBeNull();

    // Clear search
    fireEvent.change(searchInput, { target: { value: '' } });
    expect(screen.getByText('حليب البقرة')).toBeDefined();
  });

  it('opens stock adjustment modal when clicking stock cell', () => {
    render(
      <ProductList
        onEditProduct={mockOnEditProduct}
        onDeleteProduct={mockOnDeleteProduct}
        onAddBatch={mockOnAddBatch}
      />
    );

    const stockCell = screen.getByText('25');
    fireEvent.click(stockCell);

    expect(screen.getByTestId('stock-adjustment-modal')).toBeDefined();
  });

  it('handles inline spreadsheet price editing', () => {
    render(
      <ProductList
        onEditProduct={mockOnEditProduct}
        onDeleteProduct={mockOnDeleteProduct}
        onAddBatch={mockOnAddBatch}
      />
    );

    const priceCell = screen.getByText('100دج');
    fireEvent.click(priceCell);

    const input = screen.getByDisplayValue('100');
    fireEvent.change(input, { target: { value: '115' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(mockSaveCellEdit).toHaveBeenCalledWith('prod-1', 'sellPrice', '115');
  });

  it('handles row action buttons: edit and delete', async () => {
    render(
      <ProductList
        onEditProduct={mockOnEditProduct}
        onDeleteProduct={mockOnDeleteProduct}
        onAddBatch={mockOnAddBatch}
      />
    );

    const editBtns = screen.getAllByTitle('تعديل');
    fireEvent.click(editBtns[0]!);
    expect(mockOnEditProduct).toHaveBeenCalledWith('prod-1');

    const moreBtns = screen.getAllByTitle('المزيد من الإجراءات');
    fireEvent.click(moreBtns[0]!);

    const deleteBtn = screen.getByText('حذف المنتج');
    fireEvent.click(deleteBtn);

    await waitFor(() => {
      expect(mockOnDeleteProduct).toHaveBeenCalledWith('prod-1');
    });
  });

  it('handles unpack carton and add batch actions from menu', () => {
    render(
      <ProductList
        onEditProduct={mockOnEditProduct}
        onDeleteProduct={mockOnDeleteProduct}
        onAddBatch={mockOnAddBatch}
      />
    );

    const moreBtns = screen.getAllByTitle('المزيد من الإجراءات');
    fireEvent.click(moreBtns[0]!);

    const unpackBtn = screen.getByText('تفكيك كرتون');
    fireEvent.click(unpackBtn);
    expect(mockHandleUnpack).toHaveBeenCalledWith('prod-1');

    fireEvent.click(moreBtns[0]!);
    const addBatchBtn = screen.getByText('إضافة دفعة');
    fireEvent.click(addBatchBtn);
    expect(mockOnAddBatch).toHaveBeenCalledWith('prod-1');
  });

  it('renders wholesale price column and handles inline editing', () => {
    render(
      <ProductList
        onEditProduct={mockOnEditProduct}
        onDeleteProduct={mockOnDeleteProduct}
        onAddBatch={mockOnAddBatch}
      />
    );

    // Verify wholesale column header exists
    expect(screen.getByText('الجملة (دج)')).toBeDefined();

    // Verify wholesale price display value
    const wholesaleCell = screen.getByText('90دج');
    expect(wholesaleCell).toBeDefined();

    // Inline edit wholesale price
    fireEvent.click(wholesaleCell);
    const input = screen.getByDisplayValue('90');
    fireEvent.change(input, { target: { value: '95' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(mockSaveCellEdit).toHaveBeenCalledWith('prod-1', 'wholesalePrice', '95');
  });

  it('filters products by statusFilter="low" and renders banner with clear action', () => {
    const mockOnClearFilter = vi.fn();
    render(
      <ProductList
        onEditProduct={mockOnEditProduct}
        onDeleteProduct={mockOnDeleteProduct}
        onAddBatch={mockOnAddBatch}
        statusFilter="low"
        onClearStatusFilter={mockOnClearFilter}
      />
    );

    // Banner should be visible
    expect(screen.getByText('تصفية نشطة:')).toBeDefined();
    expect(screen.getByText(/عرض المنتجات ذات المخزون المنخفض فقط/)).toBeDefined();

    // Only prod-2 (low stock) should be rendered, prod-1 should not
    expect(screen.getByText('زيت الزيتون')).toBeDefined();
    expect(screen.queryByText('حليب البقرة')).toBeNull();

    // Clicking clear should trigger callback
    const clearBtn = screen.getByText('عرض كافة المنتجات');
    fireEvent.click(clearBtn);
    expect(mockOnClearFilter).toHaveBeenCalledTimes(1);
  });

  it('filters products by statusFilter="out" and renders banner with clear action', () => {
    const mockOnClearFilter = vi.fn();
    const outProd: Product = {
      id: 'prod-out-1',
      name: 'شاي أسود منعدم',
      barcode: '333333',
      category: 'مشروبات ساخنة',
      buyPrice: 150,
      wholesalePrice: 180,
      sellPrice: 200,
      shopStock: 0,
      warehouseStock: 0,
      minStock: 10,
      unitsPerPack: 1,
      status: 'out',
    };
    mockProducts.push(outProd);

    try {
      render(
        <ProductList
          onEditProduct={mockOnEditProduct}
          onDeleteProduct={mockOnDeleteProduct}
          onAddBatch={mockOnAddBatch}
          statusFilter="out"
          onClearStatusFilter={mockOnClearFilter}
        />
      );

      // Banner should be visible
      expect(screen.getByText('تصفية نشطة:')).toBeDefined();
      expect(screen.getByText(/عرض المنتجات منعدمة الرصيد تماماً/)).toBeDefined();

      // Only outProd should be rendered
      expect(screen.getByText('شاي أسود منعدم')).toBeDefined();
      expect(screen.queryByText('حليب البقرة')).toBeNull();
      expect(screen.queryByText('زيت الزيتون')).toBeNull();

      // Clicking clear should trigger callback
      const clearBtn = screen.getByText('عرض كافة المنتجات');
      fireEvent.click(clearBtn);
      expect(mockOnClearFilter).toHaveBeenCalledTimes(1);
    } finally {
      const idx = mockProducts.findIndex(p => p.id === 'prod-out-1');
      if (idx !== -1) mockProducts.splice(idx, 1);
    }
  });

  it('Phase 3: displays saving indicator while cell edit is in-flight', async () => {
    let resolveSave: (val: boolean) => void = () => {};
    mockSaveCellEdit.mockImplementationOnce(
      () =>
        new Promise<boolean>(resolve => {
          resolveSave = resolve;
        })
    );

    render(
      <ProductList
        onEditProduct={mockOnEditProduct}
        onDeleteProduct={mockOnDeleteProduct}
        onAddBatch={mockOnAddBatch}
      />
    );

    const priceCell = screen.getByText('100دج');
    fireEvent.click(priceCell);

    const input = screen.getByDisplayValue('100');
    fireEvent.change(input, { target: { value: '120' } });

    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
    });

    // While saving is in progress, indicator should be rendered
    expect(screen.getByTestId('cell-saving-indicator')).toBeDefined();
    expect(screen.getByText('جاري الحفظ...')).toBeDefined();

    // Now resolve saveCellEdit
    await act(async () => {
      resolveSave(true);
    });

    // Indicator should be gone
    expect(screen.queryByTestId('cell-saving-indicator')).toBeNull();
  });

  it('supports virtualized "all" view mode and limits DOM rows via react-virtual', () => {
    const bulkProducts: Product[] = Array.from({ length: 120 }, (_, idx) => ({
      id: `bulk-${idx + 1}`,
      name: `صنف اختبار ${idx + 1}`,
      barcode: `999${String(idx + 1).padStart(4, '0')}`,
      category: 'ألبان وأجبان',
      buyPrice: 50,
      wholesalePrice: 60,
      sellPrice: 80,
      shopStock: 10,
      warehouseStock: 20,
      minStock: 2,
      unitsPerPack: 1,
      status: 'good',
    }));
    mockProducts.push(...bulkProducts);
    try {
      const { container } = render(
        <ProductList
          onEditProduct={mockOnEditProduct}
          onDeleteProduct={mockOnDeleteProduct}
          onAddBatch={mockOnAddBatch}
        />
      );
      const pageSelect = screen.getByLabelText('عدد المنتجات في الصفحة');
      fireEvent.change(pageSelect, { target: { value: '0' } });

      const renderedRows = container.querySelectorAll('tbody tr[data-index]');
      expect(renderedRows.length).toBeGreaterThan(0);
      expect(renderedRows.length).toBeLessThan(122);
    } finally {
      mockProducts.splice(2);
    }
  });

  it('virtualizes grid view cards in "all" view mode without mounting all cards at once', () => {
    const bulkProducts: Product[] = Array.from({ length: 120 }, (_, idx) => ({
      id: `grid-bulk-${idx + 1}`,
      name: `بطاقة اختبار ${idx + 1}`,
      barcode: `888${String(idx + 1).padStart(4, '0')}`,
      category: 'ألبان وأجبان',
      buyPrice: 50,
      wholesalePrice: 60,
      sellPrice: 80,
      shopStock: 10,
      warehouseStock: 20,
      minStock: 2,
      unitsPerPack: 1,
      status: 'good',
    }));
    mockProducts.push(...bulkProducts);
    try {
      const { container } = render(
        <ProductList
          onEditProduct={mockOnEditProduct}
          onDeleteProduct={mockOnDeleteProduct}
          onAddBatch={mockOnAddBatch}
        />
      );
      fireEvent.change(screen.getByLabelText('عدد المنتجات في الصفحة'), { target: { value: '0' } });
      fireEvent.click(screen.getByTitle('عرض الشبكة'));

      const renderedCards = container.querySelectorAll('[data-testid^="product-grid-card-"]');
      expect(renderedCards.length).toBeGreaterThan(0);
      expect(renderedCards.length).toBeLessThan(122);
    } finally {
      mockProducts.splice(2);
    }
  });

  it('[Wave N3] filters statusFilter="negative", displays real negative qty, and opens purchase draft', async () => {
    const { useStore } = await import('../../../../store/useStore');
    const negProd: Product = {
      id: 'prod-neg-1',
      name: 'شوكولاتة سالبة',
      barcode: '7771234',
      category: 'حلويات',
      buyPrice: 75,
      wholesalePrice: 90,
      sellPrice: 110,
      shopStock: -5,
      warehouseStock: 0,
      minStock: 2,
      unitsPerPack: 1,
      status: 'out',
    };
    mockProducts.push(negProd);

    try {
      render(
        <ProductList
          onEditProduct={mockOnEditProduct}
          onDeleteProduct={mockOnDeleteProduct}
          onAddBatch={mockOnAddBatch}
          statusFilter="negative"
          onClearStatusFilter={vi.fn()}
        />
      );

      expect(screen.getByText(/مخزون سالب \(بانتظار الفاتورة\)/)).toBeDefined();
      expect(screen.getByText('شوكولاتة سالبة')).toBeDefined();
      expect(screen.getByText('-5 (سالب)')).toBeDefined();
      expect(screen.queryByText('حليب البقرة')).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: 'تغطية بفاتورة شراء' }));
      expect(useStore.getState().pendingPurchaseDraft?.items).toEqual([
        expect.objectContaining({
          productName: 'شوكولاتة سالبة',
          qty: 5,
          unitPrice: 75,
        }),
      ]);
      useStore.getState().clearPendingPurchaseDraft?.();
    } finally {
      const idx = mockProducts.findIndex(p => p.id === 'prod-neg-1');
      if (idx !== -1) mockProducts.splice(idx, 1);
    }
  });

  it('[INV-UPGRADE-360] renders margin column, quick filter chips, and floating bulk action bar on selection', () => {
    render(
      <ProductList
        onEditProduct={mockOnEditProduct}
        onDeleteProduct={mockOnDeleteProduct}
        onAddBatch={mockOnAddBatch}
      />
    );

    expect(screen.getByText('الهامش')).toBeDefined();
    expect(screen.getByText('25%')).toBeDefined(); // (100-80)/80 = 25%
    expect(screen.getByText('42%')).toBeDefined(); // (850-600)/600 = 41.7% -> 42%
    expect(screen.getByText('متوفر (> 0)')).toBeDefined();
    expect(screen.getByText('هامش صفري/خاسر')).toBeDefined();

    // Select first product checkbox -> bulk bar appears
    const selectCheckbox = screen.getByLabelText('تحديد حليب البقرة');
    fireEvent.click(selectCheckbox);
    expect(screen.getByTestId('bulk-action-bar')).toBeDefined();
    expect(screen.getByText('تم تحديد 1 منتجاً')).toBeDefined();

    // Compact columns toggle hides warehouse column then restores it
    fireEvent.click(screen.getByText('عرض مدمج'));
    expect(screen.queryByText('المستودع')).toBeNull();
    fireEvent.click(screen.getByText('إظهار المستودع'));
    expect(screen.getByText('المستودع')).toBeDefined();
  });
});
