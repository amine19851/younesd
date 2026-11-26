import React, { useMemo } from 'react';
import { Card } from '../../../shared/components/ui/Card';
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip } from 'recharts';
import { CreditCard, Banknote, History, Wallet } from 'lucide-react';
import { formatDZD } from '../../../shared/utils/format';
import type { ErpDocument } from '../../../shared/types';
import {
  extractPaymentInfo,
  getDocumentDinarAmount,
  isCancelledDocument,
  isCustomerReturnDocument,
  isSaleDocument,
} from '../utils/reportDocUtils';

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
      if (isCancelledDocument(doc)) continue;
      const isSale = isSaleDocument(doc);
      const isReturn = isCustomerReturnDocument(doc);
      if (!isSale && !isReturn) continue;

      const payInfo = extractPaymentInfo(doc);
      const amt = Math.abs(getDocumentDinarAmount(doc));

      if (isReturn) {
        if (payInfo.paymentMethod === 'card') {
          cardTotal -= amt;
        } else if (payInfo.paymentMethod === 'credit') {
          creditTotal -= amt;
        } else {
          cashTotal -= amt;
        }
      } else {
        cashTotal += payInfo.cashAmount;
        cardTotal += payInfo.cardAmount;
        creditTotal += payInfo.creditAmount;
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
    <Card className="p-6 !rounded-3xl flex flex-col min-h-[350px] bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-sm">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2.5">
          <div className="p-2 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 rounded-xl">
            <Wallet className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-black text-slate-800 dark:text-white text-lg">
              توزيع طرق التحصيل والسداد
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
              نسبة التحصيل النقدي مقابل البطاقات والديون في الفترة المحددة
            </p>
          </div>
        </div>
      </div>

      {isLoading ? (
        <div className="flex-1 flex items-center justify-center text-slate-400 dark:text-slate-500">
          <p className="text-xs font-bold">جاري تحليل طرق الدفع...</p>
        </div>
      ) : !hasData ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center p-6 bg-slate-50 dark:bg-slate-900/50 rounded-2xl border border-dashed border-slate-200 dark:border-slate-700">
          <Wallet className="w-10 h-10 text-slate-300 dark:text-slate-600 mb-2" />
          <h4 className="text-slate-700 dark:text-slate-200 font-bold text-sm">
            لا توجد حركات تحصيل
          </h4>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            لم تسجل مبيعات في النطاق الزمني المحدد
          </p>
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
                  className="flex items-center justify-between p-3 rounded-2xl border border-slate-100 dark:border-slate-700 hover:bg-slate-50/70 dark:hover:bg-slate-700/50 transition-colors"
                >
                  <div className="flex items-center gap-2.5">
                    <div
                      className="w-3.5 h-3.5 rounded-full"
                      style={{ backgroundColor: item.color }}
                    />
                    <div className="flex items-center gap-1.5 font-bold text-xs text-slate-700 dark:text-slate-200">
                      <Icon className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                      <span>{item.name}</span>
                    </div>
                  </div>
                  <div className="text-left flex items-center gap-2">
                    <span className="font-mono font-bold text-xs text-slate-900 dark:text-white">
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
