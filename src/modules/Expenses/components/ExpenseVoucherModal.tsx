import React from 'react';
import { Printer, Receipt, CheckCircle, Building, Wallet, Landmark } from 'lucide-react';
import { Modal } from '../../../shared/components/Modal';
import { formatDZD } from '../../../shared/utils/format';
import type { Expense } from '../../../shared/types/treasury';

interface ExpenseVoucherModalProps {
  isOpen: boolean;
  onClose: () => void;
  expense: Expense | null;
  shopName?: string;
}

export const ExpenseVoucherModal: React.FC<ExpenseVoucherModalProps> = ({
  isOpen,
  onClose,
  expense,
  shopName = 'سوبر بوس - إدارة المتاجر ونقاط البيع',
}) => {
  if (!expense) return null;

  const handlePrint = () => {
    window.print();
  };

  const getSourceBadge = () => {
    const src = expense.paymentSource || 'cash';
    if (src === 'safe') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
          <Landmark className="w-3.5 h-3.5" />
          الخزينة المركزية (Safe)
        </span>
      );
    }
    if (src === 'bank') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200">
          <Building className="w-3.5 h-3.5" />
          الحساب البنكي (Bank)
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
        <Wallet className="w-3.5 h-3.5" />
        صندوق الوردية (Cash)
      </span>
    );
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        <div className="flex items-center gap-2">
          <div className="p-2 rounded-xl bg-rose-50 text-rose-600">
            <Receipt className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-black text-slate-800">سند صرف مصروف</h3>
            <p className="text-xs text-slate-500 font-normal">
              معاينة وطباعة سند الصرف المحاسبي المعتمد
            </p>
          </div>
        </div>
      }
      maxWidth="max-w-xl"
    >
      <div className="space-y-4 pt-1">
        {/* منطقة السند القابلة للطباعة */}
        <div
          id="expense-voucher-print"
          className="print-area printable-area bg-white border-2 border-dashed border-slate-200 rounded-2xl p-5 space-y-4 text-slate-800"
        >
          {/* ترويسة السند */}
          <div className="flex justify-between items-start border-b border-slate-100 pb-3">
            <div>
              <h4 className="text-sm font-black text-slate-900">{shopName}</h4>
              <p className="text-xs font-bold text-rose-600 mt-0.5">سند صرف نقدية / إيصال مصروف</p>
            </div>
            <div className="text-left font-mono text-xs">
              <span className="text-slate-400 block text-[10px]">رقم السند:</span>
              <span className="font-bold text-slate-700">{expense.id}</span>
            </div>
          </div>

          {/* تفاصيل السند */}
          <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 p-3 rounded-xl border border-slate-100">
            <div>
              <span className="text-slate-400 block text-[11px] font-bold">تاريخ وساعة الصرف:</span>
              <span className="font-mono font-bold text-slate-800" dir="ltr">
                {expense.date}
              </span>
            </div>
            <div>
              <span className="text-slate-400 block text-[11px] font-bold">التصنيف المحاسبي:</span>
              <span className="font-bold text-slate-800">{expense.category || 'عام'}</span>
            </div>
            <div>
              <span className="text-slate-400 block text-[11px] font-bold">مصدر السداد:</span>
              <div className="mt-1">{getSourceBadge()}</div>
            </div>
            {expense.recipient && (
              <div>
                <span className="text-slate-400 block text-[11px] font-bold">
                  المستلم / المستفيد:
                </span>
                <span className="font-bold text-slate-800">{expense.recipient}</span>
              </div>
            )}
          </div>

          {/* المبلغ المصروف */}
          <div className="bg-rose-50/60 border border-rose-200/60 rounded-xl p-3.5 flex items-center justify-between">
            <div>
              <span className="text-xs text-rose-800 font-bold block">المبلغ المنصرف رقماً:</span>
              <span className="text-xl font-black text-rose-600 font-mono">
                {formatDZD(expense.amount)}
              </span>
            </div>
            <CheckCircle className="w-8 h-8 text-rose-400 shrink-0" />
          </div>

          {/* البيان والتفاصيل */}
          <div>
            <span className="text-xs font-bold text-slate-500 block mb-1">
              البيان / الغرض من الصرف:
            </span>
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-150 text-xs font-bold text-slate-800 min-h-[44px]">
              {expense.reference}
              {expense.notes && expense.notes !== expense.reference && (
                <span className="block text-slate-500 font-normal mt-1 text-[11px]">
                  ملاحظات: {expense.notes}
                </span>
              )}
            </div>
          </div>

          {/* خانات التوقيع */}
          <div className="grid grid-cols-2 gap-4 pt-4 border-t border-slate-100 text-center text-xs">
            <div className="space-y-6">
              <span className="text-slate-500 font-bold block">توقيع المستلم</span>
              <div className="border-b border-dashed border-slate-300 w-3/4 mx-auto pb-1 text-[10px] text-slate-400">
                ............................
              </div>
            </div>
            <div className="space-y-6">
              <span className="text-slate-500 font-bold block">توقيع أمين الصندوق / المدير</span>
              <div className="border-b border-dashed border-slate-300 w-3/4 mx-auto pb-1 text-[10px] text-slate-400">
                ............................
              </div>
            </div>
          </div>
        </div>

        {/* أزرار الإجراءات */}
        <div className="flex gap-2 pt-2 border-t border-slate-100 no-print">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl border border-slate-200 text-slate-600 text-xs font-bold hover:bg-slate-50 transition-colors"
          >
            إغلاق
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black shadow-sm transition-colors flex items-center justify-center gap-1.5"
          >
            <Printer className="w-4 h-4" />
            <span>طباعة السند</span>
          </button>
        </div>
      </div>
    </Modal>
  );
};
