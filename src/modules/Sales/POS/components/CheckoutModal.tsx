import React, { useState, useEffect } from 'react';
import { formatDZD } from '../../../../shared/utils/format';
import { motion } from 'framer-motion';
import {
  X,
  Banknote,
  BookOpen,
  User,
  Search,
  Calculator,
  AlertCircle,
  ArrowLeftRight,
  Check,
  CornerDownLeft,
} from 'lucide-react';
import { Customer, CartItem } from '../../../../shared/types';
import { calculateCheckout } from '../../../../core/financial/checkoutMath';

const METHODS = [
  {
    id: 'cash',
    label: 'دفع نقدي',
    sub: 'تسليم كاش',
    icon: Banknote,
    styles: {
      border: 'border-emerald-500',
      bg: 'bg-emerald-50',
      shadow: 'shadow-emerald-500/20',
      textIcon: 'text-emerald-600',
      textLabel: 'text-emerald-900',
      bgCheck: 'bg-emerald-500',
    },
  },
  {
    id: 'credit',
    label: 'تسجيل آجل',
    sub: 'تسجيل في الدفتر',
    icon: BookOpen,
    styles: {
      border: 'border-amber-500',
      bg: 'bg-amber-50',
      shadow: 'shadow-amber-500/20',
      textIcon: 'text-amber-600',
      textLabel: 'text-amber-900',
      bgCheck: 'bg-amber-500',
    },
  },
] as const;

export interface CheckoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  cart: CartItem[];
  total: number;
  cashReceived: number;
  setCashReceived: (val: number) => void;
  paymentMethod: 'cash' | 'credit';
  setPaymentMethod: (val: 'cash' | 'credit') => void;
  onConfirmSale: (opts: { sendWhatsApp: boolean; addChangeToCredit: boolean }) => Promise<void>;
  hasCustomer: boolean;
  selectedCustomer: Customer | null;
  customers: Customer[];
  setSelectedCustomerId?: (id: string | number | null) => void;
  creditMarkupPct: number;
}

export const CheckoutModal = ({
  isOpen,
  onClose,
  total,
  cashReceived,
  setCashReceived,
  paymentMethod,
  setPaymentMethod,
  onConfirmSale,
  hasCustomer,
  selectedCustomer,
  customers,
  setSelectedCustomerId,
  creditMarkupPct = 0.05,
}: CheckoutModalProps) => {
  const [sendWhatsApp, setSendWhatsApp] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [customerSearchQuery, setCustomerSearchQuery] = useState('');
  const [addChangeToCredit, setAddChangeToCredit] = useState(true);

  const isNetReturn = total < 0;
  const isCredit = paymentMethod === 'credit';
  const cash = cashReceived || 0;

  // Sync state
  useEffect(() => {
    if (isOpen) {
      if (total === 0) setPaymentMethod('cash');
      if (paymentMethod === 'cash' && cash === 0 && total > 0) setCashReceived(0);
    }
    // Intentional omission: only sync when modal opens or cart total changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, total]);

  const mathResult = calculateCheckout({
    cartTotal: Math.abs(total),
    amountPaid: cash,
    hasCustomer: !!selectedCustomer,
    paymentMethod,
    creditMarkupPct: creditMarkupPct * 100,
    customerDebt: selectedCustomer?.debt || 0,
    customerCreditBalance: selectedCustomer?.creditBalance || 0,
  });

  const effectiveTotal = isNetReturn ? -mathResult.effectiveTotal : mathResult.effectiveTotal;

  // Excess cash routing for change/surplus when cash is paid but addChangeToCredit is checked or not
  let changeDue = mathResult.changeDue;
  let addedSurplus = mathResult.surplusToCredit;

  if (hasCustomer && selectedCustomer && !isNetReturn && total > 0 && paymentMethod === 'cash') {
    if (cash > mathResult.effectiveTotal) {
      if (addChangeToCredit) {
        addedSurplus = cash - mathResult.effectiveTotal;
        changeDue = 0;
      } else {
        changeDue = cash - mathResult.effectiveTotal;
        addedSurplus = 0;
      }
    }
  }

  // Final Balances based on logic
  // For returns, we don't recalculate finalNet accurately with the mathResult since the mathResult treats it as positive sale.

  let finalDebt = mathResult.finalDebt;
  let finalNet = mathResult.finalNet;

  if (isNetReturn && selectedCustomer) {
    const tempCred =
      (selectedCustomer.creditBalance || 0) + (isCredit ? Math.abs(effectiveTotal) : 0);
    finalDebt = selectedCustomer.debt || 0;
    finalNet = tempCred - finalDebt;
  } else if (!isNetReturn && paymentMethod === 'cash' && addedSurplus > 0) {
    const tempCred = (selectedCustomer?.creditBalance || 0) + addedSurplus;
    const tempDebt = selectedCustomer?.debt || 0;
    finalNet = tempCred - tempDebt;
  }

  // Validations
  const isCreditDisabled = isCredit && !hasCustomer;
  const isCashShort = !isCredit && total > 0 && cash < mathResult.effectiveTotal;
  const isDebtSettlementEmpty = total === 0 && cash <= 0;
  const isConfirmDisabled = isCreditDisabled || isCashShort || confirming || isDebtSettlementEmpty;

  const handleConfirm = async () => {
    setConfirming(true);
    try {
      await onConfirmSale({ sendWhatsApp, addChangeToCredit });
    } finally {
      setConfirming(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && !isConfirmDisabled) handleConfirm();
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
    // Intentional omission: handleConfirm is not memoized, onClose is stable
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, isConfirmDisabled, handleConfirm]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-6" dir="rtl">
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="absolute inset-0 bg-slate-900/80 backdrop-blur-md"
      />

      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 20 }}
        animate={{
          opacity: 1,
          scale: 1,
          y: 0,
          transition: { type: 'spring', damping: 30, stiffness: 400 },
        }}
        exit={{ opacity: 0, scale: 0.96, y: 20 }}
        className="relative w-full max-w-6xl bg-slate-100 rounded-[2.5rem] shadow-2xl overflow-hidden flex flex-col md:flex-row max-h-[90vh]"
      >
        {/* RIGHT COLUMN (INPUT & SETTINGS) */}
        <div className="md:w-[45%] bg-white p-8 flex flex-col overflow-y-auto">
          {/* Header */}
          <div className="flex justify-between items-start mb-8">
            <div>
              <h2 className="text-2xl font-black text-slate-800">
                {total === 0 ? 'تسديد ديون' : 'إتمام العملية'}
              </h2>
              <p className="text-slate-400 font-bold text-sm mt-1">
                {total === 0
                  ? 'أدخل المبلغ المستلم لتحديث الرصيد'
                  : 'اختر طريقة الدفع وأدخل المبلغ'}
              </p>
            </div>
            <button
              onClick={onClose}
              className="p-3 bg-slate-50 hover:bg-rose-50 text-slate-400 hover:text-rose-500 rounded-2xl transition-all"
            >
              <X size={20} strokeWidth={3} />
            </button>
          </div>

          {/* Customer Selection */}
          <div className="mb-6">
            {selectedCustomer ? (
              <div className="bg-indigo-50/50 p-4 rounded-3xl border border-indigo-100 flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 bg-indigo-500 text-white rounded-2xl flex items-center justify-center shadow-lg shadow-indigo-500/20">
                    <User size={24} />
                  </div>
                  <div>
                    <p className="font-black text-lg text-slate-800">{selectedCustomer.name}</p>
                    <p className="text-xs font-bold text-slate-500">
                      {selectedCustomer.phone || 'بدون هاتف'}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setSelectedCustomerId?.(null)}
                  className="text-xs font-bold text-indigo-600 hover:bg-indigo-100 px-4 py-2 rounded-xl transition-colors"
                >
                  تغيير الزبون
                </button>
              </div>
            ) : (
              <div className="relative">
                <Search
                  className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400"
                  size={20}
                />
                <input
                  type="text"
                  placeholder="ابحث لتحديد زبون (اختياري)..."
                  value={customerSearchQuery}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    setCustomerSearchQuery(e.target.value)
                  }
                  className="w-full pl-4 pr-12 py-4 bg-slate-50 border-2 border-slate-100 focus:border-indigo-500 rounded-3xl text-sm font-bold transition-all outline-none"
                />
                {customerSearchQuery && (
                  <div className="absolute top-full mt-2 w-full bg-white border border-slate-200 rounded-2xl shadow-xl z-50 max-h-48 overflow-y-auto p-2">
                    {customers
                      ?.filter((c: Customer) => c.name.includes(customerSearchQuery))
                      .map((c: Customer) => (
                        <button
                          key={c.id}
                          onClick={() => {
                            setSelectedCustomerId?.(c.id);
                            setCustomerSearchQuery('');
                          }}
                          className="w-full text-right px-4 py-3 hover:bg-slate-50 rounded-xl transition-colors flex justify-between items-center"
                        >
                          <span className="font-bold text-slate-700">{c.name}</span>
                          <span className="text-rose-500 font-black text-xs">
                            {(c.debt || 0) > 0 ? `مدين: ${formatDZD(c.debt || 0)}` : ''}
                          </span>
                        </button>
                      ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Payment Methods */}
          {total > 0 && (
            <div className="grid grid-cols-2 gap-4 mb-8">
              {METHODS.map(m => {
                const isSelected = paymentMethod === m.id;
                return (
                  <button
                    key={m.id}
                    onClick={() => setPaymentMethod(m.id as 'cash' | 'credit')}
                    className={`relative flex flex-col items-start p-5 rounded-3xl border-2 transition-all ${isSelected ? `${m.styles.border} ${m.styles.bg} shadow-lg ${m.styles.shadow}` : 'border-slate-100 bg-white hover:border-slate-200'}`}
                  >
                    <m.icon
                      size={28}
                      className={`mb-3 ${isSelected ? m.styles.textIcon : 'text-slate-400'}`}
                    />
                    <span
                      className={`font-black text-lg ${isSelected ? m.styles.textLabel : 'text-slate-600'}`}
                    >
                      {m.label}
                    </span>
                    <span className="text-xs font-bold text-slate-400 mt-1">{m.sub}</span>
                    {isSelected && (
                      <div
                        className={`absolute top-4 left-4 w-5 h-5 ${m.styles.bgCheck} rounded-full flex items-center justify-center`}
                      >
                        <Check size={12} color="white" strokeWidth={4} />
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* Huge Input */}
          <div className="mt-auto">
            <label className="text-xs font-black text-slate-400 uppercase tracking-widest mb-3 block text-center">
              المبلغ المستلم من الزبون
            </label>
            <div className="relative group">
              <span className="absolute left-6 top-1/2 -translate-y-1/2 text-2xl font-black text-emerald-600/30">
                DZD
              </span>
              <input
                type="number"
                value={cash || ''}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                  setCashReceived(Number(e.target.value))
                }
                className="w-full text-center py-6 text-6xl font-black font-digital bg-emerald-50/50 border-2 border-emerald-100 text-emerald-600 focus:bg-emerald-50 focus:border-emerald-500 focus:ring-8 focus:ring-emerald-500/20 rounded-[2rem] outline-none transition-all placeholder:text-emerald-200"
                placeholder="0"
              />
            </div>
            <div className="grid grid-cols-2 gap-3 mt-4">
              {total > 0 && (
                <button
                  onClick={() => setCashReceived(mathResult.effectiveTotal)}
                  className="py-3 rounded-2xl bg-slate-50 hover:bg-slate-100 font-bold text-slate-600 text-xs transition-colors border border-slate-200"
                >
                  تعبئة قيمة الفاتورة ({formatDZD(mathResult.effectiveTotal)})
                </button>
              )}
              {(selectedCustomer?.debt || 0) > 0 && (
                <button
                  onClick={() =>
                    setCashReceived(
                      total > 0
                        ? mathResult.effectiveTotal + (selectedCustomer?.debt || 0)
                        : selectedCustomer?.debt || 0
                    )
                  }
                  className="py-3 rounded-2xl bg-rose-50 hover:bg-rose-100 font-bold text-rose-600 text-xs transition-colors border border-rose-100"
                >
                  تعبئة كامل الديون ({formatDZD(selectedCustomer?.debt || 0)})
                </button>
              )}
            </div>
          </div>
        </div>

        {/* LEFT COLUMN (THE LEDGER & ACTIONS) */}
        <div className="md:w-[55%] p-8 bg-slate-900 text-white flex flex-col relative overflow-y-auto">
          {/* Decorative background blur */}
          <div className="absolute top-0 right-0 w-96 h-96 bg-indigo-500/10 rounded-full blur-[100px] pointer-events-none" />
          <div className="absolute bottom-0 left-0 w-96 h-96 bg-rose-500/10 rounded-full blur-[100px] pointer-events-none" />

          <div className="relative z-10 flex-1 flex flex-col">
            <div className="flex items-center gap-3 mb-8 text-slate-400">
              <Calculator size={20} />
              <h3 className="font-black tracking-widest text-sm uppercase">كشف الحساب التفاعلي</h3>
            </div>

            {/* Interactive Ledger */}
            <div className="bg-white/5 backdrop-blur-xl border border-white/10 rounded-[2rem] p-6 mb-8 flex flex-col gap-5">
              {/* Row 1: Previous Debt */}
              {hasCustomer && (
                <div className="flex justify-between items-center pb-5 border-b border-white/10">
                  <span className="font-bold text-slate-300">رصيد الزبون السابق:</span>
                  {(selectedCustomer?.debt || 0) > 0 ? (
                    <span className="font-black text-rose-400 text-xl tracking-tighter" dir="ltr">
                      -{formatDZD(selectedCustomer?.debt || 0)}
                    </span>
                  ) : (selectedCustomer?.creditBalance || 0) > 0 ? (
                    <span
                      className="font-black text-emerald-400 text-xl tracking-tighter"
                      dir="ltr"
                    >
                      +{formatDZD(selectedCustomer?.creditBalance || 0)}
                    </span>
                  ) : (
                    <span className="font-black text-slate-400 text-xl">0 دج</span>
                  )}
                </div>
              )}

              {/* Row 2: New Purchases */}
              {total > 0 && (
                <div className="flex justify-between items-center pb-5 border-b border-white/10">
                  <div className="flex flex-col">
                    <span className="font-bold text-slate-300">مشتريات الفاتورة الحالية:</span>
                    {isCredit && mathResult.markupAmount > 0 && (
                      <span className="text-xs text-amber-500 font-bold">
                        بما فيها {formatDZD(mathResult.markupAmount)} زيادة دفع آجل
                      </span>
                    )}
                  </div>
                  <span className="font-black text-rose-400 text-xl tracking-tighter" dir="ltr">
                    -{formatDZD(mathResult.effectiveTotal)}
                  </span>
                </div>
              )}

              {/* Row 3: Cash Received */}
              {cash > 0 && (
                <div className="flex justify-between items-center pb-5 border-b border-white/10">
                  <span className="font-bold text-slate-300">المبلغ المُستلم (نقداً):</span>
                  <span className="font-black text-emerald-400 text-2xl tracking-tighter" dir="ltr">
                    +{formatDZD(cash)}
                  </span>
                </div>
              )}

              {/* FINAL RESULT */}
              {hasCustomer && (
                <div className="pt-2">
                  <span className="block text-xs font-black text-slate-500 uppercase tracking-widest mb-2">
                    النتيجة النهائية
                  </span>
                  {finalNet < 0 ? (
                    <div className="flex justify-between items-center bg-rose-500/10 border border-rose-500/20 p-4 rounded-2xl">
                      <span className="font-bold text-rose-300">الديون الإجمالية المتبقية:</span>
                      <span
                        className="font-black font-digital text-4xl text-rose-400 tracking-tighter"
                        dir="ltr"
                      >
                        {formatDZD(Math.abs(finalNet))}
                      </span>
                    </div>
                  ) : finalNet > 0 ? (
                    <div className="flex justify-between items-center bg-emerald-500/10 border border-emerald-500/20 p-4 rounded-2xl">
                      <span className="font-bold text-emerald-300">تسبيق / رصيد إضافي للزبون:</span>
                      <span
                        className="font-black font-digital text-4xl text-emerald-400 tracking-tighter"
                        dir="ltr"
                      >
                        {formatDZD(finalNet)}
                      </span>
                    </div>
                  ) : (
                    <div className="flex justify-between items-center bg-white/5 border border-white/10 p-4 rounded-2xl">
                      <span className="font-bold text-slate-300">حساب مصفر (لا ديون):</span>
                      <span
                        className="font-black font-digital text-4xl text-white tracking-tighter"
                        dir="ltr"
                      >
                        0 DZD
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Toggles & Warnings */}
            <div className="flex flex-col gap-3 mb-8">
              {isCashShort && (
                <div className="flex items-center gap-3 bg-rose-500/20 border border-rose-500/30 text-rose-300 p-4 rounded-2xl font-bold text-sm">
                  <AlertCircle size={20} /> المبلغ المستلم غير كافٍ لتسديد الفاتورة كاش.
                </div>
              )}
              {changeDue > 0 && (
                <div className="flex items-center justify-between bg-amber-500/20 border border-amber-500/30 text-amber-300 p-4 rounded-2xl font-bold">
                  <span className="flex items-center gap-2">
                    <ArrowLeftRight size={20} /> يجب إرجاع باقي {hasCustomer ? 'للزبون' : ''}:
                  </span>
                  <span className="font-black font-digital text-2xl">{formatDZD(changeDue)}</span>
                </div>
              )}

              {hasCustomer && addedSurplus > 0 && cash > mathResult.effectiveTotal && (
                <label className="flex items-center gap-4 bg-white/5 hover:bg-white/10 p-4 rounded-2xl cursor-pointer transition-colors border border-white/5">
                  <input
                    type="checkbox"
                    checked={addChangeToCredit}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setAddChangeToCredit(e.target.checked)
                    }
                    className="w-5 h-5 rounded border-white/20 bg-black/20 text-indigo-500 focus:ring-0 focus:ring-offset-0"
                  />
                  <span className="text-sm font-bold text-slate-300">
                    الاحتفاظ بالفائض لتخفيض الديون أو زيادة التسبيق
                  </span>
                </label>
              )}
              {hasCustomer && (
                <label className="flex items-center gap-4 bg-white/5 hover:bg-white/10 p-4 rounded-2xl cursor-pointer transition-colors border border-white/5">
                  <input
                    type="checkbox"
                    checked={sendWhatsApp}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setSendWhatsApp(e.target.checked)
                    }
                    className="w-5 h-5 rounded border-white/20 bg-black/20 text-emerald-500 focus:ring-0 focus:ring-offset-0"
                  />
                  <span className="text-sm font-bold text-slate-300">
                    إرسال إشعار فوري عبر واتساب للزبون
                  </span>
                </label>
              )}
            </div>

            {/* Giant Confirm Button */}
            <button
              disabled={isConfirmDisabled}
              onClick={handleConfirm}
              className={`mt-auto w-full py-6 rounded-[2rem] font-black text-2xl flex items-center justify-center gap-4 transition-all duration-300 shadow-2xl
                   ${isConfirmDisabled ? 'bg-white/5 text-white/20 cursor-not-allowed border border-white/5' : 'bg-gradient-to-r from-indigo-500 to-purple-500 hover:from-indigo-400 hover:to-purple-400 text-white shadow-indigo-500/25 active:scale-[0.98]'}`}
            >
              {confirming ? (
                <span className="animate-pulse">جاري التسجيل...</span>
              ) : (
                <>
                  <CornerDownLeft size={28} className="opacity-80" />
                  <span>{total === 0 ? 'تأكيد التسديد' : 'تأكيد العملية والتسجيل'}</span>
                </>
              )}
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
};
