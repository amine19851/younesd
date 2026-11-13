import { describe, it, expect, vi, beforeEach } from 'vitest';
import { inventoryApi } from '../inventoryApi';
import type { NewSessionDraft } from '../../types';

vi.mock('../../../../db/outbox', () => ({
  enqueue: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../../../api/client', () => ({
  apiFetch: vi.fn(),
}));

describe('inventoryApi.submitSession', () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
});
