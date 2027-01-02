import React, { useState } from 'react';
import { notify } from '../../../../shared/notify';
import { Merge, AlertTriangle, CheckCircle, Package, ArrowLeftRight, Loader2 } from 'lucide-react';
import { InventoryAPI } from '../../../../api/client';
import type { Product } from '../../../../shared/types';
import { Modal } from '../../../../shared/components/Modal';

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
  const [stockStrategy, setStockStrategy] = useState<'sum' | 'keep_max'>('sum');
  const [merging, setMerging] = useState(false);

  const handleMerge = async () => {
    setMerging(true);
    const sourceIds = products
      .filter((p: Product) => p.id !== selectedPrimary)
      .map((p: Product) => p.id);

    const payload: Record<string, unknown> = {
      targetProductId: selectedPrimary,
      sourceProductIds: sourceIds,
      masterId: selectedPrimary,
      duplicateIds: sourceIds,
    };
    if (stockStrategy !== 'sum') {
      payload.stockStrategy = stockStrategy;
      payload.preferStandardBarcode = true;
      payload.ignoreShortSerialBarcodes = true;
    }

    try {
      const res = (await InventoryAPI.merge(payload)) as MergeResponse;
      if (res.success) {
        onMergeComplete();
      } else {
        notify.error('فشل الدمج: ' + (res.error || 'تعذر إتمام الدمج'));
      }
    } catch (err) {
      notify.error(
        err instanceof Error && err.message ? err.message : 'حدث خطأ في الاتصال بالخادم'
      );
    } finally {
      setMerging(false);
    }
  };

  const primaryProduct = products.find((p: Product) => p.id === selectedPrimary);
  const sources = products.filter((p: Product) => p.id !== selectedPrimary);
  const primaryTotalStock = primaryProduct
    ? (primaryProduct.shopStock || 0) + (primaryProduct.warehouseStock || 0)
    : 0;
  const totalStockTransfer = sources.reduce(
    (sum: number, p: Product) => sum + (p.shopStock || 0) + (p.warehouseStock || 0),
    0
  );
  const sumBefore = primaryTotalStock + totalStockTransfer;
  const keepMaxShop = products.some(p => (Number(p.shopStock) || 0) > 0)
    ? Math.max(...products.map(p => Number(p.shopStock) || 0))
    : Number(primaryProduct?.shopStock) || 0;
  const keepMaxWh = products.some(p => (Number(p.warehouseStock) || 0) > 0)
    ? Math.max(...products.map(p => Number(p.warehouseStock) || 0))
    : Number(primaryProduct?.warehouseStock) || 0;
  const keepMaxTotal = keepMaxShop + keepMaxWh;
  const reversedUnits = Math.max(0, sumBefore - keepMaxTotal);
  const estimatedReversalDzd = Math.round(reversedUnits * (Number(primaryProduct?.buyPrice) || 0));

  return (
    <Modal
      isOpen={true}
      onClose={onClose}
      title={
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 rounded-xl flex items-center justify-center">
            <Merge className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-xl font-black text-slate-800 dark:text-slate-100">
              الدمج الذكي (Smart Merge)
            </h2>
            <p className="text-slate-500 dark:text-slate-400 text-xs font-normal">
              دمج المنتجات المكررة بشكل آمن دون فقدان المخزون
            </p>
          </div>
        </div>
      }
      maxWidth="max-w-3xl"
    >
      <div>
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300 p-4 rounded-xl mb-6 flex items-start gap-3">
          <AlertTriangle className="w-6 h-6 shrink-0 mt-0.5" />
          <div className="text-sm font-bold">
            <p>يوجد {products.length} منتجات متشابهة (تكرار في الاسم أو الباركود).</p>
            <p className="text-amber-600 dark:text-amber-400 mt-1">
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
                  ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40 shadow-md ring-4 ring-indigo-500/10'
                  : 'border-slate-200 dark:border-slate-700 hover:border-indigo-300 bg-white dark:bg-slate-800/50'
              }`}
            >
              <div className="flex items-center gap-4">
                <div
                  className={`w-6 h-6 rounded-full border-2 flex items-center justify-center ${
                    selectedPrimary === product.id
                      ? 'border-indigo-500 bg-indigo-500'
                      : 'border-slate-300 dark:border-slate-600'
                  }`}
                >
                  {selectedPrimary === product.id && <CheckCircle className="w-4 h-4 text-white" />}
                </div>
                <div>
                  <h3 className="font-bold text-slate-800 dark:text-slate-100 text-lg">
                    {product.name}
                  </h3>
                  <div className="flex gap-4 text-sm text-slate-500 dark:text-slate-400 mt-1">
                    <span className="font-mono bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded">
                      الباركود: {product.barcode || 'فارغ'}
                    </span>
                    <span>
                      سعر البيع:{' '}
                      <strong className="text-slate-700 dark:text-slate-200">
                        {product.sellPrice} دج
                      </strong>
                    </span>
                  </div>
                </div>
              </div>
              <div className="text-center bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-700 px-4 py-2 rounded-xl shadow-sm">
                <Package className="w-4 h-4 text-slate-400 mx-auto mb-1" />
                <span className="font-black text-slate-700 dark:text-slate-200">
                  {product.shopStock + product.warehouseStock}
                </span>{' '}
                حبة
              </div>
            </div>
          ))}
        </div>

        {/* Stock Strategy Toggle */}
        <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label
            className={`p-3.5 rounded-xl border-2 cursor-pointer transition-all flex items-start gap-2.5 ${
              stockStrategy === 'sum'
                ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/40'
            }`}
          >
            <input
              type="radio"
              name="stockStrategy"
              value="sum"
              checked={stockStrategy === 'sum'}
              onChange={() => setStockStrategy('sum')}
              className="mt-1 accent-indigo-600"
            />
            <div>
              <p className="text-sm font-black text-slate-800 dark:text-slate-100">جمع الأرصدة</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                عندما تمثّل كل بطاقة كمية منفصلة حقيقية
              </p>
            </div>
          </label>
          <label
            className={`p-3.5 rounded-xl border-2 cursor-pointer transition-all flex items-start gap-2.5 ${
              stockStrategy === 'keep_max'
                ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/40'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/40'
            }`}
          >
            <input
              type="radio"
              name="stockStrategy"
              value="keep_max"
              checked={stockStrategy === 'keep_max'}
              onChange={() => setStockStrategy('keep_max')}
              className="mt-1 accent-emerald-600"
            />
            <div>
              <p className="text-sm font-black text-slate-800 dark:text-slate-100">
                رصيد منسوخ (keep_max)
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                الاحتفاظ بأعلى رصيد وعكس التضخّم في دفتر الأستاذ
              </p>
            </div>
          </label>
        </div>

        {/* Merge Preview */}
        {sources.length > 0 && primaryProduct && (
          <div className="mt-6 bg-slate-50 dark:bg-slate-800/60 rounded-2xl p-5 border border-slate-200 dark:border-slate-700">
            <h4 className="font-black text-slate-700 dark:text-slate-200 mb-4 flex items-center gap-2">
              <ArrowLeftRight className="w-5 h-5 text-indigo-500" /> نتيجة الدمج المتوقعة:
            </h4>
            <div className="flex items-center justify-between gap-4 flex-wrap">
              <div>
                <p className="text-sm font-bold text-slate-500 dark:text-slate-400">
                  سيتم الاحتفاظ بالمنتج:
                </p>
                <p className="font-black text-indigo-700 dark:text-indigo-400 text-lg mt-1">
                  {primaryProduct.name}
                </p>
              </div>
              <div className="text-left">
                <p className="text-sm font-bold text-slate-500 dark:text-slate-400">
                  سيصبح مخزونه الإجمالي:
                </p>
                {stockStrategy === 'keep_max' ? (
                  <div className="mt-1">
                    <p className="font-black text-emerald-600 dark:text-emerald-400 text-2xl">
                      {keepMaxTotal} حبة
                    </p>
                    {reversedUnits > 0 && (
                      <p className="text-xs font-bold text-amber-700 dark:text-amber-300 mt-0.5">
                        سيُعكس {reversedUnits} وحدة وهمية (~
                        {estimatedReversalDzd.toLocaleString('en-US')} دج) بقيد GL متوازن
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="font-black text-emerald-600 dark:text-emerald-400 text-2xl mt-1 flex items-center gap-2">
                    {primaryTotalStock}
                    <span className="text-slate-400 text-sm font-bold">
                      + {totalStockTransfer} من المكررات
                    </span>
                    = {sumBefore} حبة
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex justify-end gap-3 shrink-0">
          <button
            onClick={onClose}
            className="px-6 py-2.5 rounded-xl font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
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
      </div>
    </Modal>
  );
};
