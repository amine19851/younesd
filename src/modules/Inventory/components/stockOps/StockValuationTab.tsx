import React from 'react';
import { RefreshCw, AlertTriangle } from 'lucide-react';

export type StockValuationData = {
  totalValue: number;
  totalRetailValue?: number;
  expectedProfit?: number;
  marginPercent?: number;
  totalQty: number;
  negativeLiabilityValue?: number;
  negativeLiabilityCents?: number;
  categoryBreakdown: Record<
    string,
    { qty: number; value: number; retailValue?: number; profit?: number }
  >;
};

interface StockValuationTabProps {
  valuationData: StockValuationData | null;
  isValuationLoading: boolean;
  valuationError?: string | null;
  onRefreshValuation: () => void;
}

export function StockValuationTab({
  valuationData,
  isValuationLoading,
  valuationError,
  onRefreshValuation,
}: StockValuationTabProps) {
  const negativeLiability =
    valuationData?.negativeLiabilityValue ??
    (typeof valuationData?.negativeLiabilityCents === 'number'
      ? valuationData.negativeLiabilityCents / 100
      : 0);

  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 shadow-sm max-w-4xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100">
            تقرير تقييم المخزون المالي
          </h2>
          <p className="text-slate-500 dark:text-slate-400 text-sm mt-1">
            تقرير فوري يوضح إجمالي حجم المخزون وقيمته المالية على مستوى الفئات والمحل.
          </p>
        </div>
        <button
          onClick={onRefreshValuation}
          disabled={isValuationLoading}
          className="p-2 border border-slate-200 dark:border-slate-700 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 disabled:opacity-50 transition-all"
        >
          <RefreshCw className={`w-5 h-5 ${isValuationLoading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {valuationError && (
        <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-sm font-bold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{valuationError}</span>
        </div>
      )}

      {isValuationLoading ? (
        <div className="py-20 text-center text-slate-400 dark:text-slate-500">
          جاري احتساب قيم المخازن والمنتجات...
        </div>
      ) : valuationData ? (
        <div className="space-y-6">
          {negativeLiability > 0 && (
            <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 text-sm flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 font-bold">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>التزام المخزون السالب (بانتظار فواتير شراء — منفصل عن الأصول الموجبة):</span>
              </div>
              <span className="font-mono font-black text-base">
                {negativeLiability.toLocaleString()} دج
              </span>
            </div>
          )}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-700 p-5 rounded-2xl">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 block">
                إجمالي كمية المخزون
              </span>
              <span className="text-2xl font-extrabold text-slate-800 dark:text-slate-100 mt-2 block font-mono">
                {Number(valuationData.totalQty ?? 0).toLocaleString()}{' '}
                <span className="text-sm font-bold text-slate-500 dark:text-slate-400">حبة</span>
              </span>
            </div>
            <div className="bg-indigo-50/50 dark:bg-indigo-950/30 border border-indigo-100 dark:border-indigo-900/40 p-5 rounded-2xl">
              <span className="text-xs font-semibold text-indigo-500 dark:text-indigo-400 block">
                رأس المال المجمد (التكلفة)
              </span>
              <span className="text-2xl font-extrabold text-indigo-700 dark:text-indigo-300 mt-2 block font-mono">
                {Number(valuationData.totalValue ?? 0).toLocaleString()}{' '}
                <span className="text-sm font-bold text-indigo-500 dark:text-indigo-400">دج</span>
              </span>
            </div>
            <div className="bg-emerald-50/50 dark:bg-emerald-950/30 border border-emerald-100 dark:border-emerald-900/40 p-5 rounded-2xl">
              <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 block">
                القيمة البيعية المتوقعة
              </span>
              <span className="text-2xl font-extrabold text-emerald-700 dark:text-emerald-300 mt-2 block font-mono">
                {Number(
                  valuationData.totalRetailValue ?? valuationData.totalValue ?? 0
                ).toLocaleString()}{' '}
                <span className="text-sm font-bold text-emerald-600 dark:text-emerald-400">دج</span>
              </span>
            </div>
            <div className="bg-amber-50/50 dark:bg-amber-950/30 border border-amber-100 dark:border-amber-900/40 p-5 rounded-2xl">
              <span className="text-xs font-semibold text-amber-600 dark:text-amber-400 block">
                الربح الإجمالي المتوقع
              </span>
              <span className="text-2xl font-extrabold text-amber-700 dark:text-amber-300 mt-2 block font-mono">
                {Number(valuationData.expectedProfit ?? 0).toLocaleString()}{' '}
                <span className="text-sm font-bold text-amber-600 dark:text-amber-400">دج</span>
              </span>
              {valuationData.marginPercent !== undefined && (
                <span className="text-xs font-bold text-amber-600 dark:text-amber-400 mt-1 block">
                  الهامش: {valuationData.marginPercent}%
                </span>
              )}
            </div>
          </div>

          <div className="border border-slate-100 dark:border-slate-800 rounded-2xl p-6 bg-slate-50/30 dark:bg-slate-800/30">
            <h3 className="font-bold text-slate-800 dark:text-slate-100 mb-4">
              توزيع قيمة المخزون حسب الفئات
            </h3>
            <div className="space-y-4">
              {(
                Object.entries(valuationData.categoryBreakdown || {}) as Array<
                  [string, { qty: number; value: number; retailValue?: number; profit?: number }]
                >
              ).map(([category, stats]) => {
                const totalVal = Number(valuationData.totalValue ?? 0);
                const statsValue = Number(stats?.value ?? 0);
                const statsQty = Number(stats?.qty ?? 0);
                const pct = totalVal > 0 ? (statsValue / totalVal) * 100 : 0;
                return (
                  <div key={category} className="space-y-1.5">
                    <div className="flex justify-between text-sm">
                      <span className="font-bold text-slate-700 dark:text-slate-300">
                        {category}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400 font-mono">
                        {statsQty} حبة | تكلفة: {statsValue.toLocaleString()} دج
                        {stats.retailValue !== undefined &&
                          ` | بيع: ${stats.retailValue.toLocaleString()} دج`}{' '}
                        ({pct.toFixed(1)}%)
                      </span>
                    </div>
                    <div className="w-full bg-slate-100 dark:bg-slate-800 h-2 rounded-full overflow-hidden">
                      <div
                        className="bg-indigo-600 h-full rounded-full transition-all duration-500"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        <div className="text-center py-20 text-slate-400 dark:text-slate-500">
          لا تتوفر بيانات حالياً. اضغط تحديث للبدء.
        </div>
      )}
    </div>
  );
}
