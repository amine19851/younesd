import { StateCreator } from 'zustand';
import { AppState, ArrayUpdater } from '../storeTypes';
import { Customer, Transaction, HeldCart } from '../../shared/types';
import { parseCustomer } from '../../shared/utils/parseProduct';
import { safeBulkPut } from '../../db/repositories/repository';
import { db } from '../../db/database';
import { logger } from '../../shared/utils/logger';

export const createSalesSlice: StateCreator<
  AppState,
  [],
  [],
  AppState['setCustomers'] extends unknown
    ? Pick<
        AppState,
        | 'customers'
        | 'transactions'
        | 'heldCarts'
        | 'setCustomers'
        | 'mergeCustomersDelta'
        | 'setTransactions'
        | 'setHeldCarts'
      >
    : never
> = (set, get) => ({
  customers: [],
  transactions: [],
  heldCarts: [],

  setCustomers: async (updater: ArrayUpdater<Customer>, opts?: { persist?: boolean }) => {
    const nextCustomers = typeof updater === 'function' ? updater(get().customers) : updater;
    const parsedCustomers = nextCustomers.map(parseCustomer);
    set({ customers: parsedCustomers });
    if (opts?.persist !== false) {
      await safeBulkPut(db.customers, parsedCustomers, 'writing customers to Dexie');
    }
  },

  mergeCustomersDelta: async (
    changed: Partial<Customer>[],
    deletedIds: Array<string | number> = []
  ) => {
    const parsed = changed.filter(Boolean).map(c => parseCustomer(c));
    const delSet = new Set(deletedIds.map(String));
    set((state: AppState) => {
      const next = state.customers.filter(c => !delSet.has(String(c.id)));
      for (const cust of parsed) {
        const idx = next.findIndex(c => String(c.id) === String(cust.id));
        if (idx !== -1) next[idx] = cust;
        else next.push(cust);
      }
      return { customers: next };
    });
    if (parsed.length > 0) {
      await safeBulkPut(db.customers, parsed, 'merging customers delta to Dexie');
    }
    if (deletedIds.length > 0 && typeof db.customers.delete === 'function') {
      await Promise.all(
        deletedIds.map(id => {
          const numId = Number(id);
          return db.customers.delete((Number.isInteger(numId) ? numId : id) as never);
        })
      );
    }
  },

  setTransactions: async (updater: ArrayUpdater<Transaction>) => {
    const nextTransactions = typeof updater === 'function' ? updater(get().transactions) : updater;
    set({ transactions: nextTransactions });
    await safeBulkPut(db.transactions, nextTransactions, 'writing transactions to Dexie');
  },

  setHeldCarts: (updater: ArrayUpdater<HeldCart>) => {
    set((state: AppState) => {
      const nextCarts = typeof updater === 'function' ? updater(state.heldCarts) : updater;
      if (nextCarts === state.heldCarts) {
        return state;
      }
      Promise.resolve().then(async () => {
        try {
          await db.transaction('rw', db.heldCarts, async () => {
            await db.heldCarts.clear();
            if (nextCarts.length > 0) {
              const cartsToSave = nextCarts.map(c => ({
                ...c,
                id: c.id || `cart_${c.timestamp}_${Math.random().toString(36).substring(7)}`,
              }));
              await db.heldCarts.bulkPut(cartsToSave);
            }
          });
        } catch (error) {
          logger.error('Failed to sync held carts to Dexie', error);
        }
      });
      return { heldCarts: nextCarts };
    });
  },
});
