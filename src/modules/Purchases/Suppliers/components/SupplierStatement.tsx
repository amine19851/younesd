import React from 'react';
import { ArrowRight } from 'lucide-react';
import { formatDZD } from '../../../../shared/utils/format';
import type { SupplierStatement } from '../utils/supplierLedger';

const kindLabel: Record<string, string> = {
  invoice: 'فاتورة',
  payment: 'دفعة',
  return: 'مرتجع',
  opening_balance: 'رصيد افتتاحي',
};

export default function SupplierStatementView({
  statement,
  supplierName,
  onBack,
}: {
  statement: SupplierStatement;
  supplierName: string;
  onBack: () => void;
}) {
  const { rows, totalDebt, aging } = statement;

  const cards = [
    { k: '0-30 يوم', v: aging.d0_30, c: 'text-emerald-600' },
    { k: '31-60 يوم', v: aging.d31_60, c: 'text-amber-600' },
    { k: '61-90 يوم', v: aging.d61_90, c: 'text-orange-600' },
    { k: 'أكثر من 90', v: aging.d90_plus, c: 'text-red-600' },
  ];

  return (
    <div dir="rtl" className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold text-gray-900">كشف حساب — {supplierName}</h2>
        <button
          onClick={onBack}
          className="flex items-center gap-1 rounded-lg border px-3 py-2 text-sm hover:bg-gray-50 transition-colors"
        >
          رجوع <ArrowRight size={16} />
        </button>
      </div>

      {/* تقادم الديون */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {cards.map(c => (
          <div
            key={c.k}
            className="rounded-2xl bg-white p-4 shadow-sm border border-slate-100 flex flex-col justify-center items-center"
          >
            <p className="text-xs font-bold text-gray-500">{c.k}</p>
            <p className={`mt-1 text-lg font-mono font-black ${c.c}`}>{formatDZD(c.v)}</p>
          </div>
        ))}
      </div>

      {/* الدفتر */}
      <div className="overflow-hidden rounded-2xl bg-white shadow-sm border border-slate-100">
        <div className="overflow-x-auto">
          <table className="w-full text-right text-sm">
            <thead className="bg-slate-50 text-gray-500 border-b border-slate-100">
              <tr>
                <th className="p-4 font-bold">التاريخ</th>
                <th className="p-4 font-bold">البيان</th>
                <th className="p-4 font-bold">المبلغ</th>
                <th className="p-4 font-bold">الرصيد بعد الحركة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={4} className="p-8 text-center text-gray-400">
                    لا توجد حركات مسجلة
                  </td>
                </tr>
              ) : (
                rows.map((r, i) => {
                  const isPositive = r.kind === 'invoice';
                  return (
                    <tr key={`${r.id}-${i}`} className="hover:bg-slate-50/50 transition-colors">
                      <td className="p-4 font-mono text-gray-600">
                        {new Date(r.date).toLocaleDateString('fr-DZ')}
                      </td>
                      <td className="p-4">
                        <span className="font-bold text-gray-700">{r.label}</span>
                        <span className="text-xs text-gray-400 mr-2">
                          ({kindLabel[r.kind] || r.kind})
                        </span>
                      </td>
                      <td
                        className={`p-4 font-mono font-bold ${isPositive ? 'text-rose-600' : 'text-emerald-600'}`}
                      >
                        {isPositive ? '+' : '-'}
                        {formatDZD(Math.abs(r.amount))}
                      </td>
                      <td className="p-4 font-mono font-bold text-indigo-700 bg-indigo-50/30">
                        {formatDZD(r.runningBalance)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="bg-slate-50 p-5 flex justify-between items-center border-t border-slate-100">
          <span className="font-bold text-gray-700">الرصيد النهائي المستحق:</span>
          <span
            className={`text-xl font-mono font-black ${totalDebt > 0 ? 'text-red-600' : 'text-emerald-600'}`}
          >
            {formatDZD(totalDebt)}
          </span>
        </div>
      </div>
    </div>
  );
}
