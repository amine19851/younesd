import React, { useMemo } from 'react';
import { Card } from '../../../shared/components/ui/Card';
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip } from 'recharts';
import { CreditCard, Banknote, History, Wallet } from 'lucide-react';
import { formatDZD } from '../../../shared/utils/format';
import type { ErpDocument } from '../../../shared/types';

interface PaymentMethodsChartProps {
  documents: ErpDocument[];
  isLoading?: boolean;
}

const COLORS = {
  cash: '#10b981', // emerald-500
  card: '#3b82f6', // blue-500
  credit: '#f59e0b', // amber-500
};

export function PaymentMethodsChart({ documents, isLoading }: PaymentMethodsChartProps) {
  const data = useMemo(() => {
    let cashTotal = 0;
    let cardTotal = 0;
    let creditTotal = 0;

    for (const doc of documents) {
      const isCancelled =
        doc.status === 'cancelled' || doc.status === 'ملغاة' || doc.isVoided === true;
      if (isCancelled) continue;

      let method = 'cash';
      if (doc.metadata) {
        try {
          const meta =
            typeof doc.metadata === 'string'
              ? JSON.parse(doc.metadata)
              : (doc.metadata as Record<string, unknown>);
          if (meta?.paymentMethod) {
            method = String(meta.paymentMethod).toLowerCase();
          }
        } catch {
          // fallback
        }
      }

      const amt = Math.abs(Number(doc.amount || 0));
      if (doc.type === 'return') {
        // Decrement from cash or respective
        cashTotal -= amt;
      } else {
        if (method === 'card') {
          cardTotal += amt;
        } else if (method === 'credit' || method === 'debt') {
          creditTotal += amt;
        } else {
          cashTotal += amt;
        }
      }
    }

    const netCash = Math.max(0, cashTotal);
    const netCard = Math.max(0, cardTotal);
    const netCredit = Math.max(0, creditTotal);
    const grandTotal = netCash + netCard + netCredit;

    return {
      items: [
        {
          name: 'دفع نقدي',
          key: 'cash',
          value: netCash,
          color: COLORS.cash,
          icon: Banknote,
          pct: grandTotal > 0 ? Math.round((netCash / grandTotal) * 100) : 0,
        },
        {
          name: 'بطاقة بنكية',
          key: 'card',
          value: netCard,
          color: COLORS.card,
          icon: CreditCard,
          pct: grandTotal > 0 ? Math.round((netCard / grandTotal) * 100) : 0,
        },
        {
          name: 'بيع بالآجل (ديون)',
          key: 'credit',
          value: netCredit,
          color: COLORS.credit,
          icon: History,
          pct: grandTotal > 0 ? Math.round((netCredit / grandTotal) * 100) : 0,
        },
      ],
      grandTotal,
    };
  }, [documents]);

  const hasData = data.grandTotal > 0;

  return (
    <Card className="p-6 !rounded-3xl flex flex-col min-h-[350px] bg-white border border-slate-200 shadow-sm">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2.5">
          <div className="p-2 bg-indigo-50 text-indigo-600 rounded-xl">
            <Wallet className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-black text-slate-800 text-lg">توزيع طرق التحصيل والسداد</h3>
            <p className="text-xs text-slate-500 font-medium">
              نسبة التحصيل النقدي مقابل البطاقات والديون في الفترة المحددة
            </p>
          </div>
        </div>
      </div>

      {isLoading ? (
        <div className="flex-1 flex items-center justify-center text-slate-400">
          <p className="text-xs font-bold">جاري تحليل طرق الدفع...</p>
        </div>
      ) : !hasData ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center p-6 bg-slate-50 rounded-2xl border border-dashed border-slate-200">
          <Wallet className="w-10 h-10 text-slate-300 mb-2" />
          <h4 className="text-slate-700 font-bold text-sm">لا توجد حركات تحصيل</h4>
          <p className="text-xs text-slate-500">لم تسجل مبيعات في النطاق الزمني المحدد</p>
        </div>
      ) : (
        <div className="flex-1 grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
          {/* Donut Chart */}
          <div className="h-56 w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={data.items}
                  cx="50%"
                  cy="50%"
                  innerRadius={55}
                  outerRadius={80}
                  paddingAngle={4}
                  dataKey="value"
                >
                  {data.items.map(entry => (
                    <Cell key={entry.key} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(value: unknown) => [formatDZD(Number(value || 0)), 'القيمة']}
                  contentStyle={{
                    borderRadius: '12px',
                    border: 'none',
                    boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)',
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>

          {/* Badges Breakdown */}
          <div className="space-y-3">
            {data.items.map(item => {
              const Icon = item.icon;
              return (
                <div
                  key={item.key}
                  className="flex items-center justify-between p-3 rounded-2xl border border-slate-100 hover:bg-slate-50/70 transition-colors"
                >
                  <div className="flex items-center gap-2.5">
                    <div
                      className="w-3.5 h-3.5 rounded-full"
                      style={{ backgroundColor: item.color }}
                    />
                    <div className="flex items-center gap-1.5 font-bold text-xs text-slate-700">
                      <Icon className="w-4 h-4 text-slate-500" />
                      <span>{item.name}</span>
                    </div>
                  </div>
                  <div className="text-left flex items-center gap-2">
                    <span className="font-mono font-bold text-xs text-slate-900">
                      {formatDZD(item.value)}
                    </span>
                    <span
                      className="px-2 py-0.5 rounded-md text-[11px] font-bold text-white"
                      style={{ backgroundColor: item.color }}
                    >
                      {item.pct}%
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </Card>
  );
}
