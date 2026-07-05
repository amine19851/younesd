import React, { useMemo } from 'react';
import { motion } from 'framer-motion';
import { DollarSign, AlertCircle, Users, TrendingUp } from 'lucide-react';
import type { Supplier } from '../../../data/procurementTypes';
import { formatDZD } from '../../../shared/utils/format';

interface SupplierKPIsProps {
  suppliers: Supplier[];
}

type RecentInvoice = { status: string; amount: number };

const SupplierKPIs = React.memo(function SupplierKPIs({ suppliers }: SupplierKPIsProps) {
  const metrics = useMemo(() => {
    let totalDebt = 0;
    let overdue = 0;
    let active = 0;
    const monthlySpend = 154000;
    suppliers.forEach(sup => {
      totalDebt += sup.outstandingBalance;
      if (sup.status === 'Active') active += 1;
      if (sup.recentInvoices) {
        (sup.recentInvoices as RecentInvoice[]).forEach((inv: RecentInvoice) => {
          if (inv.status === 'Overdue') overdue += inv.amount;
        });
      }
    });
    return { totalDebt, overdue, active, monthlySpend };
  }, [suppliers]);

  const cards = [
    {
      title: 'إجمالي الديون المستحقة',
      value: `${formatDZD(metrics.totalDebt)}`,
      icon: DollarSign,
      containerClass:
        'bg-gradient-to-br from-primary to-emerald-600 backdrop-blur-2xl text-white shadow-2xl shadow-primary/20 border border-white/10 relative overflow-hidden group',
      iconClass: 'bg-white/10 text-white backdrop-blur-md shadow-inner',
      textClass: 'text-teal-50 font-medium',
      valueClass: 'text-white text-3xl tracking-tight',
      chart: (
        <div className="mt-4">
          <div className="flex justify-between text-xs text-teal-150 mb-1">
            <span>الحد الائتماني المسموح</span>
            <span>75% مستخدم</span>
          </div>
          <div className="h-1.5 w-full bg-teal-900/50 rounded-full overflow-hidden">
            <div className="h-full bg-white rounded-full" style={{ width: '75%' }}></div>
          </div>
        </div>
      ),
    },
    {
      title: 'المدفوعات المتأخرة',
      value: `${formatDZD(metrics.overdue)}`,
      icon: AlertCircle,
      containerClass:
        'bg-white/40 dark:bg-slate-900/40 backdrop-blur-2xl border border-white/60 dark:border-slate-700/50 shadow-xl shadow-slate-200/20 dark:shadow-none group relative overflow-hidden',
      iconClass: 'bg-gradient-to-br from-red-400 to-red-600 text-white shadow-md shadow-red-500/20',
      textClass: 'text-slate-500 dark:text-slate-400 font-medium',
      valueClass: 'text-slate-900 dark:text-white text-3xl tracking-tight',
      chart: (
        <div className="mt-4 flex items-center gap-2">
          <span className="flex h-2 w-2 rounded-full bg-red-500 animate-pulse"></span>
          <span className="text-xs font-bold text-red-500">يتطلب سداد فوري</span>
        </div>
      ),
    },
    {
      title: 'الموردين النشطين',
      value: metrics.active.toString(),
      icon: Users,
      containerClass:
        'bg-white/40 dark:bg-slate-900/40 backdrop-blur-2xl border border-white/60 dark:border-slate-700/50 shadow-xl shadow-slate-200/20 dark:shadow-none group relative overflow-hidden',
      iconClass:
        'bg-gradient-to-br from-emerald-400 to-emerald-600 text-white shadow-md shadow-emerald-500/20',
      textClass: 'text-slate-500 dark:text-slate-400 font-medium',
      valueClass: 'text-slate-900 dark:text-white text-3xl tracking-tight',
      chart: (
        <div className="mt-4 flex gap-1 h-4 items-end">
          {[40, 70, 45, 90, 65, 85, 100].map((h, i) => (
            <div
              key={i}
              className="flex-1 bg-emerald-100 dark:bg-emerald-900/50 rounded-t-sm"
              style={{ height: `${h}%` }}
            >
              {i === 6 && <div className="w-full h-full bg-emerald-500 rounded-t-sm"></div>}
            </div>
          ))}
        </div>
      ),
    },
    {
      title: 'الإنفاق الشهري',
      value: `${formatDZD(metrics.monthlySpend)}`,
      icon: TrendingUp,
      containerClass:
        'bg-white/40 dark:bg-slate-900/40 backdrop-blur-2xl border border-white/60 dark:border-slate-700/50 shadow-xl shadow-slate-200/20 dark:shadow-none group relative overflow-hidden',
      iconClass: 'bg-gradient-to-br from-accent to-amber-600 text-white shadow-md shadow-accent/20',
      textClass: 'text-slate-500 dark:text-slate-400 font-medium',
      valueClass: 'text-slate-900 dark:text-white text-3xl tracking-tight',
      chart: (
        <div className="mt-4 flex gap-1 h-4 items-end">
          {[30, 50, 40, 60, 80, 50, 90].map((h, i) => (
            <div
              key={i}
              className="flex-1 bg-amber-100 dark:bg-amber-900/50 rounded-t-sm"
              style={{ height: `${h}%` }}
            >
              {i === 6 && <div className="w-full h-full bg-accent rounded-t-sm"></div>}
            </div>
          ))}
        </div>
      ),
    },
  ];

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 relative z-10">
      {cards.map((card, idx) => {
        const Icon = card.icon;
        return (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: idx * 0.1, ease: 'easeOut' }}
            key={idx}
            className={`flex flex-col p-6 rounded-3xl transition-all duration-500 hover:-translate-y-2 hover:shadow-2xl ${card.containerClass}`}
          >
            {/* Animated Glow on Hover */}
            <div className="absolute inset-0 bg-white/40 opacity-0 group-hover:opacity-20 transition-opacity duration-500 mix-blend-overlay"></div>

            <div className="flex items-center gap-4 relative z-10">
              <div
                className={`p-4 rounded-2xl flex items-center justify-center transition-transform duration-500 group-hover:scale-110 group-hover:rotate-3 ${card.iconClass}`}
              >
                <Icon className="w-6 h-6" strokeWidth={2.5} />
              </div>
              <div className="flex-1">
                <p className={`text-sm ${card.textClass}`}>{card.title}</p>
                <h3 className={`font-black mt-1 ${card.valueClass}`}>{card.value}</h3>
              </div>
            </div>
            <div className="mt-2 relative z-10">{card.chart}</div>
          </motion.div>
        );
      })}
    </div>
  );
});

export default SupplierKPIs;
