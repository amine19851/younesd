import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import 'fake-indexeddb/auto';
import { ProductPicker } from '../sessions/components/ProductPicker';
import { NewSessionHeader } from '../sessions/components/NewSessionHeader';
import { SubmitProgress } from '../sessions/components/SubmitProgress';
import { useNewSessionStore } from '../sessions/store/useNewSessionStore';
import { inventoryApi } from '../sessions/api/inventoryApi';
import { calculateInventoryValuation } from '../../../core/financial/inventoryMath';
import { StockLedgerTab } from '../components/stockOps/StockLedgerTab';
import { StockValuationTab } from '../components/stockOps/StockValuationTab';
import { BatchManager } from '../components/BatchManager';
import { ConfirmDialogProvider } from '../../../shared/components/modals/ConfirmDialogProvider';
import { useStore } from '../../../store/useStore';
import { db } from '../../../db/database';
import { AppError, InventoryAPI, ProductsAPI } from '../../../api/client';
import { notify } from '../../../shared/notify';
import type { Product } from '../../../shared/types';

vi.mock('../../../shared/notify', () => ({
  notify: {
    warning: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
    confirm: vi.fn().mockResolvedValue(true),
  },
  notifyError: vi.fn(),
}));

vi.mock('../../../shared/utils/audioUtils', () => ({
  posSounds: {
    playError: vi.fn(),
    playSuccess: vi.fn(),
    playAdd: vi.fn(),
  },
}));

describe('INV-360-W3: Sessions, Operations, Valuation & Ledger Guards', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    await db.inventorySessionDrafts.clear();
    useNewSessionStore.setState({
      draft: null,
      searchTerm: '',
      submitProgress: null,
      submitErrors: [],
      submitConflict: null,
    });
    useStore.setState({
      products: [],
      currentUser: {
        id: 1,
        username: 'admin',
        fullName: 'مدير المتجر',
        role: { id: 1, name: 'admin', permissions: ['*'] },
      } as unknown as ReturnType<typeof useStore.getState>['currentUser'],
      upsertProduct: vi.fn().mockResolvedValue(undefined),
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. ProductPicker does NOT double-add on typing barcode and adds pack units once on Enter while excluding composites', async () => {
    const water: Product = {
      id: 10,
      name: 'ماء معدني 1.5ل',
      barcode: '6131111111111',
      wholesaleBarcode: '6132222222222',
      unitsPerPack: 6,
      category: 'مشروبات',
      buyPrice: 30,
      sellPrice: 40,
      shopStock: 12,
      warehouseStock: 24,
      minStock: 6,
      metadata: {
        packTiers: [{ barcode: '6133333333333', label: 'حزمة 12', units: 12 }],
      },
    };
    const compositeMeal: Product = {
      id: 11,
      name: 'وجبة عائلية',
      barcode: '6134444444444',
      category: 'وجبات',
      buyPrice: 100,
      sellPrice: 200,
      shopStock: 0,
      warehouseStock: 0,
      minStock: 0,
      metadata: { isComposite: true, components: [{ productId: 10, quantity: 1 }] },
    };
    useStore.setState({ products: [water, compositeMeal] });
    await useNewSessionStore.getState().startSession('مدير', 'جرد', 'both');

    render(<ProductPicker />);
    const input = screen.getByPlaceholderText(/ابحث بالاسم أو امسح الباركود/i);

    // Typing exact barcode should NOT auto-add via useEffect
    fireEvent.change(input, { target: { value: '6131111111111' } });
    expect(useNewSessionStore.getState().draft?.rows).toHaveLength(0);

    // Pressing Enter adds exactly +1
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
    });
    expect(useNewSessionStore.getState().draft?.rows[0]?.countedShop).toBe(1);

    // Scanning/entering wholesale carton barcode adds +6 (total 7)
    fireEvent.change(input, { target: { value: '6132222222222' } });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
    });
    expect(useNewSessionStore.getState().draft?.rows[0]?.countedShop).toBe(7);

    // Pack tier barcode adds +12 (total 19)
    fireEvent.change(input, { target: { value: '6133333333333' } });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
    });
    expect(useNewSessionStore.getState().draft?.rows[0]?.countedShop).toBe(19);

    // Composite barcode is ignored
    fireEvent.change(input, { target: { value: '6134444444444' } });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
    });
    expect(useNewSessionStore.getState().draft?.rows).toHaveLength(1);
  });

  it('2. useNewSessionStore handles 409 conflict with Owner Decision 1 variance rebase (preserves concurrent POS sales) vs force overwrite', async () => {
    const milk: Product = {
      id: 21,
      name: 'حليب 1ل',
      barcode: '6135555555555',
      category: 'ألبان',
      buyPrice: 100,
      sellPrice: 120,
      shopStock: 10,
      warehouseStock: 5,
      minStock: 3,
    };
    useStore.setState({ products: [milk] });
    await useNewSessionStore.getState().startSession('مدير', 'جرد المحل', 'shop');
    await useNewSessionStore.getState().addProduct(milk, { isScan: false });
    // User counted 8 in shop (-2 shortage vs oldShop=10)
    await useNewSessionStore.getState().updateCount(21, 'countedShop', 8);

    // Server rejects with 409 because POS sold 3 units while counting (currentShop is now 7)
    const submitSpy = vi.spyOn(inventoryApi, 'submitSession').mockResolvedValueOnce({
      success: false,
      queuedOffline: false,
      errors: [
        { row: useNewSessionStore.getState().draft!.rows[0]!, error: new AppError('تعارض', 409) },
      ],
      conflictInfo: {
        message: 'تغيّر رصيد المحل أثناء الجرد',
        code: 'CONCURRENT_STOCK_CHANGE',
        conflicts: [
          { productId: 21, baseShop: 10, currentShop: 7, baseWarehouse: 5, currentWarehouse: 5 },
        ],
      },
    });

    const firstTry = await useNewSessionStore.getState().submitSession();
    expect(firstTry).toBe(false);
    expect(useNewSessionStore.getState().submitConflict).not.toBeNull();

    render(<SubmitProgress />);
    expect(screen.getByText(/تطبيق صافي الفارق على الرصيد الحالي/i)).toBeDefined();
    expect(screen.getByText(/فرض الكمية المعدودة حرفياً/i)).toBeDefined();

    vi.spyOn(ProductsAPI, 'getAll').mockResolvedValueOnce([
      { ...milk, shopStock: 7, warehouseStock: 5 },
    ]);
    submitSpy.mockResolvedValueOnce({ success: true, errors: [], queuedOffline: false });

    await act(async () => {
      fireEvent.click(screen.getByText(/تطبيق صافي الفارق على الرصيد الحالي/i));
    });

    await waitFor(() => expect(submitSpy).toHaveBeenCalledTimes(2));
    // Rebased draft: currentShop (7) + netDiff (-2) = 5! Concurrent POS sale of 3 units is preserved!
    const rebasedDraft = submitSpy.mock.calls[1]?.[0];
    expect(rebasedDraft?.rows[0]?.oldShop).toBe(7);
    expect(rebasedDraft?.rows[0]?.countedShop).toBe(5);
  });

  it('3. NewSessionHeader supports scope selection and discarding draft cleanly', async () => {
    await useNewSessionStore.getState().startSession('مدير', 'جرد قديم', 'both');
    const oldSessionId = useNewSessionStore.getState().draft!.sessionId;

    render(<NewSessionHeader onSessionComplete={vi.fn()} />);
    const scopeSelect = screen.getByLabelText('نطاق الجرد') as HTMLSelectElement;
    await act(async () => {
      fireEvent.change(scopeSelect, { target: { value: 'warehouse' } });
    });
    expect(useNewSessionStore.getState().draft?.locationScope).toBe('warehouse');

    await act(async () => {
      fireEvent.click(screen.getByTitle('تفريغ / إنهاء المسودة'));
    });
    await waitFor(() => {
      expect(useNewSessionStore.getState().draft?.sessionId).not.toBe(oldSessionId);
    });
  });

  it('4. calculateInventoryValuation separates negative stock liability and excludes composites/deleted; StockValuationTab shows liability banner', () => {
    const val = calculateInventoryValuation([
      {
        id: 1,
        name: 'منتج سالب المحل وموجب المستودع',
        category: 'بقالة',
        shopStock: -4,
        warehouseStock: 10,
        buyPrice: 100,
        sellPrice: 150,
      },
      {
        id: 2,
        name: 'وجبة مركبة',
        category: 'وجبات',
        shopStock: 50,
        warehouseStock: 0,
        buyPrice: 200,
        sellPrice: 300,
        metadata: { isComposite: true },
      },
      {
        id: 3,
        name: 'منتج محذوف',
        category: 'بقالة',
        shopStock: 20,
        warehouseStock: 0,
        buyPrice: 100,
        sellPrice: 150,
        status: 'deleted',
      },
    ]);

    expect(val.totalItems).toBe(1);
    expect(val.totalStockQty).toBe(10);
    expect(val.totalCost).toBe(1000);
    expect(val.negativeLiabilityCost).toBe(400);

    render(
      <StockValuationTab
        valuationData={{
          totalValue: 1000,
          totalQty: 10,
          negativeLiabilityValue: 400,
          categoryBreakdown: { بقالة: { qty: 10, value: 1000 } },
        }}
        isValuationLoading={false}
        onRefreshValuation={vi.fn()}
      />
    );
    expect(screen.getByText(/التزام المخزون السالب/i)).toBeDefined();
    expect(screen.getByText(/400/)).toBeDefined();
  });

  it('5. StockLedgerTab filters by location, searches voucher_ref, translates voucher types, and handles valuationRateCents safely', () => {
    render(
      <StockLedgerTab
        ledgerEntries={[
          {
            id: 1,
            posting_date: '2026-12-29T10:00:00Z',
            productName: 'سكر أبيض',
            productBarcode: '6130001',
            location: 'shop',
            qty_change: -2,
            valuation_rate: null,
            valuationRateCents: 9500,
            voucher_type: 'POS Sale',
            voucher_ref: 'DOC-SALE-77',
          },
          {
            id: 2,
            posting_date: '2026-12-29T11:00:00Z',
            productName: 'زيت طعام',
            productBarcode: '6130002',
            location: 'warehouse',
            qty_change: 20,
            valuation_rate: 600,
            voucher_type: 'Purchase Receipt',
            voucher_ref: 'PUR-88',
          },
        ]}
        isLedgerLoading={false}
        ledgerError={null}
        ledgerFilter="DOC-SALE-77"
        setLedgerFilter={vi.fn()}
        onRefreshLedger={vi.fn()}
      />
    );

    expect(screen.getByText('سكر أبيض')).toBeDefined();
    expect(screen.getByText('بيع كاشير')).toBeDefined();
    expect(screen.getByText('95 دج')).toBeDefined();
    expect(screen.queryByText('زيت طعام')).toBeNull();
  });

  it('6. BatchManager retries expired batch transfer with allowExpired: true after user confirmation on 409', async () => {
    const prodWithExpired: Product = {
      id: 301,
      name: 'جبن منتهي',
      barcode: '6137777',
      category: 'ألبان',
      buyPrice: 100,
      sellPrice: 130,
      shopStock: 0,
      warehouseStock: 5,
      minStock: 2,
      expiryBatches: [
        { batchNo: 'EXP-1', qty: 5, expiryDate: '2025-01-01', location: 'warehouse' },
      ],
    };
    useStore.setState({ products: [prodWithExpired] });

    const packUnpackSpy = vi
      .spyOn(InventoryAPI, 'packUnpack')
      .mockRejectedValueOnce(
        new AppError('الدفعة منتهية الصلاحية', 409, { code: 'EXPIRED_BATCH_TRANSFER_BLOCKED' })
      )
      .mockResolvedValueOnce({
        success: true,
        product: { ...prodWithExpired, shopStock: 5, warehouseStock: 0 },
      });

    render(
      <ConfirmDialogProvider>
        <BatchManager />
      </ConfirmDialogProvider>
    );

    const transferBtn = screen.getByRole('button', { name: /تحويل للمحل/i });
    await act(async () => {
      fireEvent.click(transferBtn);
    });

    await waitFor(() => expect(packUnpackSpy).toHaveBeenCalledTimes(2));
    expect(notify.confirm).toHaveBeenCalledTimes(1);
    expect(packUnpackSpy.mock.calls[1]?.[0]).toEqual(
      expect.objectContaining({ allowExpired: true, batchNumber: 'EXP-1' })
    );
  });
});
