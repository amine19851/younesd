import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getProductThreshold, isLowStock } from '../sessions/logic/lowStock';
import { calculateInventoryValuation } from '../../../core/financial/inventoryMath';
import { useNewSessionStore } from '../sessions/store/useNewSessionStore';
import { inventoryApi } from '../sessions/api/inventoryApi';
import { enqueue, flushOutbox, getQuarantinedItems, __resetForTests } from '../../../db/outbox';
import { db } from '../../../db/database';
import { AppError, ProductsAPI } from '../../../api/client';
import type { Product } from '../../../shared/types';

vi.mock('../../../api/client', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../api/client')>();
  return {
    ...actual,
    getApiBase: () => 'http://test.api',
    getApiToken: () => 'fake-token',
  };
});

vi.mock('../../../core/sync/syncEngine', () => ({
  syncEngine: {
    reconcileIds: vi.fn().mockResolvedValue(true),
    rollbackOutboxItem: vi.fn().mockResolvedValue(true),
    reconcileDocument: vi.fn().mockResolvedValue(true),
  },
}));

vi.mock('react-hot-toast', () => ({
  default: { error: vi.fn(), success: vi.fn() },
}));

describe('INV-360-W5: 360° Inventory Zero-Defect Contract Matrix (Frontend)', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    __resetForTests();
    await db.outbox.clear();
    await db.inventorySessionDrafts.clear();
    useNewSessionStore.setState({
      draft: null,
      searchTerm: '',
      submitProgress: null,
      submitErrors: [],
      submitConflict: null,
    });
    vi.stubGlobal('navigator', { onLine: true });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    await db.outbox.clear();
    await db.inventorySessionDrafts.clear();
  });

  it('Contract 1 (Owner Decision 3): minStock=0 explicitly disables low-stock alerts while null/undefined defaults to 10', () => {
    expect(getProductThreshold({ minStock: 0 })).toBe(0);
    expect(getProductThreshold({ minStock: undefined })).toBe(10);
    expect(getProductThreshold({ minStock: null as unknown as number })).toBe(10);
    expect(getProductThreshold({ minStock: 4 })).toBe(4);

    expect(isLowStock({ shopStock: 2, warehouseStock: 0, minStock: 0 })).toBe(false);
    expect(isLowStock({ shopStock: 0, warehouseStock: 0, minStock: 0 })).toBe(false);
    expect(isLowStock({ shopStock: 5, warehouseStock: 0, minStock: undefined })).toBe(true);
    expect(isLowStock({ shopStock: 12, warehouseStock: 0, minStock: undefined })).toBe(false);
  });

  it('Contract 2: calculateInventoryValuation excludes composites/deleted and separates negative stock liability from positive assets', () => {
    const products: Array<Partial<Product>> = [
      {
        id: 1,
        name: 'سلعة موجبة',
        barcode: '1001',
        category: 'عام',
        buyPrice: 100,
        sellPrice: 150,
        shopStock: 10,
        warehouseStock: 5,
        minStock: 2,
      },
      {
        id: 2,
        name: 'سلعة سالبة المحل وموجبة المستودع',
        barcode: '1002',
        category: 'عام',
        buyPrice: 200,
        sellPrice: 250,
        shopStock: -3,
        warehouseStock: 4,
        minStock: 2,
      },
      {
        id: 3,
        name: 'سلة مركّبة',
        barcode: '1003',
        category: 'عام',
        buyPrice: 500,
        sellPrice: 700,
        shopStock: 50,
        warehouseStock: 0,
        minStock: 0,
        metadata: { isComposite: true },
      },
      {
        id: 4,
        name: 'سلعة محذوفة',
        barcode: '1004',
        category: 'عام',
        buyPrice: 300,
        sellPrice: 400,
        shopStock: 20,
        warehouseStock: 0,
        minStock: 2,
        status: 'deleted',
      },
    ];

    const val = calculateInventoryValuation(products);
    // Positive units: (10+5)*100 + 4*200 = 1500 + 800 = 2300
    expect(val.totalCost).toBe(2300);
    // Negative liability: |-3| * 200 = 600
    expect(val.negativeLiabilityCost).toBe(600);
    expect(val.totalItems).toBe(2);
    expect(val.totalStockQty).toBe(19);
  });

  it('Contract 3 (Owner Decision 1): useNewSessionStore resolves 409 CONCURRENT_STOCK_CHANGE via variance rebase vs force overwrite', async () => {
    const product: Product = {
      id: 77,
      name: 'مياه معدنية',
      barcode: '613077',
      category: 'مشروبات',
      buyPrice: 30,
      sellPrice: 50,
      shopStock: 20,
      warehouseStock: 10,
      minStock: 5,
    };

    await useNewSessionStore.getState().startSession('مدير', 'جرد تعاقدي', 'shop');
    await useNewSessionStore.getState().addProduct(product, { isScan: false });
    // Count 23 in shop (net variance = +3 over baseShop 20)
    await useNewSessionStore.getState().updateCount(77, 'countedShop', 23);

    const firstRow = useNewSessionStore.getState().draft!.rows[0]!;
    const submitSpy = vi
      .spyOn(inventoryApi, 'submitSession')
      .mockResolvedValueOnce({
        success: false,
        queuedOffline: false,
        errors: [{ row: firstRow, error: new AppError('تعارض جرد', 409) }],
        conflictInfo: {
          message: 'تغير الرصيد أثناء الجرد',
          code: 'CONCURRENT_STOCK_CHANGE',
          conflicts: [
            {
              productId: 77,
              currentShop: 15, // 5 sold on POS during stocktake
              currentWarehouse: 10,
              baseShop: 20,
              baseWarehouse: 10,
            },
          ],
        },
      })
      .mockResolvedValueOnce({ success: true, errors: [], queuedOffline: false });

    vi.spyOn(ProductsAPI, 'getAll').mockResolvedValueOnce([
      { ...product, shopStock: 15, warehouseStock: 10 },
    ]);

    const firstOk = await useNewSessionStore.getState().submitSession();
    expect(firstOk).toBe(false);
    expect(useNewSessionStore.getState().submitConflict).not.toBeNull();

    // Resolve using Owner Decision 1 default `variance`: currentShop (15) + (+3) = 18!
    const secondOk = await useNewSessionStore
      .getState()
      .submitSession({ resolutionMode: 'variance' });
    expect(secondOk).toBe(true);
    expect(submitSpy).toHaveBeenCalledTimes(2);
    const secondCallDraft = submitSpy.mock.calls[1]?.[0];
    expect(secondCallDraft?.rows[0]?.countedShop).toBe(18);
    expect(secondCallDraft?.rows[0]?.oldShop).toBe(15);
    expect(useNewSessionStore.getState().submitConflict).toBeNull();
  });

  it('Contract 4: Outbox quarantines 409 DUPLICATE_BARCODE without silent loss while dropping idempotent DUPLICATE_PURCHASE', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('navigator', { onLine: false });

    await enqueue({
      endpoint: '/api/products',
      method: 'POST',
      payload: { name: 'منتج متعارض', barcode: '613DUP' },
      idempotencyKey: 'cm360-dup-bc',
    });
    await enqueue({
      endpoint: '/api/purchase',
      method: 'POST',
      payload: { supplierId: 'sup-1', products: [] },
      idempotencyKey: 'cm360-dup-pur',
    });

    vi.stubGlobal('navigator', { onLine: true });
    fetchMock
      .mockResolvedValueOnce({
        status: 409,
        ok: false,
        json: async () => ({ code: 'DUPLICATE_BARCODE', error: 'الباركود مستخدم مسبقاً' }),
      })
      .mockResolvedValueOnce({
        status: 409,
        ok: false,
        json: async () => ({ code: 'DUPLICATE_PURCHASE', error: 'عملية مكررة' }),
      });

    await flushOutbox();

    const quarantined = await getQuarantinedItems();
    expect(quarantined.some(q => q.idempotencyKey === 'cm360-dup-bc')).toBe(true);
    expect(quarantined.some(q => q.idempotencyKey === 'cm360-dup-pur')).toBe(false);
    expect(await db.outbox.where('idempotencyKey').equals('cm360-dup-pur').count()).toBe(0);
  });
});
