import { StateCreator } from 'zustand';
import { AppState, AppUser } from '../storeTypes';
import {
  parseProduct,
  parseCustomer,
  parseLedgerEntry,
  parseDocument,
} from '../../shared/utils/parseProduct';
import { db } from '../../db/database';
import { logger } from '../../shared/utils/logger';
import { apiFetch } from '../../api/client';

const SETTINGS_STORAGE_KEY = 'superpos_settings';

const loadPersistedSettings = (): Record<string, unknown> => {
  try {
    if (typeof window !== 'undefined') {
      const stored = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (stored) {
        return JSON.parse(stored);
      }
    }
  } catch {
    // ignore storage errors
  }
  return {};
};

export const createSettingsSlice: StateCreator<
  AppState,
  [],
  [],
  AppState['settings'] extends unknown
    ? Pick<
        AppState,
        | 'settings'
        | 'users'
        | 'isTrainingMode'
        | 'isHydrated'
        | 'lastSyncTimestamp'
        | 'updateSettings'
        | 'saveSettingsToServer'
        | 'isDateLocked'
        | 'toggleTrainingMode'
        | 'setUsers'
        | 'triggerSyncUpdate'
        | 'loadData'
        | 'loadCoreData'
        | 'loadBackgroundData'
      >
    : never
> = (set, get) => ({
  settings: {
    ...loadPersistedSettings(),
    allowNegativeStock: (() => {
      try {
        if (typeof window !== 'undefined') {
          const stored = localStorage.getItem('younes_negstock');
          if (stored !== null) return JSON.parse(stored);
          const allStored = loadPersistedSettings();
          if (allStored.allowNegativeStock !== undefined) {
            return allStored.allowNegativeStock as boolean;
          }
        }
      } catch {
        // ignore storage errors
      }
      return true;
    })(),
    creditMarkupPct: (() => {
      const persisted = loadPersistedSettings();
      if (persisted.creditMarkupPct !== undefined && persisted.creditMarkupPct !== null) {
        return Number(persisted.creditMarkupPct);
      }
      return 5;
    })(),
  },
  isTrainingMode: false,
  isHydrated: false,
  users: [],
  lastSyncTimestamp: Date.now(),

  triggerSyncUpdate: () => set({ lastSyncTimestamp: Date.now() }),

  updateSettings: (newSettings: Partial<AppState['settings']>) => {
    if (newSettings.allowNegativeStock !== undefined && typeof window !== 'undefined') {
      try {
        localStorage.setItem('younes_negstock', JSON.stringify(newSettings.allowNegativeStock));
      } catch {
        // ignore storage errors
      }
    }
    set((state: AppState) => {
      const merged = { ...state.settings, ...newSettings };
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(merged));
        } catch {
          // ignore storage errors
        }
      }
      return {
        settings: merged,
      };
    });
  },

  saveSettingsToServer: async (settingsToSave?: Partial<AppState['settings']>) => {
    if (settingsToSave) {
      get().updateSettings(settingsToSave);
    }
    const currentSettings = get().settings;
    try {
      const res = await apiFetch<{ success: boolean; error?: string }>('/api/settings', {
        method: 'POST',
        body: JSON.stringify(currentSettings),
      });
      return !!res?.success;
    } catch (err) {
      logger.error('فشل في مزامنة الإعدادات مع الخادم:', err);
      return false;
    }
  },

  isDateLocked: (dateString: string) => {
    const lockDateStr = get().settings.lockDate;
    if (!lockDateStr) return false;
    const d1 = new Date(dateString).getTime();
    const d2 = new Date(lockDateStr).getTime();
    return d1 <= d2;
  },

  toggleTrainingMode: () => set((state: AppState) => ({ isTrainingMode: !state.isTrainingMode })),

  setUsers: (users: AppUser[]) => set({ users }),

  // Old monolithic load function (kept for backward compatibility during transition if needed)
  loadData: async () => {
    try {
      await get().loadCoreData();
      await get().loadBackgroundData();
    } catch (error) {
      logger.error('خطأ في تحميل البيانات من القاعدة:', error);
    }
  },

  // 1. Core Data: Load what is strictly needed for the POS screen to render immediately
  loadCoreData: async () => {
    try {
      const [products, customers, heldCarts] = await Promise.all([
        db.products.toArray(),
        db.customers.toArray(),
        db.heldCarts ? db.heldCarts.toArray() : Promise.resolve([]),
      ]);

      set({
        products: products.map(parseProduct),
        customers: customers.map(parseCustomer),
        heldCarts: heldCarts || [],
      });
    } catch (error) {
      logger.error('خطأ في تحميل البيانات الأساسية:', error);
    }
  },

  // 2. Background Data: Load heavy histories, ledgers, and procurement documents
  loadBackgroundData: async () => {
    try {
      const [
        transactions,
        ledger,
        documents,
        suppliers,
        purchaseOrders,
        supplierInvoices,
        draftInvoices,
      ] = await Promise.all([
        db.transactions.toArray(),
        db.ledger.toArray(),
        db.documents.toArray(),
        db.suppliers.toArray(),
        db.purchase_orders.toArray(),
        db.supplier_invoices.toArray(),
        // @ts-expect-error - draft_invoices is added in v3
        db.draft_invoices ? db.draft_invoices.toArray() : Promise.resolve([]),
      ]);

      set({
        transactions,
        ledger: ledger.map(parseLedgerEntry),
        documents: documents.map(parseDocument),
        suppliers,
        purchaseOrders,
        supplierInvoices,
        draftInvoices,
        isHydrated: true,
      });
    } catch (error) {
      logger.error('خطأ في تحميل بيانات الخلفية:', error);
    }
  },
});
