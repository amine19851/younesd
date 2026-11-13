import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Smartphone,
  RefreshCcw,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Search,
  ArrowUpRight,
  ArrowDownRight,
  Minus,
  CheckCheck,
} from 'lucide-react';
import { MobileAPI, type PendingMobileCount } from '../../../api/client';
import { notify, notifyError } from '../../../shared/notify';
import { useStore } from '../../../store/useStore';
import { db } from '../../../db/database';

export function MobileAuditReview({ lang = 'ar' }: { lang?: 'ar' | 'fr' }) {
  const [counts, setCounts] = useState<PendingMobileCount[]>([]);
  const [loading, setLoading] = useState(true);
  const [processingId, setProcessingId] = useState<number | null>(null);
  const [search, setSearch] = useState('');

  const fetchPendingCounts = useCallback(async () => {
    try {
      const res = await MobileAPI.getPendingCounts();
      if (res && res.success) {
        setCounts(res.counts || []);
      }
    } catch (err) {
      notifyError(err, 'تعذر جلب قراءات جرد الهاتف المحمول');
    } finally {
      setLoading(false);
    }
  }, []);

  const handleRefresh = async () => {
    setLoading(true);
    await fetchPendingCounts();
  };

  useEffect(() => {
    let active = true;
    void MobileAPI.getPendingCounts()
      .then(res => {
        if (active && res && res.success) {
          setCounts(res.counts || []);
        }
      })
      .catch(err => {
        if (active) {
          notifyError(err, 'تعذر جلب قراءات جرد الهاتف المحمول');
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  const handleApprove = async (count: PendingMobileCount) => {
    setProcessingId(count.id);
    try {
      const res = await MobileAPI.approveCount(count.id);
      if (res && res.success) {
        notify.success(`تم اعتماد جرد المنتج (${count.product_name || count.barcode}) بنجاح`);
        setCounts(prev => prev.filter(c => c.id !== count.id));

        // Update local Dexie product stock optimistically
        if (count.product_id) {
          const numId = Number(count.product_id);
          const existing = await db.products.get(numId);
          if (existing) {
            await db.products.update(numId, { shopStock: count.counted_quantity });
            useStore.getState().upsertProduct({ ...existing, shopStock: count.counted_quantity });
          }
        }
      }
    } catch (err) {
      notifyError(err, 'فشل اعتماد قراءة الجرد');
    } finally {
      setProcessingId(null);
    }
  };

  const handleReject = async (count: PendingMobileCount) => {
    const confirmReject = await notify.confirm(
      `هل أنت متأكد من رفض قراءة الجرد للباركود (${count.barcode})؟`
    );
    if (!confirmReject) return;

    setProcessingId(count.id);
    try {
      const res = await MobileAPI.rejectCount(count.id);
      if (res && res.success) {
        notify.info('تم رفض قراءة الجرد');
        setCounts(prev => prev.filter(c => c.id !== count.id));
      }
    } catch (err) {
      notifyError(err, 'فشل رفض قراءة الجرد');
    } finally {
      setProcessingId(null);
    }
  };

  const handleApproveAll = async () => {
    if (counts.length === 0) return;
    const confirmAll = await notify.confirm(
      `هل أنت متأكد من رغبتك في اعتماد جميع قراءات الجرد المعلقة (${counts.length} صنف) وتحديث المخزون؟`
    );
    if (!confirmAll) return;

    setLoading(true);
    let successCount = 0;
    for (const c of counts) {
      try {
        const res = await MobileAPI.approveCount(c.id);
        if (res && res.success) successCount++;
      } catch {
        // continue best effort
      }
    }
    notify.success(`تم اعتماد ${successCount} من أصل ${counts.length} قراءة بنجاح`);
    await fetchPendingCounts();
  };

  // Metrics calculation
  const metrics = useMemo(() => {
    let shortage = 0;
    let surplus = 0;
    let matching = 0;

    counts.forEach(c => {
      const current = c.current_stock ?? 0;
      const diff = c.counted_quantity - current;
      if (diff < 0) shortage++;
      else if (diff > 0) surplus++;
      else matching++;
    });

    return { total: counts.length, shortage, surplus, matching };
  }, [counts]);

  // Search filtering
  const filteredCounts = useMemo(() => {
    if (!search.trim()) return counts;
    const q = search.trim().toLowerCase();
    return counts.filter(
      c =>
        c.barcode.toLowerCase().includes(q) ||
        (c.product_name && c.product_name.toLowerCase().includes(q)) ||
        (c.device_name && c.device_name.toLowerCase().includes(q)) ||
        c.device_id.toLowerCase().includes(q)
    );
  }, [counts, search]);

  return (
    <div className="space-y-6" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      {/* Top Banner & Refresh */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
            <Smartphone className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-xl font-black text-slate-800">
              قراءات جرد الهاتف المعلقة (Mobile Blind Audit)
            </h2>
            <p className="text-slate-500 text-sm mt-0.5">
              مراجعة واعتماد قراءات الجرد الأعمى الواردة من تطبيق الموبايل الكفي وتحديث أرصدة المخزن
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 w-full md:w-auto">
          <button
            onClick={handleRefresh}
            disabled={loading}
            className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold flex items-center justify-center gap-2 transition-colors active:scale-95 disabled:opacity-50 text-sm"
          >
            <RefreshCcw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            تحديث
          </button>
          {counts.length > 0 && (
            <button
              onClick={handleApproveAll}
              disabled={loading}
              className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold flex items-center justify-center gap-2 shadow-sm transition-colors active:scale-95 disabled:opacity-50 text-sm"
            >
              <CheckCheck className="w-4 h-4" />
              اعتماد الكل ({counts.length})
            </button>
          )}
        </div>
      </div>

      {/* Metrics Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center font-bold">
            {metrics.total}
          </div>
          <div>
            <p className="text-xs text-slate-500 font-medium">إجمالي القراءات المعلقة</p>
            <p className="text-lg font-black text-slate-800">{metrics.total} صنف</p>
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-rose-100 bg-rose-50/20 shadow-sm flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-rose-100 text-rose-600 flex items-center justify-center font-bold">
            {metrics.shortage}
          </div>
          <div>
            <p className="text-xs text-rose-700 font-medium">أصناف بها عجز (نقص)</p>
            <p className="text-lg font-black text-rose-700">{metrics.shortage} صنف</p>
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-emerald-100 bg-emerald-50/20 shadow-sm flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-emerald-100 text-emerald-600 flex items-center justify-center font-bold">
            {metrics.surplus}
          </div>
          <div>
            <p className="text-xs text-emerald-700 font-medium">أصناف بها زيادة</p>
            <p className="text-lg font-black text-emerald-700">{metrics.surplus} صنف</p>
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-slate-100 text-slate-600 flex items-center justify-center font-bold">
            {metrics.matching}
          </div>
          <div>
            <p className="text-xs text-slate-500 font-medium">أصناف مطابقة تماماً</p>
            <p className="text-lg font-black text-slate-800">{metrics.matching} صنف</p>
          </div>
        </div>
      </div>

      {/* Search Input */}
      {counts.length > 0 && (
        <div className="relative">
          <Search className="w-5 h-5 absolute right-4 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="البحث باسم المنتج، الباركود، أو اسم الجهاز..."
            className="w-full pl-4 pr-12 py-3 bg-white border border-slate-200 rounded-xl text-sm font-medium focus:ring-2 focus:ring-indigo-500 outline-none shadow-sm"
          />
        </div>
      )}

      {/* Main Table or Empty State */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
        {loading && counts.length === 0 ? (
          <div className="p-12 text-center text-slate-400">
            <RefreshCcw className="w-8 h-8 animate-spin mx-auto mb-3 text-indigo-500" />
            <p className="font-bold">جاري تحميل قراءات الجرد من الخادم...</p>
          </div>
        ) : filteredCounts.length === 0 ? (
          <div className="p-16 text-center">
            <div className="w-16 h-16 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto mb-4">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <h3 className="text-lg font-black text-slate-800 mb-1">
              لا توجد قراءات جرد معلقة بالانتظار
            </h3>
            <p className="text-slate-500 text-sm max-w-md mx-auto">
              جميع عمليات الجرد الممسوحة عبر تطبيق الهاتف الكفي تم اعتمادها بنجاح أو لم يتم إرسال أي
              مسح جديد بعد.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-sm">
              <thead>
                <tr className="bg-slate-50 text-slate-500 border-b border-slate-200 text-xs font-black">
                  <th className="p-4">الجهاز / الوقت</th>
                  <th className="p-4">الباركود</th>
                  <th className="p-4">اسم المنتج</th>
                  <th className="p-4 text-center">الرصيد الدفتري</th>
                  <th className="p-4 text-center">جرد الهاتف</th>
                  <th className="p-4 text-center">الفارق</th>
                  <th className="p-4 text-center">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {filteredCounts.map(count => {
                  const current = count.current_stock ?? 0;
                  const diff = count.counted_quantity - current;
                  const isProcessing = processingId === count.id;
                  const dateStr = count.created_at
                    ? new Date(count.created_at * 1000).toLocaleString('ar-DZ', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })
                    : '-';

                  return (
                    <tr key={count.id} className="hover:bg-slate-50/60 transition-colors">
                      <td className="p-4">
                        <div className="font-bold text-slate-800">
                          {count.device_name || count.device_id}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono mt-0.5" dir="ltr">
                          {dateStr}
                        </div>
                      </td>
                      <td className="p-4 font-mono font-bold text-slate-700 text-xs" dir="ltr">
                        {count.barcode}
                      </td>
                      <td className="p-4">
                        {count.product_name ? (
                          <span className="font-bold text-slate-900">{count.product_name}</span>
                        ) : (
                          <span className="text-amber-600 font-bold flex items-center gap-1 text-xs">
                            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                            منتج غير مسجل بالنظام
                          </span>
                        )}
                      </td>
                      <td className="p-4 text-center font-bold text-slate-700">
                        {count.current_stock !== undefined ? count.current_stock : '-'}
                      </td>
                      <td className="p-4 text-center font-black text-indigo-700 bg-indigo-50/40 rounded-lg">
                        {count.counted_quantity}
                      </td>
                      <td className="p-4 text-center">
                        {diff < 0 ? (
                          <span className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-full text-xs font-bold bg-rose-100 text-rose-700">
                            <ArrowDownRight className="w-3.5 h-3.5" />
                            {diff} (عجز)
                          </span>
                        ) : diff > 0 ? (
                          <span className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-700">
                            <ArrowUpRight className="w-3.5 h-3.5" />+{diff} (زيادة)
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-full text-xs font-bold bg-slate-100 text-slate-600">
                            <Minus className="w-3.5 h-3.5" />
                            مطابق
                          </span>
                        )}
                      </td>
                      <td className="p-4 text-center">
                        <div className="flex items-center justify-center gap-2">
                          <button
                            onClick={() => handleApprove(count)}
                            disabled={isProcessing || loading}
                            title="اعتماد القراءة وتحديث المخزون"
                            className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold text-xs flex items-center gap-1 transition-colors active:scale-95 disabled:opacity-50 shadow-sm"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            اعتماد
                          </button>
                          <button
                            onClick={() => handleReject(count)}
                            disabled={isProcessing || loading}
                            title="رفض القراءة"
                            className="px-2.5 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 rounded-lg font-bold text-xs flex items-center gap-1 transition-colors active:scale-95 disabled:opacity-50"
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
    </div>
  );
}
