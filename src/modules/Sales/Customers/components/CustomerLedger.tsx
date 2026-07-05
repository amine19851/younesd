import React, { useMemo } from 'react';
import { motion } from 'framer-motion';
import { Clock, ArrowUpRight, Banknote, ShoppingCart } from 'lucide-react';
import type { Customer } from '../../../../shared/types';
import { formatDZD } from '../../../../shared/utils/format';
import { lineTotal } from '../../../../core/financial/money';

/**
 * ✅ ميزة خبير #4: سجل حركات الزبون (Customer Ledger)
 * يعرض تاريخ كل العمليات (شراء بالكريدي + تسديد) لزبون محدد
 * مع ملخص الرصيد. هذا ما يسأل عنه كل مول حانوت في الجزائر!
 */

export interface LedgerEntry {
  id: string;
  date: string;
  type: 'credit_sale' | 'payment';
  amount: number;
  description: string;
  balanceAfter: number;
  details?: { id: number; name: string; qty: number; price: number }[];
  documentRef?: string;
}

interface CustomerLedgerProps {
  customer: Customer;
  ledgerEntries: LedgerEntry[];
  onCollectPayment: () => void;
}

export const CustomerLedger = ({
  customer,
  ledgerEntries,
  onCollectPayment,
}: CustomerLedgerProps) => {
  const { totalPurchases, totalPayments } = useMemo(() => {
    let purchases = 0;
    let payments = 0;
    ledgerEntries.forEach((e: LedgerEntry) => {
      if (e.type === 'credit_sale') purchases += e.amount;
      else payments += e.amount;
    });
    return { totalPurchases: purchases, totalPayments: payments };
  }, [ledgerEntries]);

  return (
    <div
      className="bg-white/60 backdrop-blur-2xl border border-white/80 rounded-3xl shadow-sm overflow-hidden flex flex-col h-full"
      dir="rtl"
    >
      {/* Header */}
      <div className="p-5 border-b border-slate-100/80 bg-slate-50/40">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-lg font-black text-slate-800">{customer.name}</h3>
            <p className="text-xs font-mono text-slate-400 mt-0.5">{customer.phone}</p>
          </div>
          <button
            onClick={onCollectPayment}
            className="px-5 py-2.5 bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 text-white rounded-xl shadow-sm font-bold text-sm flex items-center gap-2 transition-all active:scale-95"
          >
            <Banknote size={18} /> تحصيل دفعة
          </button>
        </div>

        {/* Mini Stats */}
        <div className="grid grid-cols-3 gap-3">
          <div className="bg-rose-50/60 border border-rose-200/40 rounded-xl p-3 text-center">
            <p className="text-xs font-bold text-rose-500 mb-0.5">إجمالي المشتريات</p>
            <p className="text-lg font-black font-mono text-rose-700">
              {formatDZD(totalPurchases)}
            </p>
          </div>
          <div className="bg-emerald-50/60 border border-emerald-200/40 rounded-xl p-3 text-center">
            <p className="text-xs font-bold text-emerald-500 mb-0.5">إجمالي التسديدات</p>
            <p className="text-lg font-black font-mono text-emerald-700">
              {formatDZD(totalPayments)}
            </p>
          </div>
          <div className="bg-blue-50/60 border border-blue-200/40 rounded-xl p-3 text-center">
            <p className="text-xs font-bold text-blue-500 mb-0.5">الرصيد المتبقي</p>
            <p className="text-lg font-black font-mono text-blue-700">{formatDZD(customer.debt)}</p>
          </div>
        </div>
      </div>

      {/* Ledger Entries Timeline */}
      <div className="flex-1 overflow-y-auto p-5 space-y-3 custom-scrollbar">
        {ledgerEntries.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-slate-400 gap-3">
            <Clock size={48} className="opacity-20" />
            <p className="font-bold">لا توجد حركات مسجلة بعد</p>
          </div>
        ) : (
          ledgerEntries.map((entry: LedgerEntry, i: number) => {
            const isSale = entry.type === 'credit_sale';
            return (
              <motion.div
                key={entry.id}
                initial={{ opacity: 0, x: 15 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: i * 0.03 }}
                className={`flex items-center gap-4 p-4 rounded-xl border transition-colors ${
                  isSale
                    ? 'bg-rose-50/40 border-rose-100/60 hover:bg-rose-50/60'
                    : 'bg-emerald-50/40 border-emerald-100/60 hover:bg-emerald-50/60'
                }`}
              >
                <div
                  className={`p-2 rounded-xl ${isSale ? 'bg-rose-100 text-rose-600' : 'bg-emerald-100 text-emerald-600'}`}
                >
                  {isSale ? <ShoppingCart size={18} /> : <ArrowUpRight size={18} />}
                </div>
                <div className="flex-1 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-sm text-slate-800">{entry.description}</span>
                    <span
                      className={`font-black font-mono text-base ${isSale ? 'text-rose-600' : 'text-emerald-600'}`}
                    >
                      {isSale ? '+' : '-'}
                      {formatDZD(entry.amount)}
                    </span>
                  </div>

                  {isSale && entry.details && entry.details.length > 0 && (
                    <div className="bg-white/50 rounded-lg p-2 border border-rose-100 space-y-1">
                      <p className="text-[10px] font-bold text-slate-400 mb-1">تفاصيل السلة:</p>
                      {entry.details.map(
                        (item: NonNullable<LedgerEntry['details']>[number], idx: number) => (
                          <div
                            key={idx}
                            className="flex justify-between text-xs font-semibold text-slate-600"
                          >
                            <span>
                              {item.name || 'منتج غير معروف'} (×{item.qty})
                            </span>
                            <span>{formatDZD(lineTotal(item.price, item.qty))}</span>
                          </div>
                        )
                      )}
                    </div>
                  )}

                  <div className="flex items-center justify-between mt-1 border-t border-slate-100/50 pt-1.5">
                    <span className="text-xs text-slate-400 font-mono">{entry.date}</span>
                    <span className="text-xs font-bold text-slate-500">
                      الرصيد: {formatDZD(entry.balanceAfter)}
                    </span>
                  </div>
                </div>
              </motion.div>
            );
          })
        )}
      </div>
    </div>
  );
};
