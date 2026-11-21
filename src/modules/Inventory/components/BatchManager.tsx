import React, { useState, useMemo } from 'react';
import { AlertTriangle, Clock, ShieldCheck, Search, Download, X } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useInventory } from '../hooks/useInventory';
import { normalizeArabic } from '../../../shared/utils/normalizeArabic';
import { exportBatchesToCSV } from '../utils/exportProductsCsv';

type ExpirationBatch = ReturnType<typeof useInventory>['expirationBatches'][number];

export function BatchManager() {
  const { expirationBatches } = useInventory();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'expired' | 'critical' | 'safe'>('all');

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
        if (!q) return true;
        return searchIndex.includes(q);
      })
      .map(({ batch }) => batch);
  }, [indexedBatches, search, statusFilter]);

  return (
    <div className="space-y-6">
      {/* Summary KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div
          onClick={() => setStatusFilter(statusFilter === 'expired' ? 'all' : 'expired')}
          className={`bg-rose-50 border p-6 rounded-2xl flex items-center gap-4 cursor-pointer hover:shadow-md transition-all active:scale-[0.98] select-none ${
            statusFilter === 'expired'
              ? 'border-rose-500 ring-2 ring-rose-500/20 shadow-sm'
              : 'border-rose-100 hover:border-rose-300'
          }`}
          title="تصفية وعرض الدفعات منتهية الصلاحية"
        >
          <div className="w-12 h-12 bg-rose-500 rounded-xl flex items-center justify-center text-white shadow-sm shrink-0">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm font-medium text-rose-600 mb-1">منتهية الصلاحية</p>
            <p className="text-2xl font-bold text-rose-700">{expired.length} دفعة</p>
          </div>
        </div>

        <div
          onClick={() => setStatusFilter(statusFilter === 'critical' ? 'all' : 'critical')}
          className={`bg-amber-50 border p-6 rounded-2xl flex items-center gap-4 cursor-pointer hover:shadow-md transition-all active:scale-[0.98] select-none ${
            statusFilter === 'critical'
              ? 'border-amber-500 ring-2 ring-amber-500/20 shadow-sm'
              : 'border-amber-100 hover:border-amber-300'
          }`}
          title="تصفية وعرض الدفعات قريبة الانتهاء"
        >
          <div className="w-12 h-12 bg-amber-500 rounded-xl flex items-center justify-center text-white shadow-sm shrink-0">
            <Clock className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm font-medium text-amber-600 mb-1">قريبة الانتهاء (30 يوم)</p>
            <p className="text-2xl font-bold text-amber-700">{critical.length} دفعة</p>
          </div>
        </div>

        <div
          onClick={() => setStatusFilter(statusFilter === 'safe' ? 'all' : 'safe')}
          className={`bg-emerald-50 border p-6 rounded-2xl flex items-center gap-4 cursor-pointer hover:shadow-md transition-all active:scale-[0.98] select-none ${
            statusFilter === 'safe'
              ? 'border-emerald-500 ring-2 ring-emerald-500/20 shadow-sm'
              : 'border-emerald-100 hover:border-emerald-300'
          }`}
          title="تصفية وعرض الدفعات السليمة"
        >
          <div className="w-12 h-12 bg-emerald-500 rounded-xl flex items-center justify-center text-white shadow-sm shrink-0">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm font-medium text-emerald-600 mb-1">سليمة وآمنة</p>
            <p className="text-2xl font-bold text-emerald-700">{safe.length} دفعة</p>
          </div>
        </div>
      </div>

      {/* Control bar & Table */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
        <div className="p-4 sm:p-6 border-b border-slate-100 bg-slate-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <h3 className="text-lg font-bold text-slate-800">سجل الصلاحية ونظام دفعات (FEFO)</h3>
            <span className="hidden sm:inline-block px-3 py-1 bg-indigo-100 text-indigo-700 font-bold rounded-lg text-xs">
              البيع من الأقدم أولاً
            </span>
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            {/* Quick Search */}
            <div className="relative flex-1 sm:w-64">
              <Search className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
              <input
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="بحث باسم المنتج أو رقم الدفعة..."
                className="w-full pl-8 pr-9 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium focus:ring-2 focus:ring-indigo-500 outline-none"
              />
              {search && (
                <button
                  onClick={() => setSearch('')}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  title="مسح البحث"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Export CSV Button */}
            <button
              onClick={() => exportBatchesToCSV(filteredBatches)}
              className="flex items-center gap-1.5 px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200/80 rounded-xl text-xs font-bold transition-colors shadow-xs shrink-0"
              title="تصدير سجل الصلاحية إلى Excel / CSV"
            >
              <Download className="w-4 h-4" />
              <span>تصدير Excel</span>
            </button>
          </div>
        </div>

        {/* Active Filter Notification */}
        {statusFilter !== 'all' && (
          <div className="px-6 py-2.5 bg-indigo-50/60 border-b border-indigo-100 flex items-center justify-between text-xs">
            <span className="text-indigo-800 font-semibold">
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
              className="text-indigo-600 hover:text-indigo-800 font-bold underline"
            >
              عرض كافة الدفعات
            </button>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-right">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="p-4 text-sm font-semibold text-slate-500">المنتج</th>
                <th className="p-4 text-sm font-semibold text-slate-500">رقم الدفعة</th>
                <th className="p-4 text-sm font-semibold text-slate-500 text-center">الكمية</th>
                <th className="p-4 text-sm font-semibold text-slate-500 text-center">
                  تاريخ الانتهاء
                </th>
                <th className="p-4 text-sm font-semibold text-slate-500 text-center">
                  الأيام المتبقية
                </th>
                <th className="p-4 text-sm font-semibold text-slate-500 text-center">الحالة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredBatches.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-8 text-center text-slate-400">
                    {search || statusFilter !== 'all'
                      ? 'لا توجد دفعات مطابقة لخيارات التصفية والبحث'
                      : 'لا توجد بيانات للصلاحية حالياً'}
                  </td>
                </tr>
              ) : (
                <AnimatePresence>
                  {filteredBatches.map((b: ExpirationBatch, i: number) => (
                    <motion.tr
                      key={`${b.productId}-${b.batchNo}-${i}`}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="hover:bg-slate-50 transition-colors"
                    >
                      <td className="p-4 font-bold text-slate-800">{b.productName}</td>
                      <td className="p-4 font-mono text-sm text-slate-600">{b.batchNo}</td>
                      <td className="p-4 text-center font-bold">{b.qty}</td>
                      <td className="p-4 text-center text-slate-700">{b.expiryDate}</td>
                      <td className="p-4 text-center font-bold">
                        {b.daysLeft <= 0 ? 'منتهية' : `${b.daysLeft} يوم`}
                      </td>
                      <td className="p-4 text-center">
                        <span
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                            b.status === 'expired'
                              ? 'bg-rose-100 text-rose-700'
                              : b.status === 'critical'
                                ? 'bg-amber-100 text-amber-700'
                                : b.status === 'warning'
                                  ? 'bg-blue-100 text-blue-700'
                                  : 'bg-emerald-100 text-emerald-700'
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
                    </motion.tr>
                  ))}
                </AnimatePresence>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
