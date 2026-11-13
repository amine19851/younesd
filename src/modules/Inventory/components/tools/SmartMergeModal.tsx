import React, { useState } from 'react';
import { notify } from '../../../../shared/notify';
import { motion } from 'framer-motion';
import {
  X,
  Merge,
  AlertTriangle,
  CheckCircle,
  Package,
  ArrowLeftRight,
  Loader2,
} from 'lucide-react';
import { InventoryAPI } from '../../../../api/client';
import type { Product } from '../../../../shared/types';

interface SmartMergeModalProps {
  products: Product[];
  onClose: () => void;
  onMergeComplete: () => void;
}

interface MergeResponse {
  success?: boolean;
  error?: string;
}

export const SmartMergeModal = ({ products, onClose, onMergeComplete }: SmartMergeModalProps) => {
  const [selectedPrimary, setSelectedPrimary] = useState<string | number>(products[0]?.id ?? '');
  const [merging, setMerging] = useState(false);

  const handleMerge = async () => {
    setMerging(true);
    const sourceIds = products
      .filter((p: Product) => p.id !== selectedPrimary)
      .map((p: Product) => p.id);

    try {
      const res = (await InventoryAPI.merge({
        targetProductId: selectedPrimary,
        sourceProductIds: sourceIds,
        masterId: selectedPrimary,
        duplicateIds: sourceIds,
      })) as MergeResponse;
      if (res.success) {
        onMergeComplete();
      } else {
        notify.error('فشل الدمج: ' + res.error);
      }
    } catch {
      notify.error('حدث خطأ في الاتصال بالخادم');
    } finally {
      setMerging(false);
    }
  };

  const primaryProduct = products.find((p: Product) => p.id === selectedPrimary);
  const sources = products.filter((p: Product) => p.id !== selectedPrimary);
  const totalStockTransfer = sources.reduce(
    (sum: number, p: Product) => sum + (p.shopStock || 0) + (p.warehouseStock || 0),
    0
  );

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4"
      dir="rtl"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        className="bg-white rounded-3xl shadow-2xl w-full max-w-3xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        {/* Header */}
        <div className="bg-gradient-to-r from-indigo-600 to-blue-600 px-6 py-5 flex justify-between items-center text-white shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-white/20 rounded-full flex items-center justify-center">
              <Merge className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-xl font-black">الدمج الذكي (Smart Merge)</h2>
              <p className="text-indigo-100 text-sm">
                دمج المنتجات المكررة بشكل آمن دون فقدان المخزون
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 hover:bg-white/20 rounded-full transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto">
          <div className="bg-amber-50 border border-amber-200 text-amber-700 p-4 rounded-xl mb-6 flex items-start gap-3">
            <AlertTriangle className="w-6 h-6 shrink-0 mt-0.5" />
            <div className="text-sm font-bold">
              <p>يوجد {products.length} منتجات متشابهة (تكرار في الاسم أو الباركود).</p>
              <p className="text-amber-600 mt-1">
                الرجاء اختيار المنتج الأساسي (Primary) الذي ترغب في الاحتفاظ به. سيتم نقل مخزون باقي
                المنتجات إليه ثم أرشفة المكررات.
              </p>
            </div>
          </div>

          <div className="space-y-4">
            {products.map((product: Product) => (
              <div
                key={product.id}
                onClick={() => setSelectedPrimary(product.id)}
                className={`p-4 border-2 rounded-2xl cursor-pointer transition-all flex items-center justify-between ${
                  selectedPrimary === product.id
                    ? 'border-indigo-500 bg-indigo-50 shadow-md ring-4 ring-indigo-500/10'
                    : 'border-slate-200 hover:border-indigo-300 bg-white'
                }`}
              >
                <div className="flex items-center gap-4">
                  <div
                    className={`w-6 h-6 rounded-full border-2 flex items-center justify-center ${
                      selectedPrimary === product.id
                        ? 'border-indigo-500 bg-indigo-500'
                        : 'border-slate-300'
                    }`}
                  >
                    {selectedPrimary === product.id && (
                      <CheckCircle className="w-4 h-4 text-white" />
                    )}
                  </div>
                  <div>
                    <h3 className="font-bold text-slate-800 text-lg">{product.name}</h3>
                    <div className="flex gap-4 text-sm text-slate-500 mt-1">
                      <span className="font-mono bg-slate-100 px-2 py-0.5 rounded">
                        الباركود: {product.barcode || 'فارغ'}
                      </span>
                      <span>
                        سعر البيع:{' '}
                        <strong className="text-slate-700">{product.sellPrice} دج</strong>
                      </span>
                    </div>
                  </div>
                </div>
                <div className="text-center bg-white border border-slate-100 px-4 py-2 rounded-xl shadow-sm">
                  <Package className="w-4 h-4 text-slate-400 mx-auto mb-1" />
                  <span className="font-black text-slate-700">
                    {product.shopStock + product.warehouseStock}
                  </span>{' '}
                  حبة
                </div>
              </div>
            ))}
          </div>

          {/* Merge Preview */}
          {sources.length > 0 && primaryProduct && (
            <div className="mt-8 bg-slate-50 rounded-2xl p-5 border border-slate-200">
              <h4 className="font-black text-slate-700 mb-4 flex items-center gap-2">
                <ArrowLeftRight className="w-5 h-5 text-indigo-500" /> نتيجة الدمج المتوقعة:
              </h4>
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-bold text-slate-500">سيتم الاحتفاظ بالمنتج:</p>
                  <p className="font-black text-indigo-700 text-lg mt-1">{primaryProduct.name}</p>
                </div>
                <div className="text-left">
                  <p className="text-sm font-bold text-slate-500">سيصبح مخزونه الإجمالي:</p>
                  <p className="font-black text-emerald-600 text-2xl mt-1 flex items-center gap-2">
                    {(primaryProduct.shopStock || 0) + (primaryProduct.warehouseStock || 0)}
                    <span className="text-slate-400 text-sm font-bold">
                      + {totalStockTransfer} من المكررات
                    </span>
                    ={' '}
                    {(primaryProduct.shopStock || 0) +
                      (primaryProduct.warehouseStock || 0) +
                      totalStockTransfer}{' '}
                    حبة
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t bg-slate-50 flex justify-end gap-3 shrink-0">
          <button
            onClick={onClose}
            className="px-6 py-2.5 rounded-xl font-bold text-slate-600 hover:bg-slate-200 transition-colors"
          >
            إلغاء
          </button>
          <button
            onClick={handleMerge}
            disabled={merging}
            className="bg-indigo-600 hover:bg-indigo-700 text-white px-8 py-2.5 rounded-xl font-bold flex items-center gap-2 shadow-lg shadow-indigo-600/30 transition-all active:scale-95 disabled:opacity-50"
          >
            {merging && <Loader2 className="w-4 h-4 animate-spin" />}
            تأكيد الدمج
          </button>
        </div>
      </motion.div>
    </div>
  );
};
