import React, { useMemo } from 'react';
import { motion } from 'framer-motion';
import { Users, AlertTriangle, Ban, Banknote } from 'lucide-react';
import type { Customer } from '../../../../shared/types';

import { AreaChart, Area, ResponsiveContainer } from 'recharts';
import { formatDZD } from '../../../../shared/utils/format';

interface DebtKPICardsProps {
  customers: Customer[];
}

export const DebtKPICards = ({ customers }: DebtKPICardsProps) => {
  const stats = useMemo(() => {
    let totalReceivables = 0;
    let debtorsCount = 0;
    let blacklistedCount = 0;
    let exceededLimitCount = 0;
    let nearLimitCount = 0;

    customers.forEach((c: Customer) => {
      if (c.debt > 0) {
        totalReceivables += c.debt;
        debtorsCount++;
      }
      if (c.blacklist) blacklistedCount++;
      if (c.creditLimit !== null && c.creditLimit > 0) {
        if (c.debt >= c.creditLimit) {
          exceededLimitCount++;
        } else if ((c.debt / c.creditLimit) * 100 >= 85) {
          nearLimitCount++;
        }
      }
    });

    // Deterministic sparkline trend derived from debtor amounts for React purity
    const sampleDebts = customers
      .map(c => c.debt || 0)
      .filter(d => d > 0)
      .slice(0, 10);
    const baseCurve = [20, 35, 25, 45, 30, 60, 55, 70, 65, 85];
    const trendData = baseCurve.map((fallback, idx) => ({
      val: sampleDebts[idx] !== undefined ? sampleDebts[idx] : fallback,
    }));

    return {
      totalReceivables,
      debtorsCount,
      blacklistedCount,
      exceededLimitCount,
      nearLimitCount,
      trendData,
    };
  }, [customers]);

  const cards = [
    {
      label: 'إجمالي الديون المستحقة',
      value: `${formatDZD(stats.totalReceivables)}`,
      icon: Banknote,
      bg: 'bg-gradient-to-br from-rose-50 to-rose-100/50 dark:from-rose-950/40 dark:to-rose-900/20 border-rose-200/60 dark:border-rose-800/40',
      textColor: 'text-rose-700 dark:text-rose-300',
      iconColor: 'text-rose-600 dark:text-rose-400',
      chartColor: '#e11d48',
    },
    {
      label: 'زبائن مدينون',
      value: stats.debtorsCount.toString(),
      icon: Users,
      bg: 'bg-gradient-to-br from-blue-50 to-indigo-50/50 dark:from-indigo-950/40 dark:to-indigo-900/20 border-indigo-200/60 dark:border-indigo-800/40',
      textColor: 'text-indigo-700 dark:text-indigo-300',
      iconColor: 'text-indigo-600 dark:text-indigo-400',
      chartColor: '#4f46e5',
    },
    {
      label: 'تجاوزوا سقف الائتمان',
      value: stats.exceededLimitCount.toString(),
      icon: AlertTriangle,
      bg: 'bg-gradient-to-br from-amber-50 to-orange-50/50 dark:from-amber-950/40 dark:to-amber-900/20 border-amber-200/60 dark:border-amber-800/40',
      textColor: 'text-amber-700 dark:text-amber-300',
      iconColor: 'text-amber-600 dark:text-amber-400',
      chartColor: '#d97706',
    },
    {
      label: 'في القائمة السوداء',
      value: stats.blacklistedCount.toString(),
      icon: Ban,
      bg: 'bg-gradient-to-br from-slate-100 to-slate-200/50 dark:from-slate-900/60 dark:to-slate-800/40 border-slate-300/60 dark:border-slate-700/60',
      textColor: 'text-slate-700 dark:text-slate-300',
      iconColor: 'text-slate-600 dark:text-slate-400',
      chartColor: '#475569',
    },
  ];

  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4" dir="rtl">
      {cards.map((card, i) => {
        const Icon = card.icon;
        return (
          <motion.div
            key={card.label}
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.08, type: 'spring', stiffness: 300, damping: 24 }}
            className={`relative overflow-hidden p-5 flex flex-col justify-between border rounded-2xl shadow-sm hover:shadow-md transition-shadow ${card.bg}`}
          >
            {/* Sparkline Chart Background */}
            <div className="absolute -bottom-2 left-0 right-0 h-16 opacity-20 pointer-events-none">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={stats.trendData}>
                  <Area
                    type="monotone"
                    dataKey="val"
                    stroke={card.chartColor}
                    fill={card.chartColor}
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>

            <div className="relative z-10 flex items-center justify-between mb-4">
              <span className="text-xs font-black text-slate-600 dark:text-slate-400 uppercase tracking-wider">
                {card.label}
              </span>
              <div className="p-2 rounded-xl bg-white/60 dark:bg-slate-800/60 backdrop-blur-md shadow-sm shrink-0 ms-2">
                <Icon className={`w-5 h-5 ${card.iconColor}`} />
              </div>
            </div>

            <p
              className={`relative z-10 text-2xl lg:text-3xl font-black ${card.textColor} font-mono tracking-tight drop-shadow-sm`}
            >
              {card.value}
            </p>
          </motion.div>
        );
      })}
    </div>
  );
};
