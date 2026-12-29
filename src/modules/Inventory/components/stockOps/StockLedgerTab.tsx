import React, { useState, useMemo } from 'react';
import { RefreshCw, Search, AlertTriangle } from 'lucide-react';
import { normalizeArabic } from '../../../../shared/utils/normalizeArabic';

export type StockLedgerRow = {
  id: string | number;
  posting_date: string;
  productName: string;
  productBarcode: string;
  location: 'shop' | 'warehouse' | string;
  qty_change: number;
  valuation_rate?: number | null;
  valuationRateCents?: number | null;
  voucher_type: string;
  voucher_ref?: string | null;
};

interface StockLedgerTabProps {
  ledgerEntries: StockLedgerRow[];
  isLedgerLoading: boolean;
  ledgerError?: string | null;
  ledgerFilter: string;
  setLedgerFilter: (value: string) => void;
  onRefreshLedger: () => void;
}

const VOUCHER_TYPE_LABELS: Record<string, string> = {
  'POS Sale': 'بيع كاشير',
  'Sales Return': 'مرتجع مبيعات',
  'Quick Return': 'مرتجع سريع',
  'Invoice Void': 'إلغاء فاتورة',
  'Purchase Receipt': 'استلام مشتريات',
  'Supplier Return': 'مرتجع مورد',
  'Stock Reconciliation': 'تسوية جرد',
  'Stock Transfer': 'تحويل داخلي',
  'Pack/Unpack': 'تفكيك/تعبئة',
  'Initial Stock': 'رصيد افتتاحي',
  'Batch Addition': 'إضافة دفعة',
  'Batch Deletion': 'حذف دفعة',
  'Damaged Stock': 'شطب تالف',
  'Product Deletion': 'حذف صنف',
};

const formatVoucherTypeLabel = (raw?: string | null): string => {
  if (!raw) return '-';
  return VOUCHER_TYPE_LABELS[raw] ?? raw;
};

export function StockLedgerTab({
  ledgerEntries,
  isLedgerLoading,
  ledgerError,
  ledgerFilter,
  setLedgerFilter,
  onRefreshLedger,
}: StockLedgerTabProps) {
  const [locationFilter, setLocationFilter] = useState<'all' | 'shop' | 'warehouse'>('all');

  const filteredEntries = useMemo(() => {
    const q = normalizeArabic(ledgerFilter);
    return ledgerEntries.filter((row: StockLedgerRow) => {
      if (locationFilter !== 'all' && row.location !== locationFilter) return false;
      if (!q) return true;
      const voucherLabel = formatVoucherTypeLabel(row.voucher_type);
      return (
        normalizeArabic(row.productName).includes(q) ||
        normalizeArabic(row.productBarcode).includes(q) ||
        normalizeArabic(row.voucher_type).includes(q) ||
        normalizeArabic(voucherLabel).includes(q) ||
        normalizeArabic(row.voucher_ref || '').includes(q)
      );
    });
  }, [ledgerEntries, ledgerFilter, locationFilter]);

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

      {ledgerError && (
        <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-sm font-bold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{ledgerError}</span>
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500 w-5 h-5" />
          <input
            type="text"
            placeholder="تصفية الجدول باسم المنتج، الباركود، نوع الحركة أو المرجع..."
            className="w-full pe-4 ps-10 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
            value={ledgerFilter}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setLedgerFilter(e.target.value)}
          />
        </div>
        <div className="flex items-center bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-1 text-xs font-bold shrink-0">
          {(['all', 'shop', 'warehouse'] as const).map(opt => (
            <button
              key={opt}
              type="button"
              onClick={() => setLocationFilter(opt)}
              className={`px-3 py-1.5 rounded-lg transition-colors ${
                locationFilter === opt
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-700'
              }`}
            >
              {opt === 'all' ? 'الكل' : opt === 'shop' ? 'المحل' : 'المستودع'}
            </button>
          ))}
        </div>
      </div>

      {isLedgerLoading ? (
        <div className="py-20 text-center text-slate-400 dark:text-slate-500">
          جاري تحميل سجل الحركة...
        </div>
      ) : filteredEntries.length > 0 ? (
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
              {filteredEntries.map((entry: StockLedgerRow) => {
                const safeRate =
                  typeof entry.valuation_rate === 'number' && Number.isFinite(entry.valuation_rate)
                    ? entry.valuation_rate
                    : typeof entry.valuationRateCents === 'number' &&
                        Number.isFinite(entry.valuationRateCents)
                      ? entry.valuationRateCents / 100
                      : 0;
                return (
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
                      {safeRate.toLocaleString()} دج
                    </td>
                    <td className="p-3 text-center">
                      <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        {formatVoucherTypeLabel(entry.voucher_type)}
                      </span>
                    </td>
                    <td className="p-3 text-center font-mono text-xs text-slate-400 dark:text-slate-500">
                      {entry.voucher_ref || '-'}
                    </td>
                  </tr>
                );
              })}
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
