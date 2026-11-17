import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import {
  X,
  CornerDownLeft,
  User,
  Calculator,
  CheckCircle2,
  Banknote,
  Printer,
  RotateCcw,
} from 'lucide-react';
import type { Customer } from '../../../../shared/types';
import { formatDZD } from '../../../../shared/utils/format';
import { subMoney, addMoney, moneyGt } from '../../../../core/financial/money';
import { uuid } from '../../../../lib/uuid';

interface QuickPaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  customer: Customer | null;
  onConfirmPayment: (
    customerId: string | number,
    amount: number,
    idempotencyKey?: string,
    shouldPrintReceipt?: boolean
  ) => Promise<void> | void;
}

const ALGERIAN_DENOMINATIONS = [500, 1000, 2000, 5000, 10000];

export const QuickPaymentModal = ({
  isOpen,
  onClose,
  customer,
  onConfirmPayment,
}: QuickPaymentModalProps) => {
  const [cashReceived, setCashReceived] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => uuid());

  // Reset when opened
  useEffect(() => {
    if (isOpen) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCashReceived(0);
      setIsSubmitting(false);
      setIdempotencyKey(uuid());
    }
  }, [isOpen]);

  if (!isOpen || !customer) return null;

  const handleAmountChange = (val: number) => {
    setCashReceived(Math.max(0, val));
    setIdempotencyKey(uuid());
  };

  const handleAddDenomination = (d: number) => {
    handleAmountChange(cashReceived + d);
  };

  const handleConfirm = async (shouldPrint: boolean = false) => {
    if (cashReceived <= 0 || isSubmitting) return;
    setIsSubmitting(true);
    try {
      if (shouldPrint) {
        await onConfirmPayment(customer.id, cashReceived, idempotencyKey, true);
      } else {
        await onConfirmPayment(customer.id, cashReceived, idempotencyKey);
      }
      onClose();
    } catch {
      // Keep modal open and preserve cashReceived on failure
    } finally {
      setIsSubmitting(false);
    }
  };

  const cDebt = customer.debt || 0;
  const cCred = customer.creditBalance || 0;
  const remainingDebt = Math.max(0, subMoney(cDebt, cashReceived));
  const newCredit = moneyGt(cashReceived, cDebt)
    ? addMoney(cCred, subMoney(cashReceived, cDebt))
    : cCred;
  const isFullySettled = remainingDebt === 0 && cDebt > 0;
  const isConfirmDisabled = cashReceived <= 0 || isSubmitting;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-6" dir="rtl">
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="absolute inset-0 bg-slate-900/70 backdrop-blur-sm"
      />

      <motion.div
        initial={{ opacity: 0, scale: 0.94, y: 20 }}
        animate={{
          opacity: 1,
          scale: 1,
          y: 0,
          transition: { type: 'spring', damping: 28, stiffness: 340 },
        }}
        exit={{ opacity: 0, scale: 0.96, y: 16 }}
        className="relative w-full max-w-4xl bg-slate-50 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh] border border-slate-200/90 pos-modal-container"
      >
        {/* ── Header ── */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-white shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-emerald-50 text-emerald-600 border border-emerald-100">
              <Banknote size={22} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-xl font-black text-slate-800 tracking-tight">تسوية الديون</h2>
                <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-md bg-emerald-100 text-emerald-800 border border-emerald-200">
                  نقداً (كاش)
                </span>
              </div>
              <p className="text-slate-400 text-xs font-bold mt-0.5">
                أدخل المبلغ المستلم نقداً لتصفية الكريدي وتسوية حساب الزبون
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-700 rounded-full transition-all cursor-pointer"
          >
            <X size={20} />
          </button>
        </div>

        {/* ── Body ── */}
        <div className="flex flex-col md:flex-row flex-1 overflow-hidden">
          {/* RIGHT COLUMN: Settings & Input */}
          <div className="md:w-[48%] p-6 bg-white border-l border-slate-200 flex flex-col gap-5 overflow-y-auto custom-scrollbar">
            {/* Customer Widget */}
            <div className="flex flex-col gap-2">
              <h3 className="text-xs font-black text-slate-400 uppercase tracking-widest">
                معلومات الزبون
              </h3>
              <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 shadow-sm flex items-center gap-4 relative">
                <div className="w-12 h-12 bg-indigo-50 text-indigo-600 rounded-xl flex items-center justify-center shrink-0">
                  <User size={24} />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-black text-lg text-slate-800 truncate">{customer.name}</p>
                  <div className="flex items-center gap-2 mt-0.5">
                    <span className="text-xs font-bold text-slate-400 font-mono" dir="ltr">
                      {customer.phone || 'لا يوجد هاتف'}
                    </span>
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-200 text-slate-600">
                      {customer.category || 'عادي'}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Big Amount Input */}
            <div className="pt-2">
              <label className="text-sm font-black text-slate-600 mb-2 block text-center">
                المبلغ المُستلم نقداً (د.ج)
              </label>
              <div className="relative group">
                <div className="absolute inset-y-0 left-0 pl-5 flex items-center pointer-events-none">
                  <span className="text-emerald-600/40 font-black text-xl group-focus-within:text-emerald-500 transition-colors">
                    DZD
                  </span>
                </div>
                <input
                  type="number"
                  value={cashReceived || ''}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    handleAmountChange(Number(e.target.value))
                  }
                  className="w-full text-center py-6 text-5xl font-black font-digital bg-slate-50 border-2 border-slate-200 text-emerald-600 focus:bg-white focus:border-emerald-500 focus:ring-8 focus:ring-emerald-500/10 rounded-2xl outline-none transition-all shadow-inner focus:shadow-sm placeholder:text-slate-300"
                  placeholder="0"
                />
              </div>
            </div>

            {/* Algerian Cash Shortcuts */}
            <div className="flex flex-col gap-2 pt-1">
              <div className="flex items-center justify-between text-xs font-bold text-slate-500">
                <span>فئات نقدية سريعة:</span>
                {cashReceived > 0 && (
                  <button
                    type="button"
                    onClick={() => handleAmountChange(0)}
                    className="text-rose-500 hover:text-rose-700 flex items-center gap-1 cursor-pointer font-bold"
                  >
                    <RotateCcw size={12} /> مسح (0)
                  </button>
                )}
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                {ALGERIAN_DENOMINATIONS.map(d => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => handleAddDenomination(d)}
                    className="py-2 px-1 bg-slate-100 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-300 border border-slate-200 rounded-xl text-xs font-mono font-black text-slate-700 transition-all active:scale-95 cursor-pointer text-center"
                  >
                    +{d.toLocaleString('en-US')}
                  </button>
                ))}
              </div>

              {/* Debt-based Shortcuts */}
              {cDebt > 0 && (
                <div className="grid grid-cols-2 gap-2 mt-1">
                  <button
                    type="button"
                    onClick={() => handleAmountChange(Math.round(cDebt / 2))}
                    className="py-2.5 px-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs transition-colors border border-slate-200 text-center cursor-pointer"
                  >
                    نصف الكريدي ({formatDZD(Math.round(cDebt / 2))})
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAmountChange(cDebt)}
                    className="py-2.5 px-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-black text-xs transition-colors border border-emerald-200 flex items-center justify-center gap-1 cursor-pointer text-center"
                  >
                    <CheckCircle2 size={14} /> كامل الكريدي ({formatDZD(cDebt)})
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* LEFT COLUMN: Summary & Confirm */}
          <div className="md:w-[52%] p-6 bg-slate-50 flex flex-col justify-between overflow-y-auto custom-scrollbar relative">
            <div className="relative z-10 flex flex-col gap-5">
              {/* Top Status */}
              <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm flex flex-col justify-center overflow-hidden">
                <h3 className="text-xs font-bold text-slate-500 mb-3">
                  الوضعية المالية للزبون حالياً
                </h3>
                {cDebt > 0 ? (
                  <div className="bg-rose-50 p-4 rounded-xl border border-rose-100 flex items-center justify-between">
                    <div className="flex flex-col">
                      <span className="text-rose-800/80 font-bold text-xs">
                        ديون متراكمة (كريدي على الزبون)
                      </span>
                      <span className="font-black font-digital text-3xl text-rose-600 mt-1">
                        {formatDZD(cDebt)}
                      </span>
                    </div>
                  </div>
                ) : cCred > 0 ? (
                  <div className="bg-emerald-50 p-4 rounded-xl border border-emerald-100 flex items-center justify-between">
                    <div className="flex flex-col">
                      <span className="text-emerald-800/80 font-bold text-xs">
                        تسبيق متوفر (رصيد دائن للزبون)
                      </span>
                      <span className="font-black font-digital text-3xl text-emerald-600 mt-1">
                        +{formatDZD(cCred)}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 text-center">
                    <p className="font-black text-base text-slate-600">
                      الحساب مسوّى بالكامل (صفر دج)
                    </p>
                  </div>
                )}
              </div>

              {/* Smart Results Logic */}
              <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm">
                <h3 className="text-xs font-bold text-slate-500 mb-3 border-b border-slate-100 pb-2">
                  الوضعية الناتجة بعد السداد النقدي
                </h3>

                {cashReceived > 0 ? (
                  <div
                    className={`p-5 rounded-xl border ${
                      remainingDebt === 0
                        ? 'bg-emerald-50 border-emerald-200'
                        : 'bg-amber-50 border-amber-200'
                    }`}
                  >
                    <div className="flex justify-between items-center mb-4">
                      <span
                        className={`text-xs font-bold ${
                          remainingDebt === 0 ? 'text-emerald-800' : 'text-amber-800'
                        }`}
                      >
                        حالة الحساب بعد الدفع:
                      </span>
                      {isFullySettled ? (
                        <span className="text-xs font-black px-2.5 py-1 bg-emerald-200 text-emerald-800 rounded-lg flex items-center gap-1">
                          <CheckCircle2 size={13} /> تمت تصفية الكريدي
                        </span>
                      ) : remainingDebt > 0 ? (
                        <span className="text-xs font-black px-2.5 py-1 bg-amber-200 text-amber-800 rounded-lg">
                          يوجد كريدي متبقٍ
                        </span>
                      ) : newCredit > 0 ? (
                        <span className="text-xs font-black px-2.5 py-1 bg-emerald-200 text-emerald-800 rounded-lg">
                          تسبيق إضافي (دائن)
                        </span>
                      ) : null}
                    </div>

                    {remainingDebt > 0 ? (
                      <div className="flex justify-between items-baseline">
                        <span className="font-black text-rose-800 text-base">الكريدي المتبقي:</span>
                        <span className="font-black font-digital text-3xl text-rose-600 tracking-tight">
                          {formatDZD(remainingDebt)}
                        </span>
                      </div>
                    ) : (
                      <div className="flex justify-between items-baseline">
                        <span className="font-black text-emerald-800 text-base">
                          إجمالي التسبيق (دائن):
                        </span>
                        <span className="font-black font-digital text-3xl text-emerald-600 tracking-tight">
                          +{formatDZD(newCredit)}
                        </span>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-6 text-slate-400 gap-2">
                    <Calculator size={36} className="opacity-40" />
                    <p className="font-bold text-xs">أدخل المبلغ المستلم لرؤية الحساب الناتج</p>
                  </div>
                )}
              </div>
            </div>

            {/* Confirm Actions */}
            <div className="flex flex-col gap-2.5 mt-5 pt-2">
              <button
                disabled={isConfirmDisabled}
                onClick={() => handleConfirm(false)}
                className="w-full h-14 rounded-2xl font-black text-lg text-white shadow-lg transition-all active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed bg-slate-900 hover:bg-black flex items-center justify-center gap-2.5 cursor-pointer"
              >
                <CornerDownLeft size={20} className="opacity-90" />
                <span>{isSubmitting ? 'جارٍ تسجيل التسوية...' : 'تأكيد التسوية'}</span>
              </button>

              <button
                disabled={isConfirmDisabled}
                onClick={() => handleConfirm(true)}
                className="w-full h-12 rounded-xl font-bold text-sm text-emerald-800 bg-emerald-100 hover:bg-emerald-200 border border-emerald-300 shadow-sm transition-all active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer"
              >
                <Printer size={16} />
                <span>تأكيد وطباعة سند القبض</span>
              </button>
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
};
