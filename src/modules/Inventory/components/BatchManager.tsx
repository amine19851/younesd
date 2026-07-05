import React from 'react';
import { AlertTriangle, Clock, ShieldCheck, Trash2 } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useInventory } from '../hooks/useInventory';

type ExpirationBatch = ReturnType<typeof useInventory>['expirationBatches'][number];

export function BatchManager() {
  // eslint-disable-next-line unused-imports/no-unused-vars
  const { expirationBatches, lang, handleDeleteBatch } = useInventory();

  const expired = expirationBatches.filter((b: ExpirationBatch) => b.status === 'expired');
  const critical = expirationBatches.filter((b: ExpirationBatch) => b.status === 'critical');
  const safe = expirationBatches.filter(
    (b: ExpirationBatch) => b.status === 'warning' || b.status === 'safe'
  );

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="bg-rose-50 border border-rose-100 p-6 rounded-2xl flex items-center gap-4">
          <div className="w-12 h-12 bg-rose-500 rounded-xl flex items-center justify-center text-white shadow-sm">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm font-medium text-rose-600 mb-1">منتهية الصلاحية</p>
            <p className="text-2xl font-bold text-rose-700">{expired.length} دفعة</p>
          </div>
        </div>

        <div className="bg-amber-50 border border-amber-100 p-6 rounded-2xl flex items-center gap-4">
          <div className="w-12 h-12 bg-amber-500 rounded-xl flex items-center justify-center text-white shadow-sm">
            <Clock className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm font-medium text-amber-600 mb-1">قريبة الانتهاء (30 يوم)</p>
            <p className="text-2xl font-bold text-amber-700">{critical.length} دفعة</p>
          </div>
        </div>

        <div className="bg-emerald-50 border border-emerald-100 p-6 rounded-2xl flex items-center gap-4">
          <div className="w-12 h-12 bg-emerald-500 rounded-xl flex items-center justify-center text-white shadow-sm">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm font-medium text-emerald-600 mb-1">سليمة وآمنة</p>
            <p className="text-2xl font-bold text-emerald-700">{safe.length} دفعة</p>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
        <div className="p-6 border-b border-slate-100 bg-slate-50 flex items-center justify-between">
          <h3 className="text-lg font-bold text-slate-800">سجل الصلاحية ونظام دفعات (FEFO)</h3>
          <span className="px-3 py-1 bg-indigo-100 text-indigo-700 font-bold rounded-lg text-sm">
            البيع من الأقدم أولاً
          </span>
        </div>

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
                <th className="p-4 text-sm font-semibold text-slate-500 text-center">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {expirationBatches.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-slate-400">
                    لا توجد بيانات للصلاحية حالياً
                  </td>
                </tr>
              ) : (
                <AnimatePresence>
                  {expirationBatches.map((b: ExpirationBatch, i: number) => (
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
                      <td className="p-4 text-center">
                        <button
                          onClick={() => {
                            // Find the correct index in the original product array's batches
                            // This is a simplification. Ideally, backend handles batch deletion by batchNo.
                            alert('يتم الحذف قريبا.. استخدم قائمة المنتجات.');
                          }}
                          className="p-2 text-rose-500 hover:bg-rose-50 rounded-lg transition-colors"
                          title="حذف هذه الدفعة"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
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
