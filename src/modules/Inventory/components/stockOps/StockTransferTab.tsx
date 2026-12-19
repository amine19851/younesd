import React from 'react';
import { Search } from 'lucide-react';
import type { Product } from '../../../../shared/types';
import type { StockLocation } from '../../utils/warehouseTransferHelpers';
import { uuid } from '../../../../lib/uuid';

interface StockTransferTabProps {
  transferFromLoc: StockLocation;
  setTransferFromLoc: (loc: StockLocation) => void;
  transferSearch: string;
  setTransferSearch: (value: string) => void;
  transferProductId: string | number | null;
  setTransferProductId: (id: string | number | null) => void;
  filteredTransferProducts: Product[];
  selectedTransferProduct: Product | undefined;
  transferQty: string;
  setTransferQty: (value: string) => void;
  transferBatchNo: string;
  setTransferBatchNo: (value: string) => void;
  transferReason: string;
  setTransferReason: (value: string) => void;
  setTransferIdemKey: (key: string) => void;
  isTransferSubmitting: boolean;
  onTransferSubmit: (e: React.FormEvent) => void;
}

export function StockTransferTab({
  transferFromLoc,
  setTransferFromLoc,
  transferSearch,
  setTransferSearch,
  transferProductId,
  setTransferProductId,
  filteredTransferProducts,
  selectedTransferProduct,
  transferQty,
  setTransferQty,
  transferBatchNo,
  setTransferBatchNo,
  transferReason,
  setTransferReason,
  setTransferIdemKey,
  isTransferSubmitting,
  onTransferSubmit,
}: StockTransferTabProps) {
  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 shadow-sm max-w-3xl mx-auto space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100">
          نقل بضاعة بين المستودع والمحل (Stock Transfer)
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          تحويل الكميات والدفعات السارية أولاً (FEFO) دون إنشاء أي قيد محاسبي مالي في الدفتر.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => setTransferFromLoc('warehouse')}
          className={`py-2.5 px-4 rounded-xl border text-sm font-bold transition-colors ${
            transferFromLoc === 'warehouse'
              ? 'bg-indigo-600 text-white border-indigo-600'
              : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
          }`}
        >
          من المستودع ← إلى المحل
        </button>
        <button
          type="button"
          onClick={() => setTransferFromLoc('shop')}
          className={`py-2.5 px-4 rounded-xl border text-sm font-bold transition-colors ${
            transferFromLoc === 'shop'
              ? 'bg-indigo-600 text-white border-indigo-600'
              : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
          }`}
        >
          من المحل ← إلى المستودع
        </button>
      </div>

      <div className="relative">
        <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-2">
          اختيار المنتج
        </label>
        <div className="relative">
          <Search className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 w-5 h-5" />
          <input
            type="text"
            placeholder="ابحث باسم المنتج أو الباركود للتحويل..."
            value={transferSearch}
            onChange={e => {
              setTransferSearch(e.target.value);
              setTransferProductId(null);
            }}
            className="w-full pe-4 ps-10 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none text-slate-800 dark:text-slate-100"
          />
        </div>
        {transferSearch && !transferProductId && (
          <div className="mt-2 border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden max-h-56 overflow-y-auto bg-white dark:bg-slate-900 shadow-lg">
            {filteredTransferProducts.map((p: Product) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setTransferProductId(p.id);
                  setTransferSearch(p.name);
                  setTransferBatchNo('');
                  setTransferIdemKey(uuid());
                }}
                className="w-full p-3 text-right hover:bg-indigo-50 dark:hover:bg-indigo-950/40 flex items-center justify-between border-b border-slate-100 dark:border-slate-800 last:border-0"
              >
                <span className="font-bold text-slate-800 dark:text-slate-100">{p.name}</span>
                <span className="text-xs font-mono text-slate-500">
                  محل: {p.shopStock} | مستودع: {p.warehouseStock}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {selectedTransferProduct && (
        <form onSubmit={onTransferSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-4 bg-slate-50 dark:bg-slate-800/50 p-4 rounded-xl border border-slate-200 dark:border-slate-700 text-sm">
            <div>
              <span className="text-slate-500 block text-xs">رصيد المستودع الحالي</span>
              <span className="font-mono font-bold text-indigo-700 dark:text-indigo-300">
                {selectedTransferProduct.warehouseStock}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block text-xs">رصيد المحل الحالي</span>
              <span className="font-mono font-bold text-emerald-700 dark:text-emerald-300">
                {selectedTransferProduct.shopStock}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                الكمية المحولة
              </label>
              <input
                type="number"
                min="0.01"
                step="any"
                required
                value={transferQty}
                onChange={e => setTransferQty(e.target.value)}
                placeholder="أدخل الكمية"
                className="w-full px-3 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-bold outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                رقم الدفعة (اختياري)
              </label>
              <input
                type="text"
                value={transferBatchNo}
                onChange={e => setTransferBatchNo(e.target.value)}
                placeholder="تلقائي (FEFO الساري أولاً)"
                className="w-full px-3 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-mono text-sm outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
              ملاحظة التحويل (اختياري)
            </label>
            <input
              type="text"
              value={transferReason}
              onChange={e => setTransferReason(e.target.value)}
              placeholder="تغذية واجهة المحل / سحب للمستودع"
              className="w-full px-3 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <button
            type="submit"
            disabled={isTransferSubmitting}
            className="w-full py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl shadow-sm transition-colors disabled:opacity-60"
          >
            {isTransferSubmitting ? 'جاري التنفيذ...' : 'تأكيد التحويل الداخلي'}
          </button>
        </form>
      )}
    </div>
  );
}
