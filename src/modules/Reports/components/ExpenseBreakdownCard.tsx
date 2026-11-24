import React, { useMemo } from 'react';
import { Card } from '../../../shared/components/ui/Card';
import {
  Receipt,
  TrendingDown,
  CheckCircle,
  PieChart as PieIcon,
  ArrowDownRight,
} from 'lucide-react';
import { formatDZD } from '../../../shared/utils/format';
import { useStore, type AppState } from '../../../store/useStore';
import type { Expense } from '../../../shared/types/treasury';
import { getAlgiersDateKey } from '../utils/algiersDateRanges';

interface ExpenseBreakdownCardProps {
  grossProfit?: number;
  totalExpenses?: number;
  netProfit?: number;
  filters?: { from: string; to: string };
}

export function ExpenseBreakdownCard({
  grossProfit = 0,
  totalExpenses: serverTotalExpenses,
  netProfit: serverNetProfit,
  filters,
}: ExpenseBreakdownCardProps) {
  const storeExpenses = useStore((state: AppState) => state.expenses) as Expense[] | undefined;

  const { breakdown, periodExpenses, effectiveNet, expenseBurden } = useMemo(() => {
    const list = Array.isArray(storeExpenses) ? storeExpenses : [];
    const fromStr = filters?.from || '';
    const toStr = filters?.to || '';

    // Filter by date range in Africa/Algiers timezone
    const filtered = list.filter(exp => {
      if (!exp.date) return false;
      const day = getAlgiersDateKey(exp.date);
      if (fromStr && toStr) {
        return day >= fromStr && day <= toStr;
      }
      return true;
    });

    const categoryMap = new Map<string, { category: string; amount: number; count: number }>();
    let total = 0;

    for (const exp of filtered) {
      const cat = exp.category?.trim() || 'عام / تشغيل';
      const amt = Number(exp.amount || 0);
      const entry = categoryMap.get(cat) || { category: cat, amount: 0, count: 0 };
      entry.amount += amt;
      entry.count += 1;
      categoryMap.set(cat, entry);
      total += amt;
    }

    // Fallback to server expenses if local filtered expenses is 0 but server reported expenses
    const effectiveTotalExpenses =
      total > 0 ? total : serverTotalExpenses != null ? serverTotalExpenses : 0;

    const categoriesList = Array.from(categoryMap.values()).map(item => ({
      ...item,
      percentage: total > 0 ? Math.round((item.amount / total) * 100) : 0,
    }));

    categoriesList.sort((a, b) => b.amount - a.amount);

    const calculatedNet =
      serverNetProfit != null ? serverNetProfit : grossProfit - effectiveTotalExpenses;
    const burden =
      grossProfit > 0 ? Math.min(100, Math.round((effectiveTotalExpenses / grossProfit) * 100)) : 0;

    return {
      breakdown: categoriesList,
      periodExpenses: effectiveTotalExpenses,
      effectiveNet: calculatedNet,
      expenseBurden: burden,
    };
  }, [storeExpenses, filters, serverTotalExpenses, serverNetProfit, grossProfit]);

  const hasExpenses = periodExpenses > 0;

  return (
    <Card className="p-6 !rounded-3xl flex flex-col min-h-[350px] bg-white border border-slate-200 shadow-sm">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2.5">
          <div className="p-2 bg-rose-50 text-rose-600 rounded-xl">
            <Receipt className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-black text-slate-800 text-lg">هيكل المصروفات وصافي الربح</h3>
            <p className="text-xs text-slate-500 font-medium">
              توزيع التكاليف التشغيلية ومقارنتها بمجمل الأرباح لحساب صافي الدخل الفعلي
            </p>
          </div>
        </div>
      </div>

      {/* Triple Financial Metric Banner */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 bg-slate-50 border border-slate-200/80 rounded-2xl mb-4 text-xs">
        <div>
          <span className="text-slate-400 block text-[10px] font-bold">مجمل أرباح المبيعات:</span>
          <span className="font-mono font-black text-indigo-700 text-sm">
            {formatDZD(grossProfit)}
          </span>
        </div>
        <div>
          <span className="text-slate-400 block text-[10px] font-bold">
            إجمالي المصروفات التشغيلية:
          </span>
          <span className="font-mono font-black text-rose-600 text-sm flex items-center gap-1">
            <TrendingDown className="w-3.5 h-3.5" />
            {formatDZD(periodExpenses)}
          </span>
        </div>
        <div>
          <span className="text-slate-400 block text-[10px] font-bold">صافي الربح التشغيلي:</span>
          <span
            className={`font-mono font-black text-sm flex items-center gap-1 ${
              effectiveNet >= 0 ? 'text-emerald-600' : 'text-rose-700'
            }`}
          >
            <CheckCircle className="w-3.5 h-3.5" />
            {formatDZD(effectiveNet)}
          </span>
        </div>
      </div>

      {/* Expense Burden Progress */}
      {grossProfit > 0 && (
        <div className="mb-4 bg-slate-50/70 p-3 rounded-2xl border border-slate-100">
          <div className="flex justify-between items-center text-xs font-bold mb-1.5">
            <span className="text-slate-600 flex items-center gap-1">
              <ArrowDownRight className="w-3.5 h-3.5 text-rose-500" />
              نسبة استهلاك المصاريف من مجمل الربح:
            </span>
            <span
              className={`font-mono ${
                expenseBurden > 50 ? 'text-rose-600 font-black' : 'text-slate-700'
              }`}
            >
              {expenseBurden}%
            </span>
          </div>
          <div className="w-full bg-slate-200 rounded-full h-2 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-500 ${
                expenseBurden > 50
                  ? 'bg-rose-500'
                  : expenseBurden > 25
                    ? 'bg-amber-500'
                    : 'bg-emerald-500'
              }`}
              style={{ width: `${expenseBurden}%` }}
            />
          </div>
        </div>
      )}

      {/* Expense Category Breakdown List */}
      {!hasExpenses ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center p-6 bg-slate-50 rounded-2xl border border-dashed border-slate-200">
          <PieIcon className="w-10 h-10 text-slate-300 mb-2" />
          <h4 className="text-slate-700 font-bold text-sm">لا توجد مصاريف مسجلة</h4>
          <p className="text-xs text-slate-500">
            لم تسجل أي مصاريف تشغيلية خلال هذه الفترة، صافي الربح مساوٍ لمجمل الربح.
          </p>
        </div>
      ) : (
        <div className="flex-1 space-y-2.5 max-h-[220px] overflow-y-auto">
          {breakdown.map((item, idx) => (
            <div
              key={idx}
              className="p-3 bg-white border border-slate-200/90 rounded-2xl flex items-center justify-between hover:bg-slate-50/50 transition-colors"
            >
              <div className="flex items-center gap-3">
                <div className="w-7 h-7 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center font-bold text-xs">
                  {idx + 1}
                </div>
                <div>
                  <span className="text-xs font-bold text-slate-800 block">{item.category}</span>
                  <span className="text-[10px] text-slate-400 block">{item.count} سند صرف</span>
                </div>
              </div>

              <div className="text-left flex items-center gap-3">
                <span className="text-xs font-mono font-bold text-slate-700">
                  {formatDZD(item.amount)}
                </span>
                <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200 font-mono">
                  {item.percentage}%
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
