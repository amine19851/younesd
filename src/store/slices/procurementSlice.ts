import { StateCreator } from 'zustand';
import { AppState, ArrayUpdater, type PendingPurchaseDraft } from '../storeTypes';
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
        | 'pendingPurchaseDraft'
        | 'setSuppliers'
        | 'mergeSuppliersDelta'
        | 'setPurchaseOrders'
        | 'upsertPurchaseOrder'
        | 'setSupplierInvoices'
        | 'upsertSupplierInvoice'
        | 'setSupplierReturns'
        | 'setPendingPurchaseDraft'
        | 'clearPendingPurchaseDraft'
      >
    : never
> = (set, get) => ({
  suppliers: [],
  purchaseOrders: [],
  supplierInvoices: [],
  supplierReturns: [],
  pendingPurchaseDraft: null,

  setPendingPurchaseDraft: (draft: PendingPurchaseDraft | null) =>
    set({ pendingPurchaseDraft: draft }),

  clearPendingPurchaseDraft: () => set({ pendingPurchaseDraft: null }),

  setSuppliers: async (updater: ArrayUpdater<Supplier>) => {
    const nextSuppliers = typeof updater === 'function' ? updater(get().suppliers) : updater;
    set({ suppliers: nextSuppliers });
    await safeBulkPut(db.suppliers, nextSuppliers, 'writing suppliers to Dexie');
  },

  mergeSuppliersDelta: async (
    changed: Partial<Supplier>[],
    deletedIds: Array<string | number> = []
  ) => {
    const items = changed.filter((s): s is Supplier => Boolean(s && s.id !== undefined));
    const delSet = new Set(deletedIds.map(String));
    set((state: AppState) => {
      const next = state.suppliers.filter(s => !delSet.has(String(s.id)));
      for (const sup of items) {
        const idx = next.findIndex(s => String(s.id) === String(sup.id));
        if (idx !== -1) next[idx] = sup;
        else next.unshift(sup);
      }
      return { suppliers: next };
    });
    if (items.length > 0) {
      await safeBulkPut(db.suppliers, items, 'merging suppliers delta to Dexie');
    }
    if (deletedIds.length > 0 && typeof db.suppliers.delete === 'function') {
      await Promise.all(deletedIds.map(id => db.suppliers.delete(id as never)));
    }
  },

  setPurchaseOrders: async (updater: ArrayUpdater<PurchaseOrder>) => {
    const next = typeof updater === 'function' ? updater(get().purchaseOrders) : updater;
    set({ purchaseOrders: next });
    await safeBulkPut(db.purchase_orders, next, 'writing POs to Dexie');
  },

  upsertPurchaseOrder: async (po: PurchaseOrder) => {
    if (!po || !po.id) return;
    set((state: AppState) => {
      const idx = state.purchaseOrders.findIndex(p => String(p.id) === String(po.id));
      const next = [...state.purchaseOrders];
      if (idx !== -1) next[idx] = po;
      else next.unshift(po);
      return { purchaseOrders: next };
    });
    await safeBulkPut(db.purchase_orders, [po], 'upserting PO to Dexie');
  },

  setSupplierInvoices: async (updater: ArrayUpdater<SupplierInvoice>) => {
    const next = typeof updater === 'function' ? updater(get().supplierInvoices) : updater;
    set({ supplierInvoices: next });
    await safeBulkPut(db.supplier_invoices, next, 'writing supplier invoices to Dexie');
  },

  upsertSupplierInvoice: async (inv: SupplierInvoice) => {
    if (!inv || !inv.id) return;
    set((state: AppState) => {
      const idx = state.supplierInvoices.findIndex(i => String(i.id) === String(inv.id));
      const next = [...state.supplierInvoices];
      if (idx !== -1) next[idx] = inv;
      else next.unshift(inv);
      return { supplierInvoices: next };
    });
    await safeBulkPut(db.supplier_invoices, [inv], 'upserting supplier invoice to Dexie');
  },

  setSupplierReturns: async (updater: ArrayUpdater<ErpDocument>) => {
    const next = typeof updater === 'function' ? updater(get().supplierReturns) : updater;
    set({ supplierReturns: next });
    await safeBulkPut(db.documents, next, 'writing supplier returns to Dexie');
  },
});
