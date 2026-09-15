import { StateCreator } from 'zustand';
import { AppState, ArrayUpdater } from '../storeTypes';
import { LedgerEntry } from '../../shared/types';
import { FixedAsset, Loan, Expense, ExpenseTemplate } from '../../shared/types/treasury';
import { parseLedgerEntry } from '../../shared/utils/parseProduct';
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

  setFixedAssets: (updater: ArrayUpdater<FixedAsset>) =>
    set((state: AppState) => ({
      fixedAssets: typeof updater === 'function' ? updater(state.fixedAssets) : updater,
    })),

  setLoans: (updater: ArrayUpdater<Loan>) =>
    set((state: AppState) => ({
      loans: typeof updater === 'function' ? updater(state.loans) : updater,
    })),

  setExpenses: (updater: ArrayUpdater<Expense>) =>
    set((state: AppState) => ({
      expenses: typeof updater === 'function' ? updater(state.expenses) : updater,
    })),

  setExpenseTemplates: (updater: ArrayUpdater<ExpenseTemplate>) =>
    set((state: AppState) => ({
      expenseTemplates: typeof updater === 'function' ? updater(state.expenseTemplates) : updater,
    })),
});
