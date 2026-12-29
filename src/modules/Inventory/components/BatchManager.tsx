import React, { useState, useMemo, useRef } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  AlertTriangle,
  Clock,
  ShieldCheck,
  Search,
  Download,
  X,
  ArrowLeftRight,
  Ban,
} from 'lucide-react';
import { useInventory } from '../hooks/useInventory';
import { useStore, type AppState } from '../../../store/useStore';
import { InventoryAPI, ProductsAPI } from '../../../api/client';
import { notify, notifyError } from '../../../shared/notify';
import { normalizeArabic } from '../../../shared/utils/normalizeArabic';
import { exportBatchesToCSV } from '../utils/exportProductsCsv';
import { resolveVirtualTableSlice } from '../../../shared/utils/virtualTableSlice';
import {
  buildStockTransferPayload,
  resolveBatchLocationLabel,
} from '../utils/warehouseTransferHelpers';
import { uuid } from '../../../lib/uuid';

type ExpirationBatch = ReturnType<typeof useInventory>['expirationBatches'][number] & {
  location?: 'shop' | 'warehouse' | string;
};

export function BatchManager() {
  const { expirationBatches } = useInventory();
  const upsertProduct = useStore((state: AppState) => state.upsertProduct);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'expired' | 'critical' | 'safe'>('all');
  const [locationFilter, setLocationFilter] = useState<'all' | 'shop' | 'warehouse'>('all');
  const [busyBatchKey, setBusyBatchKey] = useState<string | null>(null);

  const expired = expirationBatches.filter((b: ExpirationBatch) => b.status === 'expired');
  const critical = expirationBatches.filter((b: ExpirationBatch) => b.status === 'critical');
  const safe = expirationBatches.filter(
    (b: ExpirationBatch) => b.status === 'warning' || b.status === 'safe'
  );

  // Pre-index normalized search string per batch
  const indexedBatches = useMemo(() => {
    return expirationBatches.map((b: ExpirationBatch) => ({
      batch: b,
      searchIndex: `${normalizeArabic(b.productName)} ${normalizeArabic(b.batchNo)} ${normalizeArabic(b.category || '')}`,
    }));
  }, [expirationBatches]);

  const filteredBatches = useMemo(() => {
    const q = normalizeArabic(search);
    return indexedBatches
      .filter(({ batch: b, searchIndex }) => {
        if (statusFilter === 'expired' && b.status !== 'expired') return false;
        if (statusFilter === 'critical' && b.status !== 'critical') return false;
        if (statusFilter === 'safe' && b.status !== 'warning' && b.status !== 'safe') return false;
        const loc = resolveBatchLocationLabel(b.location);
        if (locationFilter !== 'all' && loc !== locationFilter) return false;
        if (!q) return true;
        return searchIndex.includes(q);
      })
      .map(({ batch }) => batch);
  }, [indexedBatches, search, statusFilter, locationFilter]);

  const handleQuickTransfer = async (b: ExpirationBatch) => {
    const fromLoc = resolveBatchLocationLabel(b.location);
    const toLocLabel = fromLoc === 'warehouse' ? 'المحل' : 'المستودع';
    const qty = Number(b.qty) || 0;
    if (qty <= 0) return;
    const key = `trf-${b.productId}-${b.batchNo}-${fromLoc}`;
    setBusyBatchKey(key);
    try {
      const payload = buildStockTransferPayload({
        productId: b.productId,
        fromLocation: fromLoc,
        quantity: qty,
        batchNumber: b.batchNo,
        reason: `نقل دفعة إلى ${toLocLabel}`,
        idempotencyKey: `BATCH-TRF-${b.productId}-${b.batchNo}-${uuid()}`,
      });
      const res = (await InventoryAPI.packUnpack(payload)) as { product?: unknown };
      if (res && res.product && typeof upsertProduct === 'function') {
        await upsertProduct(res.product as never);
      }
      notify.success(`تم نقل الدفعة ${b.batchNo} إلى ${toLocLabel} بنجاح`);
    } catch (err) {
      const apiErr = err as { status?: number; payload?: { code?: string } | null } | null;
      if (apiErr?.status === 409 && apiErr?.payload?.code === 'EXPIRED_BATCH_TRANSFER_BLOCKED') {
        const confirmed = await notify.confirm(
          `تنبيه: الدفعة ${b.batchNo} منتهية الصلاحية (${b.expiryDate}). هل تريد تأكيد نقلها إلى ${toLocLabel} على مسؤوليتك؟`
        );
        if (confirmed) {
          try {
            const forcedPayload = {
              ...buildStockTransferPayload({
                productId: b.productId,
                fromLocation: fromLoc,
                quantity: qty,
                batchNumber: b.batchNo,
                reason: `نقل دفعة منتهية إلى ${toLocLabel}`,
                idempotencyKey: `BATCH-TRF-EXP-${b.productId}-${b.batchNo}-${uuid()}`,
              }),
              allowExpired: true,
            };
            const forcedRes = (await InventoryAPI.packUnpack(forcedPayload)) as {
              product?: unknown;
            };
            if (forcedRes && forcedRes.product && typeof upsertProduct === 'function') {
              await upsertProduct(forcedRes.product as never);
            }
            notify.success(`تم نقل الدفعة ${b.batchNo} إلى ${toLocLabel} بنجاح`);
          } catch (forcedErr) {
            notifyError(forcedErr, 'تعذر نقل الدفعة');
          }
        }
        return;
      }
      notifyError(err, 'تعذر نقل الدفعة');
    } finally {
      setBusyBatchKey(null);
    }
  };

  const handleWriteOffDamaged = async (b: ExpirationBatch) => {
    const loc = resolveBatchLocationLabel(b.location);
    const confirmed = await notify.confirm(
      `هل تريد شطب الدفعة ${b.batchNo} (${b.productName}) كتالف من ${loc === 'warehouse' ? 'المستودع' : 'المحل'}؟ سيتم قيد فارق المخزون محاسبياً.`
    );
    if (!confirmed) return;
    const key = `wo-${b.productId}-${b.batchNo}-${loc}`;
    setBusyBatchKey(key);
    try {
      const res = await ProductsAPI.deleteBatch(b.productId, b.batchNo, loc);
      if (res?.product && typeof upsertProduct === 'function') {
        await upsertProduct(res.product);
      }
      notify.success(`تم شطب الدفعة ${b.batchNo} كتالفة وتسجيل الفارق المحاسبي`);
    } catch (err) {
      notifyError(err, 'تعذر شطب الدفعة');
    } finally {
      setBusyBatchKey(null);
    }
  };

  const batchScrollRef = useRef<HTMLDivElement>(null);
  // eslint-disable-next-line react-hooks/incompatible-library
  const batchVirtualizer = useVirtualizer({
    count: filteredBatches.length,
    getScrollElement: () => batchScrollRef.current,
    estimateSize: () => 56,
    overscan: 8,
  });
  const virtualBatches = batchVirtualizer.getVirtualItems();
  const {
    indices: renderedBatchIndices,
    paddingTop: batchPaddingTop,
    paddingBottom: batchPaddingBottom,
  } = resolveVirtualTableSlice(
    filteredBatches.length,
    virtualBatches,
    batchVirtualizer.getTotalSize(),
    56
  );

  return (
    <div className="space-y-6">
      {/* Summary KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div
          onClick={() => setStatusFilter(statusFilter === 'expired' ? 'all' : 'expired')}
          className={`bg-rose-50 dark:bg-rose-950/20 border p-6 rounded-2xl flex items-center gap-4 cursor-pointer hover:shadow-md transition-all active:scale-[0.98] select-none ${
            statusFilter === 'expired'
              ? 'border-rose-500 ring-2 ring-rose-500/20 shadow-sm'
              : 'border-rose-100 dark:border-rose-900/40 hover:border-rose-300 dark:hover:border-rose-700'
          }`}
          title="تصفية وعرض الدفعات منتهية الصلاحية"
        >
          <div className="w-12 h-12 bg-rose-500 rounded-xl flex items-center justify-center text-white shadow-sm shrink-0">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm font-medium text-rose-600 dark:text-rose-400 mb-1">
              منتهية الصلاحية
            </p>
            <p className="text-2xl font-bold text-rose-700 dark:text-rose-300">
              {expired.length} دفعة
            </p>
          </div>
        </div>

        <div
          onClick={() => setStatusFilter(statusFilter === 'critical' ? 'all' : 'critical')}
          className={`bg-amber-50 dark:bg-amber-950/20 border p-6 rounded-2xl flex items-center gap-4 cursor-pointer hover:shadow-md transition-all active:scale-[0.98] select-none ${
            statusFilter === 'critical'
              ? 'border-amber-500 ring-2 ring-amber-500/20 shadow-sm'
              : 'border-amber-100 dark:border-amber-900/40 hover:border-amber-300 dark:hover:border-amber-700'
          }`}
          title="تصفية وعرض الدفعات قريبة الانتهاء"
        >
          <div className="w-12 h-12 bg-amber-500 rounded-xl flex items-center justify-center text-white shadow-sm shrink-0">
            <Clock className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm font-medium text-amber-600 dark:text-amber-400 mb-1">
              قريبة الانتهاء (30 يوماً)
            </p>
            <p className="text-2xl font-bold text-amber-700 dark:text-amber-300">
              {critical.length} دفعة
            </p>
          </div>
        </div>

        <div
          onClick={() => setStatusFilter(statusFilter === 'safe' ? 'all' : 'safe')}
          className={`bg-emerald-50 dark:bg-emerald-950/20 border p-6 rounded-2xl flex items-center gap-4 cursor-pointer hover:shadow-md transition-all active:scale-[0.98] select-none ${
            statusFilter === 'safe'
              ? 'border-emerald-500 ring-2 ring-emerald-500/20 shadow-sm'
              : 'border-emerald-100 dark:border-emerald-900/40 hover:border-emerald-300 dark:hover:border-emerald-700'
          }`}
          title="تصفية وعرض الدفعات السليمة"
        >
          <div className="w-12 h-12 bg-emerald-500 rounded-xl flex items-center justify-center text-white shadow-sm shrink-0">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm font-medium text-emerald-600 dark:text-emerald-400 mb-1">
              سليمة وآمنة
            </p>
            <p className="text-2xl font-bold text-emerald-700 dark:text-emerald-300">
              {safe.length} دفعة
            </p>
          </div>
        </div>
      </div>

      {/* Control bar & Table */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
        <div className="p-4 sm:p-6 border-b border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/50 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <h3 className="text-lg font-bold text-slate-800 dark:text-slate-100">
              سجل الصلاحية ونظام دفعات (FEFO)
            </h3>
            <span className="hidden sm:inline-block px-3 py-1 bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-bold rounded-lg text-xs">
              البيع من الأقدم أولاً
            </span>
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            {/* Location Filter */}
            <div className="flex items-center bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-0.5 text-xs font-bold">
              {(['all', 'shop', 'warehouse'] as const).map(locOpt => (
                <button
                  key={locOpt}
                  type="button"
                  onClick={() => setLocationFilter(locOpt)}
                  className={`px-2.5 py-1.5 rounded-lg transition-colors ${
                    locationFilter === locOpt
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                >
                  {locOpt === 'all' ? 'الكل' : locOpt === 'shop' ? 'المحل' : 'المستودع'}
                </button>
              ))}
            </div>

            {/* Quick Search */}
            <div className="relative flex-1 sm:w-64">
              <Search className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500 w-4 h-4" />
              <input
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="بحث باسم المنتج أو رقم الدفعة..."
                className="w-full pl-8 pr-9 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-medium focus:ring-2 focus:ring-indigo-500 outline-none text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
              />
              {search && (
                <button
                  onClick={() => setSearch('')}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300"
                  title="مسح البحث"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Export CSV Button */}
            <button
              onClick={() => exportBatchesToCSV(filteredBatches)}
              className="flex items-center gap-1.5 px-3 py-2 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/80 rounded-xl text-xs font-bold transition-colors shadow-xs shrink-0"
              title="تصدير سجل الصلاحية إلى Excel / CSV"
            >
              <Download className="w-4 h-4" />
              <span>تصدير Excel</span>
            </button>
          </div>
        </div>

        {/* Active Filter Notification */}
        {statusFilter !== 'all' && (
          <div className="px-6 py-2.5 bg-indigo-50/60 dark:bg-indigo-950/40 border-b border-indigo-100 dark:border-indigo-900/50 flex items-center justify-between text-xs">
            <span className="text-indigo-800 dark:text-indigo-300 font-semibold">
              تصفية نشطة:{' '}
              {statusFilter === 'expired'
                ? 'الدفعات منتهية الصلاحية'
                : statusFilter === 'critical'
                  ? 'الدفعات قريبة الانتهاء (30 يوماً)'
                  : 'الدفعات السليمة والآمنة'}{' '}
              ({filteredBatches.length} دفعة)
            </span>
            <button
              onClick={() => setStatusFilter('all')}
              className="text-indigo-600 dark:text-indigo-400 hover:text-indigo-800 dark:hover:text-indigo-200 font-bold underline"
            >
              عرض كافة الدفعات
            </button>
          </div>
        )}

        <div ref={batchScrollRef} className="overflow-auto max-h-[65vh]">
          <table className="w-full text-right">
            <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700">
              <tr>
                <th className="p-4 text-sm font-semibold text-slate-500 dark:text-slate-400">
                  المنتج
                </th>
                <th className="p-4 text-sm font-semibold text-slate-500 dark:text-slate-400">
                  رقم الدفعة
                </th>
                <th className="p-4 text-sm font-semibold text-slate-500 dark:text-slate-400 text-center">
                  الموقع
                </th>
                <th className="p-4 text-sm font-semibold text-slate-500 dark:text-slate-400 text-center">
                  الكمية
                </th>
                <th className="p-4 text-sm font-semibold text-slate-500 dark:text-slate-400 text-center">
                  تاريخ الانتهاء
                </th>
                <th className="p-4 text-sm font-semibold text-slate-500 dark:text-slate-400 text-center">
                  الأيام المتبقية
                </th>
                <th className="p-4 text-sm font-semibold text-slate-500 dark:text-slate-400 text-center">
                  الحالة
                </th>
                <th className="p-4 text-sm font-semibold text-slate-500 dark:text-slate-400 text-center">
                  نقل / إتلاف
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredBatches.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-slate-400 dark:text-slate-500">
                    {search || statusFilter !== 'all' || locationFilter !== 'all'
                      ? 'لا توجد دفعات مطابقة لخيارات التصفية والبحث'
                      : 'لا توجد بيانات للصلاحية حالياً'}
                  </td>
                </tr>
              ) : (
                <>
                  {batchPaddingTop > 0 && (
                    <tr aria-hidden="true">
                      <td
                        colSpan={8}
                        style={{ height: `${batchPaddingTop}px`, padding: 0, border: 0 }}
                      />
                    </tr>
                  )}
                  {renderedBatchIndices.map(batchIdx => {
                    const b = filteredBatches[batchIdx];
                    if (!b) return null;
                    const loc = resolveBatchLocationLabel(b.location);
                    const trfBusy = busyBatchKey === `trf-${b.productId}-${b.batchNo}-${loc}`;
                    const woBusy = busyBatchKey === `wo-${b.productId}-${b.batchNo}-${loc}`;
                    return (
                      <tr
                        key={`${b.productId}-${b.batchNo}-${loc}-${batchIdx}`}
                        data-index={batchIdx}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                      >
                        <td className="p-4 font-bold text-slate-800 dark:text-slate-100">
                          {b.productName}
                        </td>
                        <td className="p-4 font-mono text-sm text-slate-600 dark:text-slate-400">
                          {b.batchNo}
                        </td>
                        <td className="p-4 text-center">
                          <span
                            className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                              loc === 'warehouse'
                                ? 'bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {loc === 'warehouse' ? 'المستودع' : 'المتجر'}
                          </span>
                        </td>
                        <td className="p-4 text-center font-bold text-slate-800 dark:text-slate-100">
                          {b.qty}
                        </td>
                        <td className="p-4 text-center text-slate-700 dark:text-slate-300">
                          {b.expiryDate}
                        </td>
                        <td className="p-4 text-center font-bold text-slate-800 dark:text-slate-100">
                          {b.daysLeft < 0 ? 'منتهية' : `${b.daysLeft} يوم`}
                        </td>
                        <td className="p-4 text-center">
                          <span
                            className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                              b.status === 'expired'
                                ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                                : b.status === 'critical'
                                  ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                                  : b.status === 'warning'
                                    ? 'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                                    : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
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
                          <div className="inline-flex items-center gap-1.5">
                            {b.qty > 0 && (
                              <button
                                type="button"
                                disabled={trfBusy || woBusy}
                                onClick={() => void handleQuickTransfer(b)}
                                title="تحويل الدفعة بين المحل والمستودع"
                                className="inline-flex items-center gap-1 px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 rounded-lg text-xs font-bold disabled:opacity-50"
                              >
                                <ArrowLeftRight className="w-3.5 h-3.5" />
                                {loc === 'warehouse' ? 'تحويل للمحل' : 'تحويل للمستودع'}
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={trfBusy || woBusy}
                              onClick={() => void handleWriteOffDamaged(b)}
                              title="شطب الدفعة كتالفة"
                              className="inline-flex items-center gap-1 px-2.5 py-1 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 rounded-lg text-xs font-bold disabled:opacity-50"
                            >
                              <Ban className="w-3.5 h-3.5" />
                              شطب تالف
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {batchPaddingBottom > 0 && (
                    <tr aria-hidden="true">
                      <td
                        colSpan={8}
                        style={{ height: `${batchPaddingBottom}px`, padding: 0, border: 0 }}
                      />
                    </tr>
                  )}
                </>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
