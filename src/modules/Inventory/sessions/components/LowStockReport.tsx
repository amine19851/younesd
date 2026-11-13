import React from 'react';
import type { LowStockProduct } from '../types';
import { AlertTriangle, Download, Printer } from 'lucide-react';
import { Badge } from '../../../../shared/components/ui/Badge';
import { exportLowStockToCSV } from '../../utils/exportProductsCsv';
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
    const p = products[index];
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
        <div className="w-[30%] p-4 font-bold text-slate-800 truncate" title={p.name}>
          {p.name}
        </div>
        <div className="w-[20%] p-4 truncate" dir="ltr">
          <span className="font-bold text-slate-800">{p.totalStock}</span>
          <span className="text-xs text-slate-400 ml-2">
            ({p.shopStock}/{p.warehouseStock})
          </span>
        </div>
        <div className="w-[15%] p-4 text-slate-500 font-bold truncate">{p.minStock}</div>
        <div className="w-[20%] p-4 truncate">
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

  const totalDeficit = products.reduce((acc, p) => acc + (p.deficit || 0), 0);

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
              يوجد {products.length} منتج وصل إلى الحد الأدنى أو أقل.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="hidden sm:inline-flex px-3 py-1.5 bg-rose-100/70 border border-rose-200 text-rose-800 rounded-xl text-xs font-black">
            إجمالي العجز: {totalDeficit} قطعة
          </span>
          <button
            type="button"
            onClick={() => exportLowStockToCSV(products)}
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
          <div className="w-[30%] p-4">اسم المنتج</div>
          <div className="w-[20%] p-4">الكمية الحالية (محل/مخزن)</div>
          <div className="w-[15%] p-4">الحد الأدنى</div>
          <div className="w-[20%] p-4">حالة النقص</div>
        </div>

        {/* Virtualized Table Body */}
        <div className="flex-1 w-full bg-white relative">
          <List
            height={500} // Fixed height wrapper required for virtualization (can be optimized with AutoSizer later if full-page)
            itemCount={products.length}
            itemSize={65} // Fixed row height
            width="100%"
            style={{ direction: 'rtl' }}
            className="scrollbar-thin scrollbar-thumb-slate-200"
          >
            {Row}
          </List>
        </div>
      </div>
    </div>
  );
};
