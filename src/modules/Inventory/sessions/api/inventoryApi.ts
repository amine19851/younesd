import { apiFetch } from '../../../../api/client';
import type {
  InventorySession,
  SessionDetail,
  LowStockProduct,
  Adjustment,
  NewSessionDraft,
  CountRow,
  SubmitSessionError,
} from '../types';
import { enqueue } from '../../../../db/outbox';

export const inventoryApi = {
  getInventorySessions: async (): Promise<InventorySession[]> => {
    const res = await apiFetch<{ count: number; sessions: InventorySession[] }>(
      '/api/inventory/sessions'
    );
    return res.sessions;
  },

  getSessionDetail: async (sessionId: string): Promise<SessionDetail> => {
    return await apiFetch<SessionDetail>(
      `/api/inventory/sessions/${encodeURIComponent(sessionId)}`
    );
  },

  getLowStock: async (): Promise<LowStockProduct[]> => {
    const res = await apiFetch<{ count: number; products: LowStockProduct[] }>(
      '/api/inventory/low-stock'
    );
    return res.products;
  },

  submitAdjustment: async (payload: {
    productId: number;
    countedShop?: number;
    countedWarehouse?: number;
    reason?: string;
    created_by?: string;
    sessionId?: string;
    idempotencyKey: string;
  }): Promise<{ ok: boolean; duplicate: boolean; adjustment: Adjustment | null }> => {
    // Offline-first: queue the adjustment
    await enqueue({
      endpoint: '/inventory/adjust',
      method: 'POST',
      payload,
      idempotencyKey: payload.idempotencyKey,
    });
    // Optimistic return (the real response happens in background)
    return { ok: true, duplicate: false, adjustment: null };
  },

  submitSession: async (
    draft: NewSessionDraft,
    onProgress?: (completed: number, total: number) => void
  ): Promise<{ success: boolean; errors: SubmitSessionError[] }> => {
    const validRows = draft.rows.filter((r: CountRow) => r.diffShop !== 0 || r.diffWarehouse !== 0);
    let completed = 0;
    const errors: SubmitSessionError[] = [];

    for (const row of validRows) {
      try {
        await inventoryApi.submitAdjustment({
          productId: row.productId,
          countedShop: row.countedShop,
          countedWarehouse: row.countedWarehouse,
          reason: draft.reason,
          created_by: draft.createdBy,
          sessionId: draft.sessionId,
          idempotencyKey: `${draft.sessionId}:${row.productId}`,
        });
        completed++;
        if (onProgress) onProgress(completed, validRows.length);
      } catch (err) {
        errors.push({ row, error: err });
      }
    }

    return { success: errors.length === 0, errors };
  },
};
