import React from 'react';
import { formatDZD } from '../../../../shared/utils/format';
import type { SessionDetail } from '../types';
import { X, AlertTriangle } from 'lucide-react';
import { Badge } from '../../../../shared/components/ui/Badge';

interface Props {
  detail: SessionDetail | null;
  onClose: () => void;
  loading: boolean;
  error: string | null;
}

export const SessionDetailModal = ({ detail, onClose, loading, error }: Props) => {
  if (!detail && !loading && !error) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm">
      <div className="relative w-full max-w-4xl bg-white rounded-2xl shadow-xl flex flex-col max-h-[90vh] overflow-hidden animate-in fade-in zoom-in duration-200">
        {/* Header */}
        <div className="flex items-center justify-between p-5 border-b border-slate-100 bg-slate-50/50">
          <div>
            <h3 className="text-xl font-black text-slate-800">تفاصيل جلسة الجرد</h3>
            <p className="text-xs font-mono text-slate-500 mt-1">
              {detail?.sessionId || 'جاري التحميل...'}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-rose-500 hover:bg-rose-50 rounded-full transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto custom-scrollbar flex-1 bg-slate-50/30">
          {loading && (
            <div className="flex flex-col items-center justify-center py-12">
              <div className="w-8 h-8 border-4 border-indigo-500 border-t-transparent rounded-full animate-spin mb-4" />
              <p className="text-sm font-bold text-slate-500">جاري جلب التفاصيل...</p>
            </div>
          )}

          {error && (
            <div className="p-4 bg-rose-50 text-rose-600 rounded-xl border border-rose-200 flex items-center gap-3">
              <AlertTriangle size={20} />
              <p className="font-medium text-sm">{error}</p>
            </div>
          )}

          {detail && !loading && !error && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="p-4 bg-white rounded-xl border border-slate-200 shadow-sm">
                  <p className="text-xs font-bold text-slate-500 mb-1">عدد التعديلات</p>
                  <p className="text-xl font-black text-slate-800">{detail.count}</p>
                </div>
                <div className="p-4 bg-white rounded-xl border border-slate-200 shadow-sm">
                  <p className="text-xs font-bold text-slate-500 mb-1">الفرق الإجمالي</p>
                  <p
                    className={`text-xl font-black ${detail.totalValueDiff < 0 ? 'text-rose-600' : detail.totalValueDiff > 0 ? 'text-emerald-600' : 'text-slate-800'}`}
                  >
                    {formatDZD(detail.totalValueDiff)}
                  </p>
                </div>
              </div>

              <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
                <table className="w-full text-sm text-right">
                  <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                    <tr>
                      <th className="p-4">المنتج</th>
                      <th className="p-4">الكمية السابقة (محل/مخزن)</th>
                      <th className="p-4">الكمية المجردة</th>
                      <th className="p-4">الفروقات</th>
                      <th className="p-4">فرق القيمة</th>
                      <th className="p-4">السبب</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {detail.adjustments.map(adj => (
                      <tr key={adj.id} className="hover:bg-slate-50/50 transition-colors">
                        <td className="p-4 font-bold text-slate-800">
                          {adj.productName || `ID: ${adj.productId}`}
                        </td>
                        <td className="p-4 text-slate-500" dir="ltr">
                          {adj.oldShop} / {adj.oldWarehouse}
                        </td>
                        <td className="p-4 font-semibold" dir="ltr">
                          {adj.countedShop} / {adj.countedWarehouse}
                        </td>
                        <td className="p-4" dir="ltr">
                          <span
                            className={
                              adj.diffShop < 0
                                ? 'text-rose-600'
                                : adj.diffShop > 0
                                  ? 'text-emerald-600'
                                  : 'text-slate-400'
                            }
                          >
                            {adj.diffShop > 0 ? '+' : ''}
                            {adj.diffShop}
                          </span>
                          {' / '}
                          <span
                            className={
                              adj.diffWarehouse < 0
                                ? 'text-rose-600'
                                : adj.diffWarehouse > 0
                                  ? 'text-emerald-600'
                                  : 'text-slate-400'
                            }
                          >
                            {adj.diffWarehouse > 0 ? '+' : ''}
                            {adj.diffWarehouse}
                          </span>
                        </td>
                        <td className="p-4">
                          <Badge
                            variant={
                              adj.valueDiff < 0
                                ? 'danger'
                                : adj.valueDiff > 0
                                  ? 'success'
                                  : 'neutral'
                            }
                          >
                            {formatDZD(adj.valueDiff)}
                          </Badge>
                        </td>
                        <td className="p-4 text-xs text-slate-500">{adj.reason || '-'}</td>
                      </tr>
                    ))}
                    {detail.adjustments.length === 0 && (
                      <tr>
                        <td colSpan={6} className="p-8 text-center text-slate-500">
                          لا توجد تعديلات مسجلة في هذه الجلسة
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
