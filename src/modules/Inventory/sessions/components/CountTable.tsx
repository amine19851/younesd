import React, { useState } from 'react';
import { useNewSessionStore, type NewSessionState } from '../store/useNewSessionStore';
import * as reactWindow from 'react-window';
import { Trash2 } from 'lucide-react';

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
import { Badge } from '../../../../shared/components/ui/Badge';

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

  const [activeInput, setActiveInput] = useState<{
    id: number;
    field: 'countedShop' | 'countedWarehouse';
  } | null>(null);

  if (!draft || draft.rows.length === 0) {
    return (
      <div className="py-20 text-center bg-slate-50 border border-dashed border-slate-300 rounded-3xl">
        <p className="text-slate-500 font-bold text-lg">لم يتم إضافة أي منتج للجرد بعد.</p>
        <p className="text-slate-400 mt-2">
          استخدم حقل البحث أعلاه أو امسح الباركود لإضافة المنتجات.
        </p>
      </div>
    );
  }

  if (!List) return null;

  const Row = ({ index, style }: { index: number; style: React.CSSProperties }) => {
    const row = draft.rows[index];
    if (!row) return null;
    const diffTotal = row.diffShop + row.diffWarehouse;
    const isDeficit = diffTotal < 0;

    return (
      <div
        style={{ ...style, direction: 'rtl' }}
        className="flex items-center border-b border-slate-100 hover:bg-slate-50 transition-colors text-right bg-white text-sm"
      >
        {/* Name & Barcode */}
        <div className="w-[25%] p-4 truncate">
          <div className="font-bold text-slate-800 truncate" title={row.productName}>
            {row.productName}
          </div>
          <div className="font-mono text-xs text-slate-500 mt-1">{row.barcode || '-'}</div>
        </div>

        {/* Current (Old) Stock */}
        <div className="w-[15%] p-4 text-slate-500" dir="ltr">
          <span className="font-bold text-slate-700">{row.oldShop + row.oldWarehouse}</span>
          <span className="text-xs ml-1">
            ({row.oldShop}/{row.oldWarehouse})
          </span>
        </div>

        {/* Counted Shop */}
        <div className="w-[15%] p-3">
          <input
            type="number"
            min="0"
            value={
              activeInput?.id === row.productId && activeInput?.field === 'countedShop'
                ? undefined
                : row.countedShop
            }
            onFocus={(e: React.FocusEvent<HTMLInputElement>) => {
              setActiveInput({ id: row.productId, field: 'countedShop' });
              e.target.select();
            }}
            onBlur={() => setActiveInput(null)}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
              updateCount(row.productId, 'countedShop', parseInt(e.target.value) || 0)
            }
            className="w-full px-3 py-2 bg-indigo-50/50 border border-indigo-100 rounded-lg text-center font-bold focus:ring-2 focus:ring-indigo-500 outline-none"
          />
        </div>

        {/* Counted Warehouse */}
        <div className="w-[15%] p-3">
          <input
            type="number"
            min="0"
            value={
              activeInput?.id === row.productId && activeInput?.field === 'countedWarehouse'
                ? undefined
                : row.countedWarehouse
            }
            onFocus={(e: React.FocusEvent<HTMLInputElement>) => {
              setActiveInput({ id: row.productId, field: 'countedWarehouse' });
              e.target.select();
            }}
            onBlur={() => setActiveInput(null)}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
              updateCount(row.productId, 'countedWarehouse', parseInt(e.target.value) || 0)
            }
            className="w-full px-3 py-2 bg-indigo-50/50 border border-indigo-100 rounded-lg text-center font-bold focus:ring-2 focus:ring-indigo-500 outline-none"
          />
        </div>

        {/* Difference */}
        <div className="w-[10%] p-4 text-center font-bold" dir="ltr">
          {diffTotal === 0 ? (
            <span className="text-slate-400">0</span>
          ) : (
            <span className={isDeficit ? 'text-rose-600' : 'text-emerald-600'}>
              {diffTotal > 0 ? '+' : ''}
              {diffTotal}
            </span>
          )}
        </div>

        {/* Value Diff */}
        <div className="w-[15%] p-4" dir="ltr">
          {row.valueDiff === 0 ? (
            <span className="text-slate-400 font-medium">0 د.ج</span>
          ) : (
            <Badge variant={isDeficit ? 'danger' : 'success'} className="w-full justify-center">
              {formatDZD(row.valueDiff)}
            </Badge>
          )}
        </div>

        {/* Actions */}
        <div className="w-[5%] p-4 flex justify-center">
          <button
            onClick={() => removeRow(row.productId)}
            className="p-2 text-slate-300 hover:text-rose-500 hover:bg-rose-50 rounded-lg transition-colors"
          >
            <Trash2 size={18} />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-x-auto flex flex-col h-[600px]">
      <div className="min-w-[750px] flex flex-col flex-1">
        {/* Table Header Wrapper */}
        <div
          className="flex bg-slate-50 text-slate-600 font-bold border-b border-slate-200 shadow-sm text-sm text-right shrink-0"
          style={{ direction: 'rtl' }}
        >
          <div className="w-[25%] p-4">المنتج والباركود</div>
          <div className="w-[15%] p-4">الكمية السابقة</div>
          <div className="w-[15%] p-4 text-center text-indigo-700">جرد المحل</div>
          <div className="w-[15%] p-4 text-center text-indigo-700">جرد المخزن</div>
          <div className="w-[10%] p-4 text-center">الفرق (قطعة)</div>
          <div className="w-[15%] p-4 text-center">فرق القيمة (بتكلفة الشراء)</div>
          <div className="w-[5%] p-4"></div>
        </div>

        {/* Virtualized Table Body */}
        <div className="flex-1 w-full bg-white relative">
          <List
            height={550} // Approximate remaining height
            itemCount={draft.rows.length}
            itemSize={72} // Fixed row height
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
