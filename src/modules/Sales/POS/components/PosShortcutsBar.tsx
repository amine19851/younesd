import React from 'react';
import { X } from 'lucide-react';

interface PosShortcutsBarProps {
  heldCartsCount: number;
  hasCurrentShift: boolean;
  onClose: () => void;
}

export function PosShortcutsBar({
  heldCartsCount,
  hasCurrentShift,
  onClose,
}: PosShortcutsBarProps) {
  return (
    <div
      data-testid="pos-shortcuts-bar"
      className="w-full h-6 shrink-0 bg-slate-900 border-t border-slate-800 flex items-center justify-between gap-3 px-2.5 text-[10px] text-slate-300 font-bold select-none overflow-x-auto whitespace-nowrap z-20"
    >
      <div className="flex items-center gap-2.5 shrink-0">
        <span className="flex items-center gap-1">
          <kbd className="bg-slate-800 text-emerald-400 px-1 py-0.2 rounded border border-slate-700 font-mono text-[9px]">
            Enter
          </kbd>
          <span>إتمام البيع</span>
        </span>
        <span className="text-slate-700">|</span>
        <span className="flex items-center gap-1">
          <kbd className="bg-slate-800 text-violet-400 px-1 py-0.2 rounded border border-slate-700 font-mono text-[9px]">
            F4
          </kbd>
          <span>دفع مفصّل</span>
        </span>
        <span className="text-slate-700">|</span>
        <span className="flex items-center gap-1">
          <kbd className="bg-slate-800 text-cyan-400 px-1 py-0.2 rounded border border-slate-700 font-mono text-[9px]">
            /
          </kbd>
          <span>بحث سريع</span>
        </span>
        <span className="text-slate-700">|</span>
        <span className="flex items-center gap-1">
          <kbd className="bg-slate-800 text-sky-400 px-1 py-0.2 rounded border border-slate-700 font-mono text-[9px]">
            F1/F2
          </kbd>
          <span>الكمية (+/-)</span>
        </span>
        <span className="text-slate-700">|</span>
        <span className="flex items-center gap-1">
          <kbd className="bg-slate-800 text-rose-400 px-1 py-0.2 rounded border border-slate-700 font-mono text-[9px]">
            F3
          </kbd>
          <span>وضع الإرجاع</span>
        </span>
        <span className="text-slate-700">|</span>
        <span className="flex items-center gap-1">
          <kbd className="bg-slate-800 text-indigo-400 px-1 py-0.2 rounded border border-slate-700 font-mono text-[9px]">
            F5
          </kbd>
          <span>تحديد زبون</span>
        </span>
        <span className="text-slate-700">|</span>
        <span className="flex items-center gap-1">
          <kbd className="bg-slate-800 text-purple-400 px-1 py-0.2 rounded border border-slate-700 font-mono text-[9px]">
            F6
          </kbd>
          <span>خصم السلة</span>
        </span>
        <span className="text-slate-700">|</span>
        <span className="flex items-center gap-1">
          <kbd className="bg-slate-800 text-teal-400 px-1 py-0.2 rounded border border-slate-700 font-mono text-[9px]">
            F7
          </kbd>
          <span>حركة الصندوق</span>
        </span>
        <span className="text-slate-700">|</span>
        <span className="flex items-center gap-1">
          <kbd className="bg-slate-800 text-amber-400 px-1 py-0.2 rounded border border-slate-700 font-mono text-[9px]">
            F8
          </kbd>
          <span>تعليق السلة</span>
        </span>
        <span className="text-slate-700">|</span>
        <span className="flex items-center gap-1">
          <kbd className="bg-slate-800 text-neutral-300 px-1 py-0.2 rounded border border-slate-700 font-mono text-[9px]">
            F9
          </kbd>
          <span>السلات المعلقة</span>
          {heldCartsCount > 0 && (
            <span
              data-testid="bottom-held-carts-badge"
              className="inline-flex items-center justify-center rounded-full bg-amber-500 px-1.5 py-0.2 text-[9px] font-black text-slate-950"
            >
              {heldCartsCount}
            </span>
          )}
        </span>
        <span className="text-slate-700">|</span>
        <span className="flex items-center gap-1">
          <kbd className="bg-slate-800 text-yellow-400 px-1 py-0.2 rounded border border-slate-700 font-mono text-[9px]">
            F10
          </kbd>
          <span>{hasCurrentShift ? 'إغلاق الوردية' : 'فتح وردية'}</span>
        </span>
        <span className="text-slate-700">|</span>
        <span className="flex items-center gap-1">
          <kbd className="bg-slate-800 text-red-400 px-1 py-0.2 rounded border border-slate-700 font-mono text-[9px]">
            Del
          </kbd>
          <span>حذف سلعة</span>
        </span>
        <span className="text-slate-700">|</span>
        <span className="flex items-center gap-1">
          <kbd className="bg-slate-800 text-slate-300 px-1 py-0.2 rounded border border-slate-700 font-mono text-[9px]">
            Esc
          </kbd>
          <span>إفراغ السلة</span>
        </span>
      </div>
      <button
        type="button"
        onClick={onClose}
        title="إخفاء شريط الاختصارات لتوفير مساحة إضافية"
        aria-label="إغلاق شريط الاختصارات"
        className="text-slate-400 hover:text-white p-0.5 rounded transition-colors shrink-0"
      >
        <X size={12} />
      </button>
    </div>
  );
}
