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
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/60 print:bg-transparent print:text-black print:border-gray-300">
          <Landmark className="w-3.5 h-3.5 print:hidden" />
          الخزينة المركزية (Safe)
        </span>
      );
    }
    if (src === 'bank') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800/60 print:bg-transparent print:text-black print:border-gray-300">
          <Building className="w-3.5 h-3.5 print:hidden" />
          الحساب البنكي (Bank)
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60 print:bg-transparent print:text-black print:border-gray-300">
        <Wallet className="w-3.5 h-3.5 print:hidden" />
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
          <div className="p-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400">
            <Receipt className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-black text-slate-800 dark:text-white">سند صرف مصروف</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-normal">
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
          className="print-area printable-area bg-white dark:bg-slate-900 border-2 border-dashed border-slate-200 dark:border-slate-700 print:border-black print:border-solid print:bg-white print:text-black rounded-2xl p-5 space-y-4 text-slate-800 dark:text-slate-100"
        >
          {/* ترويسة السند */}
          <div className="flex justify-between items-start border-b border-slate-100 dark:border-slate-800 print:border-black pb-3">
            <div>
              <h4 className="text-sm font-black text-slate-900 dark:text-white print:text-black">
                {shopName}
              </h4>
              <p className="text-xs font-bold text-rose-600 dark:text-rose-400 print:text-black mt-0.5">
                سند صرف نقدية / إيصال مصروف
              </p>
            </div>
            <div className="text-left font-mono text-xs">
              <span className="text-slate-400 dark:text-slate-500 print:text-black block text-[10px]">
                رقم السند:
              </span>
              <span className="font-bold text-slate-700 dark:text-slate-300 print:text-black">
                {expense.id}
              </span>
            </div>
          </div>

          {/* تفاصيل السند */}
          <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 dark:bg-slate-800/80 print:bg-transparent p-3 rounded-xl border border-slate-100 dark:border-slate-700 print:border-gray-300">
            <div>
              <span className="text-slate-400 dark:text-slate-400 print:text-black block text-[11px] font-bold">
                تاريخ وساعة الصرف:
              </span>
              <span
                className="font-mono font-bold text-slate-800 dark:text-slate-100 print:text-black"
                dir="ltr"
              >
                {expense.date}
              </span>
            </div>
            <div>
              <span className="text-slate-400 dark:text-slate-400 print:text-black block text-[11px] font-bold">
                التصنيف المحاسبي:
              </span>
              <span className="font-bold text-slate-800 dark:text-slate-100 print:text-black">
                {expense.category || 'عام'}
              </span>
            </div>
            <div>
              <span className="text-slate-400 dark:text-slate-400 print:text-black block text-[11px] font-bold">
                مصدر السداد:
              </span>
              <div className="mt-1">{getSourceBadge()}</div>
            </div>
            {expense.recipient && (
              <div>
                <span className="text-slate-400 dark:text-slate-400 print:text-black block text-[11px] font-bold">
                  المستلم / المستفيد:
                </span>
                <span className="font-bold text-slate-800 dark:text-slate-100 print:text-black">
                  {expense.recipient}
                </span>
              </div>
            )}
          </div>

          {/* المبلغ المصروف */}
          <div className="bg-rose-50/60 dark:bg-rose-950/30 print:bg-transparent border border-rose-200/60 dark:border-rose-900/40 print:border-black rounded-xl p-3.5 flex items-center justify-between">
            <div>
              <span className="text-xs text-rose-800 dark:text-rose-300 print:text-black font-bold block">
                المبلغ المنصرف رقماً:
              </span>
              <span className="text-xl font-black text-rose-600 dark:text-rose-400 print:text-black font-mono">
                {formatDZD(expense.amount)}
              </span>
            </div>
            <CheckCircle className="w-8 h-8 text-rose-400 shrink-0 print:hidden" />
          </div>

          {/* البيان والتفاصيل */}
          <div>
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400 print:text-black block mb-1">
              البيان / الغرض من الصرف:
            </span>
            <div className="p-3 bg-slate-50 dark:bg-slate-800/60 print:bg-transparent rounded-xl border border-slate-150 dark:border-slate-700 print:border-gray-300 text-xs font-bold text-slate-800 dark:text-slate-100 print:text-black min-h-[44px]">
              {expense.reference}
              {expense.notes && expense.notes !== expense.reference && (
                <span className="block text-slate-500 dark:text-slate-400 print:text-black font-normal mt-1 text-[11px]">
                  ملاحظات: {expense.notes}
                </span>
              )}
            </div>
          </div>

          {/* خانات التوقيع */}
          <div className="grid grid-cols-2 gap-4 pt-4 border-t border-slate-100 dark:border-slate-800 print:border-black text-center text-xs">
            <div className="space-y-6">
              <span className="text-slate-500 dark:text-slate-400 print:text-black font-bold block">
                توقيع المستلم
              </span>
              <div className="border-b border-dashed border-slate-300 dark:border-slate-600 print:border-black w-3/4 mx-auto pb-1 text-[10px] text-slate-400 print:text-black">
                ............................
              </div>
            </div>
            <div className="space-y-6">
              <span className="text-slate-500 dark:text-slate-400 print:text-black font-bold block">
                توقيع أمين الصندوق / المدير
              </span>
              <div className="border-b border-dashed border-slate-300 dark:border-slate-600 print:border-black w-3/4 mx-auto pb-1 text-[10px] text-slate-400 print:text-black">
                ............................
              </div>
            </div>
          </div>
        </div>

        {/* أزرار الإجراءات */}
        <div className="flex gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 no-print">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            إلغاء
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
