import type {
  Product,
  Customer,
  Transaction,
  ErpDocument,
  LedgerEntry,
  HeldCart,
} from '../shared/types';
import type { Supplier, PurchaseOrder, SupplierInvoice } from '../data/procurementTypes';
import type { FixedAsset, Loan, Expense, ExpenseTemplate } from '../shared/types/treasury';
import type { AppSettings } from '../modules/Settings/parseSettings';

export interface AppUser {
  id: string;
  username: string;
  password?: string;
  pin: string;
  role: 'admin' | 'cashier';
  name: string;
  mustChangePassword?: boolean;
}

export type OcrInvoiceProduct = {
  productId?: string | number;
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

export type OcrIngestOptions = {
  invoiceDate?: string;
  subtotalAmount?: number;
  discountAmount?: number;
  taxAmount?: number;
  stampDuty?: number;
  targetLocation?: 'shop' | 'warehouse';
};

export type ArrayUpdater<T> = T[] | ((prev: T[]) => T[]);

export type PersistOptions = { persist?: boolean };

export interface InventorySlice {
  products: Product[];
  documents: ErpDocument[];
  draftInvoices: ErpDocument[];

  setProducts: (updater: ArrayUpdater<Product>, opts?: PersistOptions) => Promise<void>;
  upsertProduct: (product: Product) => Promise<void>;
  removeProduct: (id: string | number) => Promise<void>;
  updateProductsDelta: (
    changedProducts: Partial<Product>[],
    deletedIds?: Array<string | number>
  ) => Promise<void>;
  setDocuments: (updater: ArrayUpdater<ErpDocument>) => Promise<void>;
  mergeDocumentsDelta: (docs: Partial<ErpDocument>[]) => Promise<void>;
  setDraftInvoices: (updater: ArrayUpdater<ErpDocument>) => Promise<void>;
  ingestOcrInvoice: (
    ocrProducts: OcrInvoiceProduct[],
    supplierId: string | number,
    totalAmount: number,
    invoiceNumber?: string,
    options?: OcrIngestOptions
  ) => Promise<{ newPO: PurchaseOrder; newInvoice: SupplierInvoice }>;
  cancelInvoice: (
    invoiceId: string,
    body: import('../api/client').CancelInvoiceBody
  ) => Promise<{ queued: boolean; idempotencyKey: string }>;
}

export interface SalesSlice {
  customers: Customer[];
  transactions: Transaction[];
  heldCarts: HeldCart[];

  setCustomers: (updater: ArrayUpdater<Customer>, opts?: PersistOptions) => Promise<void>;
  mergeCustomersDelta: (
    customers: Partial<Customer>[],
    deletedIds?: Array<string | number>
  ) => Promise<void>;
  setTransactions: (updater: ArrayUpdater<Transaction>) => Promise<void>;
  setHeldCarts: (updater: ArrayUpdater<HeldCart>) => void;
}

export interface PendingPurchaseDraftItem {
  productId?: string | number;
  barcode?: string;
  productName: string;
  qty: number;
  unitPrice: number;
  expiryDate?: string;
}

export interface PendingPurchaseDraft {
  items: PendingPurchaseDraftItem[];
  source?: string;
}

export interface ProcurementSlice {
  suppliers: Supplier[];
  purchaseOrders: PurchaseOrder[];
  supplierInvoices: SupplierInvoice[];
  supplierReturns: ErpDocument[];
  pendingPurchaseDraft?: PendingPurchaseDraft | null;

  setSuppliers: (updater: ArrayUpdater<Supplier>) => Promise<void>;
  mergeSuppliersDelta: (
    suppliers: Partial<Supplier>[],
    deletedIds?: Array<string | number>
  ) => Promise<void>;
  setPurchaseOrders: (updater: ArrayUpdater<PurchaseOrder>) => Promise<void>;
  upsertPurchaseOrder: (po: PurchaseOrder) => Promise<void>;
  setSupplierInvoices: (updater: ArrayUpdater<SupplierInvoice>) => Promise<void>;
  upsertSupplierInvoice: (inv: SupplierInvoice) => Promise<void>;
  setSupplierReturns: (updater: ArrayUpdater<ErpDocument>) => void;
  setPendingPurchaseDraft?: (draft: PendingPurchaseDraft | null) => void;
  clearPendingPurchaseDraft?: () => void;
}

export interface TreasurySlice {
  ledger: LedgerEntry[];
  fixedAssets: FixedAsset[];
  loans: Loan[];
  expenses: Expense[];
  expenseTemplates: ExpenseTemplate[];

  setLedger: (updater: ArrayUpdater<LedgerEntry>) => Promise<void>;
  mergeLedgerDelta: (entries: Partial<LedgerEntry>[]) => Promise<void>;
  setFixedAssets: (updater: ArrayUpdater<FixedAsset>) => void;
  setLoans: (updater: ArrayUpdater<Loan>) => void;
  setExpenses: (updater: ArrayUpdater<Expense>) => void;
  setExpenseTemplates: (updater: ArrayUpdater<ExpenseTemplate>) => void;
}

export interface SettingsSlice {
  settings: AppSettings;
  users: AppUser[];
  isTrainingMode: boolean;
  isHydrated: boolean;
  lastSyncTimestamp: number;

  updateSettings: (newSettings: Partial<AppSettings>) => void;
  saveSettings: (
    newSettings: Partial<AppSettings>
  ) => Promise<{ success: boolean; error?: string }>;
  isDateLocked: (date: string) => boolean;
  toggleTrainingMode: () => void;
  setUsers: (users: AppUser[]) => void;
  triggerSyncUpdate: () => void;

  loadData: () => Promise<void>;
  loadCoreData: () => Promise<void>;
  loadBackgroundData: () => Promise<void>;
}

import type { AuthSlice } from './authSlice';

export type AppState = InventorySlice &
  SalesSlice &
  ProcurementSlice &
  TreasurySlice &
  SettingsSlice &
  AuthSlice;
