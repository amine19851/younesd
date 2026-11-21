import React, { useState, useMemo, useRef } from 'react';
import type { LowStockProduct } from '../types';
import { AlertTriangle, Download, Printer, Search, X } from 'lucide-react';
import { Badge } from '../../../../shared/components/ui/Badge';
import { exportLowStockToCSV } from '../../utils/exportProductsCsv';
import { normalizeArabic } from '../../../../shared/utils/normalizeArabic';
import { useVirtualizer } from '@tanstack/react-virtual';

interface Props {
  products: LowStockProduct[];
}

export const LowStockReport = ({ products }: Props) => {
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const parentRef = useRef<HTMLDivElement>(null);

  const categories = useMemo(() => {
    const cats = new Set<string>();
    products.forEach(p => {
      if (p.category && p.category.trim()) cats.add(p.category.trim());
    });
    return Array.from(cats).sort();
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = normalizeArabic(search);
    return products.filter(p => {
      const matchesCategory = selectedCategory === 'all' || p.category === selectedCategory;
      if (!matchesCategory) return false;

      if (!q) return true;
      const normName = normalizeArabic(p.name);
      const normBarcode = normalizeArabic(p.barcode || '');
      const normCategory = normalizeArabic(p.category || '');
      return normName.includes(q) || normBarcode.includes(q) || normCategory.includes(q);
    });
  }, [products, search, selectedCategory]);

  // eslint-disable-next-line react-hooks/incompatible-library
  const rowVirtualizer = useVirtualizer({
    count: filteredProducts.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 65,
    overscan: 5,
  });

  if (products.length === 0) {
    return (
      <div className="py-12 text-center bg-emerald-50 dark:bg-emerald-950/30 rounded-2xl border border-emerald-100 dark:border-emerald-900/40">
        <p className="text-emerald-600 dark:text-emerald-400 font-bold">
          لا توجد نواقص في المخزون. جميع المنتجات أعلى من الحد الأدنى.
        </p>
      </div>
    );
  }

  const totalDeficit = filteredProducts.reduce((acc, p) => acc + (p.deficit || 0), 0);

  return (
    <div className="print-area printable-area bg-white dark:bg-slate-900 rounded-2xl border border-rose-200 dark:border-rose-900/40 shadow-sm overflow-hidden flex flex-col h-full min-h-[500px]">
      <div className="p-4 sm:p-5 border-b border-rose-100 dark:border-rose-900/50 bg-rose-50/30 dark:bg-rose-950/20 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 rounded-lg">
            <AlertTriangle size={20} />
          </div>
          <div>
            <h3 className="font-black text-rose-900 dark:text-rose-200">
              تقرير المنتجات منخفضة المخزون
            </h3>
            <p className="text-xs text-rose-600/80 dark:text-rose-400/80 font-bold">
              {filteredProducts.length === products.length
                ? `يوجد ${products.length} منتج وصل إلى الحد الأدنى أو أقل.`
                : `تمت تصفية ${filteredProducts.length} من أصل ${products.length} منتج.`}
            </p>
          </div>
        </div>

        {/* Search & Category Filter Controls */}
        <div className="flex items-center gap-2 flex-1 max-w-md mx-2 no-print">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="بحث بالاسم أو الباركود..."
              className="w-full pr-9 pl-8 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-400 transition-all font-medium text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 p-0.5 rounded-full"
                title="مسح البحث"
              >
                <X size={14} />
              </button>
            )}
          </div>

          {categories.length > 0 && (
            <select
              value={selectedCategory}
              onChange={e => setSelectedCategory(e.target.value)}
              aria-label="تصفية حسب التصنيف"
              className="py-1.5 px-3 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-400 font-medium text-slate-700 dark:text-slate-300"
            >
              <option value="all">جميع التصنيفات</option>
              {categories.map(c => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex items-center gap-2 no-print">
          <button
            onClick={() => exportLowStockToCSV(filteredProducts)}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 text-slate-700 dark:text-slate-300 rounded-xl text-xs font-bold shadow-xs transition-all"
          >
            <Download size={14} />
            تصدير CSV
          </button>
          <button
            onClick={() => window.print()}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold shadow-xs transition-all"
          >
            <Printer size={14} />
            طباعة التقرير
          </button>
        </div>
      </div>

      {/* Deficit Summary Alert */}
      {totalDeficit > 0 && (
        <div className="bg-rose-500/10 dark:bg-rose-950/30 border-b border-rose-200/50 dark:border-rose-900/50 px-4 py-2 flex items-center justify-between text-xs text-rose-800 dark:text-rose-300 font-bold shrink-0">
          <span>إجمالي العجز التراكمي في الأصناف المعروضة:</span>
          <span className="font-mono text-sm px-2 py-0.5 bg-rose-600 text-white rounded-md">
            {totalDeficit} قطعة
          </span>
        </div>
      )}

      {/* Main List Container */}
      <div className="min-w-[650px] flex flex-col flex-1 overflow-hidden">
        {/* Table Header */}
        <div
          className="flex bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 font-bold border-b border-slate-200 dark:border-slate-700 shadow-sm text-sm text-right shrink-0"
          style={{ direction: 'rtl' }}
        >
          <div className="w-[15%] p-4">باركود</div>
          <div className="w-[25%] p-4">اسم المنتج</div>
          <div className="w-[20%] p-4">الكمية الحالية (محل/مخزن)</div>
          <div className="w-[15%] p-4">الحد الأدنى</div>
          <div className="w-[25%] p-4">حالة النقص</div>
        </div>

        {/* Virtualized Table Body */}
        <div
          ref={parentRef}
          className="flex-1 w-full bg-white dark:bg-slate-900 relative overflow-y-auto scrollbar-thin scrollbar-thumb-slate-200 dark:scrollbar-thumb-slate-800"
          style={{ maxHeight: '500px' }}
        >
          {filteredProducts.length === 0 ? (
            <div className="py-16 text-center text-slate-500 dark:text-slate-400">
              <p className="font-bold text-sm">لا توجد منتجات مطابقة لمعايير البحث والفلترة.</p>
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setSelectedCategory('all');
                }}
                className="mt-2 text-xs font-bold text-rose-600 dark:text-rose-400 hover:underline"
              >
                إلغاء الفلترة والبحث
              </button>
            </div>
          ) : (
            <div
              style={{
                height: `${rowVirtualizer.getTotalSize()}px`,
                width: '100%',
                position: 'relative',
              }}
            >
              {rowVirtualizer.getVirtualItems().map(virtualRow => {
                const p = filteredProducts[virtualRow.index];
                if (!p) return null;
                const isDeficit = p.deficit > 0;

                return (
                  <div
                    key={p.id}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      height: `${virtualRow.size}px`,
                      transform: `translateY(${virtualRow.start}px)`,
                      direction: 'rtl',
                    }}
                    className="flex items-center border-b border-slate-100 dark:border-slate-800 hover:bg-rose-50/20 dark:hover:bg-rose-950/20 transition-colors text-right bg-white dark:bg-slate-900"
                  >
                    <div
                      className="w-[15%] p-4 font-mono text-xs text-slate-500 dark:text-slate-400 truncate"
                      title={p.barcode || '-'}
                    >
                      {p.barcode || '-'}
                    </div>
                    <div className="w-[25%] p-4 truncate" title={p.name}>
                      <div className="font-bold text-slate-800 dark:text-slate-100 truncate">
                        {p.name}
                      </div>
                      {p.category && (
                        <span className="text-[10px] text-slate-400 dark:text-slate-500 font-medium inline-block truncate max-w-full">
                          {p.category}
                        </span>
                      )}
                    </div>
                    <div className="w-[20%] p-4 truncate" dir="ltr">
                      <span className="font-bold text-slate-800 dark:text-slate-100">
                        {p.totalStock}
                      </span>
                      <span className="text-xs text-slate-400 dark:text-slate-500 ml-2">
                        ({p.shopStock}/{p.warehouseStock})
                      </span>
                    </div>
                    <div className="w-[15%] p-4 text-slate-500 dark:text-slate-400 font-bold truncate">
                      {p.minStock}
                    </div>
                    <div className="w-[25%] p-4 truncate">
                      <Badge
                        variant={isDeficit ? 'danger' : 'success'}
                        className="text-xs w-full justify-center text-center"
                      >
                        {isDeficit ? `ناقص (${p.deficit}) قطعة` : 'عند الحد الأدنى (0)'}
                      </Badge>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
