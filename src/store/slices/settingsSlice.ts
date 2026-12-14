import { StateCreator } from 'zustand';
import toast from 'react-hot-toast';
import { AppState, AppUser } from '../storeTypes';
import {
  parseProduct,
  parseCustomer,
  parseLedgerEntry,
  parseDocument,
  parseLoan,
  parseFixedAsset,
  parseExpense,
  parseExpenseTemplate,
} from '../../shared/utils/parseProduct';
import { db } from '../../db/database';
import { logger } from '../../shared/utils/logger';
import { SettingsAPI } from '../../api/client';
import {
  parseSettings,
  parseBoolean,
  sanitizeSettingsForServer,
  DEFAULT_SETTINGS,
  VALID_NEGATIVE_STOCK_MODES,
  type NegativeStockMode,
} from '../../modules/Settings/parseSettings';

function mergeSettingsPatch(
  current: AppState['settings'],
  patch: Record<string, unknown>
): AppState['settings'] {
  const normalizedPatch: Record<string, unknown> = { ...patch };
  const hasMode = Object.prototype.hasOwnProperty.call(patch, 'negativeStockMode');
  const hasAllow = Object.prototype.hasOwnProperty.call(patch, 'allowNegativeStock');

  if (hasMode && typeof patch.negativeStockMode === 'string') {
    const trimmed = patch.negativeStockMode.trim() as NegativeStockMode;
    if (VALID_NEGATIVE_STOCK_MODES.has(trimmed)) {
      normalizedPatch.negativeStockMode = trimmed;
      normalizedPatch.allowNegativeStock = trimmed !== 'off';
    }
  } else if (hasAllow && !hasMode) {
    const allowed = parseBoolean(patch.allowNegativeStock, false);
    normalizedPatch.allowNegativeStock = allowed;
    normalizedPatch.negativeStockMode = allowed ? 'global' : 'off';
  }

  return parseSettings({ ...current, ...normalizedPatch });
}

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
        | 'saveSettings'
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
    ...DEFAULT_SETTINGS,
  },
  isTrainingMode: false,
  isHydrated: false,
  users: [],
  lastSyncTimestamp: Date.now(),

  triggerSyncUpdate: () => set({ lastSyncTimestamp: Date.now() }),

  updateSettings: (newSettings: Partial<AppState['settings']>) =>
    set((state: AppState) => {
      const prevSecrets =
        typeof state.settings._secrets === 'object' && state.settings._secrets !== null
          ? { ...(state.settings._secrets as Record<string, boolean>) }
          : {};
      const incomingSecrets =
        typeof newSettings._secrets === 'object' && newSettings._secrets !== null
          ? (newSettings._secrets as Record<string, boolean>)
          : {};
      return {
        settings: {
          ...mergeSettingsPatch(state.settings, newSettings),
          _secrets: { ...prevSecrets, ...incomingSecrets },
        },
      };
    }),

  saveSettings: async (newSettings: Partial<AppState['settings']>) => {
    try {
      const sanitized = sanitizeSettingsForServer(newSettings);
      const res = await SettingsAPI.saveSettings(sanitized);
      if (!res || !res.success) {
        const errMsg = res?.message || 'فشل حفظ الإعدادات على الخادم';
        toast.error(`تعذر حفظ الإعدادات: ${errMsg}`);
        return { success: false, error: errMsg };
      }
      const current = get().settings;
      const nextSecrets =
        typeof current._secrets === 'object' && current._secrets !== null
          ? { ...(current._secrets as Record<string, boolean>) }
          : {};
      if (typeof sanitized.geminiApiKey === 'string' && sanitized.geminiApiKey.trim()) {
        nextSecrets.geminiApiKey_set = true;
      }
      const updated = {
        ...mergeSettingsPatch(current, sanitized),
        _secrets: nextSecrets,
      };
      set({ settings: updated });
      toast.success('تم حفظ الإعدادات بنجاح');
      return { success: true };
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : 'خطأ في الاتصال بالخادم';
      toast.error(`تعذر حفظ الإعدادات: ${errMsg}`);
      return { success: false, error: errMsg };
    }
  },

  isDateLocked: (dateString: string) => {
    const lockDateStr = String(get().settings.lockDate || '').trim();
    if (!lockDateStr || !/^\d{4}-\d{2}-\d{2}$/.test(lockDateStr)) return false;
    const raw = String(dateString || '').trim();
    if (!raw) return false;
    if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
      return raw.slice(0, 10) <= lockDateStr;
    }
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) return false;
    const algiersYmd = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Algiers',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(parsed);
    return algiersYmd <= lockDateStr;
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

  // 2. Background Data: Load heavy histories, ledgers, and procurement documents (bounded in RAM)
  loadBackgroundData: async () => {
    const loadRecent = async <T>(
      table:
        | {
            orderBy?: (idx: string) => {
              reverse: () => { limit: (n: number) => { toArray: () => Promise<T[]> } };
            };
            toArray?: () => Promise<T[]>;
          }
        | undefined,
      maxRows: number
    ): Promise<T[]> => {
      if (!table) return [];
      try {
        if (typeof table.orderBy === 'function') {
          return await table.orderBy('date').reverse().limit(maxRows).toArray();
        }
      } catch {
        // Fallback when date index is not ready or in mocked Dexie tables
      }
      if (typeof table.toArray === 'function') {
        const rows = await table.toArray();
        return rows.length > maxRows ? rows.slice(-maxRows).reverse() : rows;
      }
      return [];
    };

    try {
      const [
        transactions,
        ledger,
        documents,
        suppliers,
        purchaseOrders,
        supplierInvoices,
        draftInvoices,
        loans,
        fixedAssets,
        expenses,
        expenseTemplates,
      ] = await Promise.all([
        loadRecent(db.transactions as never, 1000),
        loadRecent(db.ledger as never, 1000),
        loadRecent(db.documents as never, 2000),
        db.suppliers.toArray(),
        db.purchase_orders.toArray(),
        db.supplier_invoices.toArray(),
        // @ts-expect-error - draft_invoices is added in v3
        db.draft_invoices ? db.draft_invoices.toArray() : Promise.resolve([]),
        // Phase-4: load loans, fixed assets, expenses and templates from Dexie for offline availability
        db.loans ? db.loans.toArray() : Promise.resolve([]),
        db.fixedAssets ? db.fixedAssets.toArray() : Promise.resolve([]),
        db.expenses ? db.expenses.toArray() : Promise.resolve([]),
        db.expenseTemplates ? db.expenseTemplates.toArray() : Promise.resolve([]),
      ]);

      set({
        transactions,
        ledger: ledger.map(parseLedgerEntry),
        documents: documents.map(parseDocument),
        suppliers,
        purchaseOrders,
        supplierInvoices,
        draftInvoices,
        loans: loans.map(parseLoan),
        fixedAssets: fixedAssets.map(parseFixedAsset),
        expenses: expenses.map(parseExpense),
        expenseTemplates: expenseTemplates.map(parseExpenseTemplate),
        isHydrated: true,
      });
    } catch (error) {
      logger.error('خطأ في تحميل بيانات الخلفية:', error);
    }
  },
});
