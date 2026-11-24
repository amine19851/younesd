export interface Supplier {
  id: string | number;
  name: string;
  company: string;
  category: string;
  phone: string;
  phoneSecondary: string;
  address: string;
  marketRegion: string;
  nif: string;
  rc: string;
  nis: string;
  articleNo: string;
  ccp: string;
  rib: string;
  debt: number;
  creditLimit: number;
  status?: string;
  lastSupply: string;
  regDate: string;
  paymentTerms: string;
  driverName: string;
  driverPlate: string;
  internalNotes: string;
  communicationMethod: string;
  email?: string;
  outstandingBalance: number;
  balanceCents?: number;
  tags?: string[];
  isArchived?: boolean;
  recentInvoices?: unknown[];
  // KPIs
  kpiDeliveryScore?: number; // 0-100
  kpiQualityScore?: number; // 0-100
  recentDeliveries?: { date: string; amount: number }[];
}

export interface PurchaseOrderItem {
  id: string;
  productId?: string | number;
  barcode?: string;
  productName: string;
  qty: number;
  unit: string;
  unitPrice: number;
  total: number;
  receivedQty: number;
  expiryDate?: string;
  batchNo?: string;
}

export interface PurchaseOrder {
  id: string;
  supplierId: string | number;
  date: string;
  expectedDate?: string;
  status: 'مسودة' | 'قيد الموافقة' | 'معتمد' | 'استلام جزئي' | 'مستلم' | 'مغلق';
  totalAmount: number;
  items: PurchaseOrderItem[];
  notes?: string;
}

export interface SupplierInvoice {
  id: string;
  invoiceNumber?: string;
  supplierId: string | number;
  poId?: string;
  date: string;
  dueDate?: string;
  totalAmount: number;
  paidAmount: number;
  status: 'غير مدفوعة' | 'دفع جزئي' | 'مدفوعة';
  items: PurchaseOrderItem[];
  isOCR?: boolean;
}
