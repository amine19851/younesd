import React from 'react';
import {
  RefreshCcw,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Search,
  ArrowUpRight,
  ArrowDownRight,
  Minus,
  AlertTriangle,
  Edit3,
} from 'lucide-react';
import type { PendingMobileCount } from '../../../../api/client';
import { notify } from '../../../../shared/notify';
import { openPurchaseInvoiceForNegativeStock } from '../../utils/negativeStockPurchaseDraft';
import { formatDzdFromCents } from './mobileAuditUtils';

export interface MobileAuditMetrics {
  total: number;
  shortage: number;
  surplus: number;
  matching: number;
  unmatched: number;
  shortageValueCents: number;
  surplusValueCents: number;
  conflicts: number;
}

export function MobileAuditMetricsCards({ metrics }: { metrics: MobileAuditMetrics }) {
  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
      <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm flex items-center gap-3">
        <div className="w-10 h-10 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold">
          {metrics.total}
        </div>
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
            إجمالي القراءات المعلقة
          </p>
          <p className="text-lg font-black text-slate-800 dark:text-slate-100">
            {metrics.total} صنف
          </p>
          {metrics.unmatched > 0 && (
            <p className="text-[11px] text-amber-600 font-bold">غير مسجل: {metrics.unmatched}</p>
          )}
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-rose-100 dark:border-rose-900/40 bg-rose-50/20 dark:bg-rose-950/20 shadow-sm flex items-center gap-3">
        <div className="w-10 h-10 rounded-lg bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center font-bold">
          {metrics.shortage}
        </div>
        <div>
          <p className="text-xs text-rose-700 dark:text-rose-400 font-medium">
            أصناف بها عجز (نقص)
          </p>
          <p className="text-lg font-black text-rose-700 dark:text-rose-400">
            {metrics.shortage} صنف
          </p>
          {metrics.shortageValueCents > 0 && (
            <p className="text-[11px] text-rose-600 font-bold" dir="ltr">
              -{formatDzdFromCents(metrics.shortageValueCents)}
            </p>
          )}
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-emerald-100 dark:border-emerald-900/40 bg-emerald-50/20 dark:bg-emerald-950/20 shadow-sm flex items-center gap-3">
        <div className="w-10 h-10 rounded-lg bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center font-bold">
          {metrics.surplus}
        </div>
        <div>
          <p className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">
            أصناف بها زيادة
          </p>
          <p className="text-lg font-black text-emerald-700 dark:text-emerald-400">
            {metrics.surplus} صنف
          </p>
          {metrics.surplusValueCents > 0 && (
            <p className="text-[11px] text-emerald-600 font-bold" dir="ltr">
              +{formatDzdFromCents(metrics.surplusValueCents)}
            </p>
          )}
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm flex items-center gap-3">
        <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 flex items-center justify-center font-bold">
          {metrics.matching}
        </div>
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
            أصناف مطابقة تماماً
          </p>
          <p className="text-lg font-black text-slate-800 dark:text-slate-100">
            {metrics.matching} صنف
          </p>
          {metrics.conflicts > 0 && (
            <p className="text-[11px] text-amber-600 font-bold">تباين مخزون: {metrics.conflicts}</p>
          )}
        </div>
      </div>
    </div>
  );
}

interface MobilePendingCountsTabProps {
  counts: PendingMobileCount[];
  filteredCounts: PendingMobileCount[];
  negativeBookCounts: PendingMobileCount[];
  loading: boolean;
  processingId: number | string | null;
  search: string;
  onSearchChange: (value: string) => void;
  locationFilter: 'all' | 'shop' | 'warehouse';
  onLocationFilterChange: (value: 'all' | 'shop' | 'warehouse') => void;
  sessionFilter: string;
  onSessionFilterChange: (value: string) => void;
  sessionOptions: Array<[string, string]>;
  conflictsOnly: boolean;
  onToggleConflictsOnly: () => void;
  conflictsCount: number;
  selectedIds: number[];
  allFilteredSelected: boolean;
  onToggleSelectAllFiltered: () => void;
  onToggleSelectRow: (id: number) => void;
  editingCountId: number | null;
  editingQtyInput: string;
  onStartEditingCount: (id: number, currentQty: number) => void;
  onChangeEditingQty: (value: string) => void;
  onApprove: (count: PendingMobileCount, overrideQty?: number) => void;
  onReject: (count: PendingMobileCount) => void;
}

export function MobilePendingCountsTab({
  counts,
  filteredCounts,
  negativeBookCounts,
  loading,
  processingId,
  search,
  onSearchChange,
  locationFilter,
  onLocationFilterChange,
  sessionFilter,
  onSessionFilterChange,
  sessionOptions,
  conflictsOnly,
  onToggleConflictsOnly,
  conflictsCount,
  selectedIds,
  allFilteredSelected,
  onToggleSelectAllFiltered,
  onToggleSelectRow,
  editingCountId,
  editingQtyInput,
  onStartEditingCount,
  onChangeEditingQty,
  onApprove,
  onReject,
}: MobilePendingCountsTabProps) {
  return (
    <>
      {/* Search & Multi-Faceted Filters */}
      {counts.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-5 h-5 absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
            <input
              type="text"
              value={search}
              onChange={e => onSearchChange(e.target.value)}
              placeholder="البحث باسم المنتج، الباركود، الجلسة، أو اسم الجهاز..."
              className="w-full pl-4 pr-12 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-sm font-medium focus:ring-2 focus:ring-indigo-500 outline-none shadow-sm text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
            />
          </div>

          <select
            value={locationFilter}
            onChange={e => onLocationFilterChange(e.target.value as 'all' | 'shop' | 'warehouse')}
            className="px-3 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-200"
          >
            <option value="all">كل المواقع (المحل + المستودع)</option>
            <option value="shop">المحل فقط</option>
            <option value="warehouse">المستودع فقط</option>
          </select>

          {sessionOptions.length > 0 && (
            <select
              value={sessionFilter}
              onChange={e => onSessionFilterChange(e.target.value)}
              className="px-3 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-200"
            >
              <option value="all">كل جلسات الجرد</option>
              {sessionOptions.map(([sId, sName]) => (
                <option key={sId} value={sId}>
                  {sName}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={onToggleConflictsOnly}
            className={`px-3 py-2.5 rounded-xl border text-xs font-bold transition-colors ${
              conflictsOnly
                ? 'bg-amber-100 border-amber-300 text-amber-800 dark:bg-amber-950/60 dark:border-amber-700 dark:text-amber-300'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            حالات التضارب فقط ({conflictsCount})
          </button>
        </div>
      )}

      {/* Main Table or Empty State */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
        {loading && counts.length === 0 ? (
          <div className="p-12 text-center text-slate-400 dark:text-slate-500">
            <RefreshCcw className="w-8 h-8 animate-spin mx-auto mb-3 text-indigo-500" />
            <p className="font-bold">جاري تحميل قراءات الجرد من الخادم...</p>
          </div>
        ) : filteredCounts.length === 0 ? (
          <div className="p-16 text-center">
            <div className="w-16 h-16 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto mb-4">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <h3 className="text-lg font-black text-slate-800 dark:text-slate-100 mb-1">
              لا توجد قراءات جرد معلقة بالانتظار
            </h3>
            <p className="text-slate-500 dark:text-slate-400 text-sm max-w-md mx-auto">
              جميع عمليات الجرد الممسوحة عبر تطبيق الهاتف الكفي تم اعتمادها بنجاح أو لم يتم إرسال أي
              مسح جديد بعد.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            {negativeBookCounts.length > 0 && (
              <div className="m-4 mb-2 p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200">
                <span className="font-bold">
                  تنبيه: توجد {negativeBookCounts.length} قراءات لأصناف رصيدها الدفتري سالب — اعتماد
                  الجرد قبل تسجيل فاتورة الشراء يسجل الفارق كربح مخزون (Inventory Gain).
                </span>
                <button
                  type="button"
                  onClick={() =>
                    openPurchaseInvoiceForNegativeStock(negativeBookCounts, 'mobile-audit')
                  }
                  className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-bold transition-colors whitespace-nowrap"
                >
                  تغطية الأصناف السالبة بفاتورة شراء
                </button>
              </div>
            )}
            <table className="w-full text-right text-sm">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/80 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700 text-xs font-black">
                  <th className="p-3 w-10 text-center">
                    <input
                      type="checkbox"
                      checked={allFilteredSelected}
                      onChange={onToggleSelectAllFiltered}
                      aria-label="تحديد جميع القراءات"
                    />
                  </th>
                  <th className="p-4">الجهاز / الجلسة</th>
                  <th className="p-4">الباركود</th>
                  <th className="p-4">اسم المنتج / الموقع</th>
                  <th className="p-4 text-center">الرصيد الدفتري</th>
                  <th className="p-4 text-center">جرد الهاتف</th>
                  <th className="p-4 text-center">الفارق</th>
                  <th className="p-4 text-center">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-medium">
                {filteredCounts.map(count => {
                  const current = count.current_stock ?? 0;
                  const diff = count.counted_quantity - current;
                  const isProcessing = processingId === count.id;
                  const isWarehouse = count.location === 'warehouse';
                  const isConflict = Boolean(
                    count.is_stale_hint ||
                    (count.baseline_stock != null &&
                      count.current_stock != null &&
                      Math.abs(Number(count.baseline_stock) - Number(count.current_stock)) > 1e-6)
                  );
                  const isEditingQty = editingCountId === count.id;
                  const dateStr = count.created_at
                    ? new Date(count.created_at * 1000).toLocaleString('ar-DZ', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })
                    : '-';

                  return (
                    <tr
                      key={count.id}
                      className="hover:bg-slate-50/60 dark:hover:bg-slate-800/50 transition-colors"
                    >
                      <td className="p-3 text-center">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(count.id)}
                          onChange={() => onToggleSelectRow(count.id)}
                          aria-label={`تحديد القراءة ${count.id}`}
                        />
                      </td>
                      <td className="p-4">
                        <div className="font-bold text-slate-800 dark:text-slate-100">
                          {count.device_name || count.device_id}
                        </div>
                        {count.session_name && (
                          <div className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400">
                            {count.session_name}
                          </div>
                        )}
                        <div
                          className="text-[11px] text-slate-400 dark:text-slate-500 font-mono mt-0.5"
                          dir="ltr"
                        >
                          {dateStr}
                        </div>
                      </td>
                      <td
                        className="p-4 font-mono font-bold text-slate-700 dark:text-slate-300 text-xs"
                        dir="ltr"
                      >
                        {count.barcode}
                      </td>
                      <td className="p-4">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {count.product_name ? (
                            <span className="font-bold text-slate-900 dark:text-slate-100">
                              {count.product_name}
                            </span>
                          ) : (
                            <span className="text-amber-600 dark:text-amber-400 font-bold flex items-center gap-1 text-xs">
                              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                              منتج غير مسجل بالنظام
                            </span>
                          )}
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                              isWarehouse
                                ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300'
                                : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            {isWarehouse ? 'المستودع' : 'المحل'}
                          </span>
                          {isConflict && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                              <AlertTriangle className="w-3 h-3" />
                              تعارض رصيد ({count.baseline_stock} ← {count.current_stock})
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="p-4 text-center font-bold text-slate-700 dark:text-slate-300">
                        {count.current_stock !== undefined ? (
                          <div className="inline-flex flex-col items-center gap-0.5">
                            <span
                              className={
                                count.current_stock < 0
                                  ? 'px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-black'
                                  : ''
                              }
                            >
                              {count.current_stock}
                            </span>
                            {count.current_stock < 0 && (
                              <span className="text-[10px] font-bold text-amber-700 dark:text-amber-400">
                                رصيد دفتري سالب
                              </span>
                            )}
                          </div>
                        ) : (
                          '-'
                        )}
                      </td>
                      <td className="p-4 text-center font-black text-indigo-700 dark:text-indigo-300 bg-indigo-50/40 dark:bg-indigo-950/40 rounded-lg">
                        {isEditingQty ? (
                          <div className="flex items-center justify-center gap-1">
                            <input
                              type="number"
                              step="0.001"
                              value={editingQtyInput}
                              onChange={e => onChangeEditingQty(e.target.value)}
                              className="w-20 px-2 py-1 border rounded text-center text-xs bg-white dark:bg-slate-800"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const parsed = Number(editingQtyInput);
                                if (!Number.isFinite(parsed) || parsed < 0) {
                                  notify.info('أدخل كمية صحيحة');
                                  return;
                                }
                                onApprove(count, parsed);
                              }}
                              className="px-2 py-1 bg-emerald-600 text-white rounded text-[11px] font-bold"
                            >
                              اعتماد
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <span>{count.counted_quantity}</span>
                            <button
                              type="button"
                              onClick={() => onStartEditingCount(count.id, count.counted_quantity)}
                              className="p-1 text-slate-400 hover:text-indigo-600"
                              title="تعديل الكمية قبل الاعتماد"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                      <td className="p-4 text-center">
                        {count.product_id == null ? (
                          <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                            غير مسجل
                          </span>
                        ) : diff < 0 ? (
                          <span className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-full text-xs font-bold bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-400">
                            <ArrowDownRight className="w-3.5 h-3.5" />
                            {diff} (عجز)
                          </span>
                        ) : diff > 0 ? (
                          <span
                            className={`inline-flex items-center gap-0.5 px-2.5 py-1 rounded-full text-xs font-bold ${
                              current < 0
                                ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                                : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400'
                            }`}
                            title={current < 0 ? 'اعتماد الزيادة يسجّل Inventory Gain' : undefined}
                          >
                            <ArrowUpRight className="w-3.5 h-3.5" />+{diff} (
                            {current < 0 ? 'تغطية جردية' : 'زيادة'})
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-full text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                            <Minus className="w-3.5 h-3.5" />
                            مطابق
                          </span>
                        )}
                      </td>
                      <td className="p-4 text-center">
                        <div className="flex items-center justify-center gap-2">
                          <button
                            onClick={() => onApprove(count)}
                            disabled={isProcessing || loading || !count.product_id}
                            title={
                              !count.product_id
                                ? 'الباركود غير مرتبط بصنف في النظام'
                                : 'اعتماد القراءة وتحديث المخزون'
                            }
                            className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold text-xs flex items-center gap-1 transition-colors active:scale-95 disabled:opacity-50 shadow-sm"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            اعتماد
                          </button>
                          <button
                            onClick={() => onReject(count)}
                            disabled={isProcessing || loading}
                            title="رفض القراءة"
                            className="px-2.5 py-1.5 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900/60 rounded-lg font-bold text-xs flex items-center gap-1 transition-colors active:scale-95 disabled:opacity-50"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            رفض
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
