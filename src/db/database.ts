import Dexie, { type Table } from 'dexie';
import type {
  Product,
  Customer,
  Transaction,
  LedgerEntry,
  ErpDocument,
  HeldCart,
} from '../shared/types';
import type { OutboxItem } from './outbox';
import type { FixedAsset, Loan, Expense, ExpenseTemplate } from '../shared/types/treasury';

type DiagnosticsLogRow = {
  id?: number;
  ts: number;
  level: 'error' | 'warn' | 'net';
  message: string;
  meta?: string;
};

export type SyncFailureRow = {
  id?: string | number;
  endpoint: string;
  timestamp: number;
  serverError?: string;
  payload?: string;
};

export type ErrorLogRow = {
  id?: number;
  timestamp: number;
  message: string;
};

export class YounesPOSDatabase extends Dexie {
  // تعريف جداول النظام
  products!: Table<Product, number>;
  customers!: Table<Customer, number>;
  transactions!: Table<Transaction, number>;
  ledger!: Table<LedgerEntry, number>;
  documents!: Table<ErpDocument, number>;

  // جداول الموردين والمشتريات
  suppliers!: Table<unknown, number>;
  purchase_orders!: Table<unknown, string>;
  supplier_invoices!: Table<unknown, string>;

  // طابور المزامنة
  syncQueue!: Table<unknown, string>;

  // الجرد
  inventorySessionDrafts!: Table<unknown, string>;

  // الأخطاء والفشل (الجديد في v5)
  syncFailures!: Table<SyncFailureRow, string>;
  errorLog!: Table<ErrorLogRow, number>;
  diagnostics_log!: Table<DiagnosticsLogRow, number>;

  // Outbox Offline Queue (الجديد في v6)
  outbox!: Table<OutboxItem, number>;

  // السلال المعلقة (الجديد في v8)
  heldCarts!: Table<HeldCart, string>;

  // جداول الخزينة (الجديد في v9)
  fixedAssets!: Table<FixedAsset, string>;
  loans!: Table<Loan, string>;
  expenses!: Table<Expense, string>;
  expenseTemplates!: Table<ExpenseTemplate, string>;

  constructor() {
    super('YounesPOS_DB'); // اسم قاعدة بيانات المحل

    // هندسة الفهارس (Indexes): هنا نحدد الأعمدة التي سنبحث بها بكثرة
    this.version(1).stores({
      products: 'id, barcode, name, category',
      customers: 'id, name, phone',
      transactions: 'id, date, customerId',
      ledger: 'id, date, type',
      documents: 'id, date, type',
    });

    // النسخة 2: إضافة الموردين والمشتريات
    this.version(2).stores({
      suppliers: 'id, name, company, status',
      purchase_orders: 'id, date, supplierId, status',
      supplier_invoices: 'id, date, supplierId, status',
    });

    // النسخة 4: إضافة مسودات الجرد
    this.version(4).stores({
      draft_invoices: 'id, date, supplierId',
      syncQueue: 'id, type, status, timestamp',
      inventorySessionDrafts: 'sessionId',
    });

    // النسخة 5: إضافة قوائم الفشل والأخطاء (Dead-letter & Diagnostics)
    this.version(5)
      .stores({
        syncFailures: 'id, docId, endpoint, timestamp',
        errorLog: '++id, timestamp',
      })
      .upgrade(() => {
        // نقل البيانات من النسخة 4 إذا لزم الأمر
      });

    // النسخة 6: إضافة صندوق الصادر للمزامنة الأوفلاين
    this.version(6).stores({
      outbox: '++id, status, createdAt, idempotencyKey',
    });

    // النسخة 7: إضافة سجل التشخيص
    this.version(7).stores({
      diagnostics_log: '++id, ts, level',
    });

    // النسخة 8: إضافة السلال المعلقة لتجنب ضياعها
    this.version(8).stores({
      heldCarts: 'id, timestamp',
    });

    // النسخة 9: إضافة جداول الخزينة والأصول الثابتة المفقودة
    this.version(9).stores({
      fixedAssets: 'id',
      loans: 'id',
      expenses: 'id',
      expenseTemplates: 'id',
    });

    // النسخة 10: فهارس الحساب والمرجع في الأستاذ العام لتحسين استعلامات الخزينة والمزامنة
    this.version(10).stores({
      ledger: 'id, date, account, documentRef',
    });
  }
}

// تصدير نسخة جاهزة من قاعدة البيانات للاستخدام في كل التطبيق
export const db = new YounesPOSDatabase();
