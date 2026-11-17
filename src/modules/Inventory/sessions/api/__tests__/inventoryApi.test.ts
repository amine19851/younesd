import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { inventoryApi } from '../inventoryApi';
import type { NewSessionDraft } from '../../types';
import { apiFetch } from '../../../../../api/client';
import { enqueue } from '../../../../../db/outbox';
import { useStore } from '../../../../../store/useStore';
import type { Product } from '../../../../../shared/types';

vi.mock('../../../../../db/outbox', () => ({
  enqueue: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../../../../api/client', () => ({
  apiFetch: vi.fn(),
}));

describe('inventoryApi.submitSession', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('submits all rows including zero-difference rows to preserve full audit trail', async () => {
    const submitAdjustmentSpy = vi.spyOn(inventoryApi, 'submitAdjustment').mockResolvedValue({
      ok: true,
      duplicate: false,
      adjustment: null,
    });

    const draft: NewSessionDraft = {
      sessionId: 'sess-test-123',
      createdBy: 'auditor',
      reason: 'Periodic audit',
      status: 'draft',
      rows: [
        {
          productId: 1,
          productName: 'Product Matching Stock',
          barcode: '111',
          oldShop: 10,
          oldWarehouse: 5,
          countedShop: 10,
          countedWarehouse: 5,
          diffShop: 0,
          diffWarehouse: 0,
          valueDiff: 0,
          unitCost: 100,
        },
        {
          productId: 2,
          productName: 'Product With Discrepancy',
          barcode: '222',
          oldShop: 20,
          oldWarehouse: 0,
          countedShop: 18,
          countedWarehouse: 0,
          diffShop: -2,
          diffWarehouse: 0,
          valueDiff: -400,
          unitCost: 200,
        },
      ],
    };

    const progressCalls: Array<[number, number]> = [];
    const result = await inventoryApi.submitSession(draft, (completed, total) => {
      progressCalls.push([completed, total]);
    });

    expect(result.success).toBe(true);
    expect(result.errors).toHaveLength(0);
    // Both rows must be submitted so session history counts all audited items
    expect(submitAdjustmentSpy).toHaveBeenCalledTimes(2);
    expect(submitAdjustmentSpy).toHaveBeenNthCalledWith(1, {
      productId: 1,
      countedShop: 10,
      countedWarehouse: 5,
      reason: 'Periodic audit',
      created_by: 'auditor',
      sessionId: 'sess-test-123',
      idempotencyKey: 'sess-test-123:1',
    });
    expect(submitAdjustmentSpy).toHaveBeenNthCalledWith(2, {
      productId: 2,
      countedShop: 18,
      countedWarehouse: 0,
      reason: 'Periodic audit',
      created_by: 'auditor',
      sessionId: 'sess-test-123',
      idempotencyKey: 'sess-test-123:2',
    });

    expect(progressCalls).toEqual([
      [1, 2],
      [2, 2],
    ]);
  });

  it('queues adjustment and optimistically updates local product stock and status', async () => {
    const upsertProduct = vi.fn().mockResolvedValue(undefined);
    useStore.setState({
      products: [
        {
          id: 55,
          name: 'سكر 1كغ',
          barcode: '555',
          shopStock: 12,
          warehouseStock: 8,
          minStock: 5,
          buyPrice: 90,
          sellPrice: 120,
          category: 'عام',
          salesHistory: [],
          expiryBatches: [],
        } as unknown as Product,
      ],
      upsertProduct,
    });

    const res = await inventoryApi.submitAdjustment({
      productId: 55,
      countedShop: 0,
      countedWarehouse: 0,
      reason: 'جرد فعلي',
      created_by: 'admin',
      sessionId: 'sess-opt-1',
      idempotencyKey: 'sess-opt-1:55',
    });

    expect(res.ok).toBe(true);
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: '/inventory/adjust',
        method: 'POST',
        idempotencyKey: 'sess-opt-1:55',
      })
    );
    expect(upsertProduct).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 55,
        shopStock: 0,
        warehouseStock: 0,
        status: 'out',
      })
    );
  });

  it('fetches sessions, session details, and normalizes low stock products', async () => {
    vi.mocked(apiFetch)
      .mockResolvedValueOnce({
        count: 1,
        sessions: [{ sessionId: 'S-1', reason: 'جرد', createdBy: 'admin', itemCount: 2 }],
      })
      .mockResolvedValueOnce({
        sessionId: 'S-1',
        reason: 'جرد',
        adjustments: [],
      })
      .mockResolvedValueOnce({
        count: 1,
        items: [
          {
            id: 7,
            name: 'زيت',
            barcode: '777',
            shopStock: 2,
            warehouseStock: 1,
            minStock: 10,
          },
        ],
      });

    const sessions = await inventoryApi.getInventorySessions();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.sessionId).toBe('S-1');

    const detail = await inventoryApi.getSessionDetail('S-1');
    expect(detail.sessionId).toBe('S-1');

    const lowStock = await inventoryApi.getLowStock();
    expect(lowStock).toEqual([
      expect.objectContaining({
        id: 7,
        name: 'زيت',
        totalStock: 3,
        deficit: 7,
      }),
    ]);
  });
});
