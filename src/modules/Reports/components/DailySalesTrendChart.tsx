import React, { useMemo } from 'react';
import { Card } from '../../../shared/components/ui/Card';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { TrendingUp } from 'lucide-react';
import { formatDZD } from '../../../shared/utils/format';
import type { ErpDocument } from '../../../shared/types';
import { getAlgiersDateKey } from '../utils/algiersDateRanges';
import {
  getDocumentDinarAmount,
  isCancelledDocument,
  isCustomerReturnDocument,
  isSaleDocument,
} from '../utils/reportDocUtils';

interface DailySalesTrendChartProps {
  documents: ErpDocument[];
  isLoading?: boolean;
}

export function DailySalesTrendChart({ documents, isLoading }: DailySalesTrendChartProps) {
  const chartData = useMemo(() => {
    const dayMap = new Map<string, { date: string; revenue: number; count: number }>();

    for (const doc of documents) {
      if (isCancelledDocument(doc)) continue;
      const isSale = isSaleDocument(doc);
      const isReturn = isCustomerReturnDocument(doc);
      if (!isSale && !isReturn) continue;

      const dayStr = getAlgiersDateKey(doc.date);
      if (!dayStr) continue;

      const amt = Math.abs(getDocumentDinarAmount(doc));
      const entry = dayMap.get(dayStr) || { date: dayStr, revenue: 0, count: 0 };

      if (isReturn) {
        entry.revenue -= amt;
      } else {
        entry.revenue += amt;
        entry.count++;
      }

      dayMap.set(dayStr, entry);
    }

    const list = Array.from(dayMap.values());
    // Sort chronological
    list.sort((a, b) => a.date.localeCompare(b.date));

    return list.map(item => ({
      ...item,
      displayDate: item.date.slice(5), // MM-DD
    }));
  }, [documents]);

  const hasData = chartData.length > 0;

  return (
    <Card className="p-6 !rounded-3xl flex flex-col min-h-[350px] bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-sm">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2.5">
          <div className="p-2 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 rounded-xl">
            <TrendingUp className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-black text-slate-800 dark:text-white text-lg">
              مسار المبيعات اليومية
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
              تطور صافي الإيرادات اليومية وحجم النشاط خلال الفترة المحددة
            </p>
          </div>
        </div>
      </div>

      {isLoading ? (
        <div className="flex-1 flex items-center justify-center text-slate-400 dark:text-slate-500">
          <p className="text-xs font-bold">جاري رسم مسار المبيعات...</p>
        </div>
      ) : !hasData ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center p-6 bg-slate-50 dark:bg-slate-900/50 rounded-2xl border border-dashed border-slate-200 dark:border-slate-700">
          <TrendingUp className="w-10 h-10 text-slate-300 dark:text-slate-600 mb-2" />
          <h4 className="text-slate-700 dark:text-slate-200 font-bold text-sm">
            لا توجد مبيعات في الفترة
          </h4>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            اختر نطاقاً زمنياً أوسع لعرض المخطط
          </p>
        </div>
      ) : (
        <div className="flex-1 h-64 w-full" dir="ltr">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="revenueGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#6366f1" stopOpacity={0.4} />
                  <stop offset="95%" stopColor="#6366f1" stopOpacity={0.0} />
                </linearGradient>
              </defs>
              <CartesianGrid
                strokeDasharray="3 3"
                vertical={false}
                stroke="#94a3b8"
                strokeOpacity={0.22}
              />
              <XAxis dataKey="displayDate" tick={{ fontSize: 11, fill: '#64748b' }} />
              <YAxis
                tick={{ fontSize: 11, fill: '#64748b' }}
                tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : `${v}`)}
              />
              <Tooltip
                formatter={(value: unknown) => [formatDZD(Number(value || 0)), 'صافي المبيعات']}
                labelFormatter={(label: React.ReactNode) => `التاريخ: ${String(label ?? '')}`}
                contentStyle={{
                  backgroundColor: '#ffffff',
                  color: '#0f172a',
                  borderRadius: '12px',
                  border: 'none',
                  boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)',
                }}
              />
              <Legend />
              <Area
                type="monotone"
                dataKey="revenue"
                name="صافي المبيعات"
                stroke="#4f46e5"
                strokeWidth={2.5}
                fillOpacity={1}
                fill="url(#revenueGrad)"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}
