import { create, type StateCreator } from 'zustand';
import { uuid } from '../../../../lib/uuid';
import type { NewSessionDraft, CountRow, SubmitSessionError } from '../types';
import type { Product } from '../../../../shared/types';
import { db } from '../../../../db/database';
import { inventoryApi } from '../api/inventoryApi';
import { computeAdjustment } from '../logic/calcAdjustment';

export interface NewSessionState {
  draft: NewSessionDraft | null;
  searchTerm: string;
  submitProgress: { completed: number; total: number } | null;
  submitErrors: SubmitSessionError[];

  // Actions
  setSearchTerm: (term: string) => void;
  startSession: (createdBy: string, reason?: string) => void;
  initDraft: (createdBy: string, defaultReason?: string) => Promise<void>;
  cleanupStaleDrafts: () => Promise<void>;
  loadDraft: (sessionId: string) => Promise<void>;
  addProduct: (product: Product, options?: { isScan?: boolean }) => void;
  updateCount: (
    productId: number,
    field: 'countedShop' | 'countedWarehouse',
    value: number
  ) => void;
  removeRow: (productId: number) => void;
  setReason: (reason: string) => void;
  submitSession: () => Promise<boolean>;
  clearDraft: () => Promise<void>;
}

const createNewSessionState: StateCreator<NewSessionState> = (set, get) => ({
  draft: null,
  searchTerm: '',
  submitProgress: null,
  submitErrors: [],

  setSearchTerm: (term: string) => set({ searchTerm: term }),

  startSession: async (createdBy: string, reason = '') => {
    const now = new Date().toISOString();
    const newDraft: NewSessionDraft = {
      sessionId: `sess-${uuid()}`,
      reason,
      createdBy,
      rows: [],
      status: 'draft',
      createdAt: now,
      updatedAt: now,
    };
    set({ draft: newDraft, submitProgress: null, submitErrors: [] });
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
      set({ draft: draft as NewSessionDraft });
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

  addProduct: async (product: Product, options?: { isScan?: boolean }) => {
    const draft = get().draft;
    if (!draft) return;

    const prodId = Number(product.id);
    const existingIndex = draft.rows.findIndex((r: CountRow) => r.productId === prodId);
    const existingRow = existingIndex !== -1 ? draft.rows[existingIndex] : undefined;

    const isScan = options?.isScan ?? false;

    // If product is already in the count list:
    if (existingRow) {
      // If scanned via barcode, increment count by 1; if picked from search, keep existing count
      const newCountedShop = isScan ? (existingRow.countedShop || 0) + 1 : existingRow.countedShop;

      const { diffShop, diffWarehouse, valueDiff } = computeAdjustment({
        oldShop: existingRow.oldShop,
        oldWarehouse: existingRow.oldWarehouse,
        countedShop: newCountedShop,
        countedWarehouse: existingRow.countedWarehouse,
        unitCost: existingRow.unitCost,
      });

      const updatedRow: CountRow = {
        ...existingRow,
        countedShop: newCountedShop,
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

    // Initial count: 1 if scanned for the first time by barcode scanner, oldShop if picked from list
    const initialCountedShop = isScan ? 1 : oldShop;

    const { diffShop, diffWarehouse, valueDiff } = computeAdjustment({
      oldShop,
      oldWarehouse,
      countedShop: initialCountedShop,
      countedWarehouse: oldWarehouse,
      unitCost,
    });

    const newRow: CountRow = {
      productId: prodId,
      productName: product.name,
      barcode: product.barcode || '',
      oldShop,
      oldWarehouse,
      countedShop: initialCountedShop,
      countedWarehouse: oldWarehouse,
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
    productId: number,
    field: 'countedShop' | 'countedWarehouse',
    value: number
  ) => {
    const draft = get().draft;
    if (!draft) return;

    const newRows = draft.rows.map((row: CountRow) => {
      if (row.productId === productId) {
        const val = Math.max(0, value || 0); // No negative stock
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

  removeRow: async (productId: number) => {
    const draft = get().draft;
    if (!draft) return;

    const newDraft = {
      ...draft,
      rows: draft.rows.filter((r: CountRow) => r.productId !== productId),
      updatedAt: new Date().toISOString(),
    };
    set({ draft: newDraft });
    await db.inventorySessionDrafts.put(newDraft);
  },

  submitSession: async () => {
    const draft = get().draft;
    if (!draft) return false;

    set({
      draft: { ...draft, status: 'submitting' },
      submitProgress: {
        completed: 0,
        total: draft.rows.length,
      },
    });

    const result = await inventoryApi.submitSession(draft, (completed, total) => {
      set({ submitProgress: { completed, total } });
    });

    if (result.success && !result.queuedOffline) {
      await get().clearDraft();
      return true;
    } else if (result.queuedOffline) {
      // Preserve local draft until server reconciles outbox job
      set({
        draft: { ...draft, status: 'draft', updatedAt: new Date().toISOString() },
        submitProgress: null,
        submitErrors: [],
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
      });
      return false;
    }
  },

  clearDraft: async () => {
    const draft = get().draft;
    if (draft) {
      await db.inventorySessionDrafts.delete(draft.sessionId);
    }
    set({ draft: null, submitProgress: null, submitErrors: [] });
  },
});

export const useNewSessionStore = create<NewSessionState>(createNewSessionState);
