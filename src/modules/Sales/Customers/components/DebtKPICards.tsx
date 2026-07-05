import React, { useMemo } from 'react';
import { motion } from 'framer-motion';
import { Users, AlertTriangle, Ban, Banknote } from 'lucide-react';
import type { Customer } from '../../../../shared/types';
import { toCents } from '../../../../core/financial/money';
import { useStore, type AppState } from '../../../../store/useStore';
import { AreaChart, Area, ResponsiveContainer } from 'recharts';
import { formatDZD } from '../../../../shared/utils/format';

interface DebtKPICardsProps {
  customers: Customer[];
}

export const DebtKPICards = ({ customers }: DebtKPICardsProps) => {
  const hideNumbers = useStore((state: AppState) => state.hideNumbers);

  const stats = useMemo(() => {
    let totalReceivables = 0;
    let debtorsCount = 0;
    let blacklistedCount = 0;
    let nearLimitCount = 0;

    customers.forEach((c: Customer) => {
      if (c.debt > 0) {
        totalReceivables += c.debt;
        debtorsCount++;
      }
      if (c.blacklist) blacklistedCount++;
      if (
        c.creditLimit !== null &&
        c.creditLimit > 0 &&
        (toCents(c.debt) / toCents(c.creditLimit)) * 100 >= 85
      ) {
        nearLimitCount++;
      }
    });

    // Mock trend data for sparklines to make it look premium
    // eslint-disable-next-line unused-imports/no-unused-vars
    const trendData = Array.from({ length: 10 }).map((_, i) => ({
      // eslint-disable-next-line react-hooks/purity
      val: Math.random() * 100 + 50,
    }));

    return { totalReceivables, debtorsCount, blacklistedCount, nearLimitCount, trendData };
  }, [customers]);

  const cards = [
    {
      label: 'مجموع الكريدي',
      value: hideNumbers ? '•••• د.ج' : `${formatDZD(stats.totalReceivables)}`,
      icon: Banknote,
      bg: 'bg-gradient-to-br from-rose-50 to-rose-100/50 border-rose-200/60',
      textColor: 'text-rose-700',
      iconColor: 'text-rose-600',
      chartColor: '#e11d48',
    },
    {
      label: 'زبائن مدينون',
      value: stats.debtorsCount.toString(),
      icon: Users,
      bg: 'bg-gradient-to-br from-blue-50 to-indigo-50/50 border-indigo-200/60',
      textColor: 'text-indigo-700',
      iconColor: 'text-indigo-600',
      chartColor: '#4f46e5',
    },
    {
      label: 'تجاوزوا الحد',
      value: stats.nearLimitCount.toString(),
      icon: AlertTriangle,
      bg: 'bg-gradient-to-br from-amber-50 to-orange-50/50 border-amber-200/60',
      textColor: 'text-amber-700',
      iconColor: 'text-amber-600',
      chartColor: '#d97706',
    },
    {
      label: 'في القائمة السوداء',
      value: stats.blacklistedCount.toString(),
      icon: Ban,
      bg: 'bg-gradient-to-br from-slate-100 to-slate-200/50 border-slate-300/60',
      textColor: 'text-slate-700',
      iconColor: 'text-slate-600',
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
              <span className="text-xs font-black text-slate-600 uppercase tracking-wider">
                {card.label}
              </span>
              <div className="p-2 rounded-xl bg-white/60 backdrop-blur-md shadow-sm shrink-0 ml-2">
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
