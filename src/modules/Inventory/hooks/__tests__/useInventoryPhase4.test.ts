import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import 'fake-indexeddb/auto';
import { useInventory } from '../useInventory';
import { useStore } from '../../../../store/useStore';
import { ProductsAPI, AppError } from '../../../../api/client';
import { enqueue } from '../../../../db/outbox';
import { useNewSessionStore } from '../../sessions/store/useNewSessionStore';
import { db as dexieDb } from '../../../../db/database';
import type { Product } from '../../../../shared/types';

vi.mock('../../../../db/outbox', () => ({
  enqueue: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../../../shared/components/modals/ConfirmDialogProvider', () => ({
  useConfirmDialog: () => vi.fn().mockResolvedValue(true),
}));

vi.mock('../../../../shared/notify', () => ({
  notify: {
    error: vi.fn(),
    warning: vi.fn(),
    success: vi.fn(),
    confirm: vi.fn().mockResolvedValue(false),
  },
}));

describe('Phase 4 Frontend Inventory Guards & Session Draft Preservation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('1. saveCellEdit preserves custom wholesalePrice when sellPrice changes without linkMargin and queues offline on status 0', async () => {
    const prod = {
      id: 901,
      name: 'زيت زيتون ممتاز',
      barcode: '6137799001',
      category: 'مواد غذائية',
      buyPrice: 700,
      sellPrice: 1000,
      wholesalePrice: 820,
      semiWholesalePrice: 890,
      linkMargin: false,
      shopStock: 15,
      warehouseStock: 0,
      minStock: 0,
      salesHistory: [],
      expiryBatches: [],
    } as unknown as Product;

    const upsertSpy = vi.fn().mockResolvedValue(undefined);
    useStore.setState({ products: [prod], upsertProduct: upsertSpy });

    const updateSpy = vi
      .spyOn(ProductsAPI, 'update')
      .mockResolvedValueOnce({
        success: true,
        product: {
          ...prod,
          sellPrice: 1100,
          wholesalePrice: 820,
          semiWholesalePrice: 890,
        } as Product,
      });

    const { result } = renderHook(() => useInventory());
    await act(async () => {
      const ok = await result.current.saveCellEdit(901, 'sellPrice', '1100');
      expect(ok).toBe(true);
    });

    expect(updateSpy).toHaveBeenCalledWith(
      901,
      expect.objectContaining({
        sellPrice: 1100,
        wholesalePrice: 820,
        semiWholesalePrice: 890,
      })
    );

    // Offline status 0 -> queues outbox instead of losing cell edit
    updateSpy.mockRejectedValueOnce(new AppError('Offline', 0));
    await act(async () => {
      const okOffline = await result.current.saveCellEdit(901, 'shopStock', '8');
      expect(okOffline).toBe(true);
    });
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ endpoint: '/api/products/901', method: 'PUT' })
    );
    expect(upsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({ id: 901, shopStock: 8, status: 'low' })
    );
  });

  it('2. handleAddBatch does NOT mask 400/500 server errors with whole-product PUT overwrite', async () => {
    const prod = {
      id: 902,
      name: 'عسل طبيعي',
      barcode: '6137799002',
      buyPrice: 1500,
      sellPrice: 2000,
      shopStock: 5,
      warehouseStock: 5,
      minStock: 5,
      salesHistory: [],
      expiryBatches: [],
    } as unknown as Product;

    useStore.setState({ products: [prod], upsertProduct: vi.fn() });
    const addBatchSpy = vi
      .spyOn(ProductsAPI, 'addBatch')
      .mockRejectedValueOnce(new AppError('Validation failed', 400));
    const updateSpy = vi.spyOn(ProductsAPI, 'update');

    const { result } = renderHook(() => useInventory());
    await act(async () => {
      const ok = await result.current.handleAddBatch(902, {
        batchNo: 'B-FAIL',
        expiryDate: '2027-01-01',
        qty: 5,
        location: 'shop',
      });
      expect(ok).toBe(false);
    });
    expect(addBatchSpy).toHaveBeenCalledTimes(1);
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it('3. useNewSessionStore preserves local draft in Dexie when queued offline', async () => {
    await dexieDb.inventorySessionDrafts.clear();
    useNewSessionStore.setState({
      draft: {
        sessionId: 'sess-offline-keep-1',
        createdBy: 'admin',
        reason: 'جرد',
        status: 'draft',
        rows: [
          {
            productId: 10,
            productName: 'دقيق',
            barcode: '111',
            oldShop: 10,
            oldWarehouse: 0,
            countedShop: 9,
            countedWarehouse: 0,
            diffShop: -1,
            diffWarehouse: 0,
            valueDiff: -100,
            unitCost: 100,
          },
        ],
      },
      submitProgress: null,
      submitErrors: [],
    });

    const fetchSpy = vi
      .spyOn(
        await import('../../sessions/api/inventoryApi').then(m => m.inventoryApi),
        'submitSession'
      )
      .mockResolvedValueOnce({ success: true, errors: [], queuedOffline: true });

    const ok = await useNewSessionStore.getState().submitSession();
    expect(ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(useNewSessionStore.getState().draft?.sessionId).toBe('sess-offline-keep-1');
    const persisted = await dexieDb.inventorySessionDrafts.get('sess-offline-keep-1');
    expect(persisted).toBeTruthy();
  });
});
