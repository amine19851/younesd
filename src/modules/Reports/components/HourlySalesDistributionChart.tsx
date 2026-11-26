import React, { useMemo, useState } from 'react';
import { Card } from '../../../shared/components/ui/Card';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { Clock, Flame, Users, DollarSign } from 'lucide-react';
import { formatDZD, num } from '../../../shared/utils/format';
import type { ErpDocument } from '../../../shared/types';
import { getAlgiersHour } from '../utils/algiersDateRanges';
import {
  getDocumentDinarAmount,
  isCancelledDocument,
  isCustomerReturnDocument,
  isSaleDocument,
} from '../utils/reportDocUtils';

interface HourlySalesDistributionChartProps {
  documents: ErpDocument[];
  isLoading?: boolean;
}

export function HourlySalesDistributionChart({
  documents,
  isLoading,
}: HourlySalesDistributionChartProps) {
  const [metric, setMetric] = useState<'revenue' | 'count'>('revenue');

  const { chartData, peakHourInfo, hasData } = useMemo(() => {
    // 24 slots: 00 to 23
    const hoursMap = new Map<number, { hour: number; revenue: number; count: number }>();

    for (let h = 0; h < 24; h++) {
      hoursMap.set(h, { hour: h, revenue: 0, count: 0 });
    }

    let totalRev = 0;
    let totalCnt = 0;

    for (const doc of documents) {
      if (isCancelledDocument(doc)) continue;
      const isSale = isSaleDocument(doc);
      const isReturn = isCustomerReturnDocument(doc);
      if (!isSale && !isReturn) continue;

      const hour = getAlgiersHour(doc.date);
      if (hour < 0 || hour > 23) continue;

      const amt = Math.abs(getDocumentDinarAmount(doc));
      const entry = hoursMap.get(hour)!;
      if (isReturn) {
        entry.revenue -= amt;
        totalRev -= amt;
      } else {
        entry.revenue += amt;
        entry.count += 1;
        totalRev += amt;
        totalCnt += 1;
      }
    }

    const list = Array.from(hoursMap.values()).map(item => ({
      ...item,
      revenue: Math.max(0, item.revenue),
    }));
    const activeHours = list.filter(item => item.count > 0 || item.revenue > 0);

    let peak = { hour: 0, revenue: 0, count: 0 };
    for (const item of list) {
      if (item.revenue > peak.revenue) {
        peak = item;
      }
    }

    // Display formatted slots (e.g. from 08:00 to 23:00 or active window)
    const formattedData = list.map(item => ({
      hourLabel: `${String(item.hour).padStart(2, '0')}:00`,
      hour: item.hour,
      revenue: item.revenue,
      count: item.count,
      avgBasket: item.count > 0 ? Math.round(item.revenue / item.count) : 0,
    }));

    return {
      chartData: formattedData,
      peakHourInfo: {
        hourStr: `${String(peak.hour).padStart(2, '0')}:00 - ${String((peak.hour + 1) % 24).padStart(2, '0')}:00`,
        revenue: peak.revenue,
        count: peak.count,
        avgBasket: peak.count > 0 ? Math.round(peak.revenue / peak.count) : 0,
        activeHoursCount: activeHours.length,
        totalRevenue: Math.max(0, totalRev),
        totalCount: totalCnt,
      },
      hasData: totalCnt > 0,
    };
  }, [documents]);

  return (
    <Card className="p-6 !rounded-3xl flex flex-col min-h-[350px] bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-sm">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-2.5">
          <div className="p-2 bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 rounded-xl">
            <Clock className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-black text-slate-800 dark:text-white text-lg">
              ساعات الذروة ونشاط المبيعات
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
              توزيع المبيعات وتدفق الزبائن على مدار ساعات اليوم لتحديد أوقات الذروة
            </p>
          </div>
        </div>

        {hasData && (
          <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-900 p-1 rounded-xl text-xs font-bold border border-slate-200/80 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setMetric('revenue')}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg transition-all ${
                metric === 'revenue'
                  ? 'bg-amber-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-white/60 dark:hover:bg-slate-800'
              }`}
            >
              <DollarSign className="w-3.5 h-3.5" />
              <span>الإيرادات</span>
            </button>
            <button
              type="button"
              onClick={() => setMetric('count')}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg transition-all ${
                metric === 'count'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-white/60 dark:hover:bg-slate-800'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>عدد العمليات</span>
            </button>
          </div>
        )}
      </div>

      {isLoading ? (
        <div className="flex-1 flex items-center justify-center text-slate-400 dark:text-slate-500">
          <p className="text-xs font-bold">جاري تحليل ساعات الذروة...</p>
        </div>
      ) : !hasData ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center p-6 bg-slate-50 dark:bg-slate-900/50 rounded-2xl border border-dashed border-slate-200 dark:border-slate-700">
          <Clock className="w-10 h-10 text-slate-300 dark:text-slate-600 mb-2" />
          <h4 className="text-slate-700 dark:text-slate-200 font-bold text-sm">
            لا توجد مبيعات في الفترة
          </h4>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            اختر فترة زمنية أوسع لعرض نشاط الساعات
          </p>
        </div>
      ) : (
        <div className="flex-1 flex flex-col space-y-3">
          {/* Peak Hour Highlight Bar */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-3 bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-800 rounded-2xl text-xs">
            <div className="flex items-center gap-2">
              <Flame className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <div>
                <span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold">
                  ساعة الذروة القصوى:
                </span>
                <span className="font-mono font-black text-amber-800 dark:text-amber-300 text-xs">
                  {peakHourInfo.hourStr}
                </span>
              </div>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold">
                مبيعات ساعة الذروة:
              </span>
              <span className="font-mono font-black text-slate-800 dark:text-white">
                {formatDZD(peakHourInfo.revenue)} ({peakHourInfo.count} عملية)
              </span>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold">
                متوسط سلة الذروة:
              </span>
              <span className="font-mono font-black text-indigo-700 dark:text-indigo-400">
                {formatDZD(peakHourInfo.avgBasket)}
              </span>
            </div>
          </div>

          {/* Bar Chart */}
          <div className="h-60 w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
              <BarChart data={chartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  stroke="#94a3b8"
                  strokeOpacity={0.22}
                />
                <XAxis dataKey="hourLabel" tick={{ fontSize: 10, fill: '#64748b' }} />
                <YAxis
                  tick={{ fontSize: 10, fill: '#64748b' }}
                  tickFormatter={(v: number) =>
                    metric === 'revenue'
                      ? v >= 1000
                        ? `${Math.round(v / 1000)}k`
                        : `${v}`
                      : `${v}`
                  }
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#ffffff',
                    color: '#0f172a',
                    borderRadius: '12px',
                    border: 'none',
                    boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)',
                    direction: 'rtl',
                    textAlign: 'right',
                    fontSize: '11px',
                  }}
                  formatter={(val: unknown) => [
                    metric === 'revenue'
                      ? formatDZD(Number(val || 0))
                      : `${num(Number(val || 0))} عملية`,
                    metric === 'revenue' ? 'الإيرادات' : 'عدد العمليات',
                  ]}
                  labelFormatter={lbl => `الساعة: ${lbl}`}
                />
                <Legend />
                <Bar
                  dataKey={metric}
                  name={metric === 'revenue' ? 'الإيرادات' : 'عدد العمليات'}
                  fill={metric === 'revenue' ? '#f59e0b' : '#6366f1'}
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </Card>
  );
}
