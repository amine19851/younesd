import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import InventoryModule from '../index';
import { notify } from '../../../shared/notify';

const mockHandleAddBatch = vi.fn();
const mockProducts = [
  {
    id: 1,
    name: 'حليب المراعي',
    barcode: '6131234567890',
    category: 'ألبان',
    buyPrice: 100,
    sellPrice: 120,
    shopStock: 10,
    warehouseStock: 20,
    minStock: 5,
    status: 'good',
  },
];

vi.mock('../hooks/useInventory', () => ({
  useInventory: () => ({
    products: mockProducts,
    stats: {
      totalProducts: 1,
      totalValuation: 3000,
      lowStockCount: 0,
      expiringCount: 0,
    },
    handleAddBatch: mockHandleAddBatch,
    handleDeleteBatch: vi.fn(),
    saveCellEdit: vi.fn(),
    handleUnpack: vi.fn(),
  }),
}));

vi.mock('../../../shared/notify', () => ({
  notify: {
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock('../../../shared/components/modals/ConfirmDialogProvider', () => ({
  useConfirmDialog: () => vi.fn().mockResolvedValue(true),
}));

vi.mock('../../../hooks/useBarcodeScanner', () => ({
  useBarcodeScanner: vi.fn(),
}));

// Mock unrelated heavyweight child screens outside the add-batch workflow
vi.mock('../components/ProductForm', () => ({
  ProductForm: () => null,
}));
vi.mock('../components/StockOperations', () => ({
  StockOperations: () => null,
}));
vi.mock('../components/BatchManager', () => ({
  BatchManager: () => null,
}));
vi.mock('../components/InventoryToolsModal', () => ({
  InventoryToolsModal: () => null,
}));
vi.mock('../sessions/pages/InventoryReportsPage', () => ({
  InventoryReportsPage: () => null,
}));
vi.mock('../components/StockAdjustmentModal', () => ({
  StockAdjustmentModal: () => null,
}));

// Mock framer-motion animations
vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
      <div {...props}>{children}</div>
    ),
    tr: ({ children, ...props }: React.HTMLAttributes<HTMLTableRowElement>) => (
      <tr {...props}>{children}</tr>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

describe('INV-CLEAN-1: Add-batch dialog behavior and validation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('validates quantity field empty, 0, negative, shows warehouse note, and submits valid quantity once', () => {
    render(<InventoryModule />);

    // 1. Open the product row action menu and click "إضافة دفعة"
    const rowMenuBtn = screen.getByTitle('المزيد من الإجراءات');
    expect(rowMenuBtn).toBeDefined();
    fireEvent.click(rowMenuBtn);

    const addBatchMenuItem = screen.getByText('إضافة دفعة');
    fireEvent.click(addBatchMenuItem);

    // 2. Dialog is now open
    expect(screen.getByText('إضافة دفعة جديدة (FEFO)')).toBeDefined();

    // 3. Assert the blue note about warehouse balance is visible
    expect(
      screen.getByText(/ملاحظة: إضافة دفعة جديدة تزيد رصيد المستودع تلقائياً بمقدار الكمية المحددة/)
    ).toBeDefined();

    // 4. Assert quantity field starts EMPTY
    const qtyInput = screen.getByPlaceholderText('أدخل الكمية') as HTMLInputElement;
    expect(qtyInput.value).toBe('');

    const saveButton = screen.getByText('حفظ الدفعة');

    // 5. Submitting empty quantity -> handleAddBatch NOT called, notify.error called
    fireEvent.click(saveButton);
    expect(mockHandleAddBatch).not.toHaveBeenCalled();
    expect(notify.error).toHaveBeenCalledWith('يرجى إدخال كمية صحيحة أكبر من الصفر');

    // 6. Submitting 0 quantity -> handleAddBatch NOT called, notify.error called
    vi.clearAllMocks();
    fireEvent.change(qtyInput, { target: { value: '0' } });
    fireEvent.click(saveButton);
    expect(mockHandleAddBatch).not.toHaveBeenCalled();
    expect(notify.error).toHaveBeenCalledWith('يرجى إدخال كمية صحيحة أكبر من الصفر');

    // 7. Submitting negative quantity (-5) -> handleAddBatch NOT called, notify.error called
    vi.clearAllMocks();
    fireEvent.change(qtyInput, { target: { value: '-5' } });
    fireEvent.click(saveButton);
    expect(mockHandleAddBatch).not.toHaveBeenCalled();
    expect(notify.error).toHaveBeenCalledWith('يرجى إدخال كمية صحيحة أكبر من الصفر');

    // 8. Entering valid quantity (7) -> handleAddBatch called ONCE
    vi.clearAllMocks();
    fireEvent.change(qtyInput, { target: { value: '7' } });
    fireEvent.click(saveButton);
    expect(mockHandleAddBatch).toHaveBeenCalledTimes(1);
    expect(mockHandleAddBatch).toHaveBeenCalledWith(
      1,
      expect.objectContaining({
        qty: 7,
      })
    );
  });
});
