import { logger } from '../shared/utils/logger';
import { create } from 'zustand';
import type {
  Product,
  Customer,
  Transaction,
  ErpDocument,
  LedgerEntry,
  HeldCart,
} from '../shared/types';
import type {
  Supplier,
  PurchaseOrder,
  SupplierInvoice,
  PurchaseOrderItem,
} from '../data/procurementTypes';
import { db } from '../db/database';
import { safeBulkPut } from '../core/db/repository';
import {
  parseProduct,
  parseCustomer,
  parseDocument,
  parseLedgerEntry,
} from '../shared/utils/parseProduct';

import type { FixedAsset, Loan, Expense, ExpenseTemplate } from '../shared/types/treasury';

import { enqueue } from '../db/outbox';
import { uuid } from '../lib/uuid';

export interface AppUser {
  id: string;
  username: string;
  password?: string;
  pin: string;
  role: 'admin' | 'cashier';
  name: string;
}

type OcrInvoiceProduct = {
  barcode?: string;
  convertedQty?: number;
  qty: number;
  isNew?: boolean;
  name: string;
  buyPrice: number;
  sellPrice: number;
  expiryDate?: string;
  category?: string;
  unit?: string;
};

type ArrayUpdater<T> = T[] | ((prev: T[]) => T[]);

export interface AppState {
  products: Product[];
  customers: Customer[];
  ledger: LedgerEntry[];
  documents: ErpDocument[];
  transactions: Transaction[];
  heldCarts: HeldCart[];
  suppliers: Supplier[];
  purchaseOrders: PurchaseOrder[];
  supplierInvoices: SupplierInvoice[];
  settings: {
    allowNegativeStock: boolean;
    lockDate?: string;
    creditMarkupPct?: number;
    [key: string]: unknown;
  };
  hideNumbers: boolean;

  users: AppUser[];

  draftInvoices: ErpDocument[];

  fixedAssets: FixedAsset[];
  loans: Loan[];
  expenses: Expense[];
  expenseTemplates: ExpenseTemplate[];

  setFixedAssets: (updater: FixedAsset[] | ((prev: FixedAsset[]) => FixedAsset[])) => void;
  setLoans: (updater: Loan[] | ((prev: Loan[]) => Loan[])) => void;
  setExpenses: (updater: Expense[] | ((prev: Expense[]) => Expense[])) => void;
  setExpenseTemplates: (
    updater: ExpenseTemplate[] | ((prev: ExpenseTemplate[]) => ExpenseTemplate[])
  ) => void;

  // دالة لتحميل البيانات من القاعدة عند فتح النظام
  isHydrated: boolean;
  loadData: () => Promise<void>;

  setProducts: (updater: Product[] | ((prev: Product[]) => Product[])) => Promise<void>;
  upsertProduct: (product: Product) => Promise<void>;
  removeProduct: (id: string | number) => Promise<void>;
  setCustomers: (updater: Customer[] | ((prev: Customer[]) => Customer[])) => Promise<void>;
  setLedger: (updater: LedgerEntry[] | ((prev: LedgerEntry[]) => LedgerEntry[])) => Promise<void>;
  setDocuments: (
    updater: ErpDocument[] | ((prev: ErpDocument[]) => ErpDocument[])
  ) => Promise<void>;
  setTransactions: (
    updater: Transaction[] | ((prev: Transaction[]) => Transaction[])
  ) => Promise<void>;
  setHeldCarts: (updater: HeldCart[] | ((prev: HeldCart[]) => HeldCart[])) => void;

  setSuppliers: (updater: Supplier[] | ((prev: Supplier[]) => Supplier[])) => Promise<void>;
  setPurchaseOrders: (
    updater: PurchaseOrder[] | ((prev: PurchaseOrder[]) => PurchaseOrder[])
  ) => Promise<void>;
  setSupplierInvoices: (
    updater: SupplierInvoice[] | ((prev: SupplierInvoice[]) => SupplierInvoice[])
  ) => Promise<void>;
  supplierReturns: ErpDocument[];
  setSupplierReturns: (updater: ErpDocument[] | ((prev: ErpDocument[]) => ErpDocument[])) => void;

  setDraftInvoices: (
    updater: ErpDocument[] | ((prev: ErpDocument[]) => ErpDocument[])
  ) => Promise<void>;

  // 🚀 المزامنة الجراحية (Delta Updates)
  updateProductsDelta: (changedProducts: Partial<Product>[]) => Promise<void>;
  updateSettings: (newSettings: Partial<AppState['settings']>) => void;
  isDateLocked: (date: string) => boolean;
  setHideNumbers: (val: boolean) => void;
  toggleHideNumbers: () => void;
  isTrainingMode: boolean;
  toggleTrainingMode: () => void;

  setUsers: (users: AppUser[]) => void;

  // 🚀 الإدخال الجذري للمخزون (Radical Ingestion Engine)
  ingestOcrInvoice: (
    ocrProducts: OcrInvoiceProduct[],
    supplierId: string | number,
    totalAmount: number,
    invoiceNumber?: string
  ) => Promise<void>;

  lastSyncTimestamp: number;
  triggerSyncUpdate: () => void;
}
import type { StateCreator } from 'zustand';

const createAppState: StateCreator<AppState, [], []> = (set, get) => ({
  products: [],
  customers: [],
  ledger: [],
  documents: [],
  transactions: [],
  heldCarts: [],
  suppliers: [],
  purchaseOrders: [],
  supplierInvoices: [],
  supplierReturns: [],
  draftInvoices: [],
  fixedAssets: [],
  loans: [],
  expenses: [],
  expenseTemplates: [],
  settings: {
    allowNegativeStock: true, // Default to true as it is common in small businesses
    creditMarkupPct: 5, // Default markup for credit sales is 5%
  },
  hideNumbers: false,
  isTrainingMode: false,
  isHydrated: false,
  users: [],
  lastSyncTimestamp: Date.now(),
  triggerSyncUpdate: () => set({ lastSyncTimestamp: Date.now() }),

  // 1. سحب البيانات من القاعدة السريعة
  loadData: async () => {
    try {
      const [
        products,
        customers,
        transactions,
        ledger,
        documents,
        suppliers,
        purchaseOrders,
        supplierInvoices,
        draftInvoices,
        heldCarts,
      ] = await Promise.all([
        db.products.toArray(),
        db.customers.toArray(),
        db.transactions.toArray(),
        db.ledger.toArray(),
        db.documents.toArray(),
        db.suppliers.toArray(),
        db.purchase_orders.toArray(),
        db.supplier_invoices.toArray(),
        // @ts-expect-error - draft_invoices is added in v3
        db.draft_invoices ? db.draft_invoices.toArray() : Promise.resolve([]),
        db.heldCarts ? db.heldCarts.toArray() : Promise.resolve([]),
      ]);
      set({
        products: products.map(parseProduct),
        customers: customers.map(parseCustomer),
        transactions,
        ledger: ledger.map(parseLedgerEntry),
        documents: documents.map(parseDocument),
        suppliers,
        purchaseOrders,
        supplierInvoices,
        draftInvoices,
        heldCarts: heldCarts || [],
      });
    } catch (error) {
      logger.error('خطأ في تحميل البيانات من القاعدة:', error);
    }
  },

  // 2. تحديث المنتجات في الواجهة + حفظها في القاعدة فوراً
  setProducts: async (updater: ArrayUpdater<Product>) => {
    const nextProducts = typeof updater === 'function' ? updater(get().products) : updater;
    set({ products: nextProducts.map(parseProduct) });
    // REMOVED safeClearAndBulkPut to prevent cache wipe
  },

  upsertProduct: async (product: Product) => {
    const parsedProduct = parseProduct(product);
    set((state: AppState) => {
      const exists = state.products.some((p: Product) => p.id === parsedProduct.id);
      return {
        products: exists
          ? state.products.map((p: Product) => (p.id === parsedProduct.id ? parsedProduct : p))
          : [...state.products, parsedProduct],
      };
    });
    await db.products.put(parsedProduct);
  },

  removeProduct: async (id: string | number) => {
    set((state: AppState) => ({
      products: state.products.filter((p: Product) => p.id !== id && p.id !== Number(id)),
    }));
    await db.products.delete(id as never);
  },

  setCustomers: async (updater: ArrayUpdater<Customer>) => {
    const nextCustomers = typeof updater === 'function' ? updater(get().customers) : updater;
    set({ customers: nextCustomers.map(parseCustomer) });
  },

  setLedger: async (updater: ArrayUpdater<LedgerEntry>) => {
    const nextLedger = typeof updater === 'function' ? updater(get().ledger) : updater;
    const parsedLedger = nextLedger.map(parseLedgerEntry);
    set({ ledger: parsedLedger });
    await safeBulkPut(db.ledger, parsedLedger, 'writing ledger to Dexie');
  },

  setDocuments: async (updater: ArrayUpdater<ErpDocument>) => {
    const nextDocs = typeof updater === 'function' ? updater(get().documents) : updater;
    const parsedDocs = nextDocs.map(parseDocument);
    set({ documents: parsedDocs });
    await safeBulkPut(db.documents, parsedDocs, 'writing documents to Dexie');
  },

  setTransactions: async (updater: ArrayUpdater<Transaction>) => {
    const nextTransactions = typeof updater === 'function' ? updater(get().transactions) : updater;
    set({ transactions: nextTransactions });
    await safeBulkPut(db.transactions, nextTransactions, 'writing transactions to Dexie');
  },

  setSuppliers: async (updater: ArrayUpdater<Supplier>) => {
    const nextSuppliers = typeof updater === 'function' ? updater(get().suppliers) : updater;
    set({ suppliers: nextSuppliers });
    await safeBulkPut(db.suppliers, nextSuppliers, 'writing suppliers to Dexie');
  },

  setDraftInvoices: async (updater: ArrayUpdater<ErpDocument>) => {
    const nextDrafts = typeof updater === 'function' ? updater(get().draftInvoices) : updater;
    set({ draftInvoices: nextDrafts });
    // @ts-expect-error // draft_invoices may be absent in some db versions
    if (db.draft_invoices) {
      // @ts-expect-error // draft_invoices may be absent in some db versions
      await safeBulkPut(db.draft_invoices, nextDrafts, 'writing draft_invoices to Dexie');
    }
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

  setSupplierReturns: (updater: ArrayUpdater<ErpDocument>) =>
    set((state: AppState) => ({
      supplierReturns: typeof updater === 'function' ? updater(state.supplierReturns) : updater,
    })),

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

  setHeldCarts: (updater: ArrayUpdater<HeldCart>) => {
    set((state: AppState) => {
      const nextCarts = typeof updater === 'function' ? updater(state.heldCarts) : updater;
      // Fire-and-forget sync to Dexie
      Promise.resolve().then(async () => {
        try {
          await db.heldCarts.clear();
          if (nextCarts.length > 0) {
            // Ensure each cart has an ID for Dexie
            const cartsToSave = nextCarts.map(c => ({
              ...c,
              id: c.id || `cart_${c.timestamp}_${Math.random().toString(36).substring(7)}`,
            }));
            await db.heldCarts.bulkPut(cartsToSave);
          }
        } catch (error) {
          logger.error('Failed to sync held carts to Dexie', error);
        }
      });
      return { heldCarts: nextCarts };
    });
  },

  // 🚀 دمج المنتجات التي تغيرت فقط (بدون المساس بالباقي)
  updateProductsDelta: async (changedProducts: Partial<Product>[]) => {
    const newProducts = [...get().products];
    const dbUpdates: Product[] = [];

    changedProducts.forEach((changed: Partial<Product>) => {
      if (!changed) return;
      // فك تشفير البيانات القادمة من السيرفر
      const parsedProduct = parseProduct(changed) as Product;

      const index = newProducts.findIndex((p: Product) => p.id === parsedProduct.id);
      if (index !== -1) {
        newProducts[index] = parsedProduct; // تحديث
      } else {
        newProducts.push(parsedProduct); // إضافة جديد
      }
      dbUpdates.push(parsedProduct);
    });

    set({ products: newProducts });

    if (dbUpdates.length > 0) {
      await safeBulkPut(db.products, dbUpdates, 'updating delta to Dexie');
    }
  },

  updateSettings: (newSettings: Partial<AppState['settings']>) =>
    set((state: AppState) => ({
      settings: { ...state.settings, ...newSettings },
    })),

  isDateLocked: (dateString: string) => {
    const lockDateStr = get().settings.lockDate;
    if (!lockDateStr) return false;

    // Compare YYYY-MM-DD
    const d1 = new Date(dateString).getTime();
    const d2 = new Date(lockDateStr).getTime();
    return d1 <= d2;
  },

  setHideNumbers: (val: boolean) => set({ hideNumbers: val }),
  toggleHideNumbers: () => set((state: AppState) => ({ hideNumbers: !state.hideNumbers })),
  toggleTrainingMode: () => set((state: AppState) => ({ isTrainingMode: !state.isTrainingMode })),
  setUsers: (users: AppUser[]) => set({ users }),

  // 🚀 الإدخال الجذري للمخزون
  ingestOcrInvoice: async (
    ocrProducts: OcrInvoiceProduct[],
    supplierId: string | number,
    totalAmount: number,
    invoiceNumber?: string
  ) => {
    const state = get();

    if (!supplierId || supplierId === '') {
      throw new Error('Cannot ingest OCR invoice: supplierId is missing.');
    }
    const supplierExists = state.suppliers.some((s: Supplier) => s.id === supplierId);
    if (!supplierExists) {
      throw new Error(
        `Cannot ingest OCR invoice: Supplier with id ${supplierId} does not exist in local state.`
      );
    }

    const newPoId = `PO-tmp_${uuid()}`;
    const invoiceDate = new Date().toISOString().split('T')[0] ?? new Date().toISOString();

    const poItems: PurchaseOrderItem[] = [];
    const productsToUpdate: Product[] = [];
    ocrProducts.forEach((p: OcrInvoiceProduct) => {
      let finalBarcode = p.barcode;
      const qty = p.convertedQty ?? p.qty;
      let existingProduct = state.products.find((sp: Product) => sp.barcode === finalBarcode);

      if (!finalBarcode) {
        finalBarcode = ''; // Server will generate this
      }

      // Check again if we found by name and it had no barcode initially
      if (!existingProduct && p.isNew === false) {
        existingProduct = state.products.find((sp: Product) => sp.name === p.name);
      }

      if (existingProduct) {
        // WAC Calculation (Weighted Average Cost)
        const oldQty = existingProduct.warehouseStock || 0;
        const oldPrice = existingProduct.buyPrice;
        let newBuyPrice = p.buyPrice;

        if (oldQty > 0 && oldPrice > 0) {
          newBuyPrice = (oldQty * oldPrice + qty * p.buyPrice) / (oldQty + qty);
        }

        // Batch Management
        const newBatches = [...(existingProduct.expiryBatches || [])];
        if (p.expiryDate && qty > 0) {
          newBatches.push({
            batchNo: `B-tmp_${(uuid().split('-')[0] || '').toUpperCase()}`,
            qty: qty,
            expiryDate: p.expiryDate,
          });
        }

        const updatedProduct: Product = {
          ...existingProduct,
          barcode: existingProduct.barcode || finalBarcode || '',
          buyPrice: Math.round(newBuyPrice * 100) / 100,
          sellPrice: p.sellPrice, // Take the newly approved sellPrice
          warehouseStock: oldQty + qty,
          expiryBatches: newBatches,
        };
        productsToUpdate.push(updatedProduct);
      } else {
        // New Product
        const newBatches: NonNullable<Product['expiryBatches']> = [];
        if (p.expiryDate) {
          const batchPrefix = uuid().split('-')[0] ?? 'TMP';
          newBatches.push({
            batchNo: `B-tmp_${batchPrefix.toUpperCase()}`,
            qty: qty,
            expiryDate: p.expiryDate,
          });
        }

        const newProduct: Product = {
          id: `tmp_${uuid()}`,
          barcode: finalBarcode,
          name: p.name,
          category: p.category || 'غير مصنف',
          buyPrice: p.buyPrice,
          sellPrice: p.sellPrice,
          wholesalePrice: p.sellPrice * 0.9,
          shopStock: 0,
          warehouseStock: qty,
          minStock: 10,
          expiryBatches: newBatches,
          salesHistory: [],
        };
        productsToUpdate.push(newProduct);
      }

      const latestProduct = productsToUpdate[productsToUpdate.length - 1];

      poItems.push({
        id: `tmp_${uuid()}`,
        productId: existingProduct?.id || latestProduct?.id,
        barcode: finalBarcode,
        productName: p.name,
        qty: qty,
        unit: p.unit || 'حبة',
        unitPrice: p.buyPrice,
        total: p.buyPrice * qty,
        receivedQty: qty,
      });
    });

    const newPO: PurchaseOrder = {
      id: newPoId,
      supplierId,
      date: invoiceDate,
      status: 'مستلم',
      totalAmount,
      items: poItems,
    };
    const newInvoice: SupplierInvoice = {
      id: 'INV-' + newPoId,
      invoiceNumber: invoiceNumber || '',
      supplierId,
      poId: newPoId,
      date: invoiceDate,
      totalAmount,
      paidAmount: 0,
      status: 'غير مدفوعة',
      items: poItems,
      isOCR: true,
    };

    // We do NOT update suppliers debt locally anymore, server is authoritative
    // We do NOT build ledger/documents locally anymore

    // Construct raw sync payload for server-authoritative API
    const idempotencyKey = uuid();
    await enqueue({
      endpoint: '/purchase',
      method: 'POST',
      payload: {
        idempotencyKey,
        supplierId,
        items: poItems.map(i => ({
          productId: i.productId,
          qtyAdded: i.qty,
          buyPrice: i.unitPrice,
        })),
      },
      idempotencyKey,
    });

    // Persist only what belongs exclusively to the frontend offline state for now
    await state.setPurchaseOrders([newPO, ...state.purchaseOrders]);
    await state.setSupplierInvoices([newInvoice, ...state.supplierInvoices]);
    // The server will respond via WebSocket 'products_delta', 'documents_updated', 'ledger_updated'
  },
});

export const useStore = create<AppState>(createAppState);
