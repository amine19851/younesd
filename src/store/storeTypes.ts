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

export type ArrayUpdater<T> = T[] | ((prev: T[]) => T[]);

export interface InventorySlice {
  products: Product[];
  documents: ErpDocument[];
  draftInvoices: ErpDocument[];

  setProducts: (updater: ArrayUpdater<Product>) => Promise<void>;
  upsertProduct: (product: Product) => Promise<void>;
  removeProduct: (id: string | number) => Promise<void>;
  updateProductsDelta: (changedProducts: Partial<Product>[]) => Promise<void>;
  setDocuments: (updater: ArrayUpdater<ErpDocument>) => Promise<void>;
  setDraftInvoices: (updater: ArrayUpdater<ErpDocument>) => Promise<void>;
  ingestOcrInvoice: (
    ocrProducts: OcrInvoiceProduct[],
    supplierId: string | number,
    totalAmount: number,
    invoiceNumber?: string
  ) => Promise<void>;
  cancelInvoice: (
    invoiceId: string,
    body: import('../api/client').CancelInvoiceBody
  ) => Promise<{ queued: boolean; idempotencyKey: string }>;
}

export interface SalesSlice {
  customers: Customer[];
  transactions: Transaction[];
  heldCarts: HeldCart[];

  setCustomers: (updater: ArrayUpdater<Customer>) => Promise<void>;
  setTransactions: (updater: ArrayUpdater<Transaction>) => Promise<void>;
  setHeldCarts: (updater: ArrayUpdater<HeldCart>) => void;
}

export interface ProcurementSlice {
  suppliers: Supplier[];
  purchaseOrders: PurchaseOrder[];
  supplierInvoices: SupplierInvoice[];
  supplierReturns: ErpDocument[];

  setSuppliers: (updater: ArrayUpdater<Supplier>) => Promise<void>;
  setPurchaseOrders: (updater: ArrayUpdater<PurchaseOrder>) => Promise<void>;
  setSupplierInvoices: (updater: ArrayUpdater<SupplierInvoice>) => Promise<void>;
  setSupplierReturns: (updater: ArrayUpdater<ErpDocument>) => void;
}

export interface TreasurySlice {
  ledger: LedgerEntry[];
  fixedAssets: FixedAsset[];
  loans: Loan[];
  expenses: Expense[];
  expenseTemplates: ExpenseTemplate[];

  setLedger: (updater: ArrayUpdater<LedgerEntry>) => Promise<void>;
  setFixedAssets: (updater: ArrayUpdater<FixedAsset>) => void;
  setLoans: (updater: ArrayUpdater<Loan>) => void;
  setExpenses: (updater: ArrayUpdater<Expense>) => void;
  setExpenseTemplates: (updater: ArrayUpdater<ExpenseTemplate>) => void;
}

export interface SettingsSlice {
  settings: {
    allowNegativeStock: boolean;
    lockDate?: string;
    creditMarkupPct?: number;
    [key: string]: unknown;
  };
  users: AppUser[];
  isTrainingMode: boolean;
  isHydrated: boolean;
  lastSyncTimestamp: number;

  updateSettings: (newSettings: Partial<SettingsSlice['settings']>) => void;
  saveSettingsToServer: (settingsToSave?: Partial<SettingsSlice['settings']>) => Promise<boolean>;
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
