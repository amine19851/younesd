import React, { useMemo } from 'react';
import { TrendingDown, ShoppingCart, Building2, AlertCircle, CheckCircle2 } from 'lucide-react';
import type { Supplier } from '../../../data/procurementTypes';
import {
  calcTotalDebt,
  calcActiveSuppliers,
  calcMonthlySpend,
  calcOverdueCount,
  calcMonthlySpendTrend,
} from '../../../shared/utils/supplierUtils';
import { useStore, type AppState } from '../../../store/useStore';
import { formatDZD } from '../../../shared/utils/format';

interface Props {
  suppliers: Supplier[];
}

function SparkLine({ values }: { values: number[] }) {
  if (!values || values.length < 2) return null;
  const max = Math.max(...values, 1);
  const points = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * 80;
      const y = 24 - (v / max) * 20;
      return `${x},${y}`;
    })
    .join(' ');
  return (
    <svg width="80" height="28" className="opacity-70">
      <polyline
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
    </svg>
  );
}

const SupplierKPIStrip = React.memo(function SupplierKPIStrip({ suppliers }: Props) {
  const purchaseOrders = useStore((state: AppState) => state.purchaseOrders);
  const supplierInvoices = useStore((state: AppState) => state.supplierInvoices);

  const totalDebt = useMemo(() => calcTotalDebt(suppliers), [suppliers]);
  const { active, total } = useMemo(() => calcActiveSuppliers(suppliers), [suppliers]);
  const monthlySpend = useMemo(
    () => calcMonthlySpend(purchaseOrders, supplierInvoices),
    [purchaseOrders, supplierInvoices]
  );
  const overdueCount = useMemo(
    () => calcOverdueCount(suppliers, supplierInvoices),
    [suppliers, supplierInvoices]
  );
  const trend = useMemo(() => calcMonthlySpendTrend(purchaseOrders, 6), [purchaseOrders]);

  const prevMonthSpend = trend[trend.length - 2] || 0;
  const spendChange =
    prevMonthSpend > 0 ? Math.round(((monthlySpend - prevMonthSpend) / prevMonthSpend) * 100) : 0;

  const kpis = [
    {
      label: 'إجمالي المستحقات',
      value: formatDZD(totalDebt),
      sub: `على ${suppliers.filter(s => (s.debt || s.outstandingBalance || 0) > 0).length} موردين`,
      icon: TrendingDown,
      iconBg: 'bg-rose-100 dark:bg-rose-900/30',
      iconColor: 'text-rose-600 dark:text-rose-400',
      borderColor: 'border-rose-100 dark:border-rose-900/30',
      gradBg: 'from-white to-rose-50/40 dark:from-slate-800 dark:to-rose-900/10',
      badge:
        totalDebt > 0
          ? {
              label: 'مديونية',
              color: 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300',
            }
          : null,
      sparkColor: 'text-rose-300',
      spark: null as number[] | null,
    },
    {
      label: 'مشتريات الشهر',
      value: monthlySpend > 0 ? formatDZD(monthlySpend) : '—',
      sub:
        spendChange !== 0
          ? `${spendChange > 0 ? '+' : ''}${spendChange}% عن الشهر السابق`
          : 'أول شهر في النظام',
      icon: ShoppingCart,
      iconBg: 'bg-teal-100 dark:bg-teal-900/30',
      iconColor: 'text-primary dark:text-teal-400',
      borderColor: 'border-teal-100 dark:border-teal-900/30',
      gradBg: 'from-white to-teal-50/40 dark:from-slate-800 dark:to-teal-900/10',
      badge:
        spendChange !== 0
          ? {
              label: spendChange > 0 ? `↑ ${spendChange}%` : `↓ ${Math.abs(spendChange)}%`,
              color:
                spendChange > 0 ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700',
            }
          : null,
      sparkColor: 'text-teal-400',
      spark: trend,
    },
    {
      label: 'الموردون النشطون',
      value: `${active} / ${total}`,
      sub: `${total > 0 ? Math.round((active / total) * 100) : 0}% نسبة النشاط`,
      icon: Building2,
      iconBg: 'bg-emerald-100 dark:bg-emerald-900/30',
      iconColor: 'text-emerald-600 dark:text-emerald-400',
      borderColor: 'border-emerald-100 dark:border-emerald-900/30',
      gradBg: 'from-white to-emerald-50/40 dark:from-slate-800 dark:to-emerald-900/10',
      badge: null,
      sparkColor: 'text-emerald-400',
      spark: null as number[] | null,
    },
    {
      label: 'فواتير متأخرة',
      value: overdueCount.toString(),
      sub: overdueCount === 0 ? 'لا توجد فواتير متأخرة ✓' : `${overdueCount} فاتورة تستحق التسوية`,
      icon: overdueCount === 0 ? CheckCircle2 : AlertCircle,
      iconBg:
        overdueCount === 0
          ? 'bg-emerald-100 dark:bg-emerald-900/30'
          : 'bg-amber-100 dark:bg-amber-900/30',
      iconColor: overdueCount === 0 ? 'text-emerald-600' : 'text-amber-600',
      borderColor: overdueCount === 0 ? 'border-emerald-100' : 'border-amber-100',
      gradBg:
        overdueCount === 0
          ? 'from-white to-emerald-50/40 dark:from-slate-800 dark:to-emerald-900/10'
          : 'from-white to-amber-50/40 dark:from-slate-800 dark:to-amber-900/10',
      badge:
        overdueCount > 0 ? { label: 'يحتاج مراجعة', color: 'bg-amber-100 text-amber-700' } : null,
      sparkColor: 'text-amber-400',
      spark: null as number[] | null,
    },
  ];

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {kpis.map((kpi, i) => (
        <div
          key={i}
          className={`bg-gradient-to-br ${kpi.gradBg} border ${kpi.borderColor} rounded-2xl p-5 shadow-sm hover:shadow-md transition-all duration-300 hover:-translate-y-0.5 flex flex-col gap-3`}
        >
          <div className="flex items-center justify-between">
            <div className={`p-2.5 ${kpi.iconBg} rounded-xl`}>
              <kpi.icon className={`w-5 h-5 ${kpi.iconColor}`} />
            </div>
            {kpi.badge && (
              <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${kpi.badge.color}`}>
                {kpi.badge.label}
              </span>
            )}
          </div>
          <div>
            <p className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1">
              {kpi.label}
            </p>
            <p className="text-xl font-black text-slate-800 dark:text-white font-mono leading-none">
              {kpi.value}
            </p>
          </div>
          <div className="flex items-end justify-between">
            <p className="text-[11px] text-slate-400 dark:text-slate-500 font-semibold leading-tight flex-1">
              {kpi.sub}
            </p>
            {kpi.spark && (
              <span className={kpi.sparkColor}>
                <SparkLine values={kpi.spark} />
              </span>
            )}
          </div>
        </div>
      ))}
    </div>
  );
});

export default SupplierKPIStrip;
