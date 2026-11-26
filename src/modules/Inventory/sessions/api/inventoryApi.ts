import { apiFetch } from '../../../../api/client';
import { DEFAULT_LOW_STOCK_THRESHOLD } from '../../constants';
import type {
  InventorySession,
  SessionDetail,
  LowStockProduct,
  Adjustment,
  NewSessionDraft,
  SubmitSessionError,
} from '../types';
import { enqueue } from '../../../../db/outbox';
import { useStore } from '../../../../store/useStore';
import { getProductThreshold } from '../logic/lowStock';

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
    const res = await apiFetch<{
      count: number;
      items?: Array<
        Partial<LowStockProduct> & { category?: string; buyPrice?: number; sellPrice?: number }
      >;
      products?: LowStockProduct[];
    }>('/api/reports/low-stock');
    const list = res.items || res.products || [];
    return list.map(p => {
      const shopStock = p.shopStock || 0;
      const warehouseStock = p.warehouseStock || 0;
      const totalStock = shopStock + warehouseStock;
      const minStock =
        typeof p.minStock === 'number' && p.minStock > 0 ? p.minStock : DEFAULT_LOW_STOCK_THRESHOLD;
      const deficit = Math.max(0, minStock - totalStock);
      return {
        id: Number(p.id),
        name: p.name || '',
        barcode: p.barcode || '',
        category: p.category || undefined,
        shopStock,
        warehouseStock,
        minStock,
        totalStock,
        deficit,
      };
    });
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

    // Optimistic local state update so Inventory reflects the counted quantities immediately
    const storeState = useStore.getState();
    const localProduct = storeState.products.find(p => Number(p.id) === Number(payload.productId));
    if (localProduct) {
      const nextShop = payload.countedShop ?? localProduct.shopStock ?? 0;
      const nextWarehouse = payload.countedWarehouse ?? localProduct.warehouseStock ?? 0;
      if (nextShop !== localProduct.shopStock || nextWarehouse !== localProduct.warehouseStock) {
        const total = nextShop + nextWarehouse;
        const threshold = getProductThreshold(localProduct);
        const status = total === 0 ? 'out' : total <= threshold ? 'low' : 'good';
        await storeState.upsertProduct({
          ...localProduct,
          shopStock: nextShop,
          warehouseStock: nextWarehouse,
          status,
        });
      }
    }

    // Optimistic return (the real response happens in background)
    return { ok: true, duplicate: false, adjustment: null };
  },

  submitSession: async (
    draft: NewSessionDraft,
    onProgress?: (completed: number, total: number) => void
  ): Promise<{ success: boolean; errors: SubmitSessionError[] }> => {
    const rowsToSubmit = draft.rows;
    let completed = 0;
    const errors: SubmitSessionError[] = [];

    for (const row of rowsToSubmit) {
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
        if (onProgress) onProgress(completed, rowsToSubmit.length);
      } catch (err) {
        errors.push({ row, error: err });
      }
    }

    return { success: errors.length === 0, errors };
  },
};
