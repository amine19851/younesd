import React, { useState } from 'react';
import { DollarSign, CreditCard, Building, Banknote, AlertTriangle } from 'lucide-react';
import { Modal } from '../../../../shared/components/Modal';
import { formatDZD } from '../../../../shared/utils/format';
import type { Supplier } from '../../../../data/procurementTypes';
import { notify } from '../../../../shared/notify';

interface SupplierPaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  supplier: Supplier | null;
  currentBalance: number;
  onConfirmPayment: (params: {
    amount: number;
    paymentMethod: 'cash' | 'safe' | 'bank';
    reference?: string;
    notes?: string;
    allowAdvancePayment?: boolean;
  }) => Promise<void> | void;
}

export const SupplierPaymentModal: React.FC<SupplierPaymentModalProps> = ({
  isOpen,
  onClose,
  supplier,
  currentBalance,
  onConfirmPayment,
}) => {
  const [amountStr, setAmountStr] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'safe' | 'bank'>('cash');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [allowAdvancePayment, setAllowAdvancePayment] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const resetForm = () => {
    setAmountStr('');
    setPaymentMethod('cash');
    setReference('');
    setNotes('');
    setAllowAdvancePayment(false);
    setIsSubmitting(false);
  };

  const handleClose = () => {
    resetForm();
    onClose();
  };

  if (!supplier) return null;

  const numAmount = parseFloat(amountStr) || 0;
  const isOverpaying = currentBalance > 0 && numAmount > currentBalance;

  const handlePayFull = () => {
    if (currentBalance > 0) {
      setAmountStr(String(Math.round(currentBalance)));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (numAmount <= 0) {
      notify.error('يرجى إدخال مبلغ دفع صالح وأكبر من الصفر');
      return;
    }

    if (isOverpaying && !allowAdvancePayment) {
      notify.error(
        'المبلغ المدخل يتجاوز رصيد دين المورد. يرجى تفعيل خيار الدفعة المسبقة للمتابعة.'
      );
      return;
    }

    try {
      setIsSubmitting(true);
      await onConfirmPayment({
        amount: Math.round(numAmount),
        paymentMethod,
        reference: reference.trim() || undefined,
        notes: notes.trim() || undefined,
        allowAdvancePayment: isOverpaying,
      });
      resetForm();
      onClose();
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : 'تعذر تسجيل الدفعة';
      notify.error(errMsg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      maxWidth="max-w-lg"
      title={
        <div className="flex items-center gap-3 text-slate-800">
          <div className="p-2 rounded-xl bg-emerald-50 text-emerald-600">
            <DollarSign size={22} />
          </div>
          <div className="flex flex-col">
            <span className="font-bold text-base sm:text-lg">تسجيل دفعة للمورد</span>
            <span className="text-xs text-slate-500 font-normal">
              {supplier.name} — {supplier.company}
            </span>
          </div>
        </div>
      }
    >
      <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
        <div className="p-5 sm:p-6 space-y-4 flex-1 overflow-y-auto custom-scrollbar">
          {/* بطاقة الرصيد المستحق */}
          <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-4 flex items-center justify-between">
            <div>
              <span className="text-xs text-slate-500 font-bold block mb-1">
                الرصيد المستحق للمورد:
              </span>
              <span
                className={`text-xl sm:text-2xl font-mono font-black ${
                  currentBalance > 0 ? 'text-rose-600' : 'text-emerald-600'
                }`}
              >
                {formatDZD(currentBalance)}
              </span>
            </div>
            {currentBalance > 0 && (
              <button
                type="button"
                onClick={handlePayFull}
                className="text-xs font-bold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200/80 px-3 py-1.5 rounded-lg transition-colors active:scale-95"
              >
                سداد كامل الدين
              </button>
            )}
          </div>

          {/* حقل إدخال المبلغ */}
          <div>
            <label className="text-sm font-bold text-slate-700 mb-1.5 flex items-center justify-between">
              <span>
                المبلغ المدفوع (دج) <span className="text-rose-500">*</span>
              </span>
              {numAmount > 0 && (
                <span className="text-xs text-indigo-600 font-mono font-semibold">
                  {formatDZD(numAmount)}
                </span>
              )}
            </label>
            <div className="relative">
              <input
                type="number"
                step="1"
                min="1"
                required
                autoFocus
                placeholder="0"
                value={amountStr}
                onChange={e => setAmountStr(e.target.value)}
                className="w-full py-3.5 px-4 bg-slate-50/50 border border-slate-200 rounded-2xl focus:outline-none focus:ring-4 focus:ring-emerald-100 focus:border-emerald-500 transition-all font-digital text-3xl text-slate-800 text-left font-bold"
                dir="ltr"
              />
              <span className="absolute right-4 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-400 pointer-events-none">
                دج
              </span>
            </div>
          </div>

          {/* تنبيه تجاوز الدين والدفعة المسبقة */}
          {isOverpaying && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 space-y-2 text-right">
              <div className="flex items-start gap-2 text-amber-800 text-xs font-bold leading-relaxed">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  المبلغ المدخل ({formatDZD(numAmount)}) يتجاوز رصيد الدين الحالي (
                  {formatDZD(currentBalance)}).
                </span>
              </div>
              <label className="flex items-center gap-2 cursor-pointer pt-1 text-xs font-bold text-amber-900">
                <input
                  type="checkbox"
                  checked={allowAdvancePayment}
                  onChange={e => setAllowAdvancePayment(e.target.checked)}
                  className="w-4 h-4 rounded text-amber-600 focus:ring-amber-500 border-amber-300"
                />
                <span>تأكيد تسجيل الفائض كدفعة مسبقة (Advance Payment) على حساب المورد</span>
              </label>
            </div>
          )}

          {/* طريقة الدفع */}
          <div>
            <label className="text-sm font-bold text-slate-700 mb-1.5 block">
              طريقة السداد / مصدر النقد
            </label>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setPaymentMethod('cash')}
                className={`p-3 rounded-xl border text-xs font-bold flex flex-col items-center justify-center gap-1.5 transition-all active:scale-95 ${
                  paymentMethod === 'cash'
                    ? 'border-emerald-500 bg-emerald-50/60 text-emerald-800 shadow-sm'
                    : 'border-slate-200 bg-slate-50/50 text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Banknote className="w-5 h-5 text-emerald-600" />
                <span>صندوق الوردية</span>
              </button>

              <button
                type="button"
                onClick={() => setPaymentMethod('safe')}
                className={`p-3 rounded-xl border text-xs font-bold flex flex-col items-center justify-center gap-1.5 transition-all active:scale-95 ${
                  paymentMethod === 'safe'
                    ? 'border-indigo-500 bg-indigo-50/60 text-indigo-800 shadow-sm'
                    : 'border-slate-200 bg-slate-50/50 text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Building className="w-5 h-5 text-indigo-600" />
                <span>الخزينة المركزية</span>
              </button>

              <button
                type="button"
                onClick={() => setPaymentMethod('bank')}
                className={`p-3 rounded-xl border text-xs font-bold flex flex-col items-center justify-center gap-1.5 transition-all active:scale-95 ${
                  paymentMethod === 'bank'
                    ? 'border-blue-500 bg-blue-50/60 text-blue-800 shadow-sm'
                    : 'border-slate-200 bg-slate-50/50 text-slate-600 hover:bg-slate-100'
                }`}
              >
                <CreditCard className="w-5 h-5 text-blue-600" />
                <span>تحويل / شيك</span>
              </button>
            </div>
          </div>

          {/* رقم السند المرجعي والملاحظات */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-slate-600 mb-1 block">
                رقم الوصل / السند (اختياري)
              </label>
              <input
                type="text"
                placeholder="مثال: REC-9842"
                value={reference}
                onChange={e => setReference(e.target.value)}
                className="w-full py-2.5 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-semibold focus:outline-none focus:border-indigo-400"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-600 mb-1 block">
                ملاحظات أو بيان (اختياري)
              </label>
              <input
                type="text"
                placeholder="دفعة توريد بضاعة..."
                value={notes}
                onChange={e => setNotes(e.target.value)}
                className="w-full py-2.5 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:outline-none focus:border-indigo-400"
              />
            </div>
          </div>
        </div>

        {/* أزرار الإجراءات في التذييل */}
        <div className="p-4 sm:p-5 bg-slate-50 border-t border-slate-200 flex justify-end gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleClose}
            disabled={isSubmitting}
            className="px-5 py-2.5 font-bold text-sm text-slate-600 hover:bg-slate-200/80 rounded-xl transition-all active:scale-95"
          >
            إلغاء
          </button>
          <button
            type="submit"
            disabled={isSubmitting || numAmount <= 0 || (isOverpaying && !allowAdvancePayment)}
            className="px-6 py-2.5 font-bold text-sm flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl transition-all shadow-md shadow-emerald-200 active:scale-95 disabled:opacity-50 disabled:pointer-events-none"
          >
            <DollarSign size={16} />
            {isSubmitting ? 'جاري التسجيل...' : 'تأكيد تسجيل الدفعة'}
          </button>
        </div>
      </form>
    </Modal>
  );
};
