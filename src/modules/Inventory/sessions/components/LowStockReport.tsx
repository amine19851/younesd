import React, { useState, useMemo } from 'react';
import type { LowStockProduct } from '../types';
import { AlertTriangle, Download, Printer, Search, X } from 'lucide-react';
import { Badge } from '../../../../shared/components/ui/Badge';
import { exportLowStockToCSV } from '../../utils/exportProductsCsv';
import { normalizeArabic } from '../../../../shared/utils/normalizeArabic';
import * as reactWindow from 'react-window';

type FixedSizeListProps = {
  height: number;
  itemCount: number;
  itemSize: number;
  width: number | string;
  style?: React.CSSProperties;
  className?: string;
  children: (props: { index: number; style: React.CSSProperties }) => React.ReactNode;
};

type ReactWindowModule = {
  FixedSizeList?: React.ComponentType<FixedSizeListProps>;
  default?: { FixedSizeList?: React.ComponentType<FixedSizeListProps> };
};

const reactWindowModule = reactWindow as unknown as ReactWindowModule;
const List = reactWindowModule.FixedSizeList ?? reactWindowModule.default?.FixedSizeList;

interface Props {
  products: LowStockProduct[];
}

export const LowStockReport = ({ products }: Props) => {
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');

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

  if (products.length === 0) {
    return (
      <div className="py-12 text-center bg-emerald-50 rounded-2xl border border-emerald-100">
        <p className="text-emerald-600 font-bold">
          لا توجد نواقص في المخزون. جميع المنتجات أعلى من الحد الأدنى.
        </p>
      </div>
    );
  }

  if (!List) return null;

  // Row Renderer for react-window
  const Row = ({ index, style }: { index: number; style: React.CSSProperties }) => {
    const p = filteredProducts[index];
    if (!p) return null;

    const isDeficit = p.deficit > 0;

    return (
      <div
        style={{ ...style, direction: 'rtl' }}
        className="flex items-center border-b border-slate-100 hover:bg-rose-50/20 transition-colors text-right bg-white"
      >
        <div
          className="w-[15%] p-4 font-mono text-xs text-slate-500 truncate"
          title={p.barcode || '-'}
        >
          {p.barcode || '-'}
        </div>
        <div className="w-[25%] p-4 truncate" title={p.name}>
          <div className="font-bold text-slate-800 truncate">{p.name}</div>
          {p.category && (
            <span className="text-[10px] text-slate-400 font-medium inline-block truncate max-w-full">
              {p.category}
            </span>
          )}
        </div>
        <div className="w-[20%] p-4 truncate" dir="ltr">
          <span className="font-bold text-slate-800">{p.totalStock}</span>
          <span className="text-xs text-slate-400 ml-2">
            ({p.shopStock}/{p.warehouseStock})
          </span>
        </div>
        <div className="w-[15%] p-4 text-slate-500 font-bold truncate">{p.minStock}</div>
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
  };

  const totalDeficit = filteredProducts.reduce((acc, p) => acc + (p.deficit || 0), 0);

  return (
    <div className="bg-white rounded-2xl border border-rose-200 shadow-sm overflow-hidden flex flex-col h-full min-h-[500px]">
      <div className="p-4 sm:p-5 border-b border-rose-100 bg-rose-50/30 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-rose-100 text-rose-600 rounded-lg">
            <AlertTriangle size={20} />
          </div>
          <div>
            <h3 className="font-black text-rose-900">تقرير المنتجات منخفضة المخزون</h3>
            <p className="text-xs text-rose-600/80 font-bold">
              {filteredProducts.length === products.length
                ? `يوجد ${products.length} منتج وصل إلى الحد الأدنى أو أقل.`
                : `تمت تصفية ${filteredProducts.length} من أصل ${products.length} منتج.`}
            </p>
          </div>
        </div>

        {/* Search & Category Filter Controls */}
        <div className="flex items-center gap-2 flex-1 max-w-md mx-2">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="بحث بالاسم أو الباركود..."
              className="w-full pr-9 pl-8 py-1.5 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-400 transition-all font-medium"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5 rounded-full"
                title="مسح البحث"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {categories.length > 0 && (
            <select
              value={selectedCategory}
              onChange={e => setSelectedCategory(e.target.value)}
              className="px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-400"
            >
              <option value="all">كل الفئات ({products.length})</option>
              {categories.map(c => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex items-center gap-2">
          <span className="hidden sm:inline-flex px-3 py-1.5 bg-rose-100/70 border border-rose-200 text-rose-800 rounded-xl text-xs font-black">
            إجمالي العجز: {totalDeficit} قطعة
          </span>
          <button
            type="button"
            onClick={() => exportLowStockToCSV(filteredProducts)}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-xl text-xs font-bold shadow-sm transition-all active:scale-95"
            title="تصدير لملف Excel / CSV"
          >
            <Download className="w-3.5 h-3.5 text-slate-500" />
            <span>تصدير Excel</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold shadow-sm transition-all active:scale-95 no-print"
            title="طباعة التقرير"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>طباعة</span>
          </button>
        </div>
      </div>

      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Table Header Wrapper */}
        <div
          className="flex bg-slate-50 text-slate-600 font-bold border-b border-slate-200 shadow-sm text-sm text-right shrink-0"
          style={{ direction: 'rtl' }}
        >
          <div className="w-[15%] p-4">باركود</div>
          <div className="w-[25%] p-4">اسم المنتج</div>
          <div className="w-[20%] p-4">الكمية الحالية (محل/مخزن)</div>
          <div className="w-[15%] p-4">الحد الأدنى</div>
          <div className="w-[25%] p-4">حالة النقص</div>
        </div>

        {/* Virtualized Table Body */}
        <div className="flex-1 w-full bg-white relative">
          {filteredProducts.length === 0 ? (
            <div className="py-16 text-center text-slate-500">
              <p className="font-bold text-sm">لا توجد منتجات مطابقة لمعايير البحث والفلترة.</p>
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setSelectedCategory('all');
                }}
                className="mt-2 text-xs font-bold text-rose-600 hover:underline"
              >
                إلغاء الفلترة والبحث
              </button>
            </div>
          ) : (
            <List
              height={500}
              itemCount={filteredProducts.length}
              itemSize={65}
              width="100%"
              style={{ direction: 'rtl' }}
              className="scrollbar-thin scrollbar-thumb-slate-200"
            >
              {Row}
            </List>
          )}
        </div>
      </div>
    </div>
  );
};
