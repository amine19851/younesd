import React, { useState, useEffect, useCallback } from 'react';
import { formatDZD } from '../../../../shared/utils/format';
import { motion, AnimatePresence } from 'framer-motion';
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
  MessageCircle,
  PiggyBank,
  Wallet,
} from 'lucide-react';
import { Customer, CartItem } from '../../../../shared/types';
import { calculateCheckout } from '../../../../core/financial/checkoutMath';

const METHODS = [
  {
    id: 'cash',
    label: 'دفع نقدي',
    sub: 'تسليم كاش',
    icon: Banknote,
    colors: {
      from: 'from-emerald-400',
      to: 'to-emerald-600',
      border: 'border-emerald-500',
      bg: 'bg-emerald-50',
      text: 'text-emerald-700',
      shadow: 'shadow-emerald-500/30',
    },
  },
  {
    id: 'credit',
    label: 'تسجيل آجل',
    sub: 'تسجيل في الدفتر',
    icon: BookOpen,
    colors: {
      from: 'from-amber-400',
      to: 'to-amber-600',
      border: 'border-amber-500',
      bg: 'bg-amber-50',
      text: 'text-amber-700',
      shadow: 'shadow-amber-500/30',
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

  useEffect(() => {
    if (isOpen) {
      if (total === 0) setPaymentMethod('cash');
      if (paymentMethod === 'cash' && cash === 0 && total > 0) setCashReceived(0);
    }
  }, [isOpen, total, paymentMethod, cash, setPaymentMethod, setCashReceived]);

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

  const isCreditDisabled = isCredit && !hasCustomer;
  const isCashShort = !isCredit && total > 0 && cash < mathResult.effectiveTotal;
  const isDebtSettlementEmpty = total === 0 && cash <= 0;
  const isConfirmDisabled = isCreditDisabled || isCashShort || confirming || isDebtSettlementEmpty;

  const handleConfirm = useCallback(async () => {
    setConfirming(true);
    try {
      await onConfirmSale({ sendWhatsApp, addChangeToCredit });
    } finally {
      setConfirming(false);
    }
  }, [onConfirmSale, sendWhatsApp, addChangeToCredit]);

  useEffect(() => {
    if (!isOpen) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && !isConfirmDisabled) handleConfirm();
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [isOpen, isConfirmDisabled, handleConfirm, onClose]);

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-6"
          dir="rtl"
        >
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0, backdropFilter: 'blur(0px)' }}
            animate={{ opacity: 1, backdropFilter: 'blur(12px)' }}
            exit={{ opacity: 0, backdropFilter: 'blur(0px)' }}
            onClick={onClose}
            className="absolute inset-0 bg-slate-900/60 transition-all duration-300"
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.9, y: 20 }}
            animate={{
              opacity: 1,
              scale: 1,
              y: 0,
              transition: { type: 'spring', damping: 25, stiffness: 350 },
            }}
            exit={{ opacity: 0, scale: 0.9, y: 20 }}
            className="relative w-full max-w-6xl bg-white rounded-[2rem] shadow-2xl overflow-hidden flex flex-col md:flex-row max-h-[95vh] border border-slate-100"
          >
            {/* RIGHT COLUMN (INPUT & SETTINGS) */}
            <div className="md:w-[50%] p-8 flex flex-col overflow-y-auto bg-slate-50/50">
              {/* Header */}
              <div className="flex justify-between items-start mb-8">
                <div>
                  <h2 className="text-3xl font-black bg-gradient-to-l from-slate-900 to-slate-700 bg-clip-text text-transparent">
                    {total === 0 ? 'تسديد ديون الزبون' : 'إتمام الدفع'}
                  </h2>
                  <p className="text-slate-500 font-semibold text-sm mt-2 flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-indigo-500 animate-pulse" />
                    {total === 0
                      ? 'أدخل المبلغ المستلم لتحديث الرصيد فوراً'
                      : 'اختر طريقة الدفع وأدخل المبلغ لإتمام العملية'}
                  </p>
                </div>
                <button
                  onClick={onClose}
                  className="p-3 bg-white hover:bg-rose-50 text-slate-400 hover:text-rose-500 rounded-2xl shadow-sm border border-slate-100 transition-all hover:scale-105 active:scale-95"
                >
                  <X size={20} strokeWidth={3} />
                </button>
              </div>

              {/* Customer Selection */}
              <div className="mb-8">
                {selectedCustomer ? (
                  <motion.div
                    initial={{ opacity: 0, y: -10 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="bg-white p-4 rounded-[1.5rem] border border-indigo-100 shadow-sm flex items-center justify-between"
                  >
                    <div className="flex items-center gap-4">
                      <div className="w-14 h-14 bg-gradient-to-br from-indigo-500 to-purple-600 text-white rounded-2xl flex items-center justify-center shadow-lg shadow-indigo-500/20">
                        <User size={26} strokeWidth={2.5} />
                      </div>
                      <div>
                        <p className="font-black text-xl text-slate-800">{selectedCustomer.name}</p>
                        <p className="text-xs font-bold text-slate-400 mt-0.5">
                          {selectedCustomer.phone || 'لا يوجد هاتف مسجل'}
                        </p>
                      </div>
                    </div>
                    <button
                      onClick={() => setSelectedCustomerId?.(null)}
                      className="text-xs font-bold text-rose-500 hover:bg-rose-50 px-4 py-2.5 rounded-xl transition-colors border border-transparent hover:border-rose-100"
                    >
                      إلغاء الزبون
                    </button>
                  </motion.div>
                ) : (
                  <div className="relative group">
                    <div className="absolute inset-y-0 right-4 flex items-center pointer-events-none">
                      <Search
                        className="text-slate-400 group-focus-within:text-indigo-500 transition-colors"
                        size={20}
                        strokeWidth={2.5}
                      />
                    </div>
                    <input
                      type="text"
                      placeholder="ابحث لتحديد زبون (اختياري)..."
                      value={customerSearchQuery}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        setCustomerSearchQuery(e.target.value)
                      }
                      className="w-full pr-12 pl-4 py-4 bg-white border-2 border-slate-100 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 rounded-[1.5rem] text-sm font-bold transition-all outline-none shadow-sm placeholder:text-slate-400"
                    />
                    <AnimatePresence>
                      {customerSearchQuery && (
                        <motion.div
                          initial={{ opacity: 0, y: 5 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: 5 }}
                          className="absolute top-full mt-3 w-full bg-white border border-slate-100 rounded-2xl shadow-xl z-50 max-h-56 overflow-y-auto p-2"
                        >
                          {customers
                            ?.filter((c: Customer) => c.name.includes(customerSearchQuery))
                            .map((c: Customer) => (
                              <button
                                key={c.id}
                                onClick={() => {
                                  setSelectedCustomerId?.(c.id);
                                  setCustomerSearchQuery('');
                                }}
                                className="w-full text-right px-4 py-3 hover:bg-indigo-50 rounded-xl transition-colors flex justify-between items-center group/item"
                              >
                                <span className="font-bold text-slate-700 group-hover/item:text-indigo-700 transition-colors">
                                  {c.name}
                                </span>
                                <span className="text-rose-500 font-black text-xs bg-rose-50 px-2 py-1 rounded-md">
                                  {(c.debt || 0) > 0
                                    ? `مدين: ${formatDZD(c.debt || 0)}`
                                    : 'بدون ديون'}
                                </span>
                              </button>
                            ))}
                          {customers?.filter((c: Customer) => c.name.includes(customerSearchQuery))
                            .length === 0 && (
                            <div className="px-4 py-8 text-center text-slate-400 font-bold text-sm">
                              لا يوجد زبون بهذا الاسم
                            </div>
                          )}
                        </motion.div>
                      )}
                    </AnimatePresence>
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
                        className={`relative flex flex-col items-center justify-center p-6 rounded-[1.5rem] border-2 transition-all duration-300 ${
                          isSelected
                            ? `${m.colors.border} ${m.colors.bg} shadow-lg ${m.colors.shadow} scale-[1.02]`
                            : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50 hover:scale-[1.01]'
                        }`}
                      >
                        <div
                          className={`p-4 rounded-2xl mb-3 transition-colors ${isSelected ? `bg-gradient-to-br ${m.colors.from} ${m.colors.to} text-white shadow-inner` : 'bg-slate-100 text-slate-400'}`}
                        >
                          <m.icon size={32} strokeWidth={2.5} />
                        </div>
                        <span
                          className={`font-black text-xl ${isSelected ? m.colors.text : 'text-slate-600'}`}
                        >
                          {m.label}
                        </span>

                        {isSelected && (
                          <motion.div
                            initial={{ scale: 0 }}
                            animate={{ scale: 1 }}
                            className={`absolute top-4 left-4 w-6 h-6 bg-gradient-to-br ${m.colors.from} ${m.colors.to} rounded-full flex items-center justify-center shadow-md`}
                          >
                            <Check size={14} color="white" strokeWidth={4} />
                          </motion.div>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Huge Input */}
              <div className="mt-auto pt-6 border-t border-slate-200">
                <label className="text-sm font-black text-slate-500 uppercase tracking-wider mb-4 block text-center flex items-center justify-center gap-2">
                  <Wallet size={16} />
                  المبلغ المستلم من الزبون
                </label>
                <div className="relative group">
                  <span className="absolute left-6 top-1/2 -translate-y-1/2 text-3xl font-black text-indigo-200 pointer-events-none transition-colors group-focus-within:text-indigo-400">
                    دج
                  </span>
                  <input
                    type="number"
                    value={cash || ''}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setCashReceived(Number(e.target.value))
                    }
                    className="w-full text-center py-6 text-7xl font-black font-digital bg-white border-2 border-slate-200 text-slate-800 focus:border-indigo-500 focus:ring-[6px] focus:ring-indigo-500/20 rounded-[2rem] outline-none transition-all placeholder:text-slate-200 shadow-inner"
                    placeholder="0"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3 mt-4">
                  {total > 0 && (
                    <button
                      onClick={() => setCashReceived(mathResult.effectiveTotal)}
                      className="py-4 rounded-[1.25rem] bg-indigo-50 hover:bg-indigo-100 font-bold text-indigo-700 text-sm transition-colors border border-indigo-100 active:scale-95 flex flex-col items-center justify-center gap-1"
                    >
                      <span>تعبئة الفاتورة</span>
                      <span className="text-indigo-500 font-black">
                        {formatDZD(mathResult.effectiveTotal)}
                      </span>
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
                      className="py-4 rounded-[1.25rem] bg-rose-50 hover:bg-rose-100 font-bold text-rose-700 text-sm transition-colors border border-rose-100 active:scale-95 flex flex-col items-center justify-center gap-1"
                    >
                      <span>تعبئة كامل الديون</span>
                      <span className="text-rose-500 font-black">
                        {formatDZD(selectedCustomer?.debt || 0)}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* LEFT COLUMN (THE LEDGER & ACTIONS) */}
            <div className="md:w-[50%] p-8 bg-slate-900 text-white flex flex-col relative overflow-hidden">
              {/* Modern Gradients */}
              <div className="absolute top-0 right-0 w-[40rem] h-[40rem] bg-indigo-500/20 rounded-full blur-[120px] pointer-events-none -translate-y-1/2 translate-x-1/4" />
              <div className="absolute bottom-0 left-0 w-[40rem] h-[40rem] bg-rose-500/10 rounded-full blur-[120px] pointer-events-none translate-y-1/3 -translate-x-1/4" />

              <div className="relative z-10 flex-1 flex flex-col">
                <div className="flex items-center gap-3 mb-8 text-indigo-300">
                  <div className="p-2 bg-indigo-500/20 rounded-xl">
                    <Calculator size={24} strokeWidth={2.5} className="text-indigo-400" />
                  </div>
                  <h3 className="font-black tracking-widest text-lg uppercase text-transparent bg-clip-text bg-gradient-to-r from-indigo-200 to-indigo-100">
                    كشف الحساب التفاعلي
                  </h3>
                </div>

                {/* Interactive Ledger */}
                <div className="bg-white/[0.03] backdrop-blur-2xl border border-white/10 rounded-[2rem] p-6 mb-8 flex flex-col gap-6 shadow-2xl">
                  {/* Row 1: Previous Debt */}
                  {hasCustomer && (
                    <div className="flex justify-between items-center pb-6 border-b border-white/5">
                      <span className="font-bold text-slate-400 text-lg">رصيد الزبون السابق:</span>
                      {(selectedCustomer?.debt || 0) > 0 ? (
                        <span
                          className="font-black text-rose-400 text-2xl tracking-tight"
                          dir="ltr"
                        >
                          -{formatDZD(selectedCustomer?.debt || 0)}
                        </span>
                      ) : (selectedCustomer?.creditBalance || 0) > 0 ? (
                        <span
                          className="font-black text-emerald-400 text-2xl tracking-tight"
                          dir="ltr"
                        >
                          +{formatDZD(selectedCustomer?.creditBalance || 0)}
                        </span>
                      ) : (
                        <span className="font-black text-slate-500 text-2xl tracking-tight">
                          0 دج
                        </span>
                      )}
                    </div>
                  )}

                  {/* Row 2: New Purchases */}
                  {total > 0 && (
                    <div className="flex justify-between items-center pb-6 border-b border-white/5">
                      <div className="flex flex-col">
                        <span className="font-bold text-slate-300 text-lg">
                          مشتريات الفاتورة الحالية:
                        </span>
                        {isCredit && mathResult.markupAmount > 0 && (
                          <span className="text-sm text-amber-400 font-bold mt-1 bg-amber-400/10 inline-block px-2 py-1 rounded-lg w-max">
                            زيادة الدفع الآجل {formatDZD(mathResult.markupAmount)}
                          </span>
                        )}
                      </div>
                      <span className="font-black text-rose-400 text-3xl tracking-tight" dir="ltr">
                        -{formatDZD(mathResult.effectiveTotal)}
                      </span>
                    </div>
                  )}

                  {/* Row 3: Cash Received */}
                  {cash > 0 && (
                    <div className="flex justify-between items-center pb-6 border-b border-white/5">
                      <span className="font-bold text-indigo-300 text-lg">
                        المبلغ المُستلم نقداً:
                      </span>
                      <span
                        className="font-black text-emerald-400 text-4xl tracking-tight drop-shadow-[0_0_15px_rgba(52,211,153,0.3)]"
                        dir="ltr"
                      >
                        +{formatDZD(cash)}
                      </span>
                    </div>
                  )}

                  {/* FINAL RESULT */}
                  {hasCustomer && (
                    <div className="pt-2">
                      <span className="block text-sm font-black text-slate-500 uppercase tracking-widest mb-3">
                        النتيجة النهائية
                      </span>
                      {finalNet < 0 ? (
                        <div className="flex justify-between items-center bg-gradient-to-r from-rose-500/10 to-rose-600/5 border border-rose-500/20 p-5 rounded-[1.5rem]">
                          <span className="font-black text-rose-300 text-lg">الديون المتبقية:</span>
                          <span
                            className="font-black font-digital text-5xl text-rose-400 tracking-tighter"
                            dir="ltr"
                          >
                            {formatDZD(Math.abs(finalNet))}
                          </span>
                        </div>
                      ) : finalNet > 0 ? (
                        <div className="flex justify-between items-center bg-gradient-to-r from-emerald-500/10 to-emerald-600/5 border border-emerald-500/20 p-5 rounded-[1.5rem]">
                          <span className="font-black text-emerald-300 text-lg">
                            تسبيق إضافي للزبون:
                          </span>
                          <span
                            className="font-black font-digital text-5xl text-emerald-400 tracking-tighter"
                            dir="ltr"
                          >
                            {formatDZD(finalNet)}
                          </span>
                        </div>
                      ) : (
                        <div className="flex justify-between items-center bg-white/5 border border-white/10 p-5 rounded-[1.5rem]">
                          <span className="font-black text-slate-400 text-lg">الرصيد مصفر:</span>
                          <span
                            className="font-black font-digital text-5xl text-white/80 tracking-tighter"
                            dir="ltr"
                          >
                            0 دج
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Warnings and Dynamic Banners */}
                <div className="flex flex-col gap-3 mb-8 min-h-[80px]">
                  <AnimatePresence mode="popLayout">
                    {isCashShort && (
                      <motion.div
                        initial={{ opacity: 0, scale: 0.9, y: 10 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.9, y: 10 }}
                        className="flex items-center gap-3 bg-rose-500/10 border border-rose-500/20 text-rose-400 p-4 rounded-2xl font-bold"
                      >
                        <AlertCircle size={24} />
                        <span>المبلغ المستلم غير كافٍ لتسديد الفاتورة نقداً.</span>
                      </motion.div>
                    )}

                    {changeDue > 0 && (
                      <motion.div
                        initial={{ opacity: 0, scale: 0.9, y: 10 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.9, y: 10 }}
                        className="flex items-center justify-between bg-gradient-to-r from-amber-500/20 to-orange-500/10 border border-amber-500/30 text-amber-300 p-5 rounded-[1.5rem] font-bold shadow-lg shadow-amber-500/10"
                      >
                        <span className="flex items-center gap-3 text-lg">
                          <ArrowLeftRight size={24} />
                          يجب إرجاع باقي {hasCustomer ? 'للزبون' : ''}:
                        </span>
                        <span className="font-black font-digital text-4xl">
                          {formatDZD(changeDue)}
                        </span>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {/* Toggles */}
                  <div className="mt-2 flex flex-col gap-3">
                    {hasCustomer && addedSurplus > 0 && cash > mathResult.effectiveTotal && (
                      <label className="flex items-center gap-4 bg-white/5 hover:bg-white/10 p-4 rounded-2xl cursor-pointer transition-colors border border-white/5 hover:border-white/10">
                        <input
                          type="checkbox"
                          checked={addChangeToCredit}
                          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                            setAddChangeToCredit(e.target.checked)
                          }
                          className="w-6 h-6 rounded-md border-white/20 bg-black/40 text-indigo-500 focus:ring-0 focus:ring-offset-0 transition-all"
                        />
                        <div className="flex flex-col">
                          <span className="text-sm font-black text-slate-200">
                            الاحتفاظ بالفائض في رصيد الزبون
                          </span>
                          <span className="text-xs font-bold text-slate-500">
                            تخفيض الديون أو زيادة التسبيق المسبق
                          </span>
                        </div>
                        <PiggyBank className="mr-auto text-indigo-400 opacity-50" size={24} />
                      </label>
                    )}

                    {hasCustomer && (
                      <label className="flex items-center gap-4 bg-white/5 hover:bg-white/10 p-4 rounded-2xl cursor-pointer transition-colors border border-white/5 hover:border-white/10">
                        <input
                          type="checkbox"
                          checked={sendWhatsApp}
                          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                            setSendWhatsApp(e.target.checked)
                          }
                          className="w-6 h-6 rounded-md border-white/20 bg-black/40 text-emerald-500 focus:ring-0 focus:ring-offset-0 transition-all"
                        />
                        <div className="flex flex-col">
                          <span className="text-sm font-black text-slate-200">
                            إرسال إشعار فوري عبر WhatsApp
                          </span>
                          <span className="text-xs font-bold text-slate-500">
                            إعلام الزبون بتفاصيل الفاتورة والرصيد
                          </span>
                        </div>
                        <MessageCircle className="mr-auto text-emerald-400 opacity-50" size={24} />
                      </label>
                    )}
                  </div>
                </div>

                {/* Giant Confirm Button */}
                <button
                  disabled={isConfirmDisabled}
                  onClick={handleConfirm}
                  className={`mt-auto w-full py-6 rounded-[1.5rem] font-black text-2xl flex items-center justify-center gap-4 transition-all duration-300 shadow-2xl relative overflow-hidden group
                      ${isConfirmDisabled ? 'bg-white/5 text-white/20 cursor-not-allowed border border-white/5' : 'bg-gradient-to-r from-indigo-500 via-purple-500 to-indigo-500 bg-[length:200%_auto] hover:bg-[position:right_center] text-white shadow-[0_0_40px_rgba(99,102,241,0.4)] active:scale-[0.98] border border-indigo-400/30'}`}
                >
                  {confirming ? (
                    <span className="animate-pulse">جاري التسجيل...</span>
                  ) : (
                    <>
                      <CornerDownLeft
                        size={28}
                        strokeWidth={3}
                        className={
                          isConfirmDisabled
                            ? 'opacity-30'
                            : 'group-hover:-translate-y-1 group-hover:translate-x-1 transition-transform'
                        }
                      />
                      <span>
                        {total === 0 ? 'تأكيد عملية التسديد' : 'إتمام العملية وطباعة الفاتورة'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
