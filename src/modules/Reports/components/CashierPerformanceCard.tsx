import React, { useMemo } from 'react';
import { Card } from '../../../shared/components/ui/Card';
import { Users, ShoppingBag } from 'lucide-react';
import { formatDZD, num } from '../../../shared/utils/format';
import type { ErpDocument } from '../../../shared/types';
import {
  getDocumentDinarAmount,
  isCancelledDocument,
  isCustomerReturnDocument,
  isSaleDocument,
} from '../utils/reportDocUtils';

interface CashierPerformanceCardProps {
  documents: ErpDocument[];
  isLoading?: boolean;
}

export function CashierPerformanceCard({ documents, isLoading }: CashierPerformanceCardProps) {
  const cashierStats = useMemo(() => {
    const map = new Map<
      string,
      { cashier: string; revenue: number; salesCount: number; returnsCount: number }
    >();

    let totalAllRevenue = 0;

    for (const doc of documents) {
      if (isCancelledDocument(doc)) continue;
      const isSale = isSaleDocument(doc);
      const isReturn = isCustomerReturnDocument(doc);
      if (!isSale && !isReturn) continue;

      const name = doc.cashier || 'الإدارة';
      const entry = map.get(name) || { cashier: name, revenue: 0, salesCount: 0, returnsCount: 0 };
      const amt = Math.abs(getDocumentDinarAmount(doc));

      if (isReturn) {
        entry.returnsCount++;
        entry.revenue -= amt;
        totalAllRevenue -= amt;
      } else {
        entry.salesCount++;
        entry.revenue += amt;
        totalAllRevenue += amt;
      }

      map.set(name, entry);
    }

    const list = Array.from(map.values()).map(c => {
      const avg = c.salesCount > 0 ? Math.round(c.revenue / c.salesCount) : 0;
      const share = totalAllRevenue > 0 ? Math.round((c.revenue / totalAllRevenue) * 100) : 0;
      return {
        ...c,
        averageBasket: avg,
        sharePct: Math.max(0, share),
      };
    });

    // Sort by highest revenue
    list.sort((a, b) => b.revenue - a.revenue);
    return list;
  }, [documents]);

  const hasData = cashierStats.length > 0;

  return (
    <Card className="p-6 !rounded-3xl flex flex-col min-h-[350px] bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-sm">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2.5">
          <div className="p-2 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 rounded-xl">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-black text-slate-800 dark:text-white text-lg">
              تحليلات أداء الكاشير ونقاط البيع
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
              إنتاجية الموظفين، حجم المبيعات المحققة، ومتوسط سلة المشتريات
            </p>
          </div>
        </div>
      </div>

      {isLoading ? (
        <div className="flex-1 flex items-center justify-center text-slate-400 dark:text-slate-500">
          <p className="text-xs font-bold">جاري حساب أداء الكاشير...</p>
        </div>
      ) : !hasData ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center p-6 bg-slate-50 dark:bg-slate-900/50 rounded-2xl border border-dashed border-slate-200 dark:border-slate-700">
          <Users className="w-10 h-10 text-slate-300 dark:text-slate-600 mb-2" />
          <h4 className="text-slate-700 dark:text-slate-200 font-bold text-sm">
            لا توجد بيانات موظفين
          </h4>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            لم يتم تسجيل عمليات في هذه الفترة
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto max-h-[300px] overflow-y-auto border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xs">
          <table className="w-full text-sm text-right">
            <thead className="bg-slate-100 dark:bg-slate-900/60 text-slate-700 dark:text-slate-300 sticky top-0 z-10 border-b border-slate-200 dark:border-slate-700 text-xs font-bold">
              <tr>
                <th className="px-4 py-3">#</th>
                <th className="px-4 py-3">اسم الموظف / الكاشير</th>
                <th className="px-4 py-3 text-center">عدد المعاملات</th>
                <th className="px-4 py-3 text-center">المرتجعات</th>
                <th className="px-4 py-3">إجمالي الإيرادات</th>
                <th className="px-4 py-3">متوسط السلة</th>
                <th className="px-4 py-3 text-center">المساهمة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700 text-xs font-medium">
              {cashierStats.map((c, idx) => (
                <tr
                  key={c.cashier}
                  className="hover:bg-slate-50 dark:hover:bg-slate-700/50 transition-colors"
                >
                  <td className="px-4 py-3 text-center font-mono font-bold text-slate-400 dark:text-slate-500">
                    {idx + 1}
                  </td>
                  <td className="px-4 py-3 font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <div className="w-7 h-7 rounded-full bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 flex items-center justify-center font-black text-[11px]">
                      {c.cashier.slice(0, 1).toUpperCase()}
                    </div>
                    <span>{c.cashier}</span>
                  </td>
                  <td className="px-4 py-3 text-center text-slate-700 dark:text-slate-200 font-mono font-bold">
                    {num(c.salesCount)}
                  </td>
                  <td className="px-4 py-3 text-center text-rose-600 dark:text-rose-400 font-mono font-bold">
                    {num(c.returnsCount)}
                  </td>
                  <td className="px-4 py-3 font-black text-indigo-700 dark:text-indigo-400">
                    {formatDZD(c.revenue)}
                  </td>
                  <td className="px-4 py-3 font-medium text-slate-600 dark:text-slate-300 flex items-center gap-1">
                    <ShoppingBag className="w-3.5 h-3.5 text-slate-400" />
                    <span>{formatDZD(c.averageBasket)}</span>
                  </td>
                  <td className="px-4 py-3 text-center">
                    <span className="px-2 py-0.5 rounded-md text-xs font-bold bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300">
                      {c.sharePct}%
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
