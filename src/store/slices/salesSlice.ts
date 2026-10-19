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
        | 'setTransactions'
        | 'setHeldCarts'
      >
    : never
> = (set, get) => ({
  customers: [],
  transactions: [],
  heldCarts: [],

  setCustomers: async (updater: ArrayUpdater<Customer>) => {
    const nextCustomers = typeof updater === 'function' ? updater(get().customers) : updater;
    const parsedCustomers = nextCustomers.map(parseCustomer);
    set({ customers: parsedCustomers });
    await safeBulkPut(db.customers, parsedCustomers, 'writing customers to Dexie');
  },

  setTransactions: async (updater: ArrayUpdater<Transaction>) => {
    const nextTransactions = typeof updater === 'function' ? updater(get().transactions) : updater;
    set({ transactions: nextTransactions });
    await safeBulkPut(db.transactions, nextTransactions, 'writing transactions to Dexie');
  },

  setHeldCarts: (updater: ArrayUpdater<HeldCart>) => {
    set((state: AppState) => {
      const nextCarts = typeof updater === 'function' ? updater(state.heldCarts) : updater;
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
