import React, { useState, useRef } from 'react';
import {
  ArrowRightLeft,
  Wallet,
  Building2,
  Landmark,
  FileCheck,
  AlertTriangle,
} from 'lucide-react';
import { Modal } from '../../../shared/components/Modal';
import { formatDZD } from '../../../shared/utils/format';
import { toast } from 'react-hot-toast';
import { useStore } from '../../../store/useStore';
import { getAlgiersYMD } from '../../Reports/utils/algiersDateRanges';

export type TransferType =
  | 'safe_deposit' // من الصندوق إلى الخزينة المركزية
  | 'safe_withdrawal' // من الخزينة المركزية إلى الصندوق
  | 'bank_deposit' // إيداع بنكي من الصندوق أو الخزينة
  | 'bank_withdrawal'; // سحب بنكي إلى الخزينة أو الصندوق

interface TreasuryTransferModalProps {
  isOpen: boolean;
  onClose: () => void;
  cashBalance: number;
  safeBalance: number;
  bankBalance: number;
  onConfirmTransfer: (params: {
    type: 'safe_deposit' | 'safe_withdrawal' | 'cash_deposit' | 'check_deposit' | 'bank_withdrawal';
    sourceAccount: 'cash' | 'safe' | 'bank';
    destinationAccount: 'cash' | 'safe' | 'bank';
    amount: number;
    notes?: string;
    method?: 'cash' | 'check';
  }) => Promise<void> | void;
}

export const TreasuryTransferModal: React.FC<TreasuryTransferModalProps> = ({
  isOpen,
  onClose,
  cashBalance,
  safeBalance,
  bankBalance,
  onConfirmTransfer,
}) => {
  const isDateLocked = useStore(state => state.isDateLocked);
  const lockDate = useStore(state => state.settings?.lockDate);
  const [transferType, setTransferType] = useState<TransferType>('safe_deposit');
  const [amountStr, setAmountStr] = useState('');
  const [notes, setNotes] = useState('');
  const [depositMethod, setDepositMethod] = useState<'cash' | 'check'>('cash');
  const [bankDepositSource, setBankDepositSource] = useState<'cash' | 'safe'>('safe');
  const [bankWithdrawalDest, setBankWithdrawalDest] = useState<'safe' | 'cash'>('safe');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isSubmittingRef = useRef(false);

  const resetForm = () => {
    setAmountStr('');
    setNotes('');
    setDepositMethod('cash');
    setBankDepositSource('safe');
    setBankWithdrawalDest('safe');
    isSubmittingRef.current = false;
    setIsSubmitting(false);
  };

  const handleClose = () => {
    resetForm();
    onClose();
  };

  // تحديد الحساب المصدر والوجهة والرصيد المتاح
  let sourceAccount: 'cash' | 'safe' | 'bank' = 'cash';
  let destinationAccount: 'cash' | 'safe' | 'bank' = 'safe';
  let availableBalance = 0;
  let sourceLabel = 'صندوق الوردية';
  let destLabel = 'الخزينة المركزية';

  if (transferType === 'safe_deposit') {
    sourceAccount = 'cash';
    destinationAccount = 'safe';
    availableBalance = cashBalance;
    sourceLabel = 'صندوق الوردية (Cash)';
    destLabel = 'الخزينة المركزية (Safe)';
  } else if (transferType === 'safe_withdrawal') {
    sourceAccount = 'safe';
    destinationAccount = 'cash';
    availableBalance = safeBalance;
    sourceLabel = 'الخزينة المركزية (Safe)';
    destLabel = 'صندوق الوردية (Cash)';
  } else if (transferType === 'bank_deposit') {
    sourceAccount = bankDepositSource;
    destinationAccount = 'bank';
    availableBalance = bankDepositSource === 'safe' ? safeBalance : cashBalance;
    sourceLabel = bankDepositSource === 'safe' ? 'الخزينة المركزية (Safe)' : 'صندوق الوردية (Cash)';
    destLabel = 'الحساب البنكي (Bank)';
  } else if (transferType === 'bank_withdrawal') {
    sourceAccount = 'bank';
    destinationAccount = bankWithdrawalDest;
    availableBalance = bankBalance;
    sourceLabel = 'الحساب البنكي (Bank)';
    destLabel = bankWithdrawalDest === 'safe' ? 'الخزينة المركزية (Safe)' : 'صندوق الوردية (Cash)';
  }

  const rawNumAmount = Number(amountStr);
  const hasFractionalCentimes =
    amountStr.trim() !== '' && Number.isFinite(rawNumAmount) && !Number.isInteger(rawNumAmount);
  const parsedAmount = Number.isInteger(rawNumAmount) && rawNumAmount > 0 ? rawNumAmount : 0;
  const isOverdraft = parsedAmount > availableBalance;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || isSubmittingRef.current) return;

    if (typeof isDateLocked === 'function' && isDateLocked(getAlgiersYMD())) {
      toast.error(
        `الفترة المحاسبية مقفلة حتى ${lockDate || ''} — لا يمكن تسجيل تحويلات مالية بتاريخ اليوم`
      );
      return;
    }

    if (hasFractionalCentimes) {
      toast.error('يرجى إدخال مبلغ صحيح بالدينار بدون كسور عشرية');
      return;
    }

    if (parsedAmount <= 0) {
      toast.error('يرجى إدخال مبلغ صحيح أكبر من الصفر');
      return;
    }

    isSubmittingRef.current = true;
    setIsSubmitting(true);
    try {
      if (isOverdraft) {
        const confirmOver = window.confirm(
          `تنبيه: المبلغ المطلوب (${formatDZD(parsedAmount)}) أكبر من الرصيد المتوفر في ${sourceLabel} (${formatDZD(availableBalance)}). هل تود المتابعة رغم ذلك؟`
        );
        if (!confirmOver) return;
      }

      let finalDocType:
        'safe_deposit' | 'safe_withdrawal' | 'cash_deposit' | 'check_deposit' | 'bank_withdrawal' =
        'safe_deposit';

      if (transferType === 'safe_deposit') finalDocType = 'safe_deposit';
      else if (transferType === 'safe_withdrawal') finalDocType = 'safe_withdrawal';
      else if (transferType === 'bank_deposit') {
        finalDocType = depositMethod === 'cash' ? 'cash_deposit' : 'check_deposit';
      } else if (transferType === 'bank_withdrawal') {
        finalDocType = 'bank_withdrawal';
      }

      await onConfirmTransfer({
        type: finalDocType,
        sourceAccount,
        destinationAccount,
        amount: parsedAmount,
        notes: notes.trim(),
        method: depositMethod,
      });

      handleClose();
    } catch {
      toast.error('حدث خطأ أثناء تسجيل المعاملة');
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={
        <div className="flex items-center gap-2">
          <div className="p-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400">
            <ArrowRightLeft className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-black text-slate-800 dark:text-white">
              تحويل مالي بين الخزائن والحسابات
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-normal">
              إدارة حركة السيولة النقدية والتحويلات الداخلية والبنكية
            </p>
          </div>
        </div>
      }
      maxWidth="max-w-xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4 pt-1">
        {/* أزرار اختيار نوع العملية */}
        <div>
          <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-2">
            نوع المعاملة المالية
          </label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setTransferType('safe_deposit');
                setAmountStr('');
              }}
              className={`p-3 rounded-xl border text-right transition-all flex flex-col gap-1 ${
                transferType === 'safe_deposit'
                  ? 'border-indigo-600 bg-indigo-50/60 dark:bg-indigo-950/40 ring-2 ring-indigo-500/20 text-indigo-900 dark:text-indigo-200'
                  : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-black">توريد للخزينة المركزية</span>
                <Landmark className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              </div>
              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                من صندوق الكاشير إلى الخزينة
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setTransferType('safe_withdrawal');
                setAmountStr('');
              }}
              className={`p-3 rounded-xl border text-right transition-all flex flex-col gap-1 ${
                transferType === 'safe_withdrawal'
                  ? 'border-indigo-600 bg-indigo-50/60 dark:bg-indigo-950/40 ring-2 ring-indigo-500/20 text-indigo-900 dark:text-indigo-200'
                  : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-black">تغذية الصندوق بالسيولة</span>
                <Wallet className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                من الخزينة إلى صندوق الوردية
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setTransferType('bank_deposit');
                setAmountStr('');
              }}
              className={`p-3 rounded-xl border text-right transition-all flex flex-col gap-1 ${
                transferType === 'bank_deposit'
                  ? 'border-blue-600 bg-blue-50/60 dark:bg-blue-950/40 ring-2 ring-blue-500/20 text-blue-900 dark:text-blue-200'
                  : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-black">إيداع في البنك</span>
                <Building2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              </div>
              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                إيداع نقدي أو شيك للحساب البنكي
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setTransferType('bank_withdrawal');
                setAmountStr('');
              }}
              className={`p-3 rounded-xl border text-right transition-all flex flex-col gap-1 ${
                transferType === 'bank_withdrawal'
                  ? 'border-amber-600 bg-amber-50/60 dark:bg-amber-950/40 ring-2 ring-amber-500/20 text-amber-900 dark:text-amber-200'
                  : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-black">سحب من البنك</span>
                <Building2 className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              </div>
              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                سحب نقدية من البنك وتغذية الخزينة
              </span>
            </button>
          </div>
        </div>

        {/* خيارات إضافية خاصة بالبنك */}
        {transferType === 'bank_deposit' && (
          <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200/80 dark:border-slate-700 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                مصدر الإيداع:
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setBankDepositSource('safe')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                    bankDepositSource === 'safe'
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  الخزينة المركزية
                </button>
                <button
                  type="button"
                  onClick={() => setBankDepositSource('cash')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                    bankDepositSource === 'cash'
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  صندوق الكاشير
                </button>
              </div>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                وسيلة الإيداع:
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setDepositMethod('cash')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                    depositMethod === 'cash'
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  إيداع نقدي
                </button>
                <button
                  type="button"
                  onClick={() => setDepositMethod('check')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                    depositMethod === 'check'
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  إيداع شيك
                </button>
              </div>
            </div>
          </div>
        )}

        {transferType === 'bank_withdrawal' && (
          <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200/80 dark:border-slate-700 flex items-center justify-between gap-3">
            <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
              جهة استلام النقدية المسحوبة:
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setBankWithdrawalDest('safe')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                  bankWithdrawalDest === 'safe'
                    ? 'bg-amber-600 text-white border-amber-600'
                    : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                }`}
              >
                الخزينة المركزية
              </button>
              <button
                type="button"
                onClick={() => setBankWithdrawalDest('cash')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                  bankWithdrawalDest === 'cash'
                    ? 'bg-amber-600 text-white border-amber-600'
                    : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                }`}
              >
                صندوق الكاشير
              </button>
            </div>
          </div>
        )}

        {/* بطاقة مسار التحويل والرصيد المتاح */}
        <div className="bg-slate-50 dark:bg-slate-800/60 p-3.5 rounded-xl border border-slate-200/80 dark:border-slate-700 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="text-right">
              <span className="text-[10px] text-slate-400 dark:text-slate-400 block font-bold">
                من حساب:
              </span>
              <span className="text-xs font-black text-slate-800 dark:text-slate-100">
                {sourceLabel}
              </span>
            </div>
            <span className="text-slate-400 dark:text-slate-500 px-1">⬅️</span>
            <div className="text-right">
              <span className="text-[10px] text-slate-400 dark:text-slate-400 block font-bold">
                إلى حساب:
              </span>
              <span className="text-xs font-black text-indigo-700 dark:text-indigo-400">
                {destLabel}
              </span>
            </div>
          </div>
          <div className="text-left">
            <span className="text-[10px] text-slate-400 dark:text-slate-400 block font-bold">
              الرصيد المتاح:
            </span>
            <span
              className={`text-xs font-black font-mono ${availableBalance >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}
            >
              {formatDZD(availableBalance)}
            </span>
          </div>
        </div>

        {/* إدخال المبلغ */}
        <div>
          <div className="flex justify-between items-center mb-1">
            <label className="text-xs font-bold text-slate-700 dark:text-slate-200">
              المبلغ المحول (د.ج) *
            </label>
            {availableBalance > 0 && (
              <button
                type="button"
                onClick={() => setAmountStr(String(Math.floor(availableBalance)))}
                className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:text-indigo-800 dark:hover:text-indigo-300 hover:underline"
              >
                تحويل كامل الرصيد
              </button>
            )}
          </div>
          <div className="relative">
            <input
              type="number"
              min="1"
              step="1"
              value={amountStr}
              onChange={e => setAmountStr(e.target.value)}
              placeholder="0"
              className="w-full pl-14 pr-4 py-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-lg font-black font-mono text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              autoFocus
            />
            <span className="absolute left-4 top-3 text-xs font-bold text-slate-400 dark:text-slate-500 pointer-events-none">
              د.ج
            </span>
          </div>

          {/* أزرار مبالغ سريعة */}
          <div className="flex gap-1.5 mt-2 overflow-x-auto pb-1">
            {[1000, 2000, 5000, 10000, 20000, 50000].map(val => (
              <button
                key={val}
                type="button"
                onClick={() => setAmountStr(String(val))}
                className="px-2.5 py-1 text-xs font-bold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg shrink-0 transition-colors"
              >
                +{val.toLocaleString('fr-FR')}
              </button>
            ))}
          </div>

          {isOverdraft && (
            <div className="mt-2 p-2 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 rounded-lg flex items-center gap-2 text-amber-800 dark:text-amber-300 text-xs">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>المبلغ المطلوب أكبر من الرصيد المتوفر في الحساب المصدر.</span>
            </div>
          )}
        </div>

        {/* ملاحظات */}
        <div>
          <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
            بيان / ملاحظات (اختياري)
          </label>
          <input
            type="text"
            value={notes}
            onChange={e => setNotes(e.target.value)}
            placeholder="مثال: توريد إيراد الفترة المسائية"
            className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        {/* أزرار الإجراءات */}
        <div className="flex gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <button
            type="button"
            onClick={handleClose}
            disabled={isSubmitting}
            className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
          >
            إلغاء
          </button>
          <button
            type="submit"
            disabled={(parsedAmount <= 0 && !hasFractionalCentimes) || isSubmitting}
            className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black shadow-sm disabled:opacity-50 transition-colors flex items-center justify-center gap-1.5"
          >
            <FileCheck className="w-4 h-4" />
            <span>{isSubmitting ? 'جاري التحويل...' : 'تأكيد المعاملة'}</span>
          </button>
        </div>
      </form>
    </Modal>
  );
};
