

===== FILE: src/core/auth/migratePasswords.ts (40 lines) =====
```typescript
import { logger } from '../../shared/utils/logger';
import { useStore } from '../../store/useStore';
import { hashPassword } from './password';

/**
 * Migration Script
 * يقوم بالمرور على جميع المستخدمين المخزنين، وإذا كانت كلمات المرور
 * أو أرقام الدخول السريعة غير مشفرة، فإنه يقوم بتشفيرها وتحديث قاعدة البيانات.
 */
export const migratePasswords = () => {
  const store = useStore.getState();
  const users = store.users;

  let migrated = false;
  const newUsers = users.map(user => {
    const updated = { ...user };

    // تشفير كلمة المرور إذا لم تكن مشفرة بالفعل
    if (user.password && !user.password.startsWith('$2')) {
      updated.password = hashPassword(user.password);
      migrated = true;
    }

    // تشفير رمز الدخول (PIN) إذا لم يكن مشفراً
    if (user.pin && !user.pin.startsWith('$2')) {
      updated.pin = hashPassword(user.pin);
      migrated = true;
    }

    return updated;
  });

  if (migrated) {
    store.setUsers(newUsers);
    logger.debug('✅ [Security Migration] Legacy passwords have been successfully encrypted.');
  } else {
    logger.debug('✅ [Security Migration] All passwords are secure. No migration needed.');
  }
};

```


===== FILE: src/core/auth/password.ts (27 lines) =====
```typescript
import bcrypt from 'bcryptjs';

const SALT_ROUNDS = 10;

/**
 * يقوم بتشفير كلمة المرور أو الرمز السري
 */
export const hashPassword = (plain: string): string => {
  if (!plain) return '';
  return bcrypt.hashSync(plain, SALT_ROUNDS);
};

/**
 * يتحقق من تطابق النص الصريح مع الـ Hash المعمى
 */
export const verifyPassword = (plain: string, hash: string): boolean => {
  if (!plain || !hash) return false;

  // 🔒 كل كلمات المرور يجب أن تُخزَّن كـ bcrypt hash. لا يوجد أي مسار رجعي للنص الصريح.
  // (migratePasswords يُشغَّل عند الإقلاع لترقية أي بيانات قديمة قبل الوصول إلى هنا)
  if (!hash.startsWith('$2a$') && !hash.startsWith('$2b$') && !hash.startsWith('$2y$')) {
    return false;
  }

  return bcrypt.compareSync(plain, hash);
};

```


===== FILE: src/core/db/repository.ts (52 lines) =====
```typescript
import type { Table } from 'dexie';
import { logger } from '../../shared/utils/logger';

export const safeClearAndBulkPut = async <T, Key>(
  table: Table<T, Key>,
  items: T[],
  context: string
): Promise<void> => {
  try {
    await table.clear();
    await table.bulkPut(items);
  } catch (error) {
    logger.error(`Error in ${context}:`, error);
  }
};

export const safeBulkPut = async <T, Key>(
  table: Table<T, Key>,
  items: T[],
  context: string
): Promise<void> => {
  try {
    await table.bulkPut(items);
  } catch (error) {
    logger.error(`Error in ${context}:`, error);
  }
};

export const safePut = async <T, Key>(
  table: Table<T, Key>,
  item: T,
  context: string
): Promise<void> => {
  try {
    await table.put(item);
  } catch (error) {
    logger.error(`Error in ${context}:`, error);
  }
};

export const safeDelete = async <T, Key>(
  table: Table<T, Key>,
  key: Key,
  context: string
): Promise<void> => {
  try {
    await table.delete(key);
  } catch (error) {
    logger.error(`Error in ${context}:`, error);
  }
};

```


===== FILE: src/core/db/reset.ts (50 lines) =====
```typescript
import { logger } from '../../shared/utils/logger';
import { db } from '../../db/database';
import { useStore } from '../../store/useStore';

export const generateBackupData = async () => {
  const store = useStore.getState();
  const backup = {
    products: store.products,
    customers: store.customers,
    ledger: store.ledger,
    documents: store.documents,
    transactions: store.transactions,
    suppliers: store.suppliers,
    purchaseOrders: store.purchaseOrders,
    supplierInvoices: store.supplierInvoices,
    timestamp: new Date().toISOString(),
  };
  return JSON.stringify(backup, null, 2);
};

export const downloadBackup = (jsonData: string) => {
  const blob = new Blob([jsonData], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `younespos_backup_${new Date().toISOString().split('T')[0]}.json`;
  a.click();
  URL.revokeObjectURL(url);
};

export const secureFactoryReset = async () => {
  try {
    // 1. Force Backup
    const backupData = await generateBackupData();
    downloadBackup(backupData);

    // 2. Clear LocalStorage completely except maybe license info if any (we clear all for now)
    localStorage.clear();

    // 3. Delete Dexie database
    await db.delete();

    // 4. Reload page to start fresh
    window.location.reload();
  } catch (error) {
    logger.error('Factory Reset Failed:', error);
    alert('حدث خطأ أثناء مسح البيانات.');
  }
};

```


===== FILE: src/core/db/salesRepository.ts (36 lines) =====
```typescript
import { YounesPOSDatabase } from '../../db/database';
import type { ErpDocument, LedgerEntry, Product, Customer } from '../../shared/types';

export interface SalePayload {
  syncPayload: unknown;
  newDoc: ErpDocument;
  entries: LedgerEntry[];
  productsToUpdate: Product[];
  updatedCustomer?: Customer | null;
}

/**
 * 🚀 معاملة ذرية (Atomic Transaction) لضمان حفظ كل شيء أو إلغاء كل شيء في مسار البيع
 */
export async function persistSaleAtomic(
  db: YounesPOSDatabase,
  payload: SalePayload
): Promise<void> {
  const { syncPayload, newDoc, entries, productsToUpdate, updatedCustomer } = payload;

  await db.transaction(
    'rw',
    [db.syncQueue, db.documents, db.ledger, db.products, db.customers],
    async () => {
      await db.syncQueue.put(syncPayload);
      await db.documents.add(newDoc);
      await db.ledger.bulkAdd(entries);
      await db.products.bulkPut(productsToUpdate);

      if (updatedCustomer) {
        await db.customers.put(updatedCustomer);
      }
    }
  );
}

```


===== FILE: src/core/errors/AppError.ts (47 lines) =====
```typescript
export enum ErrorCode {
  NETWORK_ERROR = 'NETWORK_ERROR',
  SERVER_UNAVAILABLE = 'SERVER_UNAVAILABLE',
  NOT_FOUND = 'NOT_FOUND',
  VALIDATION_ERROR = 'VALIDATION_ERROR',
  DB_ERROR = 'DB_ERROR',
  AUTH_ERROR = 'AUTH_ERROR',
  AI_ERROR = 'AI_ERROR',
}

export class AppError extends Error {
  public code: ErrorCode;
  public statusCode?: number;
  public context?: Record<string, unknown>;

  constructor(
    code: ErrorCode,
    message: string,
    statusCode?: number,
    context?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.statusCode = statusCode;
    this.context = context;

    // Set prototype explicitly for extending Error in TypeScript
    Object.setPrototypeOf(this, AppError.prototype);
  }

  public isNetworkError(): boolean {
    return this.code === ErrorCode.NETWORK_ERROR || this.code === ErrorCode.SERVER_UNAVAILABLE;
  }

  public isServerError(): boolean {
    return (
      this.code === ErrorCode.SERVER_UNAVAILABLE ||
      (this.statusCode !== undefined && this.statusCode >= 500)
    );
  }

  public isNotFoundError(): boolean {
    return this.code === ErrorCode.NOT_FOUND || this.statusCode === 404;
  }
}

```


===== FILE: src/core/errors/ErrorBoundary.tsx (72 lines) =====
```typescript
import { logger } from '../../shared/utils/logger';
import React, { Component } from 'react';
import type { ReactNode, ErrorInfo } from 'react';

import { AlertTriangle, RefreshCw } from 'lucide-react';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    // Update state so the next render will show the fallback UI.
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    // You can also log the error to an error reporting service
    logger.error('Uncaught error:', error, errorInfo);
  }

  private handleRetry = () => {
    this.setState({ hasError: false, error: null });
  };

  public render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      return (
        <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl p-8 max-w-md w-full text-center border border-slate-100">
            <div className="w-20 h-20 bg-rose-100 rounded-full flex items-center justify-center mx-auto mb-6">
              <AlertTriangle className="w-10 h-10 text-rose-600" />
            </div>

            <h1 className="text-2xl font-bold text-slate-800 mb-2">حدث خطأ غير متوقع</h1>

            <p className="text-slate-600 mb-8 leading-relaxed">
              {this.state.error?.message ||
                'عذراً، حدث خطأ ما أثناء معالجة طلبك. يرجى المحاولة مرة أخرى.'}
            </p>

            <button
              onClick={this.handleRetry}
              className="w-full flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold py-3 px-6 rounded-xl transition-colors active:scale-95 shadow-lg shadow-indigo-200"
            >
              <RefreshCw className="w-5 h-5" />
              إعادة المحاولة
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

```


===== FILE: src/db/__tests__/outbox.test.ts (205 lines) =====
```typescript
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { enqueue, flushOutbox, pendingCount } from '../outbox';
import { db } from '../database';

// Mock DB
vi.mock('../database', () => {
  const store: unknown[] = [];
  let idCounter = 1;
  return {
    db: {
      outbox: {
        add: vi.fn(async item => {
          const id = idCounter++;
          store.push({ ...item, id });
          return id;
        }),
        update: vi.fn(async (id, changes) => {
          const item = store.find(i => i.id === id);
          if (item) Object.assign(item, changes);
          return 1;
        }),
        delete: vi.fn(async id => {
          const idx = store.findIndex(i => i.id === id);
          if (idx > -1) store.splice(idx, 1);
        }),
        where: vi.fn(() => ({
          anyOf: vi.fn((...args) => ({
            sortBy: vi.fn(async () => {
              // Return all matching status sorted by createdAt
              return store
                .filter(i => args.includes(i.status))
                .sort((a, b) => a.createdAt - b.createdAt);
            }),
            count: vi.fn(async () => {
              return store.filter(i => args.includes(i.status)).length;
            }),
          })),
        })),
      },
      // For accessing store inside tests
      _getStore: () => store,
      _resetStore: () => {
        store.length = 0;
        idCounter = 1;
      },
    },
  };
});

// Mock fetch and API client
const fetchMock = vi.fn();
global.fetch = fetchMock;

vi.mock('../../api/client', () => ({
  getApiBase: () => 'http://test.api',
  getApiToken: () => 'fake-token',
  apiFetch: vi.fn(),
}));

// Mock syncEngine to avoid actual imports during test
vi.mock('../../core/sync/syncEngine', () => ({
  syncEngine: { reconcileIds: vi.fn().mockResolvedValue(true) },
}));

describe('outbox.ts - Offline Queue & Sync', () => {
  beforeEach(() => {
    (db as unknown)._resetStore();
    fetchMock.mockReset();
    vi.stubGlobal('navigator', { onLine: true });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('enqueue increments pendingCount and sets status to pending', async () => {
    vi.stubGlobal('navigator', { onLine: false }); // prevent flush
    await enqueue({
      endpoint: '/sales',
      method: 'POST',
      payload: { test: 1 },
      idempotencyKey: 'key-1',
    });
    const count = await pendingCount();
    expect(count).toBe(1);

    const store = (db as unknown)._getStore();
    expect(store[0].status).toBe('pending');
    expect(store[0].idempotencyKey).toBe('key-1');
  });

  it('successful flush empties queue', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    await enqueue({ endpoint: '/sales', method: 'POST', payload: { test: 1 } });

    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ success: true }),
    });

    vi.stubGlobal('navigator', { onLine: true });
    await flushOutbox();

    const count = await pendingCount();
    expect(count).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('5xx server error -> retries++ with backoff (queue not emptied)', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    await enqueue({ endpoint: '/sales', method: 'POST', payload: { test: 1 } });

    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 503,
      json: async () => ({ error: 'Service Unavailable' }),
    });

    vi.stubGlobal('navigator', { onLine: true });
    await flushOutbox();

    const store = (db as unknown)._getStore();
    expect(store.length).toBe(1);
    expect(store[0].status).toBe('failed');
    expect(store[0].retries).toBe(1);
  });

  it('4xx client error -> marked failed and retries stop', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    await enqueue({ endpoint: '/sales', method: 'POST', payload: { test: 1 } });

    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 400,
      json: async () => ({ error: 'Bad Request' }),
    });

    vi.stubGlobal('navigator', { onLine: true });
    await flushOutbox();

    const store = (db as unknown)._getStore();
    expect(store.length).toBe(1);
    expect(store[0].status).toBe('failed');
    expect(store[0].lastError).toContain('Client 400');
  });

  it('409 Conflict -> already processed on server, safely drops', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    await enqueue({ endpoint: '/sales', method: 'POST', payload: { test: 1 } });

    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({ error: 'Conflict' }),
    });

    vi.stubGlobal('navigator', { onLine: true });
    await flushOutbox();

    const count = await pendingCount();
    expect(count).toBe(0); // Dropped
  });

  it('idempotencyKey stays STABLE across retries (no duplicate charge)', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    await enqueue({
      endpoint: '/sales',
      method: 'POST',
      payload: { test: 1 },
      idempotencyKey: 'stable-key',
    });

    // First try fails 5xx
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500 });
    vi.stubGlobal('navigator', { onLine: true });
    await flushOutbox();

    // Wait for backoff to expire (simulated by updating updatedAt manually or mocking Date.now)
    const store = (db as unknown)._getStore();
    store[0].updatedAt = 0; // Force immediate retry
    store[0].status = 'failed';

    // Second try succeeds
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({}) });
    await flushOutbox();

    // The fetch calls should both have the exact same idempotency key
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'http://test.api/sales',
      expect.objectContaining({
        headers: expect.objectContaining({ 'Idempotency-Key': 'stable-key' }),
      })
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      'http://test.api/sales',
      expect.objectContaining({
        headers: expect.objectContaining({ 'Idempotency-Key': 'stable-key' }),
      })
    );
  });
});

```


===== FILE: src/db/database.ts (82 lines) =====
```typescript
import Dexie, { type Table } from 'dexie';
import type { Product, Customer, Transaction, LedgerEntry, ErpDocument } from '../shared/types';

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
  syncFailures!: Table<unknown, string>;
  errorLog!: Table<unknown, number>;
  diagnostics_log!: Table<unknown, number>;

  // Outbox Offline Queue (الجديد في v6)
  outbox!: Table<unknown, number>;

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
        // eslint-disable-next-line unused-imports/no-unused-vars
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
  }
}

// تصدير نسخة جاهزة من قاعدة البيانات للاستخدام في كل التطبيق
export const db = new YounesPOSDatabase();

```


===== FILE: src/db/migration.ts (55 lines) =====
```typescript
import { logger } from '../shared/utils/logger';
import { db } from './database';

export async function migrateFromLocalStorage() {
  // التحقق مما إذا تمت عملية الترحيل سابقاً لمنع التكرار
  if (localStorage.getItem('younes_migrated_to_dexie') === 'true') {
    return;
  }

  try {
    logger.debug('⏳ جاري ترحيل البيانات إلى قاعدة Dexie...');

    // 1. ترحيل المنتجات
    const localProducts = localStorage.getItem('younes_products');
    if (localProducts) {
      const parsed = JSON.parse(localProducts);
      if (parsed.length > 0) await db.products.bulkPut(parsed);
    }

    // 2. ترحيل الزبائن
    const localCustomers = localStorage.getItem('younes_customers');
    if (localCustomers) {
      const parsed = JSON.parse(localCustomers);
      if (parsed.length > 0) await db.customers.bulkPut(parsed);
    }

    // 3. ترحيل المبيعات (Transactions)
    const localTx = localStorage.getItem('younes_transactions');
    if (localTx) {
      const parsed = JSON.parse(localTx);
      if (parsed.length > 0) await db.transactions.bulkPut(parsed);
    }

    // 4. ترحيل القيود المحاسبية (Ledger)
    const localLedger = localStorage.getItem('younes_ledger');
    if (localLedger) {
      const parsed = JSON.parse(localLedger);
      if (parsed.length > 0) await db.ledger.bulkPut(parsed);
    }

    // 5. ترحيل الفواتير والمستندات (Documents)
    const localDocs = localStorage.getItem('younes_documents');
    if (localDocs) {
      const parsed = JSON.parse(localDocs);
      if (parsed.length > 0) await db.documents.bulkPut(parsed);
    }

    // وضع علامة النجاح لكي لا يعمل السكربت مرة أخرى
    localStorage.setItem('younes_migrated_to_dexie', 'true');
    logger.debug('✅ اكتمل الترحيل بنجاح! بياناتك الآن آمنة في IndexedDB.');
  } catch (error) {
    logger.error('❌ حدث خطأ أثناء الترحيل:', error);
  }
}

```


===== FILE: src/db/outbox.ts (146 lines) =====
```typescript
import { db } from './database';
import { getApiBase, getApiToken } from '../api/client';

export type OutboxStatus = 'pending' | 'inflight' | 'failed';

export interface OutboxItem {
  id?: number;
  endpoint: string; // e.g. '/sales', '/inventory/adjust', '/returns'
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  payload: unknown;
  idempotencyKey: string;
  status: OutboxStatus;
  retries: number;
  lastError?: string;
  createdAt: number;
  updatedAt: number;
}

export async function enqueue(op: {
  endpoint: string;
  method: OutboxItem['method'];
  payload: unknown;
  idempotencyKey?: string;
}): Promise<void> {
  const now = Date.now();
  await db.outbox.add({
    endpoint: op.endpoint,
    method: op.method,
    payload: op.payload,
    idempotencyKey: op.idempotencyKey ?? crypto.randomUUID(),
    status: 'pending',
    retries: 0,
    createdAt: now,
    updatedAt: now,
  });
  // fire-and-forget; never block the UI
  void flushOutbox();
}

let flushing = false;

export async function flushOutbox(): Promise<void> {
  if (flushing) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  flushing = true;
  try {
    const items = await db.outbox.where('status').anyOf('pending', 'failed').sortBy('createdAt'); // strict FIFO

    for (const item of items) {
      // exponential backoff for previously failed items (cap 30s)
      const backoff = Math.min(30000, 1000 * 2 ** item.retries);
      if (item.status === 'failed' && Date.now() - item.updatedAt < backoff) continue;

      await db.outbox.update(item.id!, { status: 'inflight', updatedAt: Date.now() });
      try {
        const token = getApiToken();
        const finalEndpoint = item.endpoint === '/checkout' ? '/api/checkout' : item.endpoint;
        const res = await fetch(`${getApiBase()}${finalEndpoint}`, {
          method: item.method,
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': item.idempotencyKey,
            ...(token ? { Authorization: 'Bearer ' + token } : {}),
          },
          body: JSON.stringify(item.payload),
        });

        if (res.status === 409) {
          // already processed on server → safe to drop
          await db.outbox.delete(item.id!);
          continue;
        }
        if (res.status >= 400 && res.status < 500) {
          // permanent client error: stop retrying, keep for inspection
          await db.outbox.update(item.id!, {
            status: 'failed',
            retries: item.retries + 1,
            lastError: `Client ${res.status} (won't auto-retry)`,
            updatedAt: Date.now(),
          });
          continue;
        }
        if (!res.ok) throw new Error(`Server ${res.status}`); // 5xx → retry later
        const responseData = await res.json().catch(() => null);
        if (responseData && responseData.idMap) {
          import('../core/sync/syncEngine').then(({ syncEngine }) => {
            syncEngine.reconcileIds(responseData.idMap).catch(console.error);
          });
        }
        await db.outbox.delete(item.id!); // success
      } catch (err) {
        await db.outbox.update(item.id!, {
          status: 'failed',
          retries: item.retries + 1,
          lastError: String((err as Error)?.message ?? err),
          updatedAt: Date.now(),
        });
      }
    }
  } finally {
    flushing = false;
  }
}

// one-time migration from the old localStorage queue
export async function migrateLegacyQueue(): Promise<void> {
  const raw = localStorage.getItem('younespos_offline_queue');
  if (!raw) return;
  try {
    const legacy = JSON.parse(raw) as unknown[];
    for (const old of legacy) {
      let endpoint = old.endpoint ?? old.url;
      if (!endpoint) {
        // Fallbacks for the old queue types
        if (old.type === 'adjust_stock') endpoint = '/inventory/adjust';
        else if (old.type === 'add_product') endpoint = '/products';
        else if (old.type === 'ghost_item') endpoint = '/ghost-items';
      }

      await db.outbox.add({
        endpoint: endpoint, // map old shape → new
        method: old.method ?? 'POST',
        payload: old.payload ?? old.body ?? old,
        idempotencyKey: old.idempotencyKey ?? crypto.randomUUID(),
        status: 'pending',
        retries: 0,
        createdAt: old.timestamp ?? Date.now(),
        updatedAt: Date.now(),
      });
    }
  } catch {
    /* ignore malformed */
  }
  localStorage.removeItem('younespos_offline_queue');
}

export async function pendingCount(): Promise<number> {
  return db.outbox.where('status').anyOf('pending', 'failed', 'inflight').count();
}

// wire background sync
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => void flushOutbox());
  setInterval(() => void flushOutbox(), 15000);
}

```


===== FILE: src/utils/audioUtils.ts (87 lines) =====
```typescript
import { logger } from '../shared/utils/logger';
// Web Audio API Sound Generator for POS

export class SoundManager {
  public audioCtx: AudioContext | null = null;
  public volume: number = 0.5;
  public profile: string = 'modern';

  public init() {
    if (!this.audioCtx) {
      const AudioContextClass = window.AudioContext || (window as unknown).webkitAudioContext;
      if (AudioContextClass) {
        this.audioCtx = new AudioContextClass();
      }
    }

    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      // Resume must be called inside a user gesture, catch errors silently if not
      this.audioCtx.resume().catch(() => {});
    }
  }

  public setVolume(vol: number) {
    this.volume = Math.max(0, Math.min(1, vol)); // Clamp volume between 0 and 1
  }

  public playBeep(freq = 800, type: OscillatorType = 'sine', duration = 0.1, vol = 0.1) {
    try {
      this.init();
      if (!this.audioCtx || this.volume <= 0) return;

      const oscillator = this.audioCtx.createOscillator();
      const gainNode = this.audioCtx.createGain();

      oscillator.type = type;
      oscillator.frequency.setValueAtTime(freq, this.audioCtx.currentTime);

      // exponentialRampToValueAtTime fails if the start or end value is exactly 0.
      // So we use a tiny positive value (0.0001) instead of 0.
      const safeVol = Math.max(0.0001, vol * this.volume);
      gainNode.gain.setValueAtTime(safeVol, this.audioCtx.currentTime);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, this.audioCtx.currentTime + duration);

      oscillator.connect(gainNode);
      gainNode.connect(this.audioCtx.destination);

      oscillator.start();
      oscillator.stop(this.audioCtx.currentTime + duration);
    } catch (e) {
      logger.warn('Audio play failed', e);
    }
  }

  // صوت الإضافة للسلة (ناعم واحترافي)
  public playAdd() {
    this.playBeep(1200, 'sine', 0.1, 0.1);
  }

  // صوت الخطأ أو الرصيد غير كافٍ
  public playError() {
    this.playBeep(150, 'sawtooth', 0.3, 0.2);
    setTimeout(() => this.playBeep(150, 'sawtooth', 0.4, 0.2), 150);
  }

  // صوت الحذف من السلة
  public playRemove() {
    this.playBeep(300, 'triangle', 0.15, 0.1);
  }

  public playDelete() {
    this.playRemove();
  }

  // صوت الدفع / النجاح
  public playSuccess() {
    this.playBeep(600, 'sine', 0.1, 0.1);
    setTimeout(() => this.playBeep(800, 'sine', 0.15, 0.1), 100);
    setTimeout(() => this.playBeep(1200, 'sine', 0.2, 0.1), 250);
  }

  public playCheckout() {
    this.playSuccess();
  }
}

export const posSounds = new SoundManager();

```


===== FILE: src/utils/diagnostics.ts (49 lines) =====
```typescript
import { db } from '../db/database';

export async function logDiagnostic(
  level: 'error' | 'warn' | 'net',
  message: string,
  meta?: unknown
) {
  try {
    await db.table('diagnostics_log').add({
      ts: Date.now(),
      level,
      message: String(message).slice(0, 500),
      meta: meta ? JSON.stringify(meta).slice(0, 2000) : undefined,
    });
    // keep only the last 500
    const count = await db.table('diagnostics_log').count();
    if (count > 500) {
      const old = await db
        .table('diagnostics_log')
        .orderBy('ts')
        .limit(count - 500)
        .primaryKeys();
      await db.table('diagnostics_log').bulkDelete(old);
    }
  } catch {
    /* never throw from the logger */
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('error', e =>
    logDiagnostic('error', e.message, { src: e.filename, line: e.lineno })
  );
  window.addEventListener('unhandledrejection', (e: unknown) =>
    logDiagnostic('error', 'unhandledrejection: ' + (e?.reason?.message || e?.reason))
  );
}

export async function exportDiagnostics() {
  const rows = await db.table('diagnostics_log').orderBy('ts').reverse().toArray();
  const blob = new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `superpos-diagnostics-${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

```


===== FILE: src/utils/soundFeedback.ts (33 lines) =====
```typescript
// Web Audio API بدون مكتبات خارجية
let audioCtx: AudioContext | null = null;

export function playBeep(type: 'success' | 'error' = 'success') {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || (window as unknown).webkitAudioContext)();
    const oscillator = audioCtx.createOscillator();
    const gainNode = audioCtx.createGain();
    oscillator.connect(gainNode);
    gainNode.connect(audioCtx.destination);

    if (type === 'success') {
      oscillator.frequency.setValueAtTime(880, audioCtx.currentTime);
      oscillator.frequency.exponentialRampToValueAtTime(1200, audioCtx.currentTime + 0.1);
    } else {
      oscillator.frequency.setValueAtTime(300, audioCtx.currentTime);
      oscillator.frequency.exponentialRampToValueAtTime(200, audioCtx.currentTime + 0.2);
    }

    gainNode.gain.setValueAtTime(0.3, audioCtx.currentTime);
    gainNode.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.3);
    oscillator.start(audioCtx.currentTime);
    oscillator.stop(audioCtx.currentTime + 0.3);
    // eslint-disable-next-line unused-imports/no-unused-vars
  } catch (e) {
    // صامت إذا فشل Audio API
  }
}

export function vibrate(pattern: number | number[] = 100) {
  if (navigator.vibrate) navigator.vibrate(pattern);
}

```


===== FILE: src/utils/supplierUtils.ts (152 lines) =====
```typescript
// ─────────────────────────────────────────────────────────────
// supplierUtils.ts — Supplier KPI calculations for YounesPOS
// ─────────────────────────────────────────────────────────────

interface SupplierLike {
  id: string | number;
  debt?: number;
  outstandingBalance?: number;
  status?: string;
  isArchived?: boolean;
}

interface PurchaseOrderLike {
  supplierId?: string | number;
  total?: number;
  totalAmount?: number;
  date?: string;
  createdAt?: string;
}

interface SupplierInvoiceLike {
  supplierId?: string | number;
  total?: number;
  totalAmount?: number;
  amount?: number;
  date?: string;
  createdAt?: string;
  status?: string;
}

// eslint-disable-next-line unused-imports/no-unused-vars
interface SupplierTransactionLike {
  supplierId?: string | number;
  amount?: number;
  date?: string;
  type?: string;
}

// ─── Date helpers ─────────────────────────────────────────────
function isThisMonth(dateStr?: string): boolean {
  if (!dateStr) return false;
  try {
    const d = new Date(dateStr);
    const now = new Date();
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  } catch {
    return false;
  }
}

function isOverdue(dateStr?: string): boolean {
  if (!dateStr) return false;
  try {
    const d = new Date(dateStr);
    return d < new Date();
  } catch {
    return false;
  }
}

// ─── KPI Calculations ─────────────────────────────────────────
export function calcTotalDebt(suppliers: SupplierLike[]): number {
  return suppliers
    .filter(s => !s.isArchived)
    .reduce((sum, s) => sum + (s.debt ?? s.outstandingBalance ?? 0), 0);
}

export function calcActiveSuppliers(suppliers: SupplierLike[]): { active: number; total: number } {
  const nonArchived = suppliers.filter(s => !s.isArchived);
  const active = nonArchived.filter(
    s => s.status === 'Active' || s.status === 'active' || !s.status
  ).length;
  return { active, total: nonArchived.length };
}

export function calcMonthlySpend(
  purchaseOrders: PurchaseOrderLike[],
  supplierInvoices: SupplierInvoiceLike[]
): number {
  const fromPOs = purchaseOrders
    .filter(po => isThisMonth(po.date || po.createdAt))
    .reduce((sum, po) => sum + (po.total ?? po.totalAmount ?? 0), 0);

  const fromInvoices = supplierInvoices
    .filter(inv => isThisMonth(inv.date || inv.createdAt))
    .reduce((sum, inv) => sum + (inv.total ?? inv.totalAmount ?? inv.amount ?? 0), 0);

  // Use POs if available, fallback to invoices
  return fromPOs > 0 ? fromPOs : fromInvoices;
}

export function calcOverdueCount(
  suppliers: SupplierLike[],
  supplierInvoices: SupplierInvoiceLike[]
): number {
  return supplierInvoices.filter(inv => {
    const supplier = suppliers.find(s => String(s.id) === String(inv.supplierId));
    if (!supplier || supplier.isArchived) return false;
    return (
      (inv.status === 'Pending' || inv.status === 'Overdue') && isOverdue(inv.date || inv.createdAt)
    );
  }).length;
}

export function calcSupplierMonthlySpend(
  supplierId: string | number,
  purchaseOrders: PurchaseOrderLike[]
): number {
  return purchaseOrders
    .filter(
      po => String(po.supplierId) === String(supplierId) && isThisMonth(po.date || po.createdAt)
    )
    .reduce((sum, po) => sum + (po.total ?? po.totalAmount ?? 0), 0);
}

export function calcSupplierInvoiceCount(
  supplierId: string | number,
  supplierInvoices: SupplierInvoiceLike[]
): number {
  return supplierInvoices.filter(inv => String(inv.supplierId) === String(supplierId)).length;
}

export function getSupplierStatusLabel(status: string | undefined): {
  label: string;
  color: string;
} {
  switch (status) {
    case 'Active':
      return { label: 'نشط', color: 'emerald' };
    case 'On Hold':
      return { label: 'معلق', color: 'amber' };
    case 'Inactive':
      return { label: 'غير نشط', color: 'slate' };
    default:
      return { label: 'نشط', color: 'emerald' };
  }
}

export function calcMonthlySpendTrend(purchaseOrders: PurchaseOrderLike[], months = 6): number[] {
  const now = new Date();
  return Array.from({ length: months }, (_, i) => {
    const target = new Date(now.getFullYear(), now.getMonth() - (months - 1 - i), 1);
    return purchaseOrders
      .filter(po => {
        if (!po.date && !po.createdAt) return false;
        const d = new Date(po.date ?? po.createdAt!);
        return d.getFullYear() === target.getFullYear() && d.getMonth() === target.getMonth();
      })
      .reduce((sum, po) => sum + (po.total ?? po.totalAmount ?? 0), 0);
  });
}

```
