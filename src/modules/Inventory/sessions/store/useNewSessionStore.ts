import { create, type StateCreator } from 'zustand';
import { uuid } from '../../../../lib/uuid';
import type {
  NewSessionDraft,
  CountRow,
  SubmitSessionError,
  InventoryLocationScope,
  SubmitSessionConflictInfo,
} from '../types';
import type { Product } from '../../../../shared/types';
import { db } from '../../../../db/database';
import { inventoryApi } from '../api/inventoryApi';
import { computeAdjustment } from '../logic/calcAdjustment';
import { toProductMetadata } from '../../../../shared/utils/scaleBarcode';
import { ProductsAPI } from '../../../../api/client';
import { useStore } from '../../../../store/useStore';

export interface NewSessionState {
  draft: NewSessionDraft | null;
  searchTerm: string;
  submitProgress: { completed: number; total: number } | null;
  submitErrors: SubmitSessionError[];
  submitConflict: SubmitSessionConflictInfo | null;

  // Actions
  setSearchTerm: (term: string) => void;
  startSession: (
    createdBy: string,
    reason?: string,
    locationScope?: InventoryLocationScope
  ) => Promise<void>;
  initDraft: (createdBy: string, defaultReason?: string) => Promise<void>;
  cleanupStaleDrafts: () => Promise<void>;
  loadDraft: (sessionId: string) => Promise<void>;
  addProduct: (product: Product, options?: { isScan?: boolean; scanQty?: number }) => Promise<void>;
  updateCount: (
    productId: number | string,
    field: 'countedShop' | 'countedWarehouse',
    value: number
  ) => Promise<void>;
  removeRow: (productId: number | string) => Promise<void>;
  setReason: (reason: string) => Promise<void>;
  setLocationScope: (scope: InventoryLocationScope) => Promise<void>;
  submitSession: (options?: {
    force?: boolean;
    resolutionMode?: 'variance' | 'overwrite';
  }) => Promise<boolean>;
  clearDraft: () => Promise<void>;
}

const normalizeRowProductId = (id: number | string): number | string => {
  if (typeof id === 'number') return id;
  return /^\d+$/.test(String(id)) ? Number(id) : String(id);
};

const createNewSessionState: StateCreator<NewSessionState> = (set, get) => ({
  draft: null,
  searchTerm: '',
  submitProgress: null,
  submitErrors: [],
  submitConflict: null,

  setSearchTerm: (term: string) => set({ searchTerm: term }),

  startSession: async (
    createdBy: string,
    reason = '',
    locationScope: InventoryLocationScope = 'both'
  ) => {
    const now = new Date().toISOString();
    const newDraft: NewSessionDraft = {
      sessionId: `sess-${uuid()}`,
      reason,
      createdBy,
      locationScope,
      rows: [],
      status: 'draft',
      createdAt: now,
      updatedAt: now,
    };
    set({ draft: newDraft, submitProgress: null, submitErrors: [], submitConflict: null });
    await db.inventorySessionDrafts.put(newDraft);
  },

  cleanupStaleDrafts: async () => {
    try {
      const rawDrafts = (await db.inventorySessionDrafts.toArray()) as NewSessionDraft[];
      const now = Date.now();
      const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
      const currentSessionId = get().draft?.sessionId;
      for (const d of rawDrafts) {
        if (!d || !d.sessionId || d.sessionId === currentSessionId) continue;
        const createdTime = d.createdAt ? new Date(d.createdAt).getTime() : 0;
        const isStale = createdTime > 0 && now - createdTime > SEVEN_DAYS_MS;
        const isCompleted = d.status === 'submitting' || d.status === 'done';
        const isEmpty = !Array.isArray(d.rows) || d.rows.length === 0;
        if (isCompleted || (isEmpty && isStale)) {
          await db.inventorySessionDrafts.delete(d.sessionId);
        }
      }
    } catch (e) {
      console.warn('[useNewSessionStore] cleanupStaleDrafts failed:', e);
    }
  },

  initDraft: async (createdBy: string, defaultReason = 'جرد دوري') => {
    try {
      await get().cleanupStaleDrafts();
      const rawDrafts = (await db.inventorySessionDrafts.toArray()) as NewSessionDraft[];
      const activeDrafts = rawDrafts.filter(d => d.status === 'draft');
      if (activeDrafts.length > 0) {
        // Prioritize drafts with existing count rows, otherwise the latest draft
        const draftsWithRows = activeDrafts.filter(d => Array.isArray(d.rows) && d.rows.length > 0);
        const draftToLoad =
          draftsWithRows.length > 0
            ? draftsWithRows[draftsWithRows.length - 1]
            : activeDrafts[activeDrafts.length - 1];

        if (draftToLoad) {
          set({ draft: draftToLoad });
          return;
        }
      }
    } catch (err) {
      console.warn('[useNewSessionStore] failed to load existing draft:', err);
    }

    await get().startSession(createdBy, defaultReason);
  },

  loadDraft: async (sessionId: string) => {
    const draft = await db.inventorySessionDrafts.get(sessionId);
    if (draft) {
      set({ draft: draft as NewSessionDraft, submitConflict: null });
    }
  },

  setReason: async (reason: string) => {
    const draft = get().draft;
    if (!draft) return;
    const now = new Date().toISOString();
    const newDraft = { ...draft, reason, updatedAt: now };
    set({ draft: newDraft });
    await db.inventorySessionDrafts.put(newDraft);
  },

  setLocationScope: async (scope: InventoryLocationScope) => {
    const draft = get().draft;
    if (!draft) return;
    const updatedRows = draft.rows.map((row: CountRow) => {
      const countedShop = scope === 'warehouse' ? row.oldShop : row.countedShop;
      const countedWarehouse = scope === 'shop' ? row.oldWarehouse : row.countedWarehouse;
      const { diffShop, diffWarehouse, valueDiff } = computeAdjustment({
        oldShop: row.oldShop,
        oldWarehouse: row.oldWarehouse,
        countedShop,
        countedWarehouse,
        unitCost: row.unitCost,
      });
      return { ...row, countedShop, countedWarehouse, diffShop, diffWarehouse, valueDiff };
    });
    const newDraft: NewSessionDraft = {
      ...draft,
      locationScope: scope,
      rows: updatedRows,
      updatedAt: new Date().toISOString(),
    };
    set({ draft: newDraft });
    await db.inventorySessionDrafts.put(newDraft);
  },

  addProduct: async (product: Product, options?: { isScan?: boolean; scanQty?: number }) => {
    const draft = get().draft;
    if (!draft) return;
    if (
      product.status === 'deleted' ||
      product.status === 'archived' ||
      toProductMetadata(product.metadata).isComposite === true
    ) {
      return;
    }

    const prodId = normalizeRowProductId(product.id);
    const existingIndex = draft.rows.findIndex(
      (r: CountRow) => String(r.productId) === String(prodId)
    );
    const existingRow = existingIndex !== -1 ? draft.rows[existingIndex] : undefined;

    const isScan = options?.isScan ?? false;
    const scanStep =
      typeof options?.scanQty === 'number' &&
      Number.isFinite(options.scanQty) &&
      options.scanQty > 0
        ? options.scanQty
        : 1;
    const scope: InventoryLocationScope = draft.locationScope ?? 'both';

    // If product is already in the count list:
    if (existingRow) {
      const newCountedShop =
        isScan && scope !== 'warehouse'
          ? Number(((existingRow.countedShop || 0) + scanStep).toFixed(3))
          : existingRow.countedShop;
      const newCountedWarehouse =
        isScan && scope === 'warehouse'
          ? Number(((existingRow.countedWarehouse || 0) + scanStep).toFixed(3))
          : existingRow.countedWarehouse;

      const { diffShop, diffWarehouse, valueDiff } = computeAdjustment({
        oldShop: existingRow.oldShop,
        oldWarehouse: existingRow.oldWarehouse,
        countedShop: newCountedShop,
        countedWarehouse: newCountedWarehouse,
        unitCost: existingRow.unitCost,
      });

      const updatedRow: CountRow = {
        ...existingRow,
        countedShop: newCountedShop,
        countedWarehouse: newCountedWarehouse,
        diffShop,
        diffWarehouse,
        valueDiff,
      };

      const newRows = [...draft.rows];
      newRows[existingIndex] = updatedRow;
      const newDraft = { ...draft, rows: newRows, updatedAt: new Date().toISOString() };
      set({ draft: newDraft, searchTerm: '' });
      await db.inventorySessionDrafts.put(newDraft);
      return;
    }

    const unitCost = product.buyPrice || 0;
    const oldShop = product.shopStock || 0;
    const oldWarehouse = product.warehouseStock || 0;

    // Initial count: scanStep on first barcode scan in the active location, oldStock if picked manually
    const initialCountedShop = isScan && scope !== 'warehouse' ? scanStep : oldShop;
    const initialCountedWarehouse = isScan && scope === 'warehouse' ? scanStep : oldWarehouse;

    const { diffShop, diffWarehouse, valueDiff } = computeAdjustment({
      oldShop,
      oldWarehouse,
      countedShop: initialCountedShop,
      countedWarehouse: initialCountedWarehouse,
      unitCost,
    });

    const newRow: CountRow = {
      productId: prodId,
      productName: product.name,
      barcode: product.barcode || '',
      oldShop,
      oldWarehouse,
      countedShop: initialCountedShop,
      countedWarehouse: initialCountedWarehouse,
      diffShop,
      diffWarehouse,
      valueDiff,
      unitCost,
    };

    const newDraft = {
      ...draft,
      rows: [newRow, ...draft.rows],
      updatedAt: new Date().toISOString(),
    };
    set({ draft: newDraft, searchTerm: '' });
    await db.inventorySessionDrafts.put(newDraft);
  },

  updateCount: async (
    productId: number | string,
    field: 'countedShop' | 'countedWarehouse',
    value: number
  ) => {
    const draft = get().draft;
    if (!draft) return;

    const newRows = draft.rows.map((row: CountRow) => {
      if (String(row.productId) === String(productId)) {
        const val = Math.max(0, Number.isFinite(value) ? value : 0); // No negative stock
        const newRow = { ...row, [field]: val };

        const { diffShop, diffWarehouse, valueDiff } = computeAdjustment({
          oldShop: newRow.oldShop,
          oldWarehouse: newRow.oldWarehouse,
          countedShop: newRow.countedShop,
          countedWarehouse: newRow.countedWarehouse,
          unitCost: newRow.unitCost,
        });

        newRow.diffShop = diffShop;
        newRow.diffWarehouse = diffWarehouse;
        newRow.valueDiff = valueDiff;

        return newRow;
      }
      return row;
    });

    const newDraft = { ...draft, rows: newRows, updatedAt: new Date().toISOString() };
    set({ draft: newDraft });
    await db.inventorySessionDrafts.put(newDraft);
  },

  removeRow: async (productId: number | string) => {
    const draft = get().draft;
    if (!draft) return;

    const newDraft = {
      ...draft,
      rows: draft.rows.filter((r: CountRow) => String(r.productId) !== String(productId)),
      updatedAt: new Date().toISOString(),
    };
    set({ draft: newDraft });
    await db.inventorySessionDrafts.put(newDraft);
  },

  submitSession: async (options?: {
    force?: boolean;
    resolutionMode?: 'variance' | 'overwrite';
  }) => {
    let draft = get().draft;
    if (!draft) return false;

    const scope: InventoryLocationScope = draft.locationScope ?? 'both';
    if (options?.resolutionMode === 'variance') {
      // Owner Decision 1 (default): apply net counted variance onto latest stock so concurrent POS sales are preserved
      let latestProducts: Product[] = useStore.getState().products || [];
      try {
        if (typeof ProductsAPI?.getAll === 'function') {
          const fresh = await ProductsAPI.getAll();
          if (Array.isArray(fresh) && fresh.length > 0) {
            latestProducts = fresh;
          }
        }
      } catch {
        // fall back to store products
      }
      const conflictById = new Map<string, { currentShop?: number; currentWarehouse?: number }>();
      const conflicts = get().submitConflict?.conflicts || [];
      for (const c of conflicts) {
        if (c?.productId != null) {
          conflictById.set(String(c.productId), c);
        }
      }

      const rebasedRows = draft.rows.map((row: CountRow) => {
        const freshProd = latestProducts.find(p => String(p.id) === String(row.productId));
        const conflictEntry = conflictById.get(String(row.productId));
        const latestShop =
          conflictEntry?.currentShop !== undefined
            ? Number(conflictEntry.currentShop)
            : freshProd
              ? Number(freshProd.shopStock || 0)
              : row.oldShop;
        const latestWh =
          conflictEntry?.currentWarehouse !== undefined
            ? Number(conflictEntry.currentWarehouse)
            : freshProd
              ? Number(freshProd.warehouseStock || 0)
              : row.oldWarehouse;

        const nextShop =
          scope === 'warehouse'
            ? latestShop
            : Math.max(0, Number((latestShop + row.diffShop).toFixed(3)));
        const nextWh =
          scope === 'shop'
            ? latestWh
            : Math.max(0, Number((latestWh + row.diffWarehouse).toFixed(3)));

        const { diffShop, diffWarehouse, valueDiff } = computeAdjustment({
          oldShop: latestShop,
          oldWarehouse: latestWh,
          countedShop: nextShop,
          countedWarehouse: nextWh,
          unitCost: row.unitCost,
        });

        return {
          ...row,
          oldShop: latestShop,
          oldWarehouse: latestWh,
          countedShop: nextShop,
          countedWarehouse: nextWh,
          diffShop,
          diffWarehouse,
          valueDiff,
        };
      });

      draft = {
        ...draft,
        rows: rebasedRows,
        updatedAt: new Date().toISOString(),
      };
      await db.inventorySessionDrafts.put(draft);
    }

    set({
      draft: { ...draft, status: 'submitting' },
      submitProgress: {
        completed: 0,
        total: draft.rows.length,
      },
      submitConflict: null,
    });

    const forceOverwrite = options?.force === true || options?.resolutionMode === 'overwrite';
    const result = await inventoryApi.submitSession(
      draft,
      (completed, total) => {
        set({ submitProgress: { completed, total } });
      },
      forceOverwrite ? { force: true } : undefined
    );

    if (result.success && !result.queuedOffline) {
      await get().clearDraft();
      return true;
    } else if (result.queuedOffline) {
      // Preserve local draft until server reconciles outbox job
      set({
        draft: { ...draft, status: 'draft', updatedAt: new Date().toISOString() },
        submitProgress: null,
        submitErrors: [],
        submitConflict: null,
      });
      await db.inventorySessionDrafts.put({
        ...draft,
        status: 'draft',
        updatedAt: new Date().toISOString(),
      });
      return true;
    } else {
      set({
        draft: { ...draft, status: 'draft' },
        submitErrors: result.errors,
        submitConflict: result.conflictInfo ?? null,
      });
      return false;
    }
  },

  clearDraft: async () => {
    const draft = get().draft;
    if (draft) {
      await db.inventorySessionDrafts.delete(draft.sessionId);
    }
    set({ draft: null, submitProgress: null, submitErrors: [], submitConflict: null });
  },
});

export const useNewSessionStore = create<NewSessionState>(createNewSessionState);
