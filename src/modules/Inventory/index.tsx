import { logger } from '../../shared/utils/logger';
import { formatDZD } from '../../shared/utils/format';
import React, { useEffect, useState } from 'react';
import { ProductsAPI } from '../../api/client';
import { useStore } from '../../store/useStore';
import { notify, notifyError } from '../../shared/notify';
import { isPendingOfflineId } from '../../db/reconcile';
import { db } from '../../db/database';
import {
  PackageSearch,
  PackageX,
  Boxes,
  Layers,
  RefreshCcw,
  AlertTriangle,
  Scale,
  Plus,
  Wrench,
  Tag,
  FileBarChart,
  Smartphone,
} from 'lucide-react';
import { Modal } from '../../shared/components/Modal';

import { useInventory } from './hooks/useInventory';
import { warehouseEnabled } from '../../shared/config/features';
import { ProductList } from './components/ProductList';
import { ProductForm } from './components/ProductForm';
import { StockOperations } from './components/StockOperations';
import { BatchManager } from './components/BatchManager';
import { InventoryToolsModal } from './components/InventoryToolsModal';
import { BarcodeLabelsModal } from './components/labels/BarcodeLabelsModal';
import { InventoryReportsPage } from './sessions/pages/InventoryReportsPage';
import { MobileAuditReview } from './components/MobileAuditReview';
import type { Product } from '../../shared/types';

export default function InventoryModule({ lang = 'ar' }: { lang?: 'ar' | 'fr' }) {
  const { stats, handleAddBatch } = useInventory(lang);

  type TabId = 'list' | 'operations' | 'batches' | 'reports' | 'mobile_audit';
  const [activeTab, setActiveTab] = useState<TabId>('list');

  useEffect(() => {
    const consumePendingTab = () => {
      try {
        if (window.sessionStorage.getItem('superpos:pending-inventory-tab') === 'mobile_audit') {
          window.sessionStorage.removeItem('superpos:pending-inventory-tab');
          setActiveTab('mobile_audit');
        }
      } catch {
        // ignore storage errors
      }
    };
    consumePendingTab();
    const handleOpenMobileAudit = () => setActiveTab('mobile_audit');
    window.addEventListener('open-mobile-audit-tab', handleOpenMobileAudit);
    return () => window.removeEventListener('open-mobile-audit-tab', handleOpenMobileAudit);
  }, []);
  const [statusFilter, setStatusFilter] = useState<'all' | 'low' | 'out' | 'negative'>('all');
  const negativeStockCount =
    (stats as { negativeStockCount?: number } | undefined)?.negativeStockCount ?? 0;

  const [isProductFormOpen, setIsProductFormOpen] = useState(false);
  const [editingProductId, setEditingProductId] = useState<string | number | null>(null);
  const [operationsProductId, setOperationsProductId] = useState<string | number | null>(null);

  // Mini modal for adding a batch from ProductList
  const [batchModalProductId, setBatchModalProductId] = useState<string | number | null>(null);
  const [batchForm, setBatchForm] = useState<{
    batchNo: string;
    expiryDate: string;
    qty: number | '';
    location: 'shop' | 'warehouse';
  }>({
    batchNo: '',
    expiryDate: '',
    qty: '',
    location: warehouseEnabled ? 'warehouse' : 'shop',
  });
  const [showDoctorModal, setShowDoctorModal] = useState(false);
  const [isBarcodeLabelsModalOpen, setIsBarcodeLabelsModalOpen] = useState(false);
  const [labelModalProducts, setLabelModalProducts] = useState<Product[] | undefined>(undefined);

  const openBarcodeLabels = (initialProducts?: Product[]) => {
    setLabelModalProducts(initialProducts);
    setIsBarcodeLabelsModalOpen(true);
  };

  const openAddProduct = () => {
    setEditingProductId(null);
    setIsProductFormOpen(true);
  };

  const openEditProduct = (id: string | number) => {
    setEditingProductId(id);
    setIsProductFormOpen(true);
  };

  const openAddBatch = (id: string | number) => {
    setBatchModalProductId(id);
    setBatchForm({
      batchNo: '',
      expiryDate: '',
      qty: '',
      location: warehouseEnabled ? 'warehouse' : 'shop',
    });
  };

  const submitAddBatch = async () => {
    if (!batchModalProductId) return;
    if (batchForm.qty === '' || typeof batchForm.qty !== 'number' || batchForm.qty <= 0) {
      notify.error('يرجى إدخال كمية صحيحة أكبر من الصفر');
      return;
    }
    const success = await handleAddBatch(batchModalProductId, {
      batchNo: batchForm.batchNo.trim(),
      expiryDate: batchForm.expiryDate,
      qty: batchForm.qty,
      ...(warehouseEnabled ? { location: batchForm.location } : {}),
    });
    if (success) {
      setBatchModalProductId(null);
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header & KPIs */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-slate-800 dark:text-slate-100">
            إدارة المخزون المتقدمة
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            نظام متكامل لإدارة ومراقبة المخزون
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={() => openBarcodeLabels()}
            className="bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 border border-emerald-200 dark:border-emerald-800/60 px-5 py-2.5 rounded-xl font-bold flex items-center justify-center gap-2 transition-colors active:scale-95 shadow-sm"
          >
            <Tag className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            طباعة ملصقات الرفوف
          </button>
          <button
            onClick={() => setShowDoctorModal(true)}
            className="bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900/60 border border-red-200 dark:border-red-800/60 px-5 py-2.5 rounded-xl font-bold flex items-center justify-center gap-2 transition-colors active:scale-95 shadow-sm"
          >
            <Wrench className="w-5 h-5" />
            أدوات المخزون
          </button>
          <button
            onClick={openAddProduct}
            className="bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2.5 rounded-xl font-bold flex items-center justify-center gap-2 shadow-sm transition-colors active:scale-95"
          >
            <Plus className="w-5 h-5" />
            إضافة منتج جديد
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        <div
          onClick={() => {
            setActiveTab('list');
            setStatusFilter('all');
          }}
          className={`bg-white dark:bg-slate-900 p-5 rounded-2xl border shadow-sm flex items-center gap-4 cursor-pointer hover:border-indigo-300 dark:hover:border-indigo-700 hover:shadow-md transition-all active:scale-[0.98] ${
            activeTab === 'list' && statusFilter === 'all'
              ? 'border-indigo-500 ring-2 ring-indigo-500/20'
              : 'border-slate-200 dark:border-slate-800'
          }`}
          title="عرض كافة الأصناف"
        >
          <div className="w-12 h-12 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
            <PackageSearch className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm font-medium text-slate-500 dark:text-slate-400">إجمالي الأصناف</p>
            <p className="text-2xl font-bold text-slate-800 dark:text-slate-100 font-mono tabular-nums">
              {stats.totalItems}
            </p>
          </div>
        </div>

        <div
          onClick={() => {
            setActiveTab('list');
            setStatusFilter('all');
          }}
          className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm flex items-center gap-4 cursor-pointer hover:border-emerald-300 dark:hover:border-emerald-700 hover:shadow-md transition-all active:scale-[0.98]"
          title="عرض تفاصيل المنتجات والمخزون"
        >
          <div className="w-12 h-12 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
            <Scale className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
              القيمة الإجمالية للمخزون
            </p>
            <p className="text-xl font-bold text-slate-800 dark:text-slate-100 font-mono tabular-nums">
              {formatDZD(stats.totalValuation)}
            </p>
          </div>
        </div>

        <div
          onClick={() => {
            setActiveTab('list');
            setStatusFilter('out');
          }}
          className={`bg-white dark:bg-slate-900 p-5 rounded-2xl border shadow-sm flex items-center gap-4 cursor-pointer hover:border-slate-400 dark:hover:border-slate-600 hover:shadow-md transition-all active:scale-[0.98] ${
            activeTab === 'list' && statusFilter === 'out'
              ? 'border-slate-600 dark:border-slate-400 ring-2 ring-slate-500/20 bg-slate-100/60 dark:bg-slate-800/80'
              : 'border-slate-200 dark:border-slate-800'
          }`}
          title="تصفية وعرض الأصناف منعدمة الرصيد (رصيد 0)"
        >
          <div className="w-12 h-12 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center">
            <PackageX className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
              منعدم الرصيد (0)
            </p>
            <p className="text-2xl font-bold text-slate-800 dark:text-slate-100 font-mono tabular-nums">
              {stats.outOfStockCount}
            </p>
          </div>
        </div>

        <div
          onClick={() => {
            setActiveTab('list');
            setStatusFilter('low');
          }}
          className={`bg-white dark:bg-slate-900 p-5 rounded-2xl border shadow-sm flex items-center gap-4 cursor-pointer hover:border-rose-300 dark:hover:border-rose-700 hover:shadow-md transition-all active:scale-[0.98] ${
            activeTab === 'list' && statusFilter === 'low'
              ? 'border-rose-500 ring-2 ring-rose-500/20 bg-rose-50/20 dark:bg-rose-950/30'
              : 'border-slate-200 dark:border-slate-800'
          }`}
          title="تصفية وعرض نواقص المخزون"
        >
          <div className="w-12 h-12 rounded-xl bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm font-medium text-slate-500 dark:text-slate-400">نواقص المخزون</p>
            <p className="text-2xl font-bold text-rose-600 dark:text-rose-400 font-mono tabular-nums">
              {stats.lowStockCount}
            </p>
          </div>
        </div>

        <div
          onClick={() => {
            setActiveTab('list');
            setStatusFilter('negative');
          }}
          className={`bg-white dark:bg-slate-900 p-5 rounded-2xl border shadow-sm flex items-center gap-4 cursor-pointer hover:border-amber-400 dark:hover:border-amber-600 hover:shadow-md transition-all active:scale-[0.98] ${
            activeTab === 'list' && statusFilter === 'negative'
              ? 'border-amber-500 ring-2 ring-amber-500/20 bg-amber-50/30 dark:bg-amber-950/30'
              : 'border-slate-200 dark:border-slate-800'
          }`}
          title="تصفية وعرض الأصناف ذات المخزون السالب لتغطيتها بفاتورة شراء"
        >
          <div className="w-12 h-12 rounded-xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm font-medium text-slate-500 dark:text-slate-400">مخزون سالب</p>
            <p className="text-2xl font-bold text-amber-700 dark:text-amber-300 font-mono tabular-nums">
              {negativeStockCount}
            </p>
          </div>
        </div>

        <div
          onClick={() => setActiveTab('batches')}
          className={`bg-white dark:bg-slate-900 p-5 rounded-2xl border shadow-sm flex items-center gap-4 cursor-pointer hover:border-amber-300 dark:hover:border-amber-700 hover:shadow-md transition-all active:scale-[0.98] ${
            activeTab === 'batches'
              ? 'border-amber-500 ring-2 ring-amber-500/20 bg-amber-50/20 dark:bg-amber-950/30'
              : 'border-slate-200 dark:border-slate-800'
          }`}
          title="الانتقال إلى دفعات الصلاحية"
        >
          <div className="w-12 h-12 rounded-xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center">
            <Layers className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
              دفعات حرجة (صلاحية)
            </p>
            <p className="text-2xl font-bold text-amber-600 dark:text-amber-400 font-mono tabular-nums">
              {stats.nearExpiryCount}
            </p>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-px overflow-x-auto custom-scrollbar">
        {(
          [
            { id: 'list', icon: Boxes, label: 'المنتجات' },
            {
              id: 'operations',
              icon: RefreshCcw,
              label: 'التسويات والجرد',
            },
            {
              id: 'batches',
              icon: Layers,
              label: 'دفعات الصلاحية (FEFO)',
            },
            {
              id: 'reports',
              icon: FileBarChart,
              label: 'تقارير الجرد',
            },
            {
              id: 'mobile_audit',
              icon: Smartphone,
              label: 'جرد الهاتف (Mobile Audit)',
            },
          ] as { id: TabId; icon: React.ElementType; label: string }[]
        ).map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`flex items-center gap-2 px-6 py-3 font-bold border-b-2 transition-colors whitespace-nowrap ${
              activeTab === tab.id
                ? 'border-indigo-600 dark:border-indigo-400 text-indigo-600 dark:text-indigo-400'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700'
            }`}
          >
            <tab.icon className="w-5 h-5" />
            {tab.label}
          </button>
        ))}
      </div>

      {/* Main Content Area */}
      <div className="min-h-[500px]">
        {activeTab === 'list' && (
          <ProductList
            statusFilter={statusFilter}
            onClearStatusFilter={() => setStatusFilter('all')}
            onEditProduct={openEditProduct}
            onDeleteProduct={async id => {
              try {
                logger.debug('Delete requested for id:', id);
                if (isPendingOfflineId(id)) {
                  const removeProduct = useStore.getState().removeProduct;
                  await removeProduct(id);
                  try {
                    const outboxRows = await db.outbox.toArray();
                    const matchingIds = outboxRows
                      .filter(row => {
                        const p = row?.payload as { id?: unknown; productId?: unknown } | undefined;
                        return (
                          row.id !== undefined &&
                          (String(p?.id ?? '') === String(id) ||
                            String(p?.productId ?? '') === String(id))
                        );
                      })
                      .map(r => r.id!);
                    if (matchingIds.length > 0) {
                      await db.outbox.bulkDelete(matchingIds);
                    }
                  } catch {
                    // non-fatal if outbox unavailable in isolated unit tests
                  }
                  notify.success('تم حذف المسودة المحلية للمنتج بنجاح');
                  return;
                }
                const res = await ProductsAPI.remove(id);
                if (res && res.success) {
                  const removeProduct = useStore.getState().removeProduct;
                  await removeProduct(id);
                  notify.success('تم حذف المنتج بنجاح');
                } else {
                  notify.error('فشل حذف المنتج');
                }
              } catch (err) {
                logger.error('Failed to delete product:', err);
                notifyError(err, 'حدث خطأ أثناء حذف المنتج');
              }
            }}
            onAddBatch={openAddBatch}
            onPrintLabel={p => openBarcodeLabels([p])}
            onPrintLabels={list => openBarcodeLabels(list)}
          />
        )}
        {activeTab === 'operations' && <StockOperations initialProductId={operationsProductId} />}
        {activeTab === 'batches' && <BatchManager />}
        {activeTab === 'reports' && <InventoryReportsPage />}
        {activeTab === 'mobile_audit' && <MobileAuditReview lang={lang} />}
      </div>

      {/* Product Modal */}
      <ProductForm
        isOpen={isProductFormOpen}
        onClose={() => setIsProductFormOpen(false)}
        productId={editingProductId}
        onOpenStockOperations={pid => {
          setIsProductFormOpen(false);
          setOperationsProductId(pid ?? null);
          setActiveTab('operations');
        }}
      />

      {/* Add Batch Mini Modal */}
      <Modal
        isOpen={!!batchModalProductId}
        onClose={() => setBatchModalProductId(null)}
        title="إضافة دفعة جديدة (FEFO)"
        maxWidth="max-w-md"
      >
        <div className="space-y-4">
          <div>
            <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1">
              رقم الدفعة
            </label>
            <input
              type="text"
              placeholder="مثال: BATCH-001 (اختياري)"
              value={batchForm.batchNo}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setBatchForm({ ...batchForm, batchNo: e.target.value })
              }
              className="w-full px-4 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 text-sm"
            />
          </div>
          <div>
            <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1">
              تاريخ الانتهاء
            </label>
            <input
              type="date"
              value={batchForm.expiryDate}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setBatchForm({ ...batchForm, expiryDate: e.target.value })
              }
              className="w-full px-4 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 text-sm"
            />
          </div>
          <div>
            <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1">
              الكمية
            </label>
            <input
              type="number"
              min="1"
              placeholder="أدخل الكمية"
              value={batchForm.qty}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                const val = e.target.value;
                setBatchForm({ ...batchForm, qty: val === '' ? '' : Number(val) });
              }}
              className="w-full px-4 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 text-sm"
            />
          </div>

          {warehouseEnabled && (
            <div>
              <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1">
                موقع الإضافة
              </label>
              <select
                value={batchForm.location}
                onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                  setBatchForm({
                    ...batchForm,
                    location: e.target.value === 'shop' ? 'shop' : 'warehouse',
                  })
                }
                aria-label="موقع الدفعة"
                className="w-full px-4 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 text-sm"
              >
                <option value="warehouse">المستودع (Warehouse)</option>
                <option value="shop">المحل (Shop)</option>
              </select>
            </div>
          )}

          <div className="p-3 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/60 rounded-xl text-xs text-blue-800 dark:text-blue-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-blue-600 dark:text-blue-400 mt-0.5 shrink-0" />
            <span>
              {warehouseEnabled && batchForm.location === 'shop'
                ? 'ملاحظة: إضافة دفعة جديدة تزيد رصيد المحل تلقائياً بمقدار الكمية المحددة.'
                : 'ملاحظة: إضافة دفعة جديدة تزيد رصيد المستودع تلقائياً بمقدار الكمية المحددة.'}
            </span>
          </div>

          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={() => setBatchModalProductId(null)}
              className="flex-1 py-2.5 rounded-xl font-bold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
            >
              إلغاء
            </button>
            <button
              type="button"
              onClick={submitAddBatch}
              className="flex-1 py-2.5 rounded-xl font-bold text-white bg-indigo-600 hover:bg-indigo-700 transition-colors shadow-sm"
            >
              حفظ الدفعة
            </button>
          </div>
        </div>
      </Modal>

      {showDoctorModal && <InventoryToolsModal onClose={() => setShowDoctorModal(false)} />}
      <BarcodeLabelsModal
        isOpen={isBarcodeLabelsModalOpen}
        onClose={() => {
          setIsBarcodeLabelsModalOpen(false);
          setLabelModalProducts(undefined);
        }}
        initialSelectedProducts={labelModalProducts}
      />
    </div>
  );
}
