

===== FILE: src/modules/Inventory/__tests__/serverInventoryAdjustAPI.test.ts (119 lines) =====
```typescript
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import 'fake-indexeddb/auto';
// @ts-expect-error // node types
import process from 'process';

process.env.NODE_ENV = 'test';

// @ts-expect-error // node types
import serverModule from '../../../../server/index.js';
const { app, db } = serverModule;

describe('Inventory Adjust API (Phase 7)', () => {
  let testServer: unknown;
  let port: number;
  let baseUrl: string;

  beforeAll(async () => {
    await new Promise<void>(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    // Insert a test product
    db.prepare(
      `INSERT OR REPLACE INTO products (id, barcode, name, buyPrice, shopStock, warehouseStock, status) 
                VALUES (8080, 'ADJ-123', 'Adjust Test Prod', 100, 10, 5, 'good')`
    ).run();
  });

  afterAll(async () => {
    await new Promise<void>(resolve => {
      testServer.close(() => resolve());
    });
  });

  it('1. should process valid inventory adjustment, update stock, and write to inventory_adjustments with sessionId', async () => {
    const payload = {
      productId: 8080,
      countedShop: 8, // 10 -> 8 (diff: -2)
      countedWarehouse: 6, // 5 -> 6 (diff: +1)
      reason: 'TEST_ADJUST',
      created_by: 'test_admin',
      sessionId: 'sess-test-123',
      idempotencyKey: 'TEST-ADJ-KEY-1-' + Date.now(),
    };

    const res = await fetch(`${baseUrl}/api/inventory/adjust`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    expect(res.ok).toBe(true);
    expect(data.ok).toBe(true);
    expect(data.duplicate).toBe(false);

    // Verify products table updated
    const prod = db.prepare('SELECT shopStock, warehouseStock FROM products WHERE id = 8080').get();
    expect(prod.shopStock).toBe(8);
    expect(prod.warehouseStock).toBe(6);

    // Verify inventory_adjustments created
    const adj = db.prepare('SELECT * FROM inventory_adjustments WHERE productId = 8080').get();
    expect(adj).toBeTruthy();
    expect(adj.sessionId).toBe('sess-test-123');
    expect(adj.oldShop).toBe(10);
    expect(adj.diffShop).toBe(-2);
    expect(adj.valueDiff).toBe(-100); // (-2 + 1) * 100 = -100
  });

  it('2. Idempotency: submitting the same key should return duplicate=true without modifying stock', async () => {
    // We will run the first request, then manually change the stock, then run the second request
    const key = 'TEST-ADJ-KEY-2-' + Date.now();

    const payload = {
      productId: 8080,
      countedShop: 8,
      countedWarehouse: 6,
      reason: 'TEST_ADJUST',
      created_by: 'test_admin',
      sessionId: 'sess-test-123',
      idempotencyKey: key,
    };

    // First request
    const r1 = await fetch(`${baseUrl}/api/inventory/adjust`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const d1 = await r1.json();
    if (!r1.ok) console.error('First request failed:', d1);
    expect(d1.ok).toBe(true);

    // Manually change stock to prove it doesn't get overwritten by the duplicate request
    db.prepare('UPDATE products SET shopStock = 999 WHERE id = 8080').run();

    // Second request with same key
    const res = await fetch(`${baseUrl}/api/inventory/adjust`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    expect(res.ok).toBe(true);
    expect(data.ok).toBe(true);
    expect(data.duplicate).toBe(true); // Must flag as duplicate

    // Verify stock is STILL 999 (did not re-apply!)
    const prod = db.prepare('SELECT shopStock FROM products WHERE id = 8080').get();
    expect(prod.shopStock).toBe(999);
  });
});

```


===== FILE: src/modules/Inventory/components/AIReorder.tsx (188 lines) =====
```typescript
import { logger } from '../../../shared/utils/logger';
import React, { useMemo, useState } from 'react';
import { TrendingUp, ShoppingCart, Check, BrainCircuit } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useInventory } from '../hooks/useInventory';
import { GeminiProvider } from '../../../ai/providers/GeminiProvider';
import { RestockAgent } from '../../../ai/agents/RestockAgent';
import toast from 'react-hot-toast';

export function AIReorder() {
  // eslint-disable-next-line unused-imports/no-unused-vars
  const { products, lang } = useInventory();
  const [poGenerated, setPoGenerated] = useState(false);

  const aiReorderList = useMemo(() => {
    const liveUrgent = products
      .filter(p => p.shopStock + p.warehouseStock <= p.minStock)
      .map(p => {
        const totalStock = p.shopStock + p.warehouseStock;
        const avgD =
          p.salesHistory && p.salesHistory.length > 0
            ? p.salesHistory.reduce((a: number, b: unknown) => a + (b.qty || 0), 0) /
              p.salesHistory.length
            : 1;
        const daysLeft = avgD > 0 ? Math.round(totalStock / avgD) : 999;

        return {
          id: p.id,
          name: p.name,
          category: p.category,
          totalStock,
          minStock: p.minStock,
          avgDaily: avgD.toFixed(1),
          daysLeft,
          recommendedQty: Math.max(10, Math.round(avgD * 15 - totalStock + p.minStock)),
          isUrgent: true,
          supplier:
            p.category === 'ألبان'
              ? 'صومام للتوزيع'
              : p.category === 'مشروبات'
                ? 'حمود بوعلام SPA'
                : 'مورد عام',
          buyPrice: p.buyPrice,
        };
      });
    return liveUrgent.sort((a, b) => a.daysLeft - b.daysLeft);
  }, [products]);

  const handleGeneratePO = async () => {
    try {
      toast.loading('جاري تحليل المخزون وتوليد الطلبيات...', { id: 'po_loading' });
      const gemini = new GeminiProvider();
      const agent = new RestockAgent(gemini);
      const plans = await agent.predict(products);
      const orderText = agent.generatePurchaseOrder(plans);
      logger.debug(orderText);
      toast.dismiss('po_loading');
      toast.success('تم توليد أمر الشراء!');
      setPoGenerated(true);
      setTimeout(() => setPoGenerated(false), 3000);
      // eslint-disable-next-line unused-imports/no-unused-vars
    } catch (e) {
      toast.dismiss('po_loading');
      toast.error('فشل توليد أمر الشراء');
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-gradient-to-r from-indigo-500 to-purple-600 rounded-2xl p-6 md:p-8 text-white shadow-lg relative overflow-hidden">
        <div className="relative z-10 max-w-2xl">
          <div className="flex items-center gap-3 mb-4">
            <BrainCircuit className="w-8 h-8 text-indigo-200" />
            <h2 className="text-2xl font-bold">محرك الطلب التنبؤي (AI Restock)</h2>
          </div>
          <p className="text-indigo-100 leading-relaxed mb-6 text-lg">
            يقوم النظام بتحليل وتيرة مبيعاتك اليومية (Sales Velocity) لتوقع مواعيد نفاد البضائع،
            ويقترح كميات الشراء المثالية لتغطية احتياجات 15 يوماً القادمة.
          </p>
          <button
            onClick={handleGeneratePO}
            disabled={aiReorderList.length === 0 || poGenerated}
            className="px-6 py-3 bg-white text-indigo-600 font-bold rounded-xl shadow-md hover:shadow-lg transition-all active:scale-95 flex items-center gap-2 disabled:opacity-80 disabled:cursor-not-allowed"
          >
            {poGenerated ? (
              <>
                <Check className="w-5 h-5 text-emerald-500" /> تم توليد أوامر الشراء
              </>
            ) : (
              <>
                <ShoppingCart className="w-5 h-5" /> توليد أوامر شراء للموردين تلقائياً
              </>
            )}
          </button>
        </div>
        <div className="absolute right-0 top-0 opacity-10 pointer-events-none">
          <TrendingUp className="w-64 h-64 -mr-12 -mt-12" />
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-6 border-b border-slate-100 bg-slate-50">
          <h3 className="font-bold text-slate-800 flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse"></span>
            قائمة المشتريات العاجلة المقترحة
          </h3>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="p-4 text-sm font-semibold text-slate-500">المنتج</th>
                <th className="p-4 text-sm font-semibold text-slate-500">المورد المقترح</th>
                <th className="p-4 text-sm font-semibold text-slate-500 text-center">
                  المخزون الحالي
                </th>
                <th className="p-4 text-sm font-semibold text-slate-500 text-center">
                  الحد الأدنى
                </th>
                <th className="p-4 text-sm font-semibold text-slate-500 text-center">
                  متوسط البيع اليومي
                </th>
                <th className="p-4 text-sm font-semibold text-slate-500 text-center">
                  أيام للنفاد
                </th>
                <th className="p-4 text-sm font-semibold text-slate-500 text-center">
                  الكمية المقترحة
                </th>
                <th className="p-4 text-sm font-semibold text-slate-500 text-center">
                  التكلفة المتوقعة
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {aiReorderList.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-slate-400">
                    لا توجد منتجات تحتاج لإعادة الطلب حالياً. المخزون في مستويات آمنة.
                  </td>
                </tr>
              ) : (
                <AnimatePresence>
                  {aiReorderList.map(item => (
                    <motion.tr
                      key={item.id}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      className="hover:bg-slate-50 transition-colors"
                    >
                      <td className="p-4 font-bold text-slate-800">{item.name}</td>
                      <td className="p-4 text-slate-600">{item.supplier}</td>
                      <td className="p-4 text-center">
                        <span className="px-2 py-1 bg-rose-100 text-rose-700 font-bold rounded-lg text-sm">
                          {item.totalStock}
                        </span>
                      </td>
                      <td className="p-4 text-center text-slate-500 font-medium">
                        {item.minStock}
                      </td>
                      <td className="p-4 text-center text-slate-700 font-bold">
                        {item.avgDaily} حبة
                      </td>
                      <td className="p-4 text-center">
                        <span
                          className={`px-2 py-1 rounded-lg text-xs font-bold ${item.daysLeft <= 2 ? 'bg-rose-500 text-white' : 'bg-amber-100 text-amber-700'}`}
                        >
                          {item.daysLeft} أيام
                        </span>
                      </td>
                      <td className="p-4 text-center font-bold text-indigo-600">
                        + {item.recommendedQty}
                      </td>
                      <td className="p-4 text-center font-bold text-slate-700">
                        {(item.recommendedQty * item.buyPrice).toLocaleString('en-US')} دج
                      </td>
                    </motion.tr>
                  ))}
                </AnimatePresence>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

```


===== FILE: src/modules/Inventory/components/BatchManager.tsx (142 lines) =====
```typescript
import React from 'react';
import { AlertTriangle, Clock, ShieldCheck, Trash2 } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useInventory } from '../hooks/useInventory';

export function BatchManager() {
  // eslint-disable-next-line unused-imports/no-unused-vars
  const { expirationBatches, lang, handleDeleteBatch } = useInventory();

  const expired = expirationBatches.filter(b => b.status === 'expired');
  const critical = expirationBatches.filter(b => b.status === 'critical');
  const safe = expirationBatches.filter(b => b.status === 'warning' || b.status === 'safe');

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="bg-rose-50 border border-rose-100 p-6 rounded-2xl flex items-center gap-4">
          <div className="w-12 h-12 bg-rose-500 rounded-xl flex items-center justify-center text-white shadow-sm">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm font-medium text-rose-600 mb-1">منتهية الصلاحية</p>
            <p className="text-2xl font-bold text-rose-700">{expired.length} دفعة</p>
          </div>
        </div>

        <div className="bg-amber-50 border border-amber-100 p-6 rounded-2xl flex items-center gap-4">
          <div className="w-12 h-12 bg-amber-500 rounded-xl flex items-center justify-center text-white shadow-sm">
            <Clock className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm font-medium text-amber-600 mb-1">قريبة الانتهاء (30 يوم)</p>
            <p className="text-2xl font-bold text-amber-700">{critical.length} دفعة</p>
          </div>
        </div>

        <div className="bg-emerald-50 border border-emerald-100 p-6 rounded-2xl flex items-center gap-4">
          <div className="w-12 h-12 bg-emerald-500 rounded-xl flex items-center justify-center text-white shadow-sm">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm font-medium text-emerald-600 mb-1">سليمة وآمنة</p>
            <p className="text-2xl font-bold text-emerald-700">{safe.length} دفعة</p>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
        <div className="p-6 border-b border-slate-100 bg-slate-50 flex items-center justify-between">
          <h3 className="text-lg font-bold text-slate-800">سجل الصلاحية ونظام دفعات (FEFO)</h3>
          <span className="px-3 py-1 bg-indigo-100 text-indigo-700 font-bold rounded-lg text-sm">
            البيع من الأقدم أولاً
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="p-4 text-sm font-semibold text-slate-500">المنتج</th>
                <th className="p-4 text-sm font-semibold text-slate-500">رقم الدفعة</th>
                <th className="p-4 text-sm font-semibold text-slate-500 text-center">الكمية</th>
                <th className="p-4 text-sm font-semibold text-slate-500 text-center">
                  تاريخ الانتهاء
                </th>
                <th className="p-4 text-sm font-semibold text-slate-500 text-center">
                  الأيام المتبقية
                </th>
                <th className="p-4 text-sm font-semibold text-slate-500 text-center">الحالة</th>
                <th className="p-4 text-sm font-semibold text-slate-500 text-center">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {expirationBatches.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-slate-400">
                    لا توجد بيانات للصلاحية حالياً
                  </td>
                </tr>
              ) : (
                <AnimatePresence>
                  {expirationBatches.map((b, i) => (
                    <motion.tr
                      key={`${b.productId}-${b.batchNo}-${i}`}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="hover:bg-slate-50 transition-colors"
                    >
                      <td className="p-4 font-bold text-slate-800">{b.productName}</td>
                      <td className="p-4 font-mono text-sm text-slate-600">{b.batchNo}</td>
                      <td className="p-4 text-center font-bold">{b.qty}</td>
                      <td className="p-4 text-center text-slate-700">{b.expiryDate}</td>
                      <td className="p-4 text-center font-bold">
                        {b.daysLeft <= 0 ? 'منتهية' : `${b.daysLeft} يوم`}
                      </td>
                      <td className="p-4 text-center">
                        <span
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                            b.status === 'expired'
                              ? 'bg-rose-100 text-rose-700'
                              : b.status === 'critical'
                                ? 'bg-amber-100 text-amber-700'
                                : b.status === 'warning'
                                  ? 'bg-blue-100 text-blue-700'
                                  : 'bg-emerald-100 text-emerald-700'
                          }`}
                        >
                          {b.status === 'expired'
                            ? 'تالفة'
                            : b.status === 'critical'
                              ? 'حرجة'
                              : b.status === 'warning'
                                ? 'مراقبة'
                                : 'سليمة'}
                        </span>
                      </td>
                      <td className="p-4 text-center">
                        <button
                          onClick={() => {
                            // Find the correct index in the original product array's batches
                            // This is a simplification. Ideally, backend handles batch deletion by batchNo.
                            alert('يتم الحذف قريبا.. استخدم قائمة المنتجات.');
                          }}
                          className="p-2 text-rose-500 hover:bg-rose-50 rounded-lg transition-colors"
                          title="حذف هذه الدفعة"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </motion.tr>
                  ))}
                </AnimatePresence>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

```


===== FILE: src/modules/Inventory/components/InventoryToolsModal.tsx (88 lines) =====
```typescript
import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Sparkles, Stethoscope, Wrench } from 'lucide-react';
import { BulkCategorizeTab } from './tools/BulkCategorizeTab';
import { DataDoctorTab } from './tools/DataDoctorTab';

interface InventoryToolsModalProps {
  onClose: () => void;
  initialTab?: 'categorize' | 'doctor';
}

export const InventoryToolsModal: React.FC<InventoryToolsModalProps> = ({
  onClose,
  initialTab = 'doctor',
}) => {
  const [activeTab, setActiveTab] = useState<'categorize' | 'doctor'>(initialTab);

  return (
    <AnimatePresence>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4"
        dir="rtl"
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 10 }}
          className="bg-slate-50 rounded-3xl shadow-2xl w-full max-w-6xl overflow-hidden flex flex-col h-[90vh]"
        >
          {/* Header */}
          <div className="bg-white px-6 py-4 border-b flex justify-between items-center shrink-0">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 bg-indigo-50 rounded-xl flex items-center justify-center">
                <Wrench className="w-6 h-6 text-indigo-600" />
              </div>
              <div>
                <h2 className="text-xl font-black text-slate-800">أدوات المخزون المتقدمة</h2>
                <p className="text-sm font-medium text-slate-500">إدارة وتنظيف بيانات المخزون</p>
              </div>
            </div>

            {/* Tabs */}
            <div className="flex items-center gap-2 bg-slate-100 p-1 rounded-xl">
              <button
                onClick={() => setActiveTab('doctor')}
                className={`flex items-center gap-2 px-6 py-2 rounded-lg font-bold transition-all ${
                  activeTab === 'doctor'
                    ? 'bg-white text-indigo-700 shadow-sm'
                    : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                <Stethoscope className="w-4 h-4" />
                طبيب البيانات
              </button>
              <button
                onClick={() => setActiveTab('categorize')}
                className={`flex items-center gap-2 px-6 py-2 rounded-lg font-bold transition-all ${
                  activeTab === 'categorize'
                    ? 'bg-white text-indigo-700 shadow-sm'
                    : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                <Sparkles className="w-4 h-4" />
                التصنيف الذكي
              </button>
            </div>

            <button
              onClick={onClose}
              className="p-2 hover:bg-slate-100 rounded-full transition-colors"
            >
              <X className="w-6 h-6 text-slate-500" />
            </button>
          </div>

          {/* Content */}
          <div className="flex-1 overflow-hidden p-6 bg-slate-100">
            <div className="h-full bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
              {activeTab === 'doctor' && <DataDoctorTab />}
              {activeTab === 'categorize' && <BulkCategorizeTab />}
            </div>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

```


===== FILE: src/modules/Inventory/components/ProductForm.tsx (592 lines) =====
```typescript
import { logger } from '../../../shared/utils/logger';
import React, { useState, useEffect } from 'react';
import { X, Sparkles } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useStore } from '../../../store/useStore';
import type { Product } from '../../../shared/types';
import { ProductsAPI } from '../../../api/client';
import { uuid } from '../../../lib/uuid';

interface ProductFormProps {
  isOpen: boolean;
  onClose: () => void;
  productId?: string | number | null;
  lang?: 'ar' | 'fr';
}

export function ProductForm({ isOpen, onClose, productId, lang = 'ar' }: ProductFormProps) {
  const products = useStore(state => state.products);
  const upsertProduct = useStore(state => state.upsertProduct);

  const [formData, setFormData] = useState({
    name: '',
    barcode: '',
    additionalBarcodes: [] as string[],
    category: 'مواد أساسية',
    unitType: 'piece',
    unitsPerPack: 1,
    wholesaleBarcode: '',
    buyPrice: 0,
    sellPrice: 0,
    creditPrice: 0,
    wholesalePrice: 0,
    semiWholesalePrice: 0,
    shopStock: 0,
    warehouseStock: 0,
    minStock: 10,
    expiryDate: '',
    batchNo: `B-${new Date().getFullYear()}${(new Date().getMonth() + 1).toString().padStart(2, '0')}`,
    imageUrl: '',
  });

  // eslint-disable-next-line unused-imports/no-unused-vars
  const [isFetchingImage, setIsFetchingImage] = useState(false);
  const [newBarcode, setNewBarcode] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState('');

  const handleAddBarcode = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && newBarcode.trim() !== '') {
      e.preventDefault();
      if (
        !formData.additionalBarcodes.includes(newBarcode.trim()) &&
        formData.barcode !== newBarcode.trim()
      ) {
        setFormData(prev => ({
          ...prev,
          additionalBarcodes: [...prev.additionalBarcodes, newBarcode.trim()],
        }));
      }
      setNewBarcode('');
    }
  };

  const removeBarcode = (barcodeToRemove: string) => {
    setFormData(prev => ({
      ...prev,
      additionalBarcodes: prev.additionalBarcodes.filter((b: string) => b !== barcodeToRemove),
    }));
  };

  useEffect(() => {
    if (isOpen) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setIdempotencyKey(`prod-submit-${uuid()}`);
    }
    if (productId) {
      const p = products.find(prod => prod.id === productId);
      if (p) {
        setFormData({
          name: p.name,
          barcode: p.barcode || '',
          additionalBarcodes: p.metadata?.additionalBarcodes || [],
          category: p.category,
          unitType: p.unitType || 'piece',
          unitsPerPack: p.unitsPerPack || 1,
          wholesaleBarcode: p.wholesaleBarcode || '',
          buyPrice: p.buyPrice || 0,
          sellPrice: p.sellPrice || 0,
          creditPrice: p.creditPrice || 0,
          wholesalePrice: p.wholesalePrice || 0,
          semiWholesalePrice: p.semiWholesalePrice || 0,
          shopStock: p.shopStock || 0,
          warehouseStock: p.warehouseStock || 0,
          minStock: p.minStock || 10,
          expiryDate: p.expiryBatches?.[0]?.expiryDate || '',
          batchNo:
            p.expiryBatches?.[0]?.batchNo ||
            `B-${new Date().getFullYear()}${(new Date().getMonth() + 1).toString().padStart(2, '0')}`,
          imageUrl: p.imageUrl || '',
        });
      }
    } else {
      setFormData({
        name: '',
        barcode: '',
        additionalBarcodes: [],
        category: 'مواد أساسية',
        unitType: 'piece',
        unitsPerPack: 1,
        wholesaleBarcode: '',
        buyPrice: 0,
        sellPrice: 0,
        creditPrice: 0,
        wholesalePrice: 0,
        semiWholesalePrice: 0,
        shopStock: 0,
        warehouseStock: 0,
        minStock: 10,
        expiryDate: '',
        batchNo: `B-${new Date().getFullYear()}${(new Date().getMonth() + 1).toString().padStart(2, '0')}`,
        imageUrl: '',
      });
    }
  }, [productId, products, isOpen]);

  const handleAIFill = () => {
    if (!formData.name) return;
    const name = formData.name.toLowerCase();
    let category = formData.category;
    let keyword = 'grocery';

    if (name.includes('حليب') || name.includes('ياغورت') || name.includes('جبن')) {
      category = 'ألبان';
      keyword = 'dairy,milk';
    } else if (name.includes('مشروب') || name.includes('عصير') || name.includes('ماء')) {
      category = 'مشروبات';
      keyword = 'beverage,juice';
    } else if (name.includes('قهوة') || name.includes('شاي')) {
      category = 'قهوة وشاي';
      keyword = 'coffee,tea';
    } else if (name.includes('بسكويت') || name.includes('شوكولاتة') || name.includes('حلوى')) {
      category = 'حلويات';
      keyword = 'snacks,biscuit';
    } else if (name.includes('شامبو') || name.includes('صابون') || name.includes('إيزيس')) {
      category = 'منظفات';
      keyword = 'soap,shampoo';
    }

    const seed = uuid();
    const imageUrl = `https://loremflickr.com/320/320/${keyword}/all?lock=${seed}`;

    setFormData({ ...formData, category, imageUrl });
  };

  // eslint-disable-next-line unused-imports/no-unused-vars
  const handleAutoFetchImage = async () => {
    if (!formData.name) return;
    setIsFetchingImage(true);
    try {
      const res = await ProductsAPI.fetchTempImage(formData.name);
      if (res && res.url) {
        setFormData(prev => ({ ...prev, imageUrl: res.url }));
      }
    } catch (err) {
      logger.error(err);
    } finally {
      setIsFetchingImage(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setIsSubmitting(true);
    const totalStock = Number(formData.shopStock) + Number(formData.warehouseStock);

    if (productId) {
      // Edit mode
      const existing = products.find(p => p.id === productId);
      if (!existing) return;

      const updated = {
        ...existing,
        ...formData,
        metadata: {
          ...existing.metadata,
          additionalBarcodes: formData.additionalBarcodes,
        },
        status: (totalStock === 0
          ? 'out'
          : totalStock <= Number(formData.minStock)
            ? 'low'
            : 'good') as 'out' | 'low' | 'good',
      };

      try {
        const res = await ProductsAPI.update(productId, updated);
        if (res && res.product) {
          await upsertProduct(res.product); // Cache server truth!
        }
        onClose();
      } catch (err) {
        logger.error('Error updating product:', err);
      } finally {
        setIsSubmitting(false);
      }
    } else {
      // Create mode
      const newId = `tmp_${uuid()}`;
      const item: Product & { idempotencyKey?: string } = {
        id: newId,
        idempotencyKey,
        barcode: formData.barcode || '',
        wholesaleBarcode:
          formData.wholesaleBarcode || (formData.barcode ? formData.barcode + '-W' : ''),
        name: formData.name,
        category: formData.category,
        unitType: formData.unitType as unknown,
        unitsPerPack: Number(formData.unitsPerPack) || 1,
        buyPrice: Number(formData.buyPrice),
        sellPrice: Number(formData.sellPrice),
        creditPrice: 0,
        wholesalePrice:
          Number(formData.wholesalePrice) ||
          Math.round((Number(formData.sellPrice) * 0.95) / 5) * 5,
        semiWholesalePrice:
          Number(formData.semiWholesalePrice) ||
          Math.round((Number(formData.sellPrice) * 0.97) / 5) * 5,
        shopStock: Number(formData.shopStock),
        warehouseStock: Number(formData.warehouseStock),
        minStock: Number(formData.minStock),
        expiryBatches: formData.expiryDate
          ? [
              {
                batchNo: formData.batchNo,
                qty: totalStock,
                expiryDate: formData.expiryDate,
              },
            ]
          : [],
        salesHistory: [],
        status: (totalStock === 0
          ? 'out'
          : totalStock <= Number(formData.minStock)
            ? 'low'
            : 'good') as 'out' | 'low' | 'good',
        linkMargin: true,
        imageUrl: formData.imageUrl || '',
        metadata: {
          additionalBarcodes: formData.additionalBarcodes,
        },
      };

      try {
        const res = await ProductsAPI.create(item as Product);
        if (res && res.product) {
          await upsertProduct(res.product); // Cache server truth!
        }
        onClose();
      } catch (err) {
        logger.error('Error saving new product:', err);
      } finally {
        setIsSubmitting(false);
      }
    }
  };

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6">
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm"
          onClick={onClose}
        />
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 20 }}
          className="relative w-full max-w-4xl bg-white rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        >
          <div className="flex items-center justify-between p-6 border-b border-slate-100 bg-slate-50/50">
            <div>
              <h2 className="text-xl font-bold text-slate-800">
                {productId
                  ? lang === 'ar'
                    ? 'تعديل منتج'
                    : 'Modifier le produit'
                  : lang === 'ar'
                    ? 'إضافة منتج جديد'
                    : 'Nouveau produit'}
              </h2>
              <p className="text-sm text-slate-500 mt-1">
                {lang === 'ar'
                  ? 'أدخل تفاصيل المنتج بدقة'
                  : 'Entrez les détails du produit avec précision'}
              </p>
            </div>
            <button
              onClick={onClose}
              className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-xl transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="p-6 overflow-y-auto custom-scrollbar">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
              {/* Section 1: Basic Info */}
              <div className="space-y-5">
                <div className="flex items-center gap-2 mb-4">
                  <div className="w-8 h-8 rounded-lg bg-indigo-100 text-indigo-600 flex items-center justify-center font-bold">
                    1
                  </div>
                  <h3 className="font-bold text-slate-800">المعلومات الأساسية</h3>
                </div>

                <div className="space-y-4">
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                      اسم المنتج
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        required
                        value={formData.name}
                        onChange={e => setFormData({ ...formData, name: e.target.value })}
                        className="flex-1 px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleAIFill}
                        className="px-3 bg-indigo-50 text-indigo-600 border border-indigo-100 rounded-xl hover:bg-indigo-100 flex items-center justify-center"
                        title="إكمال تلقائي ذكي"
                      >
                        <Sparkles className="w-5 h-5" />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                        باركود الحبة (البيع)
                      </label>
                      <input
                        type="text"
                        value={formData.barcode}
                        onChange={e => setFormData({ ...formData, barcode: e.target.value })}
                        className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                        باركود الكرتون
                      </label>
                      <input
                        type="text"
                        value={formData.wholesaleBarcode}
                        onChange={e =>
                          setFormData({ ...formData, wholesaleBarcode: e.target.value })
                        }
                        className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                      باركودات إضافية (تعدد الباركود للمنتج الواحد)
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={newBarcode}
                        onChange={e => setNewBarcode(e.target.value)}
                        onKeyDown={handleAddBarcode}
                        placeholder="اضغط Enter لإضافة باركود إضافي للمنتج..."
                        className="flex-1 px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                      />
                    </div>
                    {formData.additionalBarcodes && formData.additionalBarcodes.length > 0 && (
                      <div className="flex flex-wrap gap-2 mt-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
                        {formData.additionalBarcodes.map((b, idx) => (
                          <div
                            key={idx}
                            className="flex items-center gap-1.5 bg-white border border-slate-200 px-3 py-1 rounded-xl text-xs font-mono shadow-sm"
                          >
                            <span className="text-slate-700 font-bold">{b}</span>
                            <button
                              type="button"
                              onClick={() => removeBarcode(b)}
                              className="text-rose-500 hover:text-rose-700 transition-colors ml-1 font-bold"
                            >
                              ✕
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                        التصنيف
                      </label>
                      <select
                        value={formData.category}
                        onChange={e => setFormData({ ...formData, category: e.target.value })}
                        className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
                      >
                        {['مواد أساسية', 'ألبان', 'مشروبات', 'قهوة وشاي', 'حلويات', 'منظفات'].map(
                          c => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          )
                        )}
                      </select>
                    </div>
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                        الوحدة في الكرتون
                      </label>
                      <input
                        type="number"
                        min="1"
                        value={formData.unitsPerPack}
                        onChange={e =>
                          setFormData({ ...formData, unitsPerPack: Number(e.target.value) })
                        }
                        className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Section 2: Pricing & Stock */}
              <div className="space-y-5">
                <div className="flex items-center gap-2 mb-4">
                  <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-600 flex items-center justify-center font-bold">
                    2
                  </div>
                  <h3 className="font-bold text-slate-800">التسعير والمخزون</h3>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                      سعر الشراء (التكلفة)
                    </label>
                    <input
                      type="number"
                      required
                      value={formData.buyPrice}
                      onChange={e => setFormData({ ...formData, buyPrice: Number(e.target.value) })}
                      className="w-full px-4 py-2.5 bg-rose-50/50 border border-rose-100 rounded-xl focus:ring-2 focus:ring-rose-500 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                      سعر البيع (تجزئة)
                    </label>
                    <input
                      type="number"
                      required
                      value={formData.sellPrice}
                      onChange={e => {
                        const val = Number(e.target.value);
                        setFormData({
                          ...formData,
                          sellPrice: val,
                          wholesalePrice: Math.round((val * 0.95) / 5) * 5,
                          semiWholesalePrice: Math.round((val * 0.97) / 5) * 5,
                        });
                      }}
                      className="w-full px-4 py-2.5 bg-emerald-50/50 border border-emerald-100 rounded-xl focus:ring-2 focus:ring-emerald-500 outline-none font-bold text-emerald-700"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-4">
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                      مخزون المحل
                    </label>
                    <input
                      type="number"
                      value={formData.shopStock}
                      onChange={e =>
                        setFormData({ ...formData, shopStock: Number(e.target.value) })
                      }
                      className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                      مخزون المستودع
                    </label>
                    <input
                      type="number"
                      value={formData.warehouseStock}
                      onChange={e =>
                        setFormData({ ...formData, warehouseStock: Number(e.target.value) })
                      }
                      className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                      حد التنبيه
                    </label>
                    <input
                      type="number"
                      value={formData.minStock}
                      onChange={e => setFormData({ ...formData, minStock: Number(e.target.value) })}
                      className="w-full px-4 py-2.5 bg-amber-50 border border-amber-200 rounded-xl focus:ring-2 focus:ring-amber-500 outline-none"
                    />
                  </div>
                </div>

                {/* Expiry initial (Only on create, to simplify) */}
                {!productId && (
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                        تاريخ الصلاحية (اختياري)
                      </label>
                      <input
                        type="date"
                        value={formData.expiryDate}
                        onChange={e => setFormData({ ...formData, expiryDate: e.target.value })}
                        className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                        رقم الدفعة الآلي
                      </label>
                      <input
                        type="text"
                        disabled
                        value={formData.batchNo}
                        className="w-full px-4 py-2.5 bg-slate-100 border border-slate-200 rounded-xl text-slate-500 font-mono text-sm"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          </form>

          <div className="p-6 border-t border-slate-100 bg-slate-50 flex justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-6 py-2.5 rounded-xl font-medium text-slate-600 hover:bg-slate-200 transition-colors disabled:opacity-50"
            >
              {lang === 'ar' ? 'إلغاء' : 'Annuler'}
            </button>
            <button
              onClick={handleSubmit}
              disabled={isSubmitting}
              className="px-8 py-2.5 rounded-xl font-bold text-white bg-indigo-600 hover:bg-indigo-700 shadow-md hover:shadow-lg transition-all active:scale-95 disabled:opacity-50 flex items-center gap-2"
            >
              {isSubmitting
                ? lang === 'ar'
                  ? 'جاري الحفظ...'
                  : 'Enregistrement...'
                : productId
                  ? lang === 'ar'
                    ? 'حفظ التعديلات'
                    : 'Enregistrer'
                  : lang === 'ar'
                    ? 'إضافة المنتج'
                    : 'Ajouter'}
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}

```
