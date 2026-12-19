import React from 'react';
import { RefreshCw, Search } from 'lucide-react';

export type StockLedgerRow = {
  id: string | number;
  posting_date: string;
  productName: string;
  productBarcode: string;
  location: 'shop' | 'warehouse' | string;
  qty_change: number;
  valuation_rate: number;
  voucher_type: string;
  voucher_ref?: string | null;
};

interface StockLedgerTabProps {
  ledgerEntries: StockLedgerRow[];
  isLedgerLoading: boolean;
  ledgerFilter: string;
  setLedgerFilter: (value: string) => void;
  onRefreshLedger: () => void;
}

export function StockLedgerTab({
  ledgerEntries,
  isLedgerLoading,
  ledgerFilter,
  setLedgerFilter,
  onRefreshLedger,
}: StockLedgerTabProps) {
  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 shadow-sm max-w-5xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100">
            دفتر قيود المخزن (Stock Ledger)
          </h2>
          <p className="text-slate-500 dark:text-slate-400 text-sm mt-1">
            سجل تفصيلي تاريخي لجميع حركات المنتجات (المبيعات، الشراء، والتسويات).
          </p>
        </div>
        <button
          onClick={onRefreshLedger}
          disabled={isLedgerLoading}
          className="p-2 border border-slate-200 dark:border-slate-700 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 disabled:opacity-50 transition-all"
          title="تحديث البيانات"
        >
          <RefreshCw className={`w-5 h-5 ${isLedgerLoading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <div className="relative">
        <Search className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500 w-5 h-5" />
        <input
          type="text"
          placeholder="تصفية الجدول باسم المنتج أو الباركود..."
          className="w-full pe-4 ps-10 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
          value={ledgerFilter}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setLedgerFilter(e.target.value)}
        />
      </div>

      {isLedgerLoading ? (
        <div className="py-20 text-center text-slate-400 dark:text-slate-500">
          جاري تحميل سجل الحركة...
        </div>
      ) : ledgerEntries.length > 0 ? (
        <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-right border-collapse">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 text-xs border-b border-slate-200 dark:border-slate-700 font-bold uppercase tracking-wider">
                <th className="p-3">التاريخ والوقت</th>
                <th className="p-3">المنتج</th>
                <th className="p-3 text-center">الموقع</th>
                <th className="p-3 text-center">كمية الحركة</th>
                <th className="p-3 text-center">سعر التكلفة</th>
                <th className="p-3 text-center">نوع الحركة</th>
                <th className="p-3 text-center">المرجع</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {ledgerEntries
                .filter(
                  (row: StockLedgerRow) =>
                    row.productName?.includes(ledgerFilter) ||
                    row.productBarcode?.includes(ledgerFilter) ||
                    row.voucher_type?.includes(ledgerFilter)
                )
                .map((entry: StockLedgerRow) => (
                  <tr key={entry.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <td className="p-3 text-xs text-slate-500 dark:text-slate-400 font-mono">
                      {new Date(entry.posting_date).toLocaleString('ar-DZ')}
                    </td>
                    <td className="p-3">
                      <span className="font-bold text-slate-800 dark:text-slate-100 block">
                        {entry.productName}
                      </span>
                      <span className="text-xs text-slate-400 dark:text-slate-500 font-mono">
                        {entry.productBarcode}
                      </span>
                    </td>
                    <td className="p-3 text-center">
                      <span
                        className={`px-2 py-0.5 rounded-lg text-xs font-bold ${
                          entry.location === 'shop'
                            ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                            : 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                        }`}
                      >
                        {entry.location === 'shop' ? 'محل' : 'مخزن'}
                      </span>
                    </td>
                    <td
                      className={`p-3 text-center font-bold font-mono ${
                        entry.qty_change > 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {entry.qty_change > 0 ? `+${entry.qty_change}` : entry.qty_change}
                    </td>
                    <td className="p-3 text-center font-mono text-slate-700 dark:text-slate-300">
                      {entry.valuation_rate.toLocaleString()} دج
                    </td>
                    <td className="p-3 text-center">
                      <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        {entry.voucher_type}
                      </span>
                    </td>
                    <td className="p-3 text-center font-mono text-xs text-slate-400 dark:text-slate-500">
                      {entry.voucher_ref || '-'}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="text-center py-20 text-slate-400 dark:text-slate-500">
          لا توجد حركات مسجلة في المخزن حالياً.
        </div>
      )}
    </div>
  );
}
