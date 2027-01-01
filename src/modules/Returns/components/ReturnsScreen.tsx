import React, { useState } from 'react';
import {
  RotateCcw,
  Search,
  AlertCircle,
  Clock,
  User,
  Package,
  FileText,
  List,
  RefreshCw,
  ArrowLeftRight,
  Ban,
  ShieldAlert,
  CheckCircle2,
} from 'lucide-react';
import { notify } from '../../../shared/notify';
import { useReturn } from '../hooks/useReturn';
import { useReturnsHistory } from '../hooks/useReturnsHistory';
import { ReturnResultView } from './ReturnResultView';
import { ReturnsHistoryTab } from './ReturnsHistoryTab';
import { Modal } from '../../../shared/components/Modal';
import { formatDZD } from '../../../shared/utils/format';
import { useStore } from '../../../store/useStore';
import { useBarcodeScanner } from '../../../hooks/useBarcodeScanner';
import { parseBarcodeOrScale } from '../../../shared/utils/scaleBarcode';
import { posSounds } from '../../../shared/utils/audioUtils';
import { RETURN_REASONS, type ReturnReason, type ReturnLineDraft } from '../types';

export interface StartPosExchangePayload {
  originalDocId: string;
  customerId?: string | number | null;
  items: Array<{
    productId: string | number;
    name: string;
    returnQty: number;
    unitPrice: number;
  }>;
}

export function ReturnsScreen({
  isOpen,
  onClose,
  onStartExchange,
}: {
  isOpen: boolean;
  onClose: () => void;
  onStartExchange?: (payload: StartPosExchangePayload) => void;
}) {
  const [activeTab, setActiveTab] = useState<'new_return' | 'history'>('new_return');
  const [showEligibleDropdown, setShowEligibleDropdown] = useState(false);
  const products = useStore(state => state.products);

  const r = useReturn();
  const historyHook = useReturnsHistory(isOpen);

  useBarcodeScanner(
    scannedCode => {
      const clean = scannedCode.trim();
      if (!clean) return;
      if (r.lines.length === 0 || /^DOC-/i.test(clean)) {
        r.setDocId(clean);
        void r.loadSale(clean);
        posSounds.playAdd();
        return;
      }
      const resolved = parseBarcodeOrScale(clean, products);
      if (!resolved) {
        posSounds.playError();
        notify.warning(`لم يتم العثور على منتج بالباركود: ${clean}`);
        return;
      }
      const targetLine = r.lines.find(l => String(l.id) === String(resolved.product.id));
      if (!targetLine) {
        posSounds.playError();
        notify.warning(`الصنف "${resolved.product.name}" غير موجود في فاتورة البيع المحددة`);
        return;
      }
      if (targetLine.remaining <= 0) {
        posSounds.playError();
        notify.warning(`تم إرجاع كامل كمية "${targetLine.name}" مسبقاً`);
        return;
      }
      const nextQty = Math.min(targetLine.remaining, targetLine.qtyToReturn + (resolved.qty || 1));
      r.setQty(targetLine.id, nextQty);
      posSounds.playAdd();
    },
    isOpen && activeTab === 'new_return' && r.status !== 'done'
  );

  if (!isOpen) return null;

  // View return success result
  if (r.status === 'done' && r.result) {
    return (
      <ReturnResultView
        result={r.result}
        onClose={() => {
          onClose();
          r.reset();
        }}
        onNewReturn={() => {
          r.reset();
          setActiveTab('new_return');
        }}
        onViewHistory={() => {
          r.reset();
          setActiveTab('history');
          historyHook.refresh();
        }}
      />
    );
  }

  const handleSelectEligibleSale = (saleId: string) => {
    r.setDocId(saleId);
    setShowEligibleDropdown(false);
    r.loadSale(saleId);
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-blue-50 text-blue-600">
            <RotateCcw className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-black text-slate-800 dark:text-white">
              إدارة ومرتجعات المبيعات
            </h2>
            <p className="text-xs text-slate-500 font-normal">
              إرجاع مبيعات سابقة وتحديث المخزون والقيود المحاسبية وسجل المرتجعات
            </p>
          </div>
        </div>
      }
      maxWidth="max-w-4xl"
    >
      <div className="space-y-4">
        {/* شريط التبويبات العلوي */}
        <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-700 pb-2">
          <button
            type="button"
            onClick={() => setActiveTab('new_return')}
            className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition-colors ${
              activeTab === 'new_return'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>إرجاع مبيعات جديد</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('history');
              historyHook.refresh();
            }}
            className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition-colors ${
              activeTab === 'history'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>سجل ومتابعة المرتجعات</span>
          </button>
        </div>

        {/* محتوى التبويب الثاني: السجل التاريخي */}
        {activeTab === 'history' && <ReturnsHistoryTab hook={historyHook} />}

        {/* محتوى التبويب الأول: إرجاع جديد */}
        {activeTab === 'new_return' && (
          <div className="space-y-4">
            {/* شريط البحث عن الفاتورة */}
            <div className="bg-slate-50 dark:bg-slate-800/60 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-2">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                تحديد فاتورة البيع الأصلية:
              </span>
              <div className="flex flex-col sm:flex-row gap-2 relative">
                <div className="flex-1 relative">
                  <input
                    type="text"
                    value={r.docId}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      r.setDocId(e.target.value)
                    }
                    onKeyDown={e => {
                      if (e.key === 'Enter') {
                        r.loadSale();
                      }
                    }}
                    placeholder="أدخل أو امسح رقم الفاتورة (مثال: DOC-SAL-...)"
                    className="w-full pl-4 pr-10 py-2.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 focus:ring-2 focus:ring-blue-500 outline-none font-mono"
                    dir="ltr"
                  />
                  <Search className="absolute right-3.5 top-3 text-slate-400 w-4 h-4" />
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => r.loadSale()}
                    disabled={!r.docId.trim() || r.status === 'loading'}
                    className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl disabled:opacity-50 transition-colors shrink-0"
                  >
                    {r.status === 'loading' ? 'جاري التحميل...' : 'بحث عن الفاتورة'}
                  </button>

                  {/* زر اختيار من فواتير اليوم المؤهلة */}
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setShowEligibleDropdown(prev => !prev)}
                      title="استعراض فواتير اليوم المؤهلة للإرجاع"
                      className="px-3.5 py-2.5 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs font-bold rounded-xl transition-colors flex items-center gap-1.5 shrink-0"
                    >
                      <List className="w-4 h-4 text-blue-600" />
                      <span>فواتير اليوم ({historyHook.eligibleSales.length})</span>
                    </button>

                    {/* القائمة المنسدلة لفواتير اليوم */}
                    {showEligibleDropdown && (
                      <div className="absolute left-0 top-full mt-1.5 w-72 bg-white dark:bg-slate-800 rounded-2xl shadow-xl border border-slate-200 dark:border-slate-700 z-50 p-2 max-h-64 overflow-y-auto">
                        <div className="text-[11px] font-bold text-slate-500 px-2 py-1 border-b border-slate-100 dark:border-slate-700 mb-1">
                          أحدث فواتير البيع (نافذة {r.returnWindowHours} ساعة):
                        </div>
                        {historyHook.eligibleSales.length === 0 ? (
                          <div className="py-4 text-center text-xs text-slate-400">
                            لا توجد فواتير بيع خلال آخر {r.returnWindowHours} ساعة
                          </div>
                        ) : (
                          historyHook.eligibleSales.map(s => (
                            <button
                              key={s.id}
                              type="button"
                              onClick={() => handleSelectEligibleSale(s.id)}
                              className="w-full text-right p-2 rounded-xl hover:bg-blue-50 dark:hover:bg-slate-700/60 transition-colors flex flex-col gap-0.5 border-b border-slate-50 dark:border-slate-700/50 last:border-b-0"
                            >
                              <div className="flex justify-between items-center text-xs font-mono font-bold text-slate-800 dark:text-slate-100">
                                <span>{s.id}</span>
                                <span className="text-emerald-600 font-bold">
                                  {formatDZD(s.totalAmount)}
                                </span>
                              </div>
                              <div className="flex justify-between items-center text-[10px] text-slate-400">
                                <span>{s.customerName || 'زبون عام (كاش)'}</span>
                                <span>{s.hoursRemaining} س متبقية</span>
                              </div>
                            </button>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* رسائل التنبيه والخطأ */}
            {r.voidSuccessMessage && (
              <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 rounded-xl text-xs font-bold flex items-center gap-2 border border-emerald-200 dark:border-emerald-800">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <p>{r.voidSuccessMessage}</p>
              </div>
            )}
            {r.error && (
              <div className="p-3 bg-red-50 text-red-700 rounded-xl text-xs flex items-center gap-2 border border-red-200">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <p>{r.error}</p>
              </div>
            )}

            {/* بطاقة ملخص الفاتورة الأصلية ومؤشر نافذة الإرجاع */}
            {r.saleSummary && (
              <div className="bg-slate-50 dark:bg-slate-800/80 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <span className="text-slate-400 block text-[10px] font-bold">
                    تاريخ وساعة البيع:
                  </span>
                  <span
                    className="font-mono font-bold text-slate-700 dark:text-slate-200"
                    dir="ltr"
                  >
                    {new Date(r.saleSummary.date).toLocaleString('ar-DZ')}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[10px] font-bold">اسم الزبون:</span>
                  <span className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1">
                    <User className="w-3 h-3 text-slate-400" />
                    {r.saleSummary.customerName || 'زبون عام (كاش)'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[10px] font-bold">
                    إجمالي الفاتورة:
                  </span>
                  <span className="font-mono font-black text-blue-600 text-sm">
                    {formatDZD(r.saleSummary.totalAmount)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[10px] font-bold">
                    صلاحية الإرجاع ({r.returnWindowHours} ساعة):
                  </span>
                  {r.saleSummary.isExpired ? (
                    <span className="inline-flex items-center gap-1 text-red-600 font-bold text-[11px] bg-red-50 dark:bg-red-900/30 px-2 py-0.5 rounded-md">
                      <AlertCircle className="w-3 h-3" />
                      انتهت فترة الـ {r.returnWindowHours} ساعة
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-emerald-700 font-bold text-[11px] bg-emerald-50 dark:bg-emerald-900/30 px-2 py-0.5 rounded-md">
                      <Clock className="w-3 h-3" />
                      متبقي {r.saleSummary.hoursRemaining} ساعة
                    </span>
                  )}
                </div>
              </div>
            )}

            {/* جدول بنود الإرجاع */}
            {r.lines.length > 0 && (
              <div className="space-y-2">
                <div className="flex justify-between items-center text-xs">
                  <div className="flex items-center gap-1.5 font-bold text-slate-700 dark:text-slate-200">
                    <Package className="w-4 h-4 text-slate-400" />
                    <span>حدد الكميات المطلوب إرجاعها:</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={r.setQtyAllMax}
                      className="text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 hover:underline"
                    >
                      إرجاع كامل الفاتورة
                    </button>
                    <span className="text-slate-300 dark:text-slate-600">|</span>
                    <button
                      type="button"
                      onClick={r.clearAllQty}
                      className="text-[11px] font-bold text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:underline"
                    >
                      تصفير الكميات
                    </button>
                  </div>
                </div>

                <div className="border border-slate-200 dark:border-slate-700 rounded-2xl overflow-hidden shadow-sm">
                  <div className="max-h-56 overflow-y-auto">
                    <table className="w-full text-xs text-right">
                      <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold sticky top-0 border-b border-slate-200 dark:border-slate-700">
                        <tr>
                          <th className="py-2.5 px-3">المنتج</th>
                          <th className="py-2.5 px-3 text-center">المباع</th>
                          <th className="py-2.5 px-3 text-center">المرجع سابقاً</th>
                          <th className="py-2.5 px-3 text-center">المتبقي</th>
                          <th className="py-2.5 px-3 text-center">سعر الوحدة</th>
                          <th className="py-2.5 px-3 text-center">كمية الإرجاع</th>
                          <th className="py-2.5 px-3 text-left">المبلغ المسترد</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {r.lines.map((l: ReturnLineDraft) => (
                          <tr
                            key={l.id}
                            className={`transition-colors ${
                              l.qtyToReturn > 0
                                ? 'bg-blue-50/40 dark:bg-blue-900/20'
                                : 'hover:bg-slate-50/60 dark:hover:bg-slate-800/40'
                            }`}
                          >
                            <td className="py-2.5 px-3 font-medium text-slate-800 dark:text-white">
                              {l.name}
                            </td>
                            <td className="py-2.5 px-3 text-center text-slate-600 font-mono">
                              {l.soldQty}
                            </td>
                            <td className="py-2.5 px-3 text-center text-orange-600 font-bold font-mono">
                              {l.returnedQty}
                            </td>
                            <td className="py-2.5 px-3 text-center text-blue-600 font-bold font-mono">
                              {l.remaining}
                            </td>
                            <td className="py-2.5 px-3 text-center text-slate-600 font-mono">
                              {formatDZD(l.price)}
                            </td>
                            <td className="py-2 px-3">
                              <div className="flex items-center justify-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => r.setQty(l.id, Math.max(0, l.qtyToReturn - 1))}
                                  disabled={l.qtyToReturn <= 0}
                                  className="w-6 h-6 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs disabled:opacity-40"
                                >
                                  -
                                </button>
                                <input
                                  type="number"
                                  min={0}
                                  max={l.remaining}
                                  value={l.qtyToReturn === 0 ? '' : l.qtyToReturn}
                                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                                    r.setQty(l.id, Number(e.target.value))
                                  }
                                  className="w-14 text-center py-1 text-xs border border-slate-300 dark:border-slate-600 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none bg-white dark:bg-slate-800 font-mono font-bold"
                                  placeholder="0"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    r.setQty(l.id, Math.min(l.remaining, l.qtyToReturn + 1))
                                  }
                                  disabled={l.qtyToReturn >= l.remaining}
                                  className="w-6 h-6 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs disabled:opacity-40"
                                >
                                  +
                                </button>
                                <button
                                  type="button"
                                  onClick={() => r.setQty(l.id, l.remaining)}
                                  disabled={l.remaining <= 0 || l.qtyToReturn === l.remaining}
                                  className="px-1.5 py-1 text-[10px] rounded-lg bg-blue-50 dark:bg-blue-900/40 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-blue-600 dark:text-blue-300 font-bold disabled:opacity-40 mr-1"
                                >
                                  الكل
                                </button>
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-left font-mono font-bold text-blue-700 dark:text-blue-400">
                              {formatDZD(l.qtyToReturn * l.price)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* أسباب وطرق الإرجاع */}
            {r.lines.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                {/* سبب الإرجاع */}
                <div className="bg-slate-50 dark:bg-slate-800/60 p-3 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-2">
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                    سبب الإرجاع:
                  </span>
                  <select
                    value={r.reason}
                    onChange={e => r.setReason(e.target.value as ReturnReason)}
                    className="w-full py-2 px-3 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-bold text-slate-800 dark:text-slate-200 outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    {(Object.keys(RETURN_REASONS) as ReturnReason[]).map(key => (
                      <option key={key} value={key}>
                        {RETURN_REASONS[key]}
                      </option>
                    ))}
                  </select>
                  {r.reason === 'other' && (
                    <input
                      type="text"
                      value={r.customReason}
                      onChange={e => r.setCustomReason(e.target.value)}
                      placeholder="أدخل تفاصيل سبب الإرجاع..."
                      className="w-full py-1.5 px-3 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  )}
                </div>

                {/* طريقة الاسترداد المالي */}
                <div className="bg-slate-50 dark:bg-slate-800/60 p-3 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-2">
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                    طريقة الاسترداد المالي:
                  </span>
                  {r.isCreditSale ? (
                    <div className="p-2.5 bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-700 rounded-xl flex items-center gap-2 text-xs text-amber-800 dark:text-amber-200 font-bold">
                      <AlertCircle className="w-4 h-4 shrink-0 text-amber-600" />
                      <span>الزبون لديه مديونية، سيتم خصم المبلغ المرجع تلقائياً من حسابه</span>
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-3 pt-1">
                      <label className="flex items-center gap-1.5 cursor-pointer text-xs font-bold text-slate-700 dark:text-slate-300">
                        <input
                          type="radio"
                          name="refundMethod"
                          checked={r.refundMethod === 'cash'}
                          onChange={() => r.setRefundMethod('cash')}
                          className="w-4 h-4 text-blue-600"
                        />
                        <span>استرداد نقدي من الصندوق (Cash)</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer text-xs font-bold text-slate-700 dark:text-slate-300">
                        <input
                          type="radio"
                          name="refundMethod"
                          checked={r.refundMethod === 'bank'}
                          onChange={() => r.setRefundMethod('bank')}
                          className="w-4 h-4 text-indigo-600"
                        />
                        <span>بطاقة / بنك (Bank)</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer text-xs font-bold text-slate-700 dark:text-slate-300">
                        <input
                          type="radio"
                          name="refundMethod"
                          checked={r.refundMethod === 'credit'}
                          onChange={() => r.setRefundMethod('credit')}
                          className="w-4 h-4 text-amber-600"
                        />
                        <span>إضافة لرصيد الزبون (Credit)</span>
                      </label>
                    </div>
                  )}
                </div>

                {/* مصير البضاعة المرتجعة (إعادة للمخزون vs إتلاف) */}
                <div className="bg-slate-50 dark:bg-slate-800/60 p-3 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-2 sm:col-span-2">
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                    حالة ومصير البضاعة المرتجعة:
                  </span>
                  <div className="flex flex-wrap gap-3">
                    <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30 px-3 py-1.5 rounded-xl border border-emerald-200 dark:border-emerald-800">
                      <input
                        type="radio"
                        name="restockDisposition"
                        data-testid="disposition-restock"
                        checked={r.restockDisposition === 'restock'}
                        onChange={() => r.setRestockDisposition('restock')}
                        className="w-4 h-4 text-emerald-600"
                      />
                      <span>سليمة — إعادة لرفوف البيع (Restock)</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-rose-700 dark:text-rose-300 bg-rose-50/70 dark:bg-rose-950/30 px-3 py-1.5 rounded-xl border border-rose-200 dark:border-rose-800">
                      <input
                        type="radio"
                        name="restockDisposition"
                        data-testid="disposition-damaged"
                        checked={r.restockDisposition === 'damaged'}
                        onChange={() => r.setRestockDisposition('damaged')}
                        className="w-4 h-4 text-rose-600"
                      />
                      <span>تالفة / منتهية الصلاحية — إتلاف بدون إعادة للمخزون (Scrap)</span>
                    </label>
                  </div>
                </div>

                {/* رمز المشرف السري (PIN) عند التنفيذ من حساب الكاشير */}
                {r.requiresSupervisorPin && (
                  <div className="bg-amber-50/80 dark:bg-amber-950/30 p-3 rounded-2xl border border-amber-200 dark:border-amber-800 space-y-1.5 sm:col-span-2">
                    <label
                      htmlFor="formal-return-supervisor-pin"
                      className="text-xs font-black text-amber-900 dark:text-amber-200 flex items-center gap-1.5"
                    >
                      <ShieldAlert className="w-4 h-4 text-amber-600" />
                      <span>رمز المشرف السري (PIN) مطلوب لاعتماد المرتجع أو الإلغاء:</span>
                    </label>
                    <input
                      id="formal-return-supervisor-pin"
                      data-testid="formal-return-supervisor-pin"
                      type="password"
                      inputMode="numeric"
                      value={r.supervisorPin}
                      onChange={e => r.setSupervisorPin(e.target.value)}
                      placeholder="أدخل رمز PIN للمدير أو المشرف..."
                      className="w-full sm:max-w-xs py-2 px-3 text-xs rounded-xl border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 font-mono font-bold outline-none focus:ring-2 focus:ring-amber-500"
                    />
                  </div>
                )}
              </div>
            )}

            {/* شريط الإجمالي والتنفيذ السفلي */}
            {r.lines.length > 0 && (
              <div className="bg-blue-50/80 dark:bg-blue-900/30 p-3.5 rounded-2xl border border-blue-200 dark:border-blue-800 flex flex-col sm:flex-row items-center justify-between gap-3">
                <div className="flex items-center gap-6">
                  <div>
                    <span className="text-[10px] text-blue-800 dark:text-blue-300 font-bold block">
                      إجمالي القطع المحددة:
                    </span>
                    <span className="text-base font-black text-blue-900 dark:text-white font-mono">
                      {r.totalReturnQty} قطعة
                    </span>
                  </div>
                  <div className="h-8 w-px bg-blue-200 dark:bg-blue-700" />
                  <div>
                    <span className="text-[10px] text-blue-800 dark:text-blue-300 font-bold block">
                      المبلغ المالي المسترد:
                    </span>
                    <span className="text-lg font-black text-blue-700 dark:text-blue-300 font-mono">
                      {formatDZD(r.totalRefundAmount)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 w-full sm:w-auto flex-wrap">
                  <button
                    type="button"
                    onClick={onClose}
                    className="flex-1 sm:flex-none px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    إلغاء
                  </button>
                  {onStartExchange && r.saleSummary && (
                    <button
                      type="button"
                      data-testid="start-pos-exchange-btn"
                      disabled={r.totalReturnQty <= 0 || Boolean(r.saleSummary.isExpired)}
                      onClick={() => {
                        const selected = r.lines
                          .filter(l => l.qtyToReturn > 0)
                          .map(l => ({
                            productId: l.id,
                            name: l.name,
                            returnQty: l.qtyToReturn,
                            unitPrice: l.price,
                          }));
                        if (selected.length === 0 || !r.saleSummary) return;
                        onStartExchange({
                          originalDocId: r.saleSummary.id,
                          customerId: r.saleSummary.customerId ?? null,
                          items: selected,
                        });
                        r.reset();
                      }}
                      className="flex-1 sm:flex-none px-4 py-2.5 bg-cyan-600 hover:bg-cyan-700 text-white text-xs font-black rounded-xl disabled:opacity-50 transition-colors flex items-center justify-center gap-1.5 shadow-sm"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                      <span>استبدال في نقطة البيع</span>
                    </button>
                  )}
                  {r.saleSummary && !r.saleSummary.hasPriorReturns && !r.saleSummary.isExpired && (
                    <button
                      type="button"
                      data-testid="formal-void-invoice-btn"
                      disabled={r.isVoiding || (r.requiresSupervisorPin && !r.supervisorPin.trim())}
                      onClick={async () => {
                        const confirmed = await notify.confirm(
                          `هل أنت متأكد من إلغاء الفاتورة ${r.saleSummary?.id} بالكامل (Void) وعكس كامل المخزون والقيود؟`
                        );
                        if (!confirmed) return;
                        const ok = await r.voidSale();
                        if (ok) {
                          historyHook.refresh();
                        }
                      }}
                      className="flex-1 sm:flex-none px-4 py-2.5 bg-slate-800 hover:bg-slate-900 text-white text-xs font-black rounded-xl disabled:opacity-50 transition-colors flex items-center justify-center gap-1.5 shadow-sm"
                    >
                      <Ban className="w-3.5 h-3.5" />
                      <span>
                        {r.isVoiding ? 'جاري الإلغاء...' : 'إلغاء الفاتورة بالكامل (Void)'}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!r.canSubmit || r.status === 'submitting'}
                    onClick={r.submit}
                    className="flex-1 sm:flex-none px-6 py-2.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-black rounded-xl disabled:opacity-50 transition-colors flex items-center justify-center gap-2 shadow-sm"
                  >
                    {r.status === 'submitting' ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        <span>جاري الاعتماد...</span>
                      </>
                    ) : (
                      <>
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>تأكيد عملية الإرجاع</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
