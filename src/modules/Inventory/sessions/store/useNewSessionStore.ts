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
  loadDraft: (sessionId: string) => Promise<void>;
  addProduct: (product: Product) => void;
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
    const newDraft: NewSessionDraft = {
      sessionId: `sess-${uuid()}`,
      reason,
      createdBy,
      rows: [],
      status: 'draft',
    };
    set({ draft: newDraft, submitProgress: null, submitErrors: [] });
    await db.inventorySessionDrafts.put(newDraft);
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
    const newDraft = { ...draft, reason };
    set({ draft: newDraft });
    await db.inventorySessionDrafts.put(newDraft);
  },

  addProduct: async (product: Product) => {
    const draft = get().draft;
    if (!draft) return;

    const prodId = Number(product.id);
    const existingIndex = draft.rows.findIndex((r: CountRow) => r.productId === prodId);
    const existingRow = existingIndex !== -1 ? draft.rows[existingIndex] : undefined;

    // If product is already in the count list, increment countedShop by 1 (e.g. repeated barcode scan)
    if (existingRow) {
      const newCountedShop = (existingRow.countedShop || 0) + 1;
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
      const newDraft = { ...draft, rows: newRows };
      set({ draft: newDraft, searchTerm: '' });
      await db.inventorySessionDrafts.put(newDraft);
      return;
    }

    const unitCost = product.buyPrice || 0;
    const oldShop = product.shopStock || 0;
    const oldWarehouse = product.warehouseStock || 0;

    const newRow: CountRow = {
      productId: prodId,
      productName: product.name,
      barcode: product.barcode || '',
      oldShop,
      oldWarehouse,
      countedShop: oldShop,
      countedWarehouse: oldWarehouse,
      diffShop: 0,
      diffWarehouse: 0,
      valueDiff: 0,
      unitCost,
    };

    const newDraft = { ...draft, rows: [newRow, ...draft.rows] };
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

    const newDraft = { ...draft, rows: newRows };
    set({ draft: newDraft });
    await db.inventorySessionDrafts.put(newDraft);
  },

  removeRow: async (productId: number) => {
    const draft = get().draft;
    if (!draft) return;

    const newDraft = {
      ...draft,
      rows: draft.rows.filter((r: CountRow) => r.productId !== productId),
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

    if (result.success) {
      await get().clearDraft();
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
