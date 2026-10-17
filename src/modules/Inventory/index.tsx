import { logger } from '../../shared/utils/logger';
import { formatDZD } from '../../shared/utils/format';
import React, { useState } from 'react';
import { ProductsAPI } from '../../api/client';
import { useStore } from '../../store/useStore';
import { notify, notifyError } from '../../shared/notify';
import {
  PackageSearch,
  Boxes,
  Layers,
  RefreshCcw,
  AlertTriangle,
  Scale,
  Plus,
  Wrench,
  FileBarChart,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

import { useInventory } from './hooks/useInventory';
import { ProductList } from './components/ProductList';
import { ProductForm } from './components/ProductForm';
import { StockOperations } from './components/StockOperations';
import { BatchManager } from './components/BatchManager';
import { InventoryToolsModal } from './components/InventoryToolsModal';
import { InventoryReportsPage } from './sessions/pages/InventoryReportsPage';

export default function InventoryModule({ lang = 'ar' }: { lang?: 'ar' | 'fr' }) {
  const { stats, handleAddBatch } = useInventory(lang);

  type TabId = 'list' | 'operations' | 'batches' | 'reports';
  const [activeTab, setActiveTab] = useState<TabId>('list');
  const [statusFilter, setStatusFilter] = useState<'all' | 'low'>('all');

  const [isProductFormOpen, setIsProductFormOpen] = useState(false);
  const [editingProductId, setEditingProductId] = useState<string | number | null>(null);

  // Mini modal for adding a batch from ProductList
  const [batchModalProductId, setBatchModalProductId] = useState<string | number | null>(null);
  const [batchForm, setBatchForm] = useState({ batchNo: '', expiryDate: '', qty: 10 });
  const [showDoctorModal, setShowDoctorModal] = useState(false);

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
    setBatchForm({ batchNo: '', expiryDate: '', qty: 10 });
  };

  const submitAddBatch = async () => {
    if (batchModalProductId) {
      const success = await handleAddBatch(batchModalProductId, batchForm);
      if (success) {
        setBatchModalProductId(null);
      }
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & KPIs */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-slate-800">
            {lang === 'ar' ? 'إدارة المخزون المتقدمة' : 'Gestion des Stocks'}
          </h1>
          <p className="text-slate-500 mt-1">
            {lang === 'ar'
              ? 'نظام ERPNext متكامل للتحكم بالمخزون'
              : 'Système ERPNext complet pour le contrôle'}
          </p>
        </div>
        <div className="flex gap-3">
          <button
            onClick={() => setShowDoctorModal(true)}
            className="bg-red-50 text-red-600 hover:bg-red-100 border border-red-200 px-5 py-2.5 rounded-xl font-bold flex items-center justify-center gap-2 transition-colors active:scale-95 shadow-sm"
          >
            <Wrench className="w-5 h-5" />
            أدوات المخزون
          </button>
          <button
            onClick={openAddProduct}
            className="bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2.5 rounded-xl font-bold flex items-center justify-center gap-2 shadow-sm transition-colors active:scale-95"
          >
            <Plus className="w-5 h-5" />
            {lang === 'ar' ? 'إضافة منتج جديد' : 'Ajouter un produit'}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div
          onClick={() => {
            setActiveTab('list');
            setStatusFilter('all');
          }}
          className={`bg-white p-5 rounded-2xl border shadow-sm flex items-center gap-4 cursor-pointer hover:border-indigo-300 hover:shadow-md transition-all active:scale-[0.98] ${
            activeTab === 'list' && statusFilter === 'all'
              ? 'border-indigo-500 ring-2 ring-indigo-500/20'
              : 'border-slate-200'
          }`}
          title="عرض كافة الأصناف"
        >
          <div className="w-12 h-12 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
            <PackageSearch className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm font-medium text-slate-500">
              {lang === 'ar' ? 'إجمالي الأصناف' : 'Total Articles'}
            </p>
            <p className="text-2xl font-bold text-slate-800">{stats.totalItems}</p>
          </div>
        </div>

        <div
          onClick={() => {
            setActiveTab('list');
            setStatusFilter('all');
          }}
          className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex items-center gap-4 cursor-pointer hover:border-emerald-300 hover:shadow-md transition-all active:scale-[0.98]"
          title="عرض تفاصيل المنتجات والمخزون"
        >
          <div className="w-12 h-12 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
            <Scale className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm font-medium text-slate-500">
              {lang === 'ar' ? 'القيمة الإجمالية للمخزون' : 'Valeur Totale'}
            </p>
            <p className="text-xl font-bold text-slate-800">{formatDZD(stats.totalValuation)}</p>
          </div>
        </div>

        <div
          onClick={() => {
            setActiveTab('list');
            setStatusFilter('low');
          }}
          className={`bg-white p-5 rounded-2xl border shadow-sm flex items-center gap-4 cursor-pointer hover:border-rose-300 hover:shadow-md transition-all active:scale-[0.98] ${
            activeTab === 'list' && statusFilter === 'low'
              ? 'border-rose-500 ring-2 ring-rose-500/20 bg-rose-50/20'
              : 'border-slate-200'
          }`}
          title="تصفية وعرض نواقص المخزون"
        >
          <div className="w-12 h-12 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm font-medium text-slate-500">
              {lang === 'ar' ? 'نواقص المخزون' : 'Rupture de stock'}
            </p>
            <p className="text-2xl font-bold text-rose-600">{stats.lowStockCount}</p>
          </div>
        </div>

        <div
          onClick={() => setActiveTab('batches')}
          className={`bg-white p-5 rounded-2xl border shadow-sm flex items-center gap-4 cursor-pointer hover:border-amber-300 hover:shadow-md transition-all active:scale-[0.98] ${
            activeTab === 'batches'
              ? 'border-amber-500 ring-2 ring-amber-500/20 bg-amber-50/20'
              : 'border-slate-200'
          }`}
          title="الانتقال إلى دفعات الصلاحية"
        >
          <div className="w-12 h-12 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
            <Layers className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm font-medium text-slate-500">
              {lang === 'ar' ? 'دفعات حرجة (صلاحية)' : 'Lots critiques'}
            </p>
            <p className="text-2xl font-bold text-amber-600">{stats.nearExpiryCount}</p>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200 pb-px overflow-x-auto custom-scrollbar">
        {(
          [
            { id: 'list', icon: Boxes, label: lang === 'ar' ? 'المنتجات' : 'Produits' },
            {
              id: 'operations',
              icon: RefreshCcw,
              label: lang === 'ar' ? 'التسويات والجرد' : 'Ajustements',
            },
            {
              id: 'batches',
              icon: Layers,
              label: lang === 'ar' ? 'دفعات الصلاحية (FEFO)' : 'Lots (FEFO)',
            },
            {
              id: 'reports',
              icon: FileBarChart,
              label: lang === 'ar' ? 'تقارير الجرد' : 'Rapports',
            },
          ] as { id: TabId; icon: React.ElementType; label: string }[]
        ).map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`flex items-center gap-2 px-6 py-3 font-bold border-b-2 transition-colors whitespace-nowrap ${
              activeTab === tab.id
                ? 'border-indigo-600 text-indigo-600'
                : 'border-transparent text-slate-500 hover:text-slate-800 hover:border-slate-300'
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
                const res = await ProductsAPI.remove(id);
                if (res && res.success) {
                  const removeProduct = useStore.getState().removeProduct;
                  await removeProduct(id);
                  notify.success(
                    lang === 'ar' ? 'تم حذف المنتج بنجاح' : 'Produit supprimé avec succès'
                  );
                } else {
                  notify.error(
                    lang === 'ar' ? 'فشل حذف المنتج' : 'Échec de la suppression du produit'
                  );
                }
              } catch (err) {
                logger.error('Failed to delete product:', err);
                notifyError(
                  err,
                  lang === 'ar' ? 'حدث خطأ أثناء حذف المنتج' : 'Erreur lors de la suppression'
                );
              }
            }}
            onAddBatch={openAddBatch}
          />
        )}
        {activeTab === 'operations' && <StockOperations />}
        {activeTab === 'batches' && <BatchManager />}
        {activeTab === 'reports' && <InventoryReportsPage />}
      </div>

      {/* Product Modal */}
      <ProductForm
        isOpen={isProductFormOpen}
        onClose={() => setIsProductFormOpen(false)}
        productId={editingProductId}
      />

      {/* Add Batch Mini Modal */}
      <AnimatePresence>
        {batchModalProductId && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm"
              onClick={() => setBatchModalProductId(null)}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="relative w-full max-w-sm bg-white rounded-2xl shadow-xl p-6"
            >
              <h3 className="text-xl font-bold text-slate-800 mb-4">إضافة دفعة جديدة (FEFO)</h3>

              <div className="space-y-4 mb-6">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1">
                    تاريخ الانتهاء
                  </label>
                  <input
                    type="date"
                    value={batchForm.expiryDate}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setBatchForm({ ...batchForm, expiryDate: e.target.value })
                    }
                    className="w-full px-4 py-2 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1">الكمية</label>
                  <input
                    type="number"
                    value={batchForm.qty}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setBatchForm({ ...batchForm, qty: Number(e.target.value) })
                    }
                    className="w-full px-4 py-2 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <div className="flex gap-3">
                <button
                  onClick={() => setBatchModalProductId(null)}
                  className="flex-1 py-2 rounded-xl font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 transition-colors"
                >
                  إلغاء
                </button>
                <button
                  onClick={submitAddBatch}
                  className="flex-1 py-2 rounded-xl font-bold text-white bg-indigo-600 hover:bg-indigo-700 transition-colors"
                >
                  حفظ الدفعة
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {showDoctorModal && <InventoryToolsModal onClose={() => setShowDoctorModal(false)} />}
    </div>
  );
}
