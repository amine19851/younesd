import { StateCreator } from 'zustand';
import { AppState, ArrayUpdater } from '../storeTypes';
import { LedgerEntry } from '../../shared/types';
import { FixedAsset, Loan, Expense, ExpenseTemplate } from '../../shared/types/treasury';
import {
  parseLedgerEntry,
  parseFixedAsset,
  parseLoan,
  parseExpense,
  parseExpenseTemplate,
} from '../../shared/utils/parseProduct';
import { safeBulkPut } from '../../db/repositories/repository';
import { db } from '../../db/database';

export const createTreasurySlice: StateCreator<
  AppState,
  [],
  [],
  AppState['setLedger'] extends unknown
    ? Pick<
        AppState,
        | 'ledger'
        | 'fixedAssets'
        | 'loans'
        | 'expenses'
        | 'expenseTemplates'
        | 'setLedger'
        | 'mergeLedgerDelta'
        | 'setFixedAssets'
        | 'setLoans'
        | 'setExpenses'
        | 'setExpenseTemplates'
      >
    : never
> = (set, get) => ({
  ledger: [],
  fixedAssets: [],
  loans: [],
  expenses: [],
  expenseTemplates: [],

  setLedger: async (updater: ArrayUpdater<LedgerEntry>) => {
    const nextLedger = typeof updater === 'function' ? updater(get().ledger) : updater;
    const parsedLedger = nextLedger.map(parseLedgerEntry);
    set({ ledger: parsedLedger });
    await safeBulkPut(db.ledger, parsedLedger, 'writing ledger to Dexie');
  },

  mergeLedgerDelta: async (entries: Partial<LedgerEntry>[]) => {
    const parsed = entries.filter(Boolean).map(e => parseLedgerEntry(e));
    if (parsed.length === 0) return;
    set((state: AppState) => {
      const next = [...state.ledger];
      for (const entry of parsed) {
        const idx = next.findIndex(l => String(l.id) === String(entry.id));
        if (idx !== -1) next[idx] = entry;
        else next.unshift(entry);
      }
      next.sort(
        (a, b) =>
          String(b.date || '').localeCompare(String(a.date || '')) ||
          String(b.id || '').localeCompare(String(a.id || ''))
      );
      return { ledger: next.length > 1000 ? next.slice(0, 1000) : next };
    });
    await safeBulkPut(db.ledger, parsed, 'merging ledger delta to Dexie');
  },

  setFixedAssets: async (updater: ArrayUpdater<FixedAsset>) => {
    const next = typeof updater === 'function' ? updater(get().fixedAssets) : updater;
    const parsed = next.map(parseFixedAsset);
    set({ fixedAssets: parsed });
    await safeBulkPut(db.fixedAssets, parsed, 'writing fixed assets to Dexie');
  },

  setLoans: async (updater: ArrayUpdater<Loan>) => {
    const next = typeof updater === 'function' ? updater(get().loans) : updater;
    const parsed = next.map(parseLoan);
    set({ loans: parsed });
    await safeBulkPut(db.loans, parsed, 'writing loans to Dexie');
  },

  setExpenses: async (updater: ArrayUpdater<Expense>) => {
    const next = typeof updater === 'function' ? updater(get().expenses) : updater;
    const parsed = next.map(parseExpense);
    set({ expenses: parsed });
    await safeBulkPut(db.expenses, parsed, 'writing expenses to Dexie');
  },

  setExpenseTemplates: async (updater: ArrayUpdater<ExpenseTemplate>) => {
    const next = typeof updater === 'function' ? updater(get().expenseTemplates) : updater;
    const parsed = next.map(parseExpenseTemplate);
    set({ expenseTemplates: parsed });
    await safeBulkPut(db.expenseTemplates, parsed, 'writing expense templates to Dexie');
  },
});
