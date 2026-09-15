import { create } from 'zustand';
import { inventoryApi } from '../api/inventoryApi';
import type { InventorySession, SessionDetail, LowStockProduct } from '../types';
import { AppError } from '../../../../core/errors/AppError';

interface InventoryReportsState {
  sessions: InventorySession[];
  selectedSession: SessionDetail | null;
  lowStock: LowStockProduct[];

  loadingSessions: boolean;
  loadingSessionDetail: boolean;
  loadingLowStock: boolean;

  errorSessions: string | null;
  errorSessionDetail: string | null;
  errorLowStock: string | null;

  fetchSessions: () => Promise<void>;
  fetchSessionDetail: (id: string) => Promise<void>;
  fetchLowStock: () => Promise<void>;
  clearSelectedSession: () => void;
}

type InventoryReportsSet = (partial: Partial<InventoryReportsState>) => void;

export const useInventoryReportsStore = create<InventoryReportsState>(
  (set: InventoryReportsSet) => ({
    sessions: [],
    selectedSession: null,
    lowStock: [],

    loadingSessions: false,
    loadingSessionDetail: false,
    loadingLowStock: false,

    errorSessions: null,
    errorSessionDetail: null,
    errorLowStock: null,

    fetchSessions: async () => {
      set({ loadingSessions: true, errorSessions: null });
      try {
        const sessions = await inventoryApi.getInventorySessions();
        set({ sessions, loadingSessions: false });
      } catch (err) {
        const msg = err instanceof AppError ? err.message : 'Unknown error';
        set({ errorSessions: msg, loadingSessions: false });
      }
    },

    fetchSessionDetail: async (id: string) => {
      set({ loadingSessionDetail: true, errorSessionDetail: null });
      try {
        const detail = await inventoryApi.getSessionDetail(id);
        set({ selectedSession: detail, loadingSessionDetail: false });
      } catch (err) {
        const msg = err instanceof AppError ? err.message : 'Unknown error';
        set({ errorSessionDetail: msg, loadingSessionDetail: false });
      }
    },

    fetchLowStock: async () => {
      set({ loadingLowStock: true, errorLowStock: null });
      try {
        const products = await inventoryApi.getLowStock();
        set({ lowStock: products, loadingLowStock: false });
      } catch (err) {
        const msg = err instanceof AppError ? err.message : 'Unknown error';
        set({ errorLowStock: msg, loadingLowStock: false });
      }
    },

    clearSelectedSession: () => set({ selectedSession: null }),
  })
);
