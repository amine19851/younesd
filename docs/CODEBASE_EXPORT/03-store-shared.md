

===== FILE: src/shared/components/Modal.tsx (75 lines) =====
```typescript
import React, { useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X } from 'lucide-react';

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: React.ReactNode;
  children: React.ReactNode;
  maxWidth?: string;
}

export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  title,
  children,
  maxWidth = 'max-w-2xl',
}) => {
  // Handle Escape key
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6" dir="rtl">
          {/* Backdrop overlay */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm"
          />

          {/* Modal Container */}
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{
              opacity: 1,
              scale: 1,
              y: 0,
              transition: { type: 'spring', damping: 28, stiffness: 340 },
            }}
            exit={{ opacity: 0, scale: 0.95, y: 16 }}
            onClick={e => e.stopPropagation()}
            className={`relative w-full ${maxWidth} bg-white/90 backdrop-blur-3xl rounded-[2rem] shadow-[0_24px_80px_-12px_rgba(0,0,0,0.25)] border border-white flex flex-col overflow-hidden max-h-[90vh]`}
          >
            {/* Header */}
            <div className="flex justify-between items-center px-6 py-5 border-b border-gray-100 bg-white/50">
              <h3 className="text-xl font-bold text-gray-800 flex items-center gap-2">{title}</h3>
              <button
                onClick={onClose}
                className="p-2 text-gray-400 hover:text-red-500 bg-white/50 hover:bg-red-50 rounded-full transition-colors shrink-0 ml-[-8px]"
              >
                <X size={20} />
              </button>
            </div>

            {/* Content Body */}
            {children}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};

```


===== FILE: src/shared/components/modals/NumpadModal.tsx (116 lines) =====
```typescript
import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Delete } from 'lucide-react';
import { posSounds } from '../../../utils/audioUtils';

interface NumpadModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (value: number) => void;
  title: string;
  initialValue?: number;
  isPrice?: boolean; // If true, allows decimals easily
}

export const NumpadModal: React.FC<NumpadModalProps> = ({
  isOpen,
  onClose,
  onConfirm,
  title,
  initialValue = 0,
  isPrice = false,
}) => {
  const [value, setValue] = useState(initialValue.toString());

  useEffect(() => {
    if (isOpen) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setValue(initialValue > 0 ? initialValue.toString() : '');
    }
  }, [isOpen, initialValue]);

  const handleKeyPress = (key: string) => {
    posSounds.playAdd();
    if (key === 'C') {
      setValue('');
    } else if (key === 'DEL') {
      setValue(prev => prev.slice(0, -1));
    } else if (key === '.') {
      if (!value.includes('.')) setValue(prev => prev + '.');
    } else {
      setValue(prev => (prev === '0' ? key : prev + key));
    }
  };

  const handleConfirm = () => {
    const num = parseFloat(value);
    if (!isNaN(num)) {
      onConfirm(num);
      posSounds.playSuccess();
    }
    onClose();
  };

  const keys = ['7', '8', '9', '4', '5', '6', '1', '2', '3', 'C', '0', isPrice ? '.' : '00'];

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm"
          dir="rtl"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            className="bg-white/80 backdrop-blur-2xl w-full max-w-sm rounded-3xl shadow-2xl border border-white p-5"
          >
            <div className="flex justify-between items-center mb-4">
              <h3 className="text-xl font-bold text-gray-800">{title}</h3>
              <button
                onClick={onClose}
                className="p-2 text-gray-400 hover:text-red-500 bg-white/50 rounded-full transition-colors"
              >
                <X size={20} />
              </button>
            </div>

            <div className="bg-slate-100/50 p-4 rounded-2xl mb-4 border border-slate-200/50 shadow-inner flex items-center justify-between">
              <span className="text-4xl font-digital text-blue-900 font-bold tracking-wider">
                {value || '0'}
              </span>
              <button onClick={() => handleKeyPress('DEL')} className="text-red-400 p-2">
                <Delete size={24} />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-3 mb-4">
              {keys.map((k, i) => (
                <button
                  key={i}
                  onClick={() => handleKeyPress(k)}
                  className={`h-14 text-2xl font-bold rounded-xl shadow-sm transition-all active:scale-95 ${
                    k === 'C'
                      ? 'bg-red-50 text-red-500 border border-red-100 hover:bg-red-100'
                      : 'bg-white text-gray-700 border border-gray-100 hover:bg-blue-50 hover:text-blue-600'
                  }`}
                >
                  {k}
                </button>
              ))}
            </div>

            <button
              onClick={handleConfirm}
              className="w-full h-14 bg-gradient-to-r from-blue-500 to-blue-600 hover:from-blue-600 hover:to-blue-700 text-white text-xl font-bold rounded-xl shadow-lg shadow-blue-500/30 transition-all active:scale-95"
            >
              تأكيد
            </button>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};

```


===== FILE: src/shared/components/ui/Badge.tsx (49 lines) =====
```typescript
import React from 'react';

type BadgeVariant = 'success' | 'danger' | 'warning' | 'info' | 'neutral';

interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
  children: React.ReactNode;
  className?: string;
}

export const Badge: React.FC<BadgeProps> = ({
  variant = 'neutral',
  children,
  className = '',
  ...props
}) => {
  const baseStyle = 'inline-flex items-center gap-1 font-bold rounded-full';

  let variantStyle = '';
  switch (variant) {
    case 'success':
      variantStyle = 'bg-emerald-100 text-emerald-700 border border-emerald-200';
      break;
    case 'danger':
      variantStyle = 'bg-rose-100 text-rose-700 border border-rose-200';
      break;
    case 'warning':
      variantStyle = 'bg-amber-100 text-amber-700 border border-amber-200';
      break;
    case 'info':
      variantStyle = 'bg-blue-100 text-blue-700 border border-blue-200';
      break;
    case 'neutral':
      variantStyle = 'bg-slate-100 text-slate-700 border border-slate-200';
      break;
  }

  const padding =
    className.includes('px-') || className.includes('py-') || className.includes('p-')
      ? ''
      : 'px-2.5 py-0.5 text-xs';

  return (
    <span className={`${baseStyle} ${variantStyle} ${padding} ${className}`} {...props}>
      {children}
    </span>
  );
};

```


===== FILE: src/shared/components/ui/Button.tsx (50 lines) =====
```typescript
import React from 'react';

type ButtonVariant = 'primary' | 'danger' | 'ghost' | 'outline';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  children: React.ReactNode;
  className?: string;
}

export const Button: React.FC<ButtonProps> = ({
  variant = 'primary',
  children,
  className = '',
  ...props
}) => {
  const baseStyle =
    'flex items-center justify-center gap-2 font-bold rounded-xl transition-all active:scale-95 disabled:opacity-50 disabled:pointer-events-none';

  let variantStyle = '';
  switch (variant) {
    case 'primary':
      variantStyle =
        'bg-emerald-600 text-white hover:bg-emerald-700 shadow-md shadow-emerald-600/20';
      break;
    case 'danger':
      variantStyle = 'bg-rose-600 text-white hover:bg-rose-700 shadow-md shadow-rose-600/20';
      break;
    case 'ghost':
      variantStyle = 'bg-transparent text-slate-600 hover:bg-slate-100';
      break;
    case 'outline':
      variantStyle =
        'bg-white text-slate-700 border border-slate-200 hover:border-slate-300 hover:bg-slate-50';
      break;
  }

  // default padding if not overridden
  const padding =
    className.includes('px-') || className.includes('py-') || className.includes('p-')
      ? ''
      : 'px-4 py-2.5';

  return (
    <button className={`${baseStyle} ${variantStyle} ${padding} ${className}`} {...props}>
      {children}
    </button>
  );
};

```


===== FILE: src/shared/components/ui/Card.tsx (44 lines) =====
```typescript
import React from 'react';

interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  className?: string;
}

export const Card: React.FC<CardProps> = ({ children, className = '', ...props }) => {
  return (
    <div
      className={`bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden ${className}`}
      {...props}
    >
      {children}
    </div>
  );
};

interface CardHeaderProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  className?: string;
}

export const CardHeader: React.FC<CardHeaderProps> = ({ children, className = '', ...props }) => {
  return (
    <div className={`px-6 py-5 border-b border-slate-100 ${className}`} {...props}>
      {children}
    </div>
  );
};

interface CardBodyProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  className?: string;
}

export const CardBody: React.FC<CardBodyProps> = ({ children, className = '', ...props }) => {
  return (
    <div className={`p-6 ${className}`} {...props}>
      {children}
    </div>
  );
};

```


===== FILE: src/shared/components/ui/IconButton.tsx (59 lines) =====
```typescript
import React from 'react';

type IconButtonVariant = 'ghost' | 'outline' | 'primary' | 'danger';

interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: IconButtonVariant;
  children: React.ReactNode;
  className?: string;
  size?: 'sm' | 'md' | 'lg';
}

export const IconButton: React.FC<IconButtonProps> = ({
  variant = 'ghost',
  size = 'md',
  children,
  className = '',
  ...props
}) => {
  const baseStyle =
    'flex items-center justify-center rounded-xl transition-all active:scale-95 disabled:opacity-50 disabled:pointer-events-none';

  let variantStyle = '';
  switch (variant) {
    case 'ghost':
      variantStyle = 'bg-transparent text-slate-500 hover:text-slate-700 hover:bg-slate-100';
      break;
    case 'outline':
      variantStyle =
        'bg-white text-slate-600 border border-slate-200 hover:border-slate-300 hover:bg-slate-50 shadow-sm';
      break;
    case 'primary':
      variantStyle =
        'bg-emerald-50 text-emerald-600 border border-emerald-100 hover:bg-emerald-100';
      break;
    case 'danger':
      variantStyle = 'bg-rose-50 text-rose-600 border border-rose-100 hover:bg-rose-100';
      break;
  }

  let sizeStyle = '';
  switch (size) {
    case 'sm':
      sizeStyle = 'p-1.5';
      break;
    case 'md':
      sizeStyle = 'p-2';
      break;
    case 'lg':
      sizeStyle = 'p-3';
      break;
  }

  return (
    <button className={`${baseStyle} ${variantStyle} ${sizeStyle} ${className}`} {...props}>
      {children}
    </button>
  );
};

```


===== FILE: src/shared/types/index.ts (142 lines) =====
```typescript
export interface Product {
  id: string | number;
  barcode: string;
  sku?: string;
  name: string;
  category: string;
  shopStock: number;
  warehouseStock: number;
  minStock: number;
  buyPrice: number;
  sellPrice: number;
  price?: number;
  isActive?: boolean;
  salesHistory?: Array<{ date: string; qty: number; price?: number }>;
  unitType?: string;
  unitsPerPack?: number;
  creditPrice?: number;
  wholesalePrice?: number;
  semiWholesalePrice?: number;
  expiryBatches?: { batchNo: string; qty: number; expiryDate: string }[];
  metadata?: unknown;
  status?: string;
  imageUrl?: string;
  isNew?: boolean;
  wholesaleBarcode?: string;
  linkMargin?: boolean;
}

export interface Customer {
  id: string | number;
  name: string;
  phone?: string;
  debt: number;
  creditBalance: number;
  loyaltyPoints: number | null;
  lifetimeValue: number | null;
  creditLimit: number | null;
  balance: number;
  address?: string | null;
  blacklist?: boolean;
  nif?: string | null;
  nis?: string | null;
  art?: string | null;
  rc?: string | null;
  category?: string | null;
  familyAccount?: string | null;
  note?: string | null;
  creditMargin?: number | null;
}

export interface CartItem extends Product {
  cartItemId: string;
  qty: number;
  price: number;
  isScale?: boolean;
  isWholesale?: boolean;
  isManualPrice?: boolean;
}

export interface HeldCart {
  timestamp: number;
  cart: CartItem[];
  customer: Customer | null;
  paymentMethod?: 'cash' | 'credit';
}

export interface LedgerEntry {
  id: string;
  date: string;
  account:
    | 'cash'
    | 'bank'
    | 'inventory'
    | 'revenue'
    | 'cogs'
    | 'scrap_expense'
    | 'payables'
    | 'equity'
    | 'receivable'
    | 'expense'
    | 'fixed_assets'
    | 'depreciation_expense'
    | 'loans_receivable'
    | string;
  debit: number;
  credit: number;
  description: string;
  documentRef?: string;
}

export interface ErpDocument {
  id: string;
  type:
    | 'sale'
    | 'purchase'
    | 'scrap'
    | 'payment'
    | 'opening'
    | 'return'
    | 'cash_deposit'
    | 'check_deposit'
    | 'account_netting'
    | 'expense'
    | 'asset_purchase'
    | 'depreciation'
    | 'loan_issue'
    | 'loan_payment'
    | string;
  date: string;
  amount: number;
  cashier?: string;
  details?: unknown;
  status?: 'draft' | 'posted' | 'cancelled' | 'ملغاة' | 'مكتملة' | 'معلقة' | string;
  total?: number;
  supplierName?: string;
  supplierId?: string | number;
  customerName?: string;
  reference?: string;
  metadata?: unknown;
  isVoided?: boolean;
}

export interface Transaction {
  id: string | number;
  date: string;
  customerId?: string | number;
  customerName?: string;
  type?: 'sale' | 'payment' | 'refund' | string;
  amount?: number;
  total: number;
  items?: CartItem[] | unknown[];
  status?: string;
  remainingDebt?: number;
  method?: string;
  cashier?: string;
  isVoided?: boolean;
  profit?: number;
  cogs?: number;
}

export type Sale = Transaction;

```


===== FILE: src/shared/utils/__tests__/format.test.ts (26 lines) =====
```typescript
import { describe, it, expect } from 'vitest';
import { formatDZD } from '../format';

describe('formatDZD', () => {
  it('should format simple positive numbers correctly', () => {
    // 1000 -> "1 000,00 دج" (non-breaking spaces may be used by Intl)
    const result = formatDZD(1000);
    expect(result.replace(/\s/g, '')).toBe('1000,00دج');
  });

  it('should format 0 correctly', () => {
    const result = formatDZD(0);
    expect(result.replace(/\s/g, '')).toBe('0,00دج');
  });

  it('should format negative numbers correctly', () => {
    const result = formatDZD(-500);
    expect(result.replace(/\s/g, '')).toBe('-500,00دج');
  });

  it('should format large numbers correctly', () => {
    const result = formatDZD(1234567.89);
    expect(result.replace(/\s/g, '')).toBe('1234567,89دج');
  });
});

```


===== FILE: src/shared/utils/format.ts (20 lines) =====
```typescript
export const formatDZD = (n: number | string | undefined | null): string => {
  if (n === undefined || n === null) return '0.00 دج';
  const num = typeof n === 'string' ? parseFloat(n) : n;
  if (isNaN(num)) return '0.00 دج';

  return (
    num.toLocaleString('fr-FR', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }) + ' دج'
  );
};

export const formatDZDPlain = (n: number | string | undefined | null): string =>
  formatDZD(n).replace(/\s*دج$/, '');

export const money = (c: number, currency = 'DZD', locale = 'ar-DZ') =>
  new Intl.NumberFormat(locale, { style: 'currency', currency }).format((c || 0) / 100);
export const num = (n: number, locale = 'ar-DZ') => new Intl.NumberFormat(locale).format(n || 0);

```


===== FILE: src/shared/utils/logger.ts (37 lines) =====
```typescript
import { db } from '../../db/database';

export const logger = {
  debug: (...args: unknown[]) => {
    if (import.meta.env.DEV) {
      console.log(...args);
    }
  },
  warn: (...args: unknown[]) => {
    console.warn(...args);
  },
  error: (...args: unknown[]) => {
    console.error(...args);

    // Attempt to persist the error
    try {
      const message = args
        .map(a => {
          if (a instanceof Error) return a.stack || a.message;
          if (typeof a === 'object') return JSON.stringify(a);
          return String(a);
        })
        .join(' ');

      db.errorLog
        .put({
          timestamp: Date.now(),
          message,
        })
        .catch(e => console.error('Failed to write to errorLog:', e));
      // eslint-disable-next-line unused-imports/no-unused-vars
    } catch (e) {
      // Ignore
    }
  },
};

```


===== FILE: src/shared/utils/parseProduct.ts (67 lines) =====
```typescript
export const toArr = (v: unknown): unknown[] => {
  if (Array.isArray(v)) return v;
  if (typeof v === 'string') {
    try {
      const parsed = JSON.parse(v);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
};

export const toObj = (v: unknown): Record<string, unknown> => {
  if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  if (typeof v === 'string') {
    try {
      const parsed = JSON.parse(v);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
};

export const parseProduct = (p: unknown): unknown => {
  if (!p) return p;
  return {
    ...p,
    expiryBatches: toArr(p.expiryBatches),
    salesHistory: toArr(p.salesHistory),
    metadata: toObj(p.metadata),
  };
};

export const parseCustomer = (c: unknown): unknown => {
  if (!c) return c;
  let debt = c.debt;
  if (typeof debt !== 'number') {
    debt = typeof c.currentDebt === 'number' ? c.currentDebt : 0;
  }
  return {
    ...c,
    debt,
    blacklist: Boolean(c.blacklist),
  };
};

export const parseDocument = (d: unknown): unknown => {
  if (!d) return d;
  return {
    ...d,
    details: toArr(d.details),
    metadata: toObj(d.metadata),
  };
};

export const parseLedgerEntry = (e: unknown): unknown => {
  if (!e) return e;
  const res = { ...e };
  if ('details' in e) {
    res.details = toArr(e.details);
  }
  return res;
};

```


===== FILE: src/store/auth.ts (57 lines) =====
```typescript
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { apiFetch, setApiToken, clearApiToken } from '../api/client';

export interface AuthUser {
  id: number;
  username: string;
  display_name?: string;
  role?: string;
  mustChangePassword?: boolean;
}

interface AuthState {
  user: AuthUser | null;
  loading: boolean;
  error: string | null;
  login: (username: string, password: string) => Promise<boolean>;
  logout: () => void;
}

export const useAuth = create<AuthState>()(
  persist(
    set => ({
      user: null,
      loading: false,
      error: null,
      async login(username, password) {
        set({ loading: true, error: null });
        try {
          const res = await apiFetch<unknown>('/api/auth/login', {
            method: 'POST',
            body: JSON.stringify({ username, password }),
          });
          setApiToken(res.token);
          const userObj: AuthUser = {
            id: 0,
            username: res.username,
            display_name: res.displayName,
            role: res.role,
            mustChangePassword: res.mustChangePassword,
          };
          set({ user: userObj, loading: false });
          return true;
        } catch (e: unknown) {
          set({ error: e?.message || 'فشل تسجيل الدخول', loading: false });
          return false;
        }
      },
      logout() {
        clearApiToken();
        set({ user: null });
      },
    }),
    { name: 'superpos_auth', partialize: s => ({ user: s.user }) }
  )
);

```


===== FILE: src/store/useStore.ts (441 lines) =====
```typescript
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
import { safeClearAndBulkPut, safeBulkPut } from '../core/db/repository';
import {
  parseProduct,
  parseCustomer,
  parseDocument,
  parseLedgerEntry,
} from '../shared/utils/parseProduct';

import { enqueue } from '../db/outbox';

export interface AppUser {
  id: string;
  username: string;
  password?: string;
  pin: string;
  role: 'admin' | 'cashier';
  name: string;
}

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
  currentUser: AppUser | null;

  draftInvoices: ErpDocument[];

  // دالة لتحميل البيانات من القاعدة عند فتح النظام
  isHydrated: boolean;
  loadData: () => Promise<void>;

  setProducts: (updater: Product[] | ((prev: Product[]) => Product[])) => Promise<void>;
  upsertProduct: (product: Product) => Promise<void>;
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
  setCurrentUser: (user: AppUser | null) => void;

  // 🚀 الإدخال الجذري للمخزون (Radical Ingestion Engine)
  ingestOcrInvoice: (
    ocrProducts: Record<string, unknown>[],
    supplierId: string | number,
    totalAmount: number,
    invoiceNumber?: string
  ) => Promise<void>;
}

export const useStore = create<AppState>((set, get) => ({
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
  settings: {
    allowNegativeStock: true, // Default to true as it is common in small businesses
    creditMarkupPct: 5, // Default markup for credit sales is 5%
  },
  hideNumbers: false,
  isTrainingMode: false,
  isHydrated: false,
  users: [],
  currentUser: null,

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
      });
    } catch (error) {
      logger.error('خطأ في تحميل البيانات من القاعدة:', error);
    }
  },

  // 2. تحديث المنتجات في الواجهة + حفظها في القاعدة فوراً
  setProducts: async updater => {
    const nextProducts = typeof updater === 'function' ? updater(get().products) : updater;
    set({ products: nextProducts.map(parseProduct) });
    // REMOVED safeClearAndBulkPut to prevent cache wipe
  },

  upsertProduct: async (product: Product) => {
    const parsedProduct = parseProduct(product);
    set(state => {
      const exists = state.products.some(p => p.id === parsedProduct.id);
      return {
        products: exists
          ? state.products.map(p => (p.id === parsedProduct.id ? parsedProduct : p))
          : [...state.products, parsedProduct],
      };
    });
    await db.products.put(parsedProduct);
  },

  setCustomers: async updater => {
    const nextCustomers = typeof updater === 'function' ? updater(get().customers) : updater;
    set({ customers: nextCustomers.map(parseCustomer) });
  },

  setLedger: async updater => {
    const nextLedger = typeof updater === 'function' ? updater(get().ledger) : updater;
    const parsedLedger = nextLedger.map(parseLedgerEntry);
    set({ ledger: parsedLedger });
    await safeClearAndBulkPut(db.ledger, parsedLedger, 'writing ledger to Dexie');
  },

  setDocuments: async updater => {
    const nextDocs = typeof updater === 'function' ? updater(get().documents) : updater;
    const parsedDocs = nextDocs.map(parseDocument);
    set({ documents: parsedDocs });
    await safeClearAndBulkPut(db.documents, parsedDocs, 'writing documents to Dexie');
  },

  setTransactions: async updater => {
    const nextTransactions = typeof updater === 'function' ? updater(get().transactions) : updater;
    set({ transactions: nextTransactions });
    await safeClearAndBulkPut(db.transactions, nextTransactions, 'writing transactions to Dexie');
  },

  setSuppliers: async updater => {
    const nextSuppliers = typeof updater === 'function' ? updater(get().suppliers) : updater;
    set({ suppliers: nextSuppliers });
    await safeClearAndBulkPut(db.suppliers, nextSuppliers, 'writing suppliers to Dexie');
  },

  setDraftInvoices: async updater => {
    const nextDrafts = typeof updater === 'function' ? updater(get().draftInvoices) : updater;
    set({ draftInvoices: nextDrafts });
    // @ts-expect-error // draft_invoices may be absent in some db versions
    if (db.draft_invoices) {
      // @ts-expect-error // draft_invoices may be absent in some db versions
      await safeClearAndBulkPut(db.draft_invoices, nextDrafts, 'writing draft_invoices to Dexie');
    }
  },

  setPurchaseOrders: async updater => {
    const next = typeof updater === 'function' ? updater(get().purchaseOrders) : updater;
    set({ purchaseOrders: next });
    await safeClearAndBulkPut(db.purchase_orders, next, 'writing POs to Dexie');
  },

  setSupplierInvoices: async updater => {
    const next = typeof updater === 'function' ? updater(get().supplierInvoices) : updater;
    set({ supplierInvoices: next });
    await safeClearAndBulkPut(db.supplier_invoices, next, 'writing supplier invoices to Dexie');
  },

  setSupplierReturns: updater =>
    set(state => ({
      supplierReturns: typeof updater === 'function' ? updater(state.supplierReturns) : updater,
    })),

  setHeldCarts: updater =>
    set(state => ({
      heldCarts: typeof updater === 'function' ? updater(state.heldCarts) : updater,
    })),

  // 🚀 دمج المنتجات التي تغيرت فقط (بدون المساس بالباقي)
  updateProductsDelta: async changedProducts => {
    const newProducts = [...get().products];
    const dbUpdates: Product[] = [];

    changedProducts.forEach(changed => {
      if (!changed) return;
      // فك تشفير البيانات القادمة من السيرفر
      const parsedProduct = parseProduct(changed) as Product;

      const index = newProducts.findIndex(p => p.id === parsedProduct.id);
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

  updateSettings: newSettings =>
    set(state => ({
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

  setHideNumbers: val => set({ hideNumbers: val }),
  toggleHideNumbers: () => set(state => ({ hideNumbers: !state.hideNumbers })),
  toggleTrainingMode: () => set(state => ({ isTrainingMode: !state.isTrainingMode })),
  setUsers: (users: AppUser[]) => set({ users }),
  setCurrentUser: (user: AppUser | null) => set({ currentUser: user }),

  // 🚀 الإدخال الجذري للمخزون
  ingestOcrInvoice: async (ocrProducts, supplierId, totalAmount, invoiceNumber) => {
    const state = get();
    const newPoId = `PO-tmp_${uuid()}`;
    const invoiceDate = new Date().toISOString().split('T')[0];

    const poItems: PurchaseOrderItem[] = [];
    const productsToUpdate: unknown[] = [];
    ocrProducts.forEach((p: unknown) => {
      let finalBarcode = p.barcode;
      const qty = p.convertedQty || p.qty;
      let existingProduct = state.products.find(sp => sp.barcode === finalBarcode);

      if (!finalBarcode) {
        finalBarcode = ''; // Server will generate this
      }

      // Check again if we found by name and it had no barcode initially
      if (!existingProduct && p.isNew === false) {
        existingProduct = state.products.find(sp => sp.name === p.name);
      }

      if (existingProduct) {
        // WAC Calculation (Weighted Average Cost)
        const oldQty = existingProduct.warehouseStock;
        const oldPrice = existingProduct.buyPrice;
        let newBuyPrice = p.buyPrice;

        if (oldQty > 0 && oldPrice > 0) {
          newBuyPrice = (oldQty * oldPrice + qty * p.buyPrice) / (oldQty + qty);
        }

        // Batch Management
        const newBatches = [...(existingProduct.expiryBatches || [])];
        if (p.expiryDate) {
          newBatches.push({
            batchNo: `B-tmp_${uuid().split('-')[0].toUpperCase()}`,
            qty: qty,
            expiryDate: p.expiryDate,
          });
        }

        productsToUpdate.push({
          ...existingProduct,
          barcode: existingProduct.barcode || finalBarcode,
          buyPrice: Math.round(newBuyPrice * 100) / 100,
          sellPrice: p.sellPrice, // Take the newly approved sellPrice
          warehouseStock: oldQty + qty,
          expiryBatches: newBatches,
        });
      } else {
        // New Product
        const newBatches = [];
        if (p.expiryDate) {
          newBatches.push({
            batchNo: `B-tmp_${uuid().split('-')[0].toUpperCase()}`,
            qty: qty,
            expiryDate: p.expiryDate,
          });
        }

        productsToUpdate.push({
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
        });
      }

      poItems.push({
        id: `tmp_${uuid()}`,
        productId: existingProduct?.id || productsToUpdate[productsToUpdate.length - 1].id,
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
}));

```
