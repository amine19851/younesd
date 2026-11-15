import React, { useState, useEffect } from 'react';
import {
  TrendingUp,
  AlertTriangle,
  ArrowUpRight,
  ArrowDownRight,
  Check,
  Printer,
  X,
  ShieldAlert,
} from 'lucide-react';
import type { PriceChangeItem } from '../utils/priceChangeDetection';

export interface PriceChangeAdjustmentModalProps {
  isOpen: boolean;
  onClose: () => void;
  priceChanges?: PriceChangeItem[];
  items?: PriceChangeItem[];
  onApplyChanges?: (
    updatedItems: Array<{
      productId: string | number;
      newSellPrice: number;
      newBuyPrice: number;
      productName: string;
      barcode: string;
    }>,
    printShelfLabels?: boolean
  ) => void | Promise<void>;
  onApply?: (
    updatedItems: Array<{
      productId: string | number;
      newSellPrice: number;
      newBuyPrice: number;
      productName: string;
      barcode: string;
    }>,
    printShelfLabels?: boolean
  ) => void | Promise<void>;
  isSubmitting?: boolean;
}

export const PriceChangeAdjustmentModal: React.FC<PriceChangeAdjustmentModalProps> = ({
  isOpen,
  onClose,
  priceChanges,
  items: itemsProp,
  onApplyChanges,
  onApply,
  isSubmitting = false,
}) => {
  const incomingChanges = itemsProp ?? priceChanges ?? [];
  const [prevChanges, setPrevChanges] = useState(incomingChanges);
  const [items, setItems] = useState<PriceChangeItem[]>(incomingChanges);
  const [printLabels, setPrintLabels] = useState(true);

  if (prevChanges !== incomingChanges) {
    setPrevChanges(incomingChanges);
    setItems(incomingChanges);
  }

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose, isSubmitting]);

  if (!isOpen || items.length === 0) return null;

  const toggleSelectAll = (checked: boolean) => {
    setItems(prev => prev.map(item => ({ ...item, applyUpdate: checked })));
  };

  const handleToggleItem = (productId: string | number) => {
    setItems(prev =>
      prev.map(it => (it.productId === productId ? { ...it, applyUpdate: !it.applyUpdate } : it))
    );
  };

  const handlePriceChange = (productId: string | number, rawVal: string) => {
    const val = parseFloat(rawVal) || 0;
    setItems(prev =>
      prev.map(it => {
        if (it.productId === productId) {
          return {
            ...it,
            selectedNewSellPrice: val,
          };
        }
        return it;
      })
    );
  };

  const handleApplyPreset = (productId: string | number, price: number) => {
    setItems(prev =>
      prev.map(it => (it.productId === productId ? { ...it, selectedNewSellPrice: price } : it))
    );
  };

  const selectedCount = items.filter(it => it.applyUpdate).length;
  const criticalCount = items.filter(it => it.alertLevel === 'danger').length;

  const handleConfirm = () => {
    const selected = items.filter(it => it.applyUpdate && it.selectedNewSellPrice > 0);
    const payload = selected.map(it => ({
      productId: it.productId,
      newSellPrice: it.selectedNewSellPrice,
      newBuyPrice: it.newBuyPrice,
      productName: it.productName,
      barcode: it.barcode,
    }));

    const applyFn = onApply ?? onApplyChanges;
    if (applyFn) {
      applyFn(payload, printLabels);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[9999] flex items-center justify-center p-3 sm:p-4"
      dir="rtl"
    >
      <div className="bg-white rounded-3xl w-full max-w-4xl shadow-2xl flex flex-col max-h-[92vh] overflow-hidden border border-slate-100 pos-modal-container">
        {/* Header */}
        <div className="flex items-center justify-between p-4 sm:p-5 border-b border-slate-100 bg-slate-50/70 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center shadow-sm">
              <TrendingUp size={22} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-xl font-black text-slate-800">
                  مقارنة وتعديل أسعار البيع وحماية الهامش
                </h2>
                <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-xs font-black">
                  {items.length} أصناف تغيرت تكلفتها
                </span>
              </div>
              <p className="text-xs text-slate-500 font-bold">
                تم اكتشاف تغير في أسعار الشراء الواردة من المورد. راجع أسعار البيع لحماية أرباحك من
                التآكل.
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="إغلاق"
            onClick={onClose}
            disabled={isSubmitting}
            className="w-9 h-9 rounded-full bg-slate-100 flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-200 transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Critical Banner if any */}
        {criticalCount > 0 && (
          <div className="p-3 bg-rose-50 border-b border-rose-200 flex items-center gap-2 px-5 text-xs text-rose-800 font-bold">
            <ShieldAlert size={16} className="text-rose-600 shrink-0" />
            <span>
              تحذير: يوجد {criticalCount} أصناف أصبح هامش ربحها حرجاً أو سالباً (البيع بالخسارة)!
              يوصى بزيادة سعر البيع فوراً.
            </span>
          </div>
        )}

        {/* Toolbar */}
        <div className="px-5 py-2.5 bg-slate-50/50 border-b border-slate-100 flex items-center justify-between gap-3 text-xs flex-wrap">
          <label className="flex items-center gap-2 font-bold text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={selectedCount === items.length && items.length > 0}
              onChange={e => toggleSelectAll(e.target.checked)}
              className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer"
            />
            <span>
              تحديد الكل ({selectedCount} من {items.length} محددة)
            </span>
          </label>

          <label className="flex items-center gap-2 font-bold text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={printLabels}
              onChange={e => setPrintLabels(e.target.checked)}
              className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer"
            />
            <Printer size={14} className="text-indigo-600" />
            <span>طباعة ملصقات الرفوف للأسعار الجديدة فوراً</span>
          </label>
        </div>

        {/* Table Content */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 custom-scrollbar">
          <div className="overflow-x-auto border border-slate-200 rounded-2xl">
            <table className="w-full text-right border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100/80 text-slate-700 font-black border-b border-slate-200">
                  <th className="p-3 w-10 text-center">تحديث</th>
                  <th className="p-3">السلعة / الباركود</th>
                  <th className="p-3 text-center">سعر الشراء (قديم ⬅ جديد)</th>
                  <th className="p-3 text-center">سعر البيع الحالي</th>
                  <th className="p-3 text-center">الهامش بدون تعديل</th>
                  <th className="p-3 text-center w-36">سعر البيع المقترح</th>
                  <th className="p-3 text-center">الهامش الجديد</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {items.map(item => {
                  const isUp = item.buyPriceDelta > 0;
                  const chosenPrice = item.selectedNewSellPrice || 0;
                  const newMarginAmt = chosenPrice - item.newBuyPrice;
                  const newMarginPct =
                    chosenPrice > 0 ? Math.round((newMarginAmt / chosenPrice) * 1000) / 10 : 0;

                  return (
                    <tr
                      key={item.productId}
                      className={`transition-colors hover:bg-slate-50/70 ${
                        !item.applyUpdate
                          ? 'opacity-60 bg-slate-50/40'
                          : item.alertLevel === 'danger'
                            ? 'bg-rose-50/30'
                            : ''
                      }`}
                    >
                      {/* Checkbox */}
                      <td className="p-3 text-center">
                        <input
                          type="checkbox"
                          checked={item.applyUpdate}
                          onChange={() => handleToggleItem(item.productId)}
                          className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                        />
                      </td>

                      {/* Product Name & Barcode */}
                      <td className="p-3">
                        <div className="font-bold text-slate-800 text-sm">{item.productName}</div>
                        <div className="text-[11px] text-slate-400 font-mono">
                          {item.barcode || 'بدون باركود'}
                        </div>
                        {item.alertLevel === 'danger' && (
                          <span className="inline-flex items-center gap-1 text-[10px] text-rose-700 font-black bg-rose-100 px-1.5 py-0.5 rounded mt-1">
                            <AlertTriangle size={10} />
                            خطر تآكل الهامش
                          </span>
                        )}
                      </td>

                      {/* Buy Price Old vs New */}
                      <td className="p-3 text-center whitespace-nowrap">
                        <div className="flex items-center justify-center gap-1 font-mono">
                          <span className="text-slate-400 line-through text-[11px]">
                            {item.oldBuyPrice}
                          </span>
                          <span>⬅</span>
                          <span className="font-black text-slate-900 text-sm">
                            {item.newBuyPrice} دج
                          </span>
                        </div>
                        <span
                          className={`inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full mt-0.5 ${
                            isUp ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700'
                          }`}
                        >
                          {isUp ? <ArrowUpRight size={10} /> : <ArrowDownRight size={10} />}
                          {isUp
                            ? `+${item.buyPriceDeltaPercent}%`
                            : `${item.buyPriceDeltaPercent}%`}
                        </span>
                      </td>

                      {/* Current Sell Price */}
                      <td className="p-3 text-center font-mono font-bold text-slate-700">
                        {item.currentSellPrice} دج
                      </td>

                      {/* Margin without adjustment */}
                      <td className="p-3 text-center whitespace-nowrap">
                        <div
                          className={`font-black font-mono ${
                            item.currentNewMarginAmount < 0
                              ? 'text-rose-600 font-black'
                              : item.currentNewMarginPercent < 8
                                ? 'text-amber-600'
                                : 'text-slate-600'
                          }`}
                        >
                          {item.currentNewMarginAmount} دج
                        </div>
                        <div className="text-[10px] font-bold text-slate-400">
                          ({item.currentNewMarginPercent}%)
                        </div>
                      </td>

                      {/* Suggested / Input New Sell Price */}
                      <td className="p-3 text-center">
                        <div className="flex items-center gap-1 justify-center">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={item.selectedNewSellPrice}
                            onChange={e => handlePriceChange(item.productId, e.target.value)}
                            disabled={!item.applyUpdate}
                            className="w-24 h-9 px-2 text-center font-black text-sm bg-white border border-indigo-300 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-100 rounded-xl outline-none font-mono text-indigo-900 disabled:opacity-40"
                          />
                          <span className="text-xs font-bold text-slate-500">دج</span>
                        </div>
                        {item.selectedNewSellPrice !== item.suggestedSellPrice && (
                          <button
                            type="button"
                            onClick={() =>
                              handleApplyPreset(item.productId, item.suggestedSellPrice)
                            }
                            className="text-[10px] text-indigo-600 hover:underline font-bold mt-1 block mx-auto"
                          >
                            اقتراح النظام: {item.suggestedSellPrice} دج
                          </button>
                        )}
                      </td>

                      {/* New Resulting Margin */}
                      <td className="p-3 text-center whitespace-nowrap">
                        <div className="font-black font-mono text-emerald-600 text-sm">
                          +{newMarginAmt} دج
                        </div>
                        <div className="text-[10px] font-bold text-emerald-700">
                          ({newMarginPct}%)
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="p-4 sm:p-5 border-t border-slate-100 bg-slate-50 flex items-center justify-between gap-3 shrink-0 rounded-b-3xl flex-wrap">
          <div className="text-xs text-slate-500 font-bold">
            سيتم تحديث أسعار البيع فورياً في الصالة والكاشير للأصناف المحددة ({selectedCount}).
          </div>

          <div className="flex gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-5 h-12 bg-white border border-slate-200 text-slate-700 font-bold rounded-2xl hover:bg-slate-100 transition-all text-sm active:scale-[0.98]"
            >
              تخطي بدون تغيير
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={isSubmitting || selectedCount === 0}
              className="px-6 h-12 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-black rounded-2xl shadow-lg shadow-emerald-600/25 transition-all text-sm flex items-center gap-2 active:scale-[0.98]"
            >
              <Check size={18} />
              <span>
                {isSubmitting ? 'جارٍ التحديث...' : `تحديث أسعار البيع (${selectedCount})`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
