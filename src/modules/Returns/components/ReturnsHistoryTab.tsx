import React, { useState } from 'react';
import {
  Search,
  RotateCcw,
  Calendar,
  DollarSign,
  Package,
  Layers,
  Printer,
  FileText,
  UserCheck,
  Wallet,
  RefreshCw,
  Download,
  CreditCard,
} from 'lucide-react';
import { useReturnsHistory } from '../hooks/useReturnsHistory';
import { formatDZD } from '../../../shared/utils/format';
import { ReturnReceiptModal, type ReturnReceiptData } from './ReturnReceiptModal';
import type { ReturnHistoryItem } from '../types';
import { exportReturnsListToCsv } from '../../Reports/utils/exportInvoicesCsv';

interface ReturnsHistoryTabProps {
  hook?: ReturnType<typeof useReturnsHistory>;
}

export const ReturnsHistoryTab: React.FC<ReturnsHistoryTabProps> = ({ hook }) => {
  const localHook = useReturnsHistory();
  const { filteredHistory, loading, error, filter, setFilter, summaryStats, refresh } =
    hook || localHook;

  const [selectedReceipt, setSelectedReceipt] = useState<ReturnReceiptData | null>(null);

  const handleOpenReceipt = (item: ReturnHistoryItem) => {
    setSelectedReceipt({
      id: item.id,
      originalDocId: item.originalDocId,
      date: item.date,
      amount: item.amount,
      customerName: item.customerName,
      refundMethod: item.refundMethod,
      restockDisposition: item.restockDisposition,
      reason: item.reason,
      items: item.items.map(it => ({
        name: it.name,
        returnQty: it.returnQty,
        refundPrice: it.refundPrice,
        lineRefund: it.lineRefund,
      })),
    });
  };

  return (
    <div className="space-y-4">
      {/* البطاقات الإحصائية السريعة */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="bg-slate-50 dark:bg-slate-800/60 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700/80 flex items-center justify-between">
          <div>
            <span className="text-[11px] font-bold text-slate-500 block mb-0.5">مرتجعات اليوم</span>
            <span className="text-base font-black text-rose-600 font-mono">
              {formatDZD(summaryStats.todayAmount)}
            </span>
            <span className="text-[10px] text-slate-400 block mt-0.5">
              {summaryStats.todayCount} عملية اليوم
            </span>
          </div>
          <div className="p-2.5 rounded-xl bg-rose-100 text-rose-600 shrink-0">
            <DollarSign className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-slate-50 dark:bg-slate-800/60 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700/80 flex items-center justify-between">
          <div>
            <span className="text-[11px] font-bold text-slate-500 block mb-0.5">
              إجمالي المرتجعات
            </span>
            <span className="text-base font-black text-blue-600 font-mono">
              {formatDZD(summaryStats.totalAmount)}
            </span>
            <span className="text-[10px] text-slate-400 block mt-0.5">
              {summaryStats.totalCount} عملية إجمالاً
            </span>
          </div>
          <div className="p-2.5 rounded-xl bg-blue-100 text-blue-600 shrink-0">
            <RotateCcw className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-slate-50 dark:bg-slate-800/60 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700/80 flex items-center justify-between">
          <div>
            <span className="text-[11px] font-bold text-slate-500 block mb-0.5">
              إجمالي القطع المستردة
            </span>
            <span className="text-base font-black text-amber-600 font-mono">
              {summaryStats.totalItemsCount} قطعة
            </span>
            <span className="text-[10px] text-slate-400 block mt-0.5">تمت إعادتها للمخزون</span>
          </div>
          <div className="p-2.5 rounded-xl bg-amber-100 text-amber-600 shrink-0">
            <Package className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-slate-50 dark:bg-slate-800/60 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700/80 flex items-center justify-between">
          <div>
            <span className="text-[11px] font-bold text-slate-500 block mb-0.5">
              إجمالي العمليات
            </span>
            <span className="text-base font-black text-emerald-600 font-mono">
              {summaryStats.totalCount}
            </span>
            <span className="text-[10px] text-slate-400 block mt-0.5">مسجلة في القيود</span>
          </div>
          <div className="p-2.5 rounded-xl bg-emerald-100 text-emerald-600 shrink-0">
            <Layers className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* شريط البحث والفلترة */}
      <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center justify-between bg-slate-50/70 dark:bg-slate-800/40 p-2.5 rounded-2xl border border-slate-200 dark:border-slate-700">
        {/* أزرار الفلترة الزمنية */}
        <div className="flex items-center gap-1 bg-white dark:bg-slate-800 p-1 rounded-xl border border-slate-200 dark:border-slate-700">
          <Calendar className="w-3.5 h-3.5 text-slate-400 mr-1.5" />
          {(
            [
              { id: 'today', label: 'اليوم' },
              { id: 'week', label: 'آخر 7 أيام' },
              { id: 'month', label: 'الشهر الحالي' },
              { id: 'all', label: 'الكل' },
            ] as const
          ).map(tab => (
            <button
              key={tab.id}
              onClick={() => setFilter(f => ({ ...f, dateRange: tab.id }))}
              className={`px-2.5 py-1 text-xs font-bold rounded-lg transition-colors ${
                filter.dateRange === tab.id
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* حقل البحث وزر التحديث */}
        <div className="flex items-center gap-2 flex-1 sm:max-w-xs">
          <div className="relative flex-1">
            <input
              type="text"
              value={filter.search}
              onChange={e => setFilter(f => ({ ...f, search: e.target.value }))}
              placeholder="بحث برقم الإرجاع، الفاتورة، أو الزبون..."
              className="w-full pl-3 pr-8 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 focus:ring-2 focus:ring-blue-500 outline-none"
            />
            <Search className="absolute right-2.5 top-2 text-slate-400 w-3.5 h-3.5" />
          </div>
          <button
            onClick={() => exportReturnsListToCsv(filteredHistory, summaryStats)}
            disabled={loading || filteredHistory.length === 0}
            title="تصدير سجل المرتجعات إلى Excel / CSV"
            className="flex items-center gap-1 px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-colors shadow-sm disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden md:inline">تصدير CSV</span>
          </button>
          <button
            onClick={() => refresh()}
            title="تحديث البيانات"
            className="p-1.5 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 rounded-xl transition-colors"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* رسالة الخطأ إن وجدت */}
      {error && (
        <div className="p-3 bg-red-50 text-red-700 rounded-xl text-xs border border-red-200">
          {error}
        </div>
      )}

      {/* جدول السجل التاريخي */}
      <div className="border border-slate-200 dark:border-slate-700 rounded-2xl overflow-hidden bg-white dark:bg-slate-900 shadow-sm">
        <div className="max-h-[380px] overflow-y-auto">
          <table className="w-full text-xs text-right">
            <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold sticky top-0 border-b border-slate-200 dark:border-slate-700 z-10">
              <tr>
                <th className="py-2.5 px-3">رقم الإرجاع</th>
                <th className="py-2.5 px-3">الفاتورة الأصلية</th>
                <th className="py-2.5 px-3">التاريخ والوقت</th>
                <th className="py-2.5 px-3">الزبون</th>
                <th className="py-2.5 px-3 text-center">طريقة الرد</th>
                <th className="py-2.5 px-3">السبب</th>
                <th className="py-2.5 px-3 text-center">القطع</th>
                <th className="py-2.5 px-3 text-left">المبلغ</th>
                <th className="py-2.5 px-3 text-center">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-slate-400">
                    جاري تحميل سجل المرتجعات...
                  </td>
                </tr>
              ) : filteredHistory.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-slate-400">
                    <FileText className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                    لا توجد عمليات إرجاع مطابقة في هذه الفترة
                  </td>
                </tr>
              ) : (
                filteredHistory.map(item => (
                  <tr
                    key={item.id}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/50 transition-colors"
                  >
                    <td className="py-2.5 px-3 font-mono font-bold text-slate-900 dark:text-white">
                      {item.id}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-blue-600 dark:text-blue-400">
                      {item.originalDocId || '-'}
                    </td>
                    <td className="py-2.5 px-3 text-slate-500 font-mono" dir="ltr">
                      {item.date ? new Date(item.date).toLocaleString('ar-DZ') : '-'}
                    </td>
                    <td className="py-2.5 px-3 font-medium text-slate-800 dark:text-slate-200">
                      {item.customerName || 'زبون عام (كاش)'}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      {item.refundMethod === 'credit' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                          <UserCheck className="w-3 h-3" />
                          حساب الزبون
                        </span>
                      ) : item.refundMethod === 'bank' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-indigo-50 text-indigo-800 border border-indigo-200">
                          <CreditCard className="w-3 h-3" />
                          بطاقة/بنك
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                          <Wallet className="w-3 h-3" />
                          نقدي
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span>{item.reason || 'إرجاع مبيعات'}</span>
                        {item.restockDisposition === 'damaged' && (
                          <span className="px-1.5 py-0.2 rounded text-[9px] font-black bg-rose-100 text-rose-700 border border-rose-200">
                            تالف / إتلاف
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-center font-bold text-slate-700 dark:text-slate-300 font-mono">
                      {item.itemsCount}
                    </td>
                    <td className="py-2.5 px-3 text-left font-mono font-bold text-rose-600">
                      {formatDZD(item.amount)}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <button
                        type="button"
                        onClick={() => handleOpenReceipt(item)}
                        title="معاينة وإعادة طباعة الوصل"
                        className="p-1.5 text-slate-600 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-900/40 rounded-lg transition-colors"
                      >
                        <Printer className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* نافذة طباعة الوصل المحددة من السجل */}
      <ReturnReceiptModal
        isOpen={Boolean(selectedReceipt)}
        onClose={() => setSelectedReceipt(null)}
        receiptData={selectedReceipt}
      />
    </div>
  );
};
