export interface ProductPackTier {
  barcode: string;
  label: string;
  units: number;
  unitPrice?: number;
  unitPriceCents?: number;
}

export interface CartAddOptions {
  isWholesale?: boolean;
  packLabel?: string;
  packBarcode?: string;
  packUnits?: number;
}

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
  buyPriceCents?: number;
  sellPrice: number;
  sellPriceCents?: number;
  price?: number;
  isActive?: boolean;
  salesHistory?: Array<{ date: string; qty: number; price?: number }>;
  unitType?: string;
  unitsPerPack?: number;
  creditPrice?: number;
  creditPriceCents?: number;
  wholesalePrice?: number;
  wholesalePriceCents?: number;
  semiWholesalePrice?: number;
  semiWholesalePriceCents?: number;
  expiryBatches?: {
    batchNo: string;
    qty: number;
    expiryDate: string;
    location?: 'shop' | 'warehouse' | string;
    cost?: number;
  }[];
  metadata?: unknown;
  status?: string;
  imageUrl?: string;
  isNew?: boolean;
  wholesaleBarcode?: string;
  linkMargin?: boolean;
  allowNegativeStock?: boolean;
}

export interface Customer {
  id: string | number;
  name: string;
  phone?: string;
  debt: number;
  currentDebt?: number;
  currentDebtCents?: number;
  creditBalance: number;
  creditBalanceCents?: number;
  loyaltyPoints: number | null;
  lifetimeValue: number | null;
  lifetimeValueCents?: number | null;
  creditLimit: number | null;
  creditLimitCents?: number | null;
  balance: number;
  balanceCents?: number;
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
  isSemiWholesale?: boolean;
  isManualPrice?: boolean;
  packLabel?: string;
  packBarcode?: string;
  packUnits?: number;
}

export interface HeldCart {
  id?: string;
  timestamp: number;
  cart: CartItem[];
  customer: Customer | null;
  paymentMethod?: 'cash' | 'credit' | 'split';
  globalDiscount?: number;
  isReturnMode?: boolean;
  linkedOriginalDocId?: string | null;
  note?: string;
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
  debitCents?: number;
  credit: number;
  creditCents?: number;
  description: string;
  documentRef?: string;
  pendingSync?: boolean;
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
    | 'safe_deposit'
    | 'safe_withdrawal'
    | 'bank_withdrawal'
    | 'account_netting'
    | 'expense'
    | 'asset_purchase'
    | 'depreciation'
    | 'loan_issue'
    | 'loan_payment'
    | string;
  date: string;
  amount: number;
  amountCents?: number;
  totalCents?: number;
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
  cancelledAt?: string;
  cancelledBy?: string;
  cancelReason?: string;
  cancelIdempotencyKey?: string;
  approver_id?: number | null;
  approverId?: number | null;
  approverName?: string | null;
  pendingSync?: boolean;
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
