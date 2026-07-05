

===== FILE: src/modules/Returns/components/ReturnResultView.tsx (107 lines) =====
```typescript
import React from 'react';
import { motion } from 'framer-motion';
import { CheckCircle2, FileText, Package } from 'lucide-react';
import type { ReturnResult } from '../types';
import { formatDZD } from '../../../shared/utils/format';

export function ReturnResultView({
  result,
  onClose,
}: {
  result: ReturnResult;
  onClose: () => void;
}) {
  const doc = result.document;
  const items = doc.details?.items || [];

  return (
    <motion.div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
    >
      <motion.div
        className="bg-white dark:bg-gray-900 rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden"
        initial={{ scale: 0.9, opacity: 0, y: 20 }}
        animate={{ scale: 1, opacity: 1, y: 0 }}
      >
        <div className="bg-emerald-500 p-8 text-center text-white">
          <motion.div
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            transition={{ type: 'spring', bounce: 0.5, delay: 0.2 }}
            className="w-20 h-20 bg-white/20 rounded-full flex items-center justify-center mx-auto mb-4"
          >
            <CheckCircle2 className="w-12 h-12 text-white" />
          </motion.div>
          <h2 className="text-2xl font-bold mb-2">تمت عملية الإرجاع بنجاح</h2>
          <p className="text-emerald-100 opacity-90 text-sm">
            تم تحديث المخزون والقيود المحاسبية تلقائياً
          </p>
        </div>

        <div className="p-6">
          <div className="space-y-4">
            <div className="flex items-center justify-between p-4 bg-gray-50 dark:bg-gray-800 rounded-xl border border-gray-100 dark:border-gray-700">
              <div className="flex items-center gap-3">
                <FileText className="text-blue-500 w-5 h-5" />
                <span className="text-gray-600 dark:text-gray-300 font-medium">
                  رقم مستند الإرجاع
                </span>
              </div>
              <span className="font-mono font-bold text-gray-900 dark:text-white">{doc.id}</span>
            </div>

            <div className="flex items-center justify-between p-4 bg-gray-50 dark:bg-gray-800 rounded-xl border border-gray-100 dark:border-gray-700">
              <div className="flex items-center gap-3">
                <CheckCircle2 className="text-emerald-500 w-5 h-5" />
                <span className="text-gray-600 dark:text-gray-300 font-medium">المبلغ المرجع</span>
              </div>
              <span className="text-xl font-bold text-emerald-600">{formatDZD(doc.amount)}</span>
            </div>

            {items.length > 0 && (
              <div className="mt-6">
                <h3 className="text-sm font-bold text-gray-900 dark:text-white mb-3 flex items-center gap-2">
                  <Package className="w-4 h-4 text-gray-400" />
                  تفاصيل المرتجعات
                </h3>
                <div className="border border-gray-100 dark:border-gray-700 rounded-xl divide-y divide-gray-100 dark:divide-gray-800">
                  {items.map((it, idx) => (
                    <div key={idx} className="flex justify-between items-center p-3 text-sm">
                      <span className="text-gray-700 dark:text-gray-300 font-medium">
                        {it.name}
                      </span>
                      <div className="flex gap-4 text-gray-500">
                        <span>
                          الكمية: <b className="text-gray-900 dark:text-white">{it.returnQty}</b>
                        </span>
                        <span>
                          إجمالي:{' '}
                          <b className="text-gray-900 dark:text-white">
                            {formatDZD(it.lineRefund)}
                          </b>
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="p-6 border-t border-gray-100 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/50">
          <button
            onClick={onClose}
            className="w-full py-3 bg-gray-900 hover:bg-black dark:bg-white dark:hover:bg-gray-100 dark:text-gray-900 text-white font-bold rounded-xl transition-colors shadow-lg"
          >
            إغلاق
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}

```


===== FILE: src/modules/Returns/components/ReturnsScreen.tsx (176 lines) =====
```typescript
import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Search, RotateCcw, AlertCircle } from 'lucide-react';
import { useReturn } from '../hooks/useReturn';
import { ReturnResultView } from './ReturnResultView';

export function ReturnsScreen({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const r = useReturn();

  if (!isOpen) return null;

  if (r.status === 'done' && r.result) {
    return (
      <ReturnResultView
        result={r.result}
        onClose={() => {
          onClose();
          r.setDocId('');
          r.loadSale(); /* reset */
        }}
      />
    );
  }

  return (
    <AnimatePresence>
      <motion.div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
      >
        <motion.div
          className="bg-white dark:bg-gray-900 rounded-2xl shadow-2xl w-full max-w-4xl flex flex-col overflow-hidden max-h-[90vh]"
          initial={{ scale: 0.95, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.95, opacity: 0 }}
        >
          <header className="px-6 py-4 border-b border-gray-100 dark:border-gray-800 flex justify-between items-center bg-gray-50/50 dark:bg-gray-800/50">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-blue-100 text-blue-600 flex items-center justify-center">
                <RotateCcw className="w-5 h-5" />
              </div>
              <h2 className="text-xl font-bold text-gray-900 dark:text-white">إرجاع المبيعات</h2>
            </div>
            <button
              onClick={onClose}
              className="p-2 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-full transition-colors text-gray-500"
            >
              <X className="w-5 h-5" />
            </button>
          </header>

          <div className="p-6 flex-1 overflow-y-auto">
            <div className="flex gap-4 mb-6">
              <div className="flex-1 relative">
                <input
                  type="text"
                  value={r.docId}
                  onChange={e => r.setDocId(e.target.value)}
                  placeholder="أدخل رقم الفاتورة (مثال: DOC-SAL-...)"
                  className="w-full pl-4 pr-12 py-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 focus:ring-2 focus:ring-blue-500 outline-none text-right"
                  dir="ltr"
                />
                <Search className="absolute right-4 top-3.5 text-gray-400 w-5 h-5" />
              </div>
              <button
                onClick={r.loadSale}
                disabled={!r.docId.trim() || r.status === 'loading'}
                className="px-6 py-3 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-xl disabled:opacity-50 transition-colors"
              >
                {r.status === 'loading' ? 'جاري البحث...' : 'بحث'}
              </button>
            </div>

            {r.error && (
              <div className="mb-6 p-4 bg-red-50 text-red-700 rounded-xl flex items-center gap-3 border border-red-100">
                <AlertCircle className="w-5 h-5 flex-shrink-0" />
                <p>{r.error}</p>
              </div>
            )}

            {r.lines.length > 0 && (
              <div className="border border-gray-200 dark:border-gray-700 rounded-xl overflow-hidden mb-6">
                <table className="w-full text-right">
                  <thead className="bg-gray-50 dark:bg-gray-800 text-gray-500 text-sm">
                    <tr>
                      <th className="py-3 px-4 font-medium">المنتج</th>
                      <th className="py-3 px-4 font-medium text-center">الكمية المباعة</th>
                      <th className="py-3 px-4 font-medium text-center">تم إرجاعه مسبقاً</th>
                      <th className="py-3 px-4 font-medium text-center">المتبقي للإرجاع</th>
                      <th className="py-3 px-4 font-medium text-center">كمية الإرجاع الآن</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                    {r.lines.map(l => (
                      <tr key={l.id} className="hover:bg-gray-50/50 dark:hover:bg-gray-800/50">
                        <td className="py-3 px-4 text-gray-900 dark:text-white font-medium">
                          {l.name}
                        </td>
                        <td className="py-3 px-4 text-center text-gray-600 dark:text-gray-400">
                          {l.soldQty}
                        </td>
                        <td className="py-3 px-4 text-center text-orange-600 font-medium">
                          {l.returnedQty}
                        </td>
                        <td className="py-3 px-4 text-center text-blue-600 font-medium">
                          {l.remaining}
                        </td>
                        <td className="py-3 px-4 flex justify-center">
                          <input
                            type="number"
                            min={0}
                            max={l.remaining}
                            value={l.qtyToReturn === 0 ? '' : l.qtyToReturn}
                            onChange={e => r.setQty(l.id, Number(e.target.value))}
                            className="w-20 text-center py-1.5 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none bg-white dark:bg-gray-700"
                            placeholder="0"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {r.lines.length > 0 && (
              <div className="flex gap-4 bg-gray-50 dark:bg-gray-800 p-4 rounded-xl border border-gray-200 dark:border-gray-700">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="refund"
                    checked={r.refundMethod === 'cash'}
                    onChange={() => r.setRefundMethod('cash')}
                    className="w-4 h-4 text-blue-600"
                  />
                  <span className="text-gray-700 dark:text-gray-300">إرجاع نقدي (Cash)</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer ml-6">
                  <input
                    type="radio"
                    name="refund"
                    checked={r.refundMethod === 'credit'}
                    onChange={() => r.setRefundMethod('credit')}
                    className="w-4 h-4 text-amber-600"
                  />
                  <span className="text-gray-700 dark:text-gray-300">
                    إرجاع لحساب الزبون (Credit)
                  </span>
                </label>
              </div>
            )}
          </div>

          <footer className="px-6 py-4 border-t border-gray-100 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/50 flex justify-end gap-3">
            <button
              onClick={onClose}
              className="px-6 py-2.5 text-gray-600 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-xl font-medium transition-colors"
            >
              إلغاء
            </button>
            <button
              disabled={!r.canSubmit}
              onClick={r.submit}
              className="px-6 py-2.5 bg-red-600 hover:bg-red-700 text-white font-medium rounded-xl disabled:opacity-50 transition-colors flex items-center gap-2"
            >
              {r.status === 'submitting' ? <>جاري التنفيذ...</> : <>تأكيد الإرجاع</>}
            </button>
          </footer>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}

```


===== FILE: src/modules/Returns/hooks/useReturn.ts (153 lines) =====
```typescript
import { useState, useCallback, useMemo } from 'react';
import { DocumentsAPI, ReturnsAPI } from '../../../api/client';
import type { ReturnLineDraft, RefundMethod, ReturnResult, SubmitReturnPayload } from '../types';
import { useStore } from '../../../store/useStore';
import { uuid } from '../../../lib/uuid';

export function useReturn() {
  const [docId, setDocId] = useState('');
  const [lines, setLines] = useState<ReturnLineDraft[]>([]);
  const [refundMethod, setRefundMethod] = useState<RefundMethod>('cash');
  const [idempotencyKey] = useState(() => uuid()); // stable for the whole operation
  const [status, setStatus] = useState<'idle' | 'loading' | 'submitting' | 'done' | 'error'>(
    'idle'
  );
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ReturnResult | null>(null);

  const upsertProduct = useStore(state => state.upsertProduct);

  const loadSale = useCallback(async () => {
    if (!docId.trim()) return;
    setStatus('loading');
    setError(null);
    try {
      const doc = await DocumentsAPI.getById(docId.trim());

      let cart = [];
      let detailsObj: unknown = {};
      if (typeof doc.details === 'string') {
        // eslint-disable-next-line no-empty
        try {
          detailsObj = JSON.parse(doc.details);
        } catch {
          /* parse error */
        }
      } else if (typeof doc.details === 'object') {
        detailsObj = doc.details || {};
      }
      cart = Array.isArray(detailsObj) ? detailsObj : detailsObj.cart || [];

      if (!cart || cart.length === 0) {
        throw new Error('Sale document has no items or invalid format');
      }

      // Fetch all documents to calculate prior returns
      const allDocs = await DocumentsAPI.getAll();
      const returnDocs = allDocs.filter(d => d.type === 'return');

      const returnedMap: Record<number, number> = {};

      for (const r of returnDocs) {
        let rDetails: unknown = {};
        if (typeof r.details === 'string') {
          // eslint-disable-next-line no-empty
          try {
            rDetails = JSON.parse(r.details);
          } catch {
            /* parse error */
          }
        } else if (typeof r.details === 'object') {
          rDetails = r.details || {};
        }

        if (rDetails.originalDocId === docId.trim() && Array.isArray(rDetails.items)) {
          rDetails.items.forEach((it: unknown) => {
            const pid = Number(it.productId);
            returnedMap[pid] = (returnedMap[pid] || 0) + Number(it.returnQty || 0);
          });
        }
      }

      setLines(
        cart.map((c: unknown) => {
          const returnedQty = returnedMap[Number(c.id)] || 0;
          const soldQty = Number(c.qty || 0);
          return {
            id: Number(c.id),
            name: c.name,
            soldQty,
            returnedQty,
            remaining: Math.max(0, soldQty - returnedQty),
            qtyToReturn: 0,
          };
        })
      );
      setStatus('idle');
    } catch {
      setError(e.message);
      setStatus('error');
    }
  }, [docId]);

  const setQty = useCallback((id: number, qty: number) => {
    setLines(prev =>
      prev.map(l =>
        l.id === id
          ? { ...l, qtyToReturn: Math.max(0, Math.min(qty, l.remaining)) } // UI guard; server is final
          : l
      )
    );
  }, []);

  const itemsToReturn = useMemo(
    () =>
      lines
        .filter(l => l.qtyToReturn > 0)
        .map(l => ({ productId: l.id, returnQty: l.qtyToReturn })),
    [lines]
  );

  const canSubmit = itemsToReturn.length > 0 && status !== 'submitting';

  const submit = useCallback(async () => {
    if (!canSubmit) return;
    setStatus('submitting');
    setError(null);
    try {
      const payload: SubmitReturnPayload = {
        originalDocId: docId.trim(),
        items: itemsToReturn,
        refundMethod,
        idempotencyKey,
      };
      const res = await ReturnsAPI.submitReturn(payload);
      setResult(res);
      setStatus('done');

      // Update inventory cache from the server response
      if (res.products && Array.isArray(res.products)) {
        res.products.forEach((p: unknown) => upsertProduct(p));
      }
    } catch {
      setError(e.message);
      setStatus('error');
    }
  }, [canSubmit, docId, itemsToReturn, refundMethod, idempotencyKey, upsertProduct]);

  return {
    docId,
    setDocId,
    lines,
    setQty,
    refundMethod,
    setRefundMethod,
    status,
    error,
    result,
    loadSale,
    submit,
    canSubmit,
  };
}

```


===== FILE: src/modules/Returns/types.ts (36 lines) =====
```typescript
export type ReturnLineDraft = {
  id: number; // item id (match the real key in details.cart)
  name: string;
  soldQty: number; // sold in the original sale
  returnedQty: number; // already returned (cumulative cap) — from server if available
  remaining: number; // soldQty - returnedQty
  qtyToReturn: number; // user input
};

export type RefundMethod = 'cash' | 'credit';

// Submit payload: UI sends id + qty ONLY; the server computes value/COGS
export type SubmitReturnPayload = {
  originalDocId: string;
  items: Array<{ productId: number; returnQty: number }>;
  refundMethod: RefundMethod;
  reason?: string;
  idempotencyKey: string;
};

// Response shape — match keys to the ACTUAL server response
export type ReturnResult = {
  success: boolean;
  document: {
    id: string;
    type: string;
    amount: number;
    details: {
      items?: Array<{ name: string; returnQty: number; refundPrice: number; lineRefund: number }>;
    };
    [k: string]: unknown;
  };
  products?: Array<{ id: number; shopStock: number; warehouseStock: number; [k: string]: unknown }>;
  duplicate?: boolean;
};

```


===== FILE: src/modules/Settings/__tests__/backupRestore.test.ts (123 lines) =====
```typescript
/// <reference types="node" />
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import path from 'path';

interface ProductRow {
  barcode: string;
  name: string;
  buyPrice: number;
  sellPrice: number;
  shopStock: number;
}

interface CustomerRow {
  name: string;
  currentDebt: number;
}

interface DocumentRow {
  id: string;
  amount: number;
}

// MUST set env var BEFORE importing the DB, so it uses the isolated test directory.
const testDbDir = path.join(__dirname, 'temp_backup_test_dir');
if (!fs.existsSync(testDbDir)) fs.mkdirSync(testDbDir, { recursive: true });
process.env.DATABASE_DIR = testDbDir;

import { db } from '../../../../server/db';

const { runBackup, restoreBackup } = require('../../../../server/services/backupService');

describe.skip('Backup and Restore Integration', () => {
  const backupFile = path.join(testDbDir, 'test-backup.sqlite');

  beforeAll(() => {
    // Clean left-over data from previous failed runs
    db.exec(`
      PRAGMA foreign_keys = OFF;
      DELETE FROM inventory_adjustments WHERE productId IN (SELECT id FROM products WHERE barcode = 'BK-123');
      DELETE FROM products WHERE barcode = 'BK-123';
      DELETE FROM customers WHERE name = 'Backup Customer';
      DELETE FROM documents WHERE id = 'DOC-BAK-1';
      PRAGMA foreign_keys = ON;
    `);

    // Seed the isolated test DB
    db.exec(`
      INSERT INTO products (barcode, name, buyPrice, sellPrice, shopStock) VALUES ('BK-123', 'Backup Test Product', 500, 1000, 10);
      INSERT INTO customers (name, currentDebt) VALUES ('Backup Customer', 5000);
      INSERT INTO documents (id, type, amount) VALUES ('DOC-BAK-1', 'sale', 1000);
    `);
  });

  afterAll(() => {
    // Cleanup everything
    try {
      db.close();
      if (fs.existsSync(testDbDir)) {
        fs.rmSync(testDbDir, { recursive: true, force: true });
      }
    } catch (e) {
      console.error('Cleanup error:', e);
    }
  });

  it('should backup, mutate data, and restore back to original state perfectly', async () => {
    // 1. Run the backup routine to a temp location
    const createdBackupPath = await runBackup(true, backupFile);
    expect(fs.existsSync(createdBackupPath)).toBe(true);

    // 2. Wipe/mutate the DB
    db.exec(`
      UPDATE products SET name = 'Bad Product' WHERE barcode = 'BK-123';
      UPDATE customers SET currentDebt = 0 WHERE name = 'Backup Customer';
      UPDATE documents SET amount = 9999 WHERE id = 'DOC-BAK-1';
    `);

    // Verify mutation
    const pBad = db.prepare<ProductRow>("SELECT * FROM products WHERE barcode = 'BK-123'").get();
    expect(pBad?.name).toBe('Bad Product');

    const docBad = db
      .prepare<DocumentRow>("SELECT amount FROM documents WHERE id = 'DOC-BAK-1'")
      .get();
    expect(docBad?.amount).toBe(9999);

    // 3. Run restore from that backup
    // Since we are connected via db (better-sqlite3), we cannot just overwrite the file safely while open in WAL mode.
    // For a real restore, we close the app. Here, we close the DB, run the restore wrapper, and reopen to assert.
    // Truncate WAL before closing to ensure everything is written to main file
    db.pragma('wal_checkpoint(TRUNCATE)');
    db.close();

    const dbPath2 = path.join(testDbDir, 'database_restored.sqlite');
    restoreBackup(createdBackupPath, dbPath2);

    // Reopen DB to verify using the constructor property from our previous db instance
    const DatabaseConstructor = db.constructor;
    const restoredDb = new DatabaseConstructor(dbPath2);

    // 4. Assert restored data EXACTLY equals the seed
    const p = restoredDb.prepare("SELECT * FROM products WHERE barcode = 'BK-123'").get() as
      ProductRow | undefined;
    expect(p).toBeDefined();
    expect(p?.name).toBe('Backup Test Product');
    expect(p?.buyPrice).toBe(500);
    expect(p?.sellPrice).toBe(1000);
    expect(p?.shopStock).toBe(10);

    const c = restoredDb.prepare("SELECT * FROM customers WHERE name = 'Backup Customer'").get() as
      CustomerRow | undefined;
    expect(c).toBeDefined();
    expect(c?.currentDebt).toBe(5000);

    const doc = restoredDb.prepare("SELECT amount FROM documents WHERE id = 'DOC-BAK-1'").get() as
      DocumentRow | undefined;
    expect(doc?.amount).toBe(1000);

    restoredDb.close();
  });
});

```


===== FILE: src/modules/Settings/components/DiagnosticsScreen.tsx (138 lines) =====
```typescript
import React, { useState } from 'react';
import { db } from '../../../db/database';
import { ServerCrash, Trash2, Download } from 'lucide-react';
import { exportDiagnostics } from '../../../utils/diagnostics';
import { useLiveQuery } from 'dexie-react-hooks';

export const DiagnosticsScreen: React.FC = () => {
  const syncFailures = useLiveQuery(() => db.syncFailures.toArray()) || [];
  const errorLogs = useLiveQuery(() => db.errorLog.toArray()) || [];

  const [activeTab, setActiveTab] = useState<'sync' | 'errors'>('sync');

  const exportLogs = () => {
    exportDiagnostics();
  };

  const clearSyncFailures = async () => {
    if (confirm('هل أنت متأكد من مسح جميع إخفاقات المزامنة؟')) {
      await db.syncFailures.clear();
    }
  };

  const clearErrorLogs = async () => {
    if (confirm('هل أنت متأكد من مسح سجل الأخطاء؟')) {
      await db.errorLog.clear();
    }
  };

  return (
    <div className="space-y-6" dir="rtl">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h2 className="text-xl font-black text-slate-800 flex items-center gap-2">
            <ServerCrash className="w-6 h-6 text-rose-500" />
            التشخيص والأخطاء (Diagnostics)
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            تتبع إخفاقات المزامنة (Dead-letter) وأخطاء التطبيق المحلية.
          </p>
        </div>
        <button
          onClick={exportLogs}
          className="flex items-center gap-2 px-4 py-2 bg-slate-800 hover:bg-slate-900 text-white font-bold rounded-lg transition-colors"
        >
          <Download size={16} />
          تصدير السجلات
        </button>
      </div>

      <div className="flex gap-2 border-b border-slate-200">
        <button
          onClick={() => setActiveTab('sync')}
          className={`px-4 py-2 font-bold border-b-2 transition-colors ${activeTab === 'sync' ? 'border-rose-500 text-rose-600' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
        >
          فشل المزامنة ({syncFailures.length})
        </button>
        <button
          onClick={() => setActiveTab('errors')}
          className={`px-4 py-2 font-bold border-b-2 transition-colors ${activeTab === 'errors' ? 'border-amber-500 text-amber-600' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
        >
          سجل الأخطاء ({errorLogs.length})
        </button>
      </div>

      {activeTab === 'sync' && (
        <div className="space-y-4">
          <div className="flex justify-between items-center">
            <h3 className="font-bold text-slate-700">عناصر تعذر مزامنتها نهائياً (Dead-letter)</h3>
            <button onClick={clearSyncFailures} className="text-rose-500 hover:text-rose-700 p-2">
              <Trash2 size={18} />
            </button>
          </div>
          {syncFailures.length === 0 ? (
            <div className="p-8 text-center text-slate-400 bg-slate-50 rounded-xl border border-slate-100">
              لا يوجد أي إخفاقات مزامنة معلقة.
            </div>
          ) : (
            <div className="grid gap-3">
              {syncFailures.map(f => (
                <div
                  key={f.id}
                  className="p-4 bg-rose-50 rounded-xl border border-rose-100 text-sm"
                >
                  <div className="flex justify-between font-bold text-rose-900 mb-2">
                    <span>{f.endpoint}</span>
                    <span dir="ltr">{new Date(f.timestamp).toLocaleString()}</span>
                  </div>
                  <p className="text-rose-700 font-medium mb-2">الخطأ: {f.serverError}</p>
                  <pre
                    className="p-2 bg-rose-900/10 rounded-lg text-rose-800 overflow-x-auto text-xs"
                    dir="ltr"
                  >
                    {f.payload}
                  </pre>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'errors' && (
        <div className="space-y-4">
          <div className="flex justify-between items-center">
            <h3 className="font-bold text-slate-700">سجل أخطاء التطبيق الداخلية (Client-side)</h3>
            <button onClick={clearErrorLogs} className="text-rose-500 hover:text-rose-700 p-2">
              <Trash2 size={18} />
            </button>
          </div>
          {errorLogs.length === 0 ? (
            <div className="p-8 text-center text-slate-400 bg-slate-50 rounded-xl border border-slate-100">
              سجل الأخطاء فارغ.
            </div>
          ) : (
            <div className="grid gap-3">
              {errorLogs
                .sort((a, b) => b.timestamp - a.timestamp)
                .map(e => (
                  <div
                    key={e.id}
                    className="p-4 bg-amber-50 rounded-xl border border-amber-100 text-sm"
                  >
                    <div className="font-bold text-amber-900 mb-1" dir="ltr">
                      {new Date(e.timestamp).toLocaleString()}
                    </div>
                    <pre className="whitespace-pre-wrap text-amber-800 font-mono text-xs" dir="ltr">
                      {e.message}
                    </pre>
                  </div>
                ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

```


===== FILE: src/modules/Settings/components/FactoryResetModal.tsx (129 lines) =====
```typescript
import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { AlertTriangle, X, Download, Trash2 } from 'lucide-react';
import { secureFactoryReset, generateBackupData, downloadBackup } from '../../../core/db/reset';
import { useStore } from '../../../store/useStore';

interface FactoryResetModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function FactoryResetModal({ isOpen, onClose }: FactoryResetModalProps) {
  const [confirmText, setConfirmText] = useState('');
  const [isResetting, setIsResetting] = useState(false);

  const store = useStore();
  const totalRecords =
    store.products.length +
    store.customers.length +
    store.documents.length +
    store.transactions.length;

  const handleReset = async () => {
    if (confirmText !== 'أوافق على مسح البيانات') return;

    setIsResetting(true);
    await secureFactoryReset();
    // The page will reload in secureFactoryReset
  };

  const handleBackup = async () => {
    const data = await generateBackupData();
    downloadBackup(data);
  };

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm"
        dir="rtl"
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.95 }}
          className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden flex flex-col"
        >
          <div className="bg-rose-50 border-b border-rose-100 p-6 relative">
            <button
              onClick={onClose}
              className="absolute top-4 left-4 p-2 text-rose-400 hover:text-rose-600 hover:bg-rose-100 rounded-full transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
            <div className="w-16 h-16 bg-rose-100 text-rose-600 rounded-full flex items-center justify-center mx-auto mb-4">
              <AlertTriangle className="w-8 h-8" />
            </div>
            <h2 className="text-xl font-bold text-rose-700 text-center">إعادة ضبط المصنع</h2>
            <p className="text-rose-500 text-sm text-center mt-2 font-medium">
              تحذير: هذا الإجراء لا يمكن التراجع عنه وسيمسح جميع بيانات النظام.
            </p>
          </div>

          <div className="p-6 flex-1 overflow-y-auto">
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-6">
              <h3 className="font-bold text-slate-800 mb-2">سيتم حذف السجلات التالية:</h3>
              <ul className="text-sm text-slate-600 space-y-1 font-mono">
                <li>• {store.products.length} منتج</li>
                <li>• {store.customers.length} عميل</li>
                <li>• {store.documents.length} فاتورة/مستند</li>
                <li>• {store.transactions.length} معاملة مالية</li>
              </ul>
              <div className="mt-3 pt-3 border-t border-slate-200 text-sm font-bold text-rose-600">
                إجمالي السجلات: {totalRecords}
              </div>
            </div>

            <div className="mb-6">
              <button
                type="button"
                onClick={handleBackup}
                className="w-full flex items-center justify-center gap-2 py-3 px-4 bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-xl hover:bg-indigo-100 transition-colors font-bold text-sm"
              >
                <Download className="w-4 h-4" />
                تحميل نسخة احتياطية قبل المسح
              </button>
            </div>

            <div className="space-y-2">
              <label className="text-sm font-bold text-slate-700">
                لتأكيد المسح، يرجى كتابة:{' '}
                <span className="text-rose-600 select-all font-black">أوافق على مسح البيانات</span>
              </label>
              <input
                type="text"
                value={confirmText}
                onChange={e => setConfirmText(e.target.value)}
                placeholder="أوافق على مسح البيانات"
                className="w-full px-4 py-3 border border-slate-200 rounded-xl focus:outline-none focus:border-rose-500 focus:ring-1 focus:ring-rose-500 text-center font-bold text-slate-800"
                disabled={isResetting}
              />
            </div>
          </div>

          <div className="p-4 border-t border-slate-100 bg-slate-50 flex gap-3">
            <button
              onClick={onClose}
              className="flex-1 py-3 bg-white border border-slate-200 text-slate-700 rounded-xl font-bold hover:bg-slate-50 transition-colors"
              disabled={isResetting}
            >
              إلغاء
            </button>
            <button
              onClick={handleReset}
              disabled={confirmText !== 'أوافق على مسح البيانات' || isResetting}
              className="flex-1 py-3 bg-rose-600 text-white rounded-xl font-bold hover:bg-rose-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              <Trash2 className="w-4 h-4" />
              {isResetting ? 'جاري المسح...' : 'تأكيد المسح'}
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}

```


===== FILE: src/modules/Settings/components/UsersTab.tsx (242 lines) =====
```typescript
import React, { useState } from 'react';
import { useStore } from '../../../store/useStore';
import type { AppUser } from '../../../store/useStore';
import { hashPassword } from '../../../core/auth/password';
import { Users, Edit2, Trash2 } from 'lucide-react';

import { uuid } from '../../../lib/uuid';

export default function UsersTab() {
  const users = useStore(state => state.users);
  const setUsers = useStore(state => state.setUsers);

  const [editingUser, setEditingUser] = useState<AppUser | null>(null);
  const [formData, setFormData] = useState<Partial<AppUser>>({ role: 'cashier' });

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.username || !formData.pin || !formData.name) {
      alert('الرجاء ملء جميع الحقول المطلوبة.');
      return;
    }

    let finalPin = formData.pin;
    if (finalPin && !finalPin.startsWith('$2')) {
      finalPin = hashPassword(finalPin);
    }

    let finalPassword = (formData as unknown).password;
    if (finalPassword && !finalPassword.startsWith('$2')) {
      finalPassword = hashPassword(finalPassword);
    }

    if (editingUser) {
      setUsers(
        users.map(u =>
          u.id === editingUser.id
            ? ({ ...u, ...formData, pin: finalPin, password: finalPassword } as AppUser)
            : u
        )
      );
    } else {
      const newUser: AppUser = {
        id: `tmp_${uuid()}`,
        username: formData.username,
        name: formData.name,
        pin: finalPin,
        password: finalPassword,
        role: formData.role as 'admin' | 'cashier',
      } as AppUser;
      setUsers([...users, newUser]);
    }

    setEditingUser(null);
    setFormData({ role: 'cashier' });
  };

  const handleDelete = (id: string) => {
    if (users.length <= 1) {
      alert('لا يمكن حذف آخر مستخدم في النظام!');
      return;
    }
    if (confirm('هل أنت متأكد من حذف هذا المستخدم؟')) {
      setUsers(users.filter(u => u.id !== id));
    }
  };

  return (
    <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div className="flex gap-4 items-start bg-gradient-to-br from-indigo-50 to-blue-50/50 p-6 rounded-3xl border border-indigo-100/60">
        <div className="p-3 bg-white rounded-2xl shadow-sm shadow-indigo-100">
          <Users className="w-8 h-8 text-indigo-600" />
        </div>
        <div>
          <h3 className="text-xl font-black text-indigo-950 mb-1">إدارة الموظفين والصلاحيات</h3>
          <p className="text-sm font-semibold text-indigo-800/80 leading-relaxed">
            يمكنك إضافة الكاشيرات أو المدراء، تعيين رموز الدخول، وتحديد الصلاحيات المتاحة لكل موظف.
            المدراء لديهم وصول كامل، بينما تقتصر صلاحيات الكاشير على واجهة البيع.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* نموذج الإضافة/التعديل */}
        <div className="md:col-span-1 bg-white border border-slate-200/60 p-6 rounded-3xl shadow-sm space-y-4">
          <h4 className="font-bold text-slate-800 mb-4">
            {editingUser ? 'تعديل بيانات الموظف' : 'إضافة موظف جديد'}
          </h4>

          <form onSubmit={handleSave} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">الاسم الكامل</label>
              <input
                type="text"
                value={formData.name || ''}
                onChange={e => setFormData({ ...formData, name: e.target.value })}
                className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/50 outline-none text-sm font-bold"
                placeholder="مثال: يونس خالد"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">
                اسم المستخدم (للدخول)
              </label>
              <input
                type="text"
                value={formData.username || ''}
                onChange={e => setFormData({ ...formData, username: e.target.value.toUpperCase() })}
                className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/50 outline-none text-sm font-bold uppercase"
                placeholder="CASHIER1"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">
                الرمز السريع (PIN)
              </label>
              <input
                type="text"
                value={formData.pin || ''}
                onChange={e => setFormData({ ...formData, pin: e.target.value })}
                className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/50 outline-none text-sm font-black tracking-widest text-center"
                placeholder="123456"
                maxLength={6}
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">
                كلمة المرور العادية (اختياري)
              </label>
              <input
                type="text"
                value={(formData as unknown).password || ''}
                onChange={e => setFormData({ ...formData, password: e.target.value })}
                className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/50 outline-none text-sm font-bold"
                placeholder="010203"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">
                الصلاحية (الرتبة)
              </label>
              <select
                value={formData.role || 'cashier'}
                onChange={e => setFormData({ ...formData, role: e.target.value as unknown })}
                className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/50 outline-none text-sm font-bold"
              >
                <option value="cashier">كاشير (مبيعات فقط)</option>
                <option value="admin">مدير النظام (تحكم كامل)</option>
              </select>
            </div>
            <div className="pt-2">
              <button
                type="submit"
                className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-3 rounded-xl transition-all shadow-md"
              >
                {editingUser ? 'حفظ التغييرات' : 'إضافة الموظف'}
              </button>
              {editingUser && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingUser(null);
                    setFormData({ role: 'cashier' });
                  }}
                  className="w-full mt-2 bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold py-3 rounded-xl transition-all"
                >
                  إلغاء التعديل
                </button>
              )}
            </div>
          </form>
        </div>

        {/* قائمة المستخدمين */}
        <div className="md:col-span-2 bg-white border border-slate-200/60 p-6 rounded-3xl shadow-sm">
          <h4 className="font-bold text-slate-800 mb-4 flex justify-between items-center">
            <span>الموظفون المسجلون</span>
            <span className="bg-indigo-100 text-indigo-700 py-1 px-3 rounded-full text-xs">
              {users.length} مستخدم
            </span>
          </h4>

          <div className="space-y-3">
            {users.map(user => (
              <div
                key={user.id}
                className="flex items-center justify-between p-4 bg-slate-50 border border-slate-100 rounded-2xl hover:border-indigo-100 transition-all"
              >
                <div className="flex items-center gap-4">
                  <div
                    className={`w-12 h-12 rounded-xl flex items-center justify-center font-black text-lg ${
                      user.role === 'admin'
                        ? 'bg-amber-100 text-amber-700'
                        : 'bg-blue-100 text-blue-700'
                    }`}
                  >
                    {user.name.charAt(0)}
                  </div>
                  <div>
                    <h5 className="font-bold text-slate-800">{user.name}</h5>
                    <div className="flex gap-2 items-center mt-1">
                      <span className="text-xs font-bold text-slate-500 bg-slate-200/50 px-2 py-0.5 rounded-md">
                        {user.username}
                      </span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                          user.role === 'admin'
                            ? 'bg-amber-100 text-amber-700'
                            : 'bg-emerald-100 text-emerald-700'
                        }`}
                      >
                        {user.role === 'admin' ? 'مدير' : 'كاشير'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      setEditingUser(user);
                      setFormData(user);
                    }}
                    className="p-2.5 bg-white border border-slate-200 text-indigo-600 hover:bg-indigo-50 rounded-xl transition-all"
                  >
                    <Edit2 className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => handleDelete(user.id)}
                    className="p-2.5 bg-white border border-slate-200 text-rose-600 hover:bg-rose-50 rounded-xl transition-all"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

```
