import { StateCreator } from 'zustand';
import { AppState, ArrayUpdater } from '../storeTypes';
import { Supplier, PurchaseOrder, SupplierInvoice } from '../../data/procurementTypes';
import { ErpDocument } from '../../shared/types';
import { safeBulkPut } from '../../db/repositories/repository';
import { db } from '../../db/database';

export const createProcurementSlice: StateCreator<
  AppState,
  [],
  [],
  AppState['setSuppliers'] extends unknown
    ? Pick<
        AppState,
        | 'suppliers'
        | 'purchaseOrders'
        | 'supplierInvoices'
        | 'supplierReturns'
        | 'setSuppliers'
        | 'setPurchaseOrders'
        | 'setSupplierInvoices'
        | 'setSupplierReturns'
      >
    : never
> = (set, get) => ({
  suppliers: [],
  purchaseOrders: [],
  supplierInvoices: [],
  supplierReturns: [],

  setSuppliers: async (updater: ArrayUpdater<Supplier>) => {
    const nextSuppliers = typeof updater === 'function' ? updater(get().suppliers) : updater;
    set({ suppliers: nextSuppliers });
    await safeBulkPut(db.suppliers, nextSuppliers, 'writing suppliers to Dexie');
  },

  setPurchaseOrders: async (updater: ArrayUpdater<PurchaseOrder>) => {
    const next = typeof updater === 'function' ? updater(get().purchaseOrders) : updater;
    set({ purchaseOrders: next });
    await safeBulkPut(db.purchase_orders, next, 'writing POs to Dexie');
  },

  setSupplierInvoices: async (updater: ArrayUpdater<SupplierInvoice>) => {
    const next = typeof updater === 'function' ? updater(get().supplierInvoices) : updater;
    set({ supplierInvoices: next });
    await safeBulkPut(db.supplier_invoices, next, 'writing supplier invoices to Dexie');
  },

  setSupplierReturns: async (updater: ArrayUpdater<ErpDocument>) => {
    const next = typeof updater === 'function' ? updater(get().supplierReturns) : updater;
    set({ supplierReturns: next });
    await safeBulkPut(db.documents, next, 'writing supplier returns to Dexie');
  },
});
