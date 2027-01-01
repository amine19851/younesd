import React, { useRef } from 'react';
import { useNewSessionStore, type NewSessionState } from '../store/useNewSessionStore';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Trash2 } from 'lucide-react';
import { Badge } from '../../../../shared/components/ui/Badge';
import { isLikelyScannerKeyEvent } from '../../../../shared/utils/normalizeArabic';

const formatDZD = (num: number) => {
  return new Intl.NumberFormat('ar-DZ', {
    style: 'currency',
    currency: 'DZD',
    minimumFractionDigits: 0,
  }).format(num);
};

export const CountTable: React.FC = () => {
  const draft = useNewSessionStore((state: NewSessionState) => state.draft);
  const updateCount = useNewSessionStore((state: NewSessionState) => state.updateCount);
  const removeRow = useNewSessionStore((state: NewSessionState) => state.removeRow);
  const parentRef = useRef<HTMLDivElement>(null);
  const scannerBurstRef = useRef<{ lastTs: number; rapidCount: number; preBurstValue: number }>({
    lastTs: 0,
    rapidCount: 0,
    preBurstValue: 0,
  });

  const handleNumberInputKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>,
    productId: number | string,
    field: 'countedShop' | 'countedWarehouse',
    currentValue: number
  ) => {
    const now = performance.now();
    if (isLikelyScannerKeyEvent(e)) {
      const delta = now - scannerBurstRef.current.lastTs;
      if (delta > 0 && delta < 55) {
        scannerBurstRef.current.rapidCount += 1;
      } else {
        scannerBurstRef.current.rapidCount = 1;
        scannerBurstRef.current.preBurstValue = currentValue;
      }
      scannerBurstRef.current.lastTs = now;
      if (scannerBurstRef.current.rapidCount >= 6) {
        e.preventDefault();
        void updateCount(productId, field, scannerBurstRef.current.preBurstValue);
      }
    } else if (e.key === 'Enter' && scannerBurstRef.current.rapidCount >= 5) {
      e.preventDefault();
      void updateCount(productId, field, scannerBurstRef.current.preBurstValue);
      scannerBurstRef.current.rapidCount = 0;
    } else {
      scannerBurstRef.current.rapidCount = 0;
    }
  };

  const rows = draft?.rows ?? [];
  const locationScope = draft?.locationScope ?? 'both';

  // eslint-disable-next-line react-hooks/incompatible-library
  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 72,
    overscan: 5,
  });

  if (!draft || rows.length === 0) {
    return (
      <div className="py-20 text-center bg-slate-50 dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-800 rounded-3xl">
        <p className="text-slate-500 dark:text-slate-300 font-bold text-lg">
          لم يتم إضافة أي منتج للجرد بعد.
        </p>
        <p className="text-slate-400 dark:text-slate-500 mt-2">
          استخدم حقل البحث أعلاه أو امسح الباركود لإضافة المنتجات.
        </p>
      </div>
    );
  }

  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-x-auto flex flex-col h-[600px]">
      <div className="min-w-[750px] flex flex-col flex-1">
        {/* Table Header Wrapper */}
        <div
          className="flex bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 font-bold border-b border-slate-200 dark:border-slate-700 shadow-sm text-sm text-right shrink-0"
          style={{ direction: 'rtl' }}
        >
          <div className="w-[25%] p-4">المنتج والباركود</div>
          <div className="w-[15%] p-4">الكمية السابقة</div>
          <div className="w-[15%] p-4 text-center text-indigo-700 dark:text-indigo-400">
            جرد المحل
          </div>
          <div className="w-[15%] p-4 text-center text-indigo-700 dark:text-indigo-400">
            جرد المخزن
          </div>
          <div className="w-[10%] p-4 text-center">الفرق (قطعة)</div>
          <div className="w-[15%] p-4 text-center">فرق القيمة (بتكلفة الشراء)</div>
          <div className="w-[5%] p-4"></div>
        </div>

        {/* Virtualized Table Body */}
        <div
          ref={parentRef}
          className="flex-1 w-full bg-white dark:bg-slate-900 relative overflow-y-auto scrollbar-thin scrollbar-thumb-slate-200 dark:scrollbar-thumb-slate-800"
          style={{ maxHeight: '540px' }}
        >
          <div
            style={{
              height: `${rowVirtualizer.getTotalSize()}px`,
              width: '100%',
              position: 'relative',
            }}
          >
            {rowVirtualizer.getVirtualItems().map(virtualRow => {
              const row = rows[virtualRow.index];
              if (!row) return null;
              const diffTotal = row.diffShop + row.diffWarehouse;
              const isDeficit = diffTotal < 0;

              return (
                <div
                  key={row.productId}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: `${virtualRow.size}px`,
                    transform: `translateY(${virtualRow.start}px)`,
                    direction: 'rtl',
                  }}
                  className="flex items-center border-b border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors text-right bg-white dark:bg-slate-900 text-sm"
                >
                  {/* Name & Barcode */}
                  <div className="w-[25%] p-4 truncate">
                    <div
                      className="font-bold text-slate-800 dark:text-slate-100 truncate"
                      title={row.productName}
                    >
                      {row.productName}
                    </div>
                    <div className="font-mono text-xs text-slate-500 dark:text-slate-400 mt-1">
                      {row.barcode || '-'}
                    </div>
                  </div>

                  {/* Current (Old) Stock */}
                  <div className="w-[15%] p-4 text-slate-500 dark:text-slate-400" dir="ltr">
                    <span className="font-bold text-slate-700 dark:text-slate-300">
                      {row.oldShop + row.oldWarehouse}
                    </span>
                    <span className="text-xs ml-1">
                      ({row.oldShop}/{row.oldWarehouse})
                    </span>
                  </div>

                  {/* Counted Shop */}
                  <div className="w-[15%] p-3">
                    <input
                      type="number"
                      min="0"
                      step="any"
                      disabled={locationScope === 'warehouse'}
                      value={row.countedShop}
                      onFocus={(e: React.FocusEvent<HTMLInputElement>) => {
                        scannerBurstRef.current.preBurstValue = row.countedShop;
                        scannerBurstRef.current.rapidCount = 0;
                        e.target.select();
                      }}
                      onKeyDown={e =>
                        handleNumberInputKeyDown(e, row.productId, 'countedShop', row.countedShop)
                      }
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                        if (scannerBurstRef.current.rapidCount >= 6) return;
                        const val = e.target.value === '' ? 0 : parseFloat(e.target.value);
                        void updateCount(row.productId, 'countedShop', isNaN(val) ? 0 : val);
                      }}
                      className="w-full px-3 py-2 bg-indigo-50/50 dark:bg-indigo-950/40 border border-indigo-100 dark:border-indigo-900/60 rounded-lg text-center font-bold text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-indigo-500 outline-none disabled:opacity-40 disabled:cursor-not-allowed"
                    />
                  </div>

                  {/* Counted Warehouse */}
                  <div className="w-[15%] p-3">
                    <input
                      type="number"
                      min="0"
                      step="any"
                      disabled={locationScope === 'shop'}
                      value={row.countedWarehouse}
                      onFocus={(e: React.FocusEvent<HTMLInputElement>) => {
                        scannerBurstRef.current.preBurstValue = row.countedWarehouse;
                        scannerBurstRef.current.rapidCount = 0;
                        e.target.select();
                      }}
                      onKeyDown={e =>
                        handleNumberInputKeyDown(
                          e,
                          row.productId,
                          'countedWarehouse',
                          row.countedWarehouse
                        )
                      }
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                        if (scannerBurstRef.current.rapidCount >= 6) return;
                        const val = e.target.value === '' ? 0 : parseFloat(e.target.value);
                        void updateCount(row.productId, 'countedWarehouse', isNaN(val) ? 0 : val);
                      }}
                      className="w-full px-3 py-2 bg-indigo-50/50 dark:bg-indigo-950/40 border border-indigo-100 dark:border-indigo-900/60 rounded-lg text-center font-bold text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-indigo-500 outline-none disabled:opacity-40 disabled:cursor-not-allowed"
                    />
                  </div>

                  {/* Difference */}
                  <div className="w-[10%] p-4 text-center font-bold" dir="ltr">
                    {diffTotal === 0 ? (
                      <span className="text-slate-400 dark:text-slate-500">0</span>
                    ) : (
                      <span
                        className={
                          isDeficit
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                        }
                      >
                        {diffTotal > 0 ? '+' : ''}
                        {diffTotal}
                      </span>
                    )}
                  </div>

                  {/* Value Diff */}
                  <div className="w-[15%] p-4" dir="ltr">
                    {row.valueDiff === 0 ? (
                      <span className="text-slate-400 dark:text-slate-500 font-medium">0 د.ج</span>
                    ) : (
                      <Badge
                        variant={isDeficit ? 'danger' : 'success'}
                        className="w-full justify-center"
                      >
                        {formatDZD(row.valueDiff)}
                      </Badge>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="w-[5%] p-4 flex justify-center">
                    <button
                      onClick={() => removeRow(row.productId)}
                      className="p-2 text-slate-400 dark:text-slate-500 hover:text-rose-500 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition-colors"
                    >
                      <Trash2 size={18} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
