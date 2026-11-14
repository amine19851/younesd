import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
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
  Wallet,
  ShieldAlert,
  CreditCard,
} from 'lucide-react';
import { Customer, CartItem } from '../../../../shared/types';
import { calculateCheckout } from '../../../../core/financial/checkoutMath';

/**
 * حساب مبالغ الفكة الذكية المقربة بناءً على إجمالي الفاتورة الفعلي
 * لتسهيل نقر الكاشير على المبلغ المقابل للورقة النقدية المقدمة من الزبون مباشرة
 */
export function getSmartCashPresets(effectiveTotal: number): number[] {
  if (effectiveTotal <= 0) {
    return [500, 1000, 2000, 5000];
  }

  const presets = new Set<number>();
  const addIfGreater = (val: number) => {
    if (val > effectiveTotal) presets.add(val);
  };

  // 1. التقريب لأقرب 100 دج تالية فقط إذا لم يكن المبلغ مضاعفاً تاماً للـ 100
  if (effectiveTotal % 100 !== 0) {
    addIfGreater(Math.ceil(effectiveTotal / 100) * 100);
  }

  // 2. التقريب لأقرب 500 دج ومضاعفاتها التالية
  addIfGreater(Math.ceil((effectiveTotal + 1) / 500) * 500);
  addIfGreater(Math.ceil((effectiveTotal + 1) / 500) * 500 + 500);

  // 3. التقريب لأقرب 1000 دج ومضاعفاتها التالية
  addIfGreater(Math.ceil((effectiveTotal + 1) / 1000) * 1000);
  addIfGreater(Math.ceil((effectiveTotal + 1) / 1000) * 1000 + 1000);

  // 4. التقريب لأقرب 2000 دج
  addIfGreater(Math.ceil((effectiveTotal + 1) / 2000) * 2000);

  // 5. الفئات النقدية الجزائرية الشائعة
  const banknotes = [500, 1000, 2000, 5000, 10000];
  for (const note of banknotes) {
    addIfGreater(note);
  }

  const sorted = Array.from(presets)
    .filter(val => val > effectiveTotal)
    .sort((a, b) => a - b);

  return sorted.slice(0, 4);
}

const METHODS = [
  {
    id: 'cash',
    label: 'دفع نقدي',
    sub: 'تسليم كاش',
    hotkey: 'F1',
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
    hotkey: 'F2',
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
  {
    id: 'split',
    label: 'دفع مختلط / بطاقة',
    sub: 'كاش + CIB / ذهبية',
    hotkey: 'F3',
    icon: CreditCard,
    colors: {
      from: 'from-blue-400',
      to: 'to-blue-600',
      border: 'border-blue-500',
      bg: 'bg-blue-50',
      text: 'text-blue-700',
      shadow: 'shadow-blue-500/30',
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
  cardReceived?: number;
  setCardReceived?: (val: number) => void;
  paymentMethod: 'cash' | 'credit' | 'split';
  setPaymentMethod: (val: 'cash' | 'credit' | 'split') => void;
  onConfirmSale: (opts: { sendWhatsApp: boolean; addChangeToCredit: boolean }) => Promise<void>;
  hasCustomer: boolean;
  selectedCustomer: Customer | null;
  customers: Customer[];
  setSelectedCustomerId?: (id: string | number | null) => void;
  creditMarkupPct?: number;
  isSubmitting?: boolean;
}

export const CheckoutModal = ({
  isOpen,
  onClose,
  cart = [],
  total,
  cashReceived,
  setCashReceived,
  cardReceived,
  setCardReceived,
  paymentMethod,
  setPaymentMethod,
  onConfirmSale,
  hasCustomer,
  selectedCustomer,
  customers,
  setSelectedCustomerId,
  creditMarkupPct = 0,
  isSubmitting = false,
}: CheckoutModalProps) => {
  const [confirming, setConfirming] = useState(false);
  const [customerSearchQuery, setCustomerSearchQuery] = useState('');

  const isNetReturn = total < 0;
  const isCredit = paymentMethod === 'credit';
  const isSplit = paymentMethod === 'split';
  const cash = cashReceived || 0;
  const card = cardReceived || 0;
  const effectivePaid = isSplit ? cash + card : cash;

  const subtotalBeforeDiscount = useMemo(() => {
    if (!cart || cart.length === 0) return total;
    return cart.reduce((acc, it) => {
      // Baseline is always the active cart line price (retail, wholesale, or manually overridden)
      const itemPrice = it.price ?? it.sellPrice ?? 0;
      return acc + itemPrice * it.qty;
    }, 0);
  }, [cart, total]);
  const appliedDiscount = Math.max(0, Math.round((subtotalBeforeDiscount - total) * 100) / 100);

  useEffect(() => {
    if (isOpen) {
      if (total === 0) setPaymentMethod('cash');
      if (paymentMethod === 'cash' && cash === 0 && total > 0) setCashReceived(0);
    }
  }, [isOpen, total, paymentMethod, cash, setPaymentMethod, setCashReceived]);

  const mathResult = calculateCheckout({
    cartTotal: Math.abs(total),
    amountPaid: effectivePaid,
    hasCustomer: !!selectedCustomer,
    paymentMethod,
    creditMarkupPct: creditMarkupPct,
    customerDebt: selectedCustomer?.debt || 0,
    customerCreditBalance: selectedCustomer?.creditBalance || 0,
    isReturn: isNetReturn,
  });

  const effectiveTotal = isNetReturn ? -mathResult.effectiveTotal : mathResult.effectiveTotal;

  const smartPresets = getSmartCashPresets(mathResult.effectiveTotal);

  let changeDue = mathResult.changeDue;
  let addedSurplus = mathResult.surplusToCredit;

  if (
    hasCustomer &&
    selectedCustomer &&
    !isNetReturn &&
    total > 0 &&
    (paymentMethod === 'cash' || paymentMethod === 'split')
  ) {
    if (effectivePaid > mathResult.effectiveTotal) {
      addedSurplus = effectivePaid - mathResult.effectiveTotal;
      changeDue = 0;
    }
  }

  let finalDebt = mathResult.finalDebt;
  let finalNet = mathResult.finalNet;

  if (isNetReturn && selectedCustomer) {
    const tempCred =
      (selectedCustomer.creditBalance || 0) + (isCredit ? Math.abs(effectiveTotal) : 0);
    finalDebt = selectedCustomer.debt || 0;
    finalNet = tempCred - finalDebt;
  } else if (
    !isNetReturn &&
    (paymentMethod === 'cash' || paymentMethod === 'split') &&
    addedSurplus > 0
  ) {
    const tempCred = (selectedCustomer?.creditBalance || 0) + addedSurplus;
    const tempDebt = selectedCustomer?.debt || 0;
    finalNet = tempCred - tempDebt;
  }

  const isCreditDisabled =
    (isCredit || (isSplit && effectivePaid < mathResult.effectiveTotal)) && !hasCustomer;
  const limit = selectedCustomer?.creditLimit || 0;
  const isOverLimitPurchase =
    !isNetReturn && (isCredit || isSplit) && hasCustomer && limit > 0 && finalDebt > limit;
  const isCashShort = paymentMethod === 'cash' && total > 0 && cash < mathResult.effectiveTotal;
  const isDebtSettlementEmpty = total === 0 && effectivePaid <= 0;
  const isCardOverpaid = isSplit && total > 0 && card > mathResult.effectiveTotal;
  const isConfirmDisabled =
    isCreditDisabled ||
    isCashShort ||
    isCardOverpaid ||
    confirming ||
    isDebtSettlementEmpty ||
    isOverLimitPurchase;

  const confirmingRef = useRef(false);
  const handleConfirm = useCallback(async () => {
    if (confirmingRef.current) return;
    confirmingRef.current = true;
    setConfirming(true);
    try {
      await onConfirmSale({ sendWhatsApp: false, addChangeToCredit: true });
    } finally {
      confirmingRef.current = false;
      setConfirming(false);
    }
  }, [onConfirmSale]);

  const handleConfirmWhatsApp = useCallback(async () => {
    if (confirmingRef.current) return;
    confirmingRef.current = true;
    setConfirming(true);
    try {
      await onConfirmSale({ sendWhatsApp: true, addChangeToCredit: true });
    } finally {
      confirmingRef.current = false;
      setConfirming(false);
    }
  }, [onConfirmSale]);

  useEffect(() => {
    if (!isOpen) return;
    const handler = (e: KeyboardEvent) => {
      // Allow Escape always
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }

      // If user is typing in a search or text input, handle Enter for confirmation
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
        } else if (e.key === 'Enter') {
          if (!isConfirmDisabled && !isSubmitting && !confirmingRef.current) {
            e.preventDefault();
            handleConfirm();
          }
        }
        return;
      }
      if (e.key === 'F1') {
        e.preventDefault();
        setPaymentMethod('cash');
      } else if (e.key === 'F2') {
        e.preventDefault();
        setPaymentMethod('credit');
      } else if (e.key === 'F3') {
        e.preventDefault();
        setPaymentMethod('split');
      } else if (e.key === 'Enter') {
        if (!isConfirmDisabled && !isSubmitting && !confirmingRef.current) {
          e.preventDefault();
          handleConfirm();
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [isOpen, isConfirmDisabled, handleConfirm, onClose, isSubmitting, setPaymentMethod]);

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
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
            className="relative w-full max-w-5xl bg-white rounded-3xl shadow-2xl overflow-hidden flex flex-col md:flex-row max-h-[92vh] border border-slate-100 pos-modal-container"
          >
            {/* RIGHT COLUMN (INPUT & SETTINGS) */}
            <div className="md:w-[50%] p-5 sm:p-7 flex flex-col overflow-y-auto custom-scrollbar bg-slate-50/50">
              {/* Header */}
              <div className="flex justify-between items-start mb-5 sm:mb-6">
                <div>
                  <h2 className="text-2xl sm:text-3xl font-black bg-gradient-to-l from-slate-900 to-slate-700 bg-clip-text text-transparent">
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
                  className="p-2.5 sm:p-3 bg-white hover:bg-rose-50 text-slate-400 hover:text-rose-500 rounded-2xl shadow-sm border border-slate-100 transition-all hover:scale-105 active:scale-95"
                >
                  <X size={20} strokeWidth={3} />
                </button>
              </div>

              {/* Customer Selection */}
              <div className="mb-5 sm:mb-6">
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
                <div className="flex flex-col gap-2 mb-5 sm:mb-6">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {METHODS.map(m => {
                      const isSelected = paymentMethod === m.id;
                      return (
                        <button
                          key={m.id}
                          onClick={() => setPaymentMethod(m.id as 'cash' | 'credit' | 'split')}
                          className={`relative flex flex-col items-center justify-center p-4 rounded-[1.25rem] border-2 transition-all duration-300 ${
                            isSelected
                              ? `${m.colors.border} ${m.colors.bg} shadow-lg ${m.colors.shadow} scale-[1.02]`
                              : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50 hover:scale-[1.01]'
                          }`}
                        >
                          <div
                            className={`p-3 rounded-xl mb-2 transition-colors ${isSelected ? `bg-gradient-to-br ${m.colors.from} ${m.colors.to} text-white shadow-inner` : 'bg-slate-100 text-slate-400'}`}
                          >
                            <m.icon size={26} strokeWidth={2.5} />
                          </div>
                          <span
                            className={`font-black text-base ${isSelected ? m.colors.text : 'text-slate-600'}`}
                          >
                            {m.label}
                          </span>
                          <span className="text-[10px] font-bold px-2 py-0.5 mt-1 rounded bg-slate-200/60 text-slate-500 font-mono">
                            {m.hotkey}
                          </span>

                          {isSelected && (
                            <motion.div
                              initial={{ scale: 0 }}
                              animate={{ scale: 1 }}
                              className={`absolute top-2 left-2 w-5 h-5 bg-gradient-to-br ${m.colors.from} ${m.colors.to} rounded-full flex items-center justify-center shadow-md`}
                            >
                              <Check size={12} color="white" strokeWidth={4} />
                            </motion.div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  {isOverLimitPurchase && (
                    <div className="p-3 bg-rose-500/10 border border-rose-500/20 rounded-xl text-rose-500 text-sm font-bold flex items-center gap-2">
                      <ShieldAlert size={18} />
                      <span>تجاوز الزبون سقف الكريدي المسموح به! الدفع الآجل غير ممكن.</span>
                    </div>
                  )}
                </div>
              )}

              {/* Input Section */}
              {isSplit ? (
                <div className="mt-auto pt-4 border-t border-slate-200 flex flex-col gap-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-black text-emerald-700 uppercase mb-1 flex items-center gap-1">
                        <Banknote size={14} />
                        المبلغ نقداً (كاش)
                      </label>
                      <div className="relative">
                        <input
                          type="number"
                          value={cash || ''}
                          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                            setCashReceived(Number(e.target.value))
                          }
                          className="w-full text-center py-3 text-2xl font-black font-digital bg-white border-2 border-emerald-300 text-emerald-800 focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/20 rounded-xl outline-none"
                          placeholder="0"
                        />
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-black text-emerald-500">
                          دج
                        </span>
                      </div>
                    </div>

                    <div>
                      <label className="text-xs font-black text-blue-700 uppercase mb-1 flex items-center gap-1">
                        <ArrowLeftRight size={14} />
                        المبلغ بالبطاقة
                      </label>
                      <div className="relative">
                        <input
                          type="number"
                          value={card || ''}
                          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                            setCardReceived?.(Number(e.target.value))
                          }
                          className="w-full text-center py-3 text-2xl font-black font-digital bg-white border-2 border-blue-300 text-blue-800 focus:border-blue-500 focus:ring-4 focus:ring-blue-500/20 rounded-xl outline-none"
                          placeholder="0"
                        />
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-black text-blue-500">
                          دج
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 flex justify-between items-center text-sm font-bold text-slate-700">
                    <span>إجمالي المدفوع: {formatDZD(effectivePaid)}</span>
                    {effectivePaid < mathResult.effectiveTotal ? (
                      <span className="text-amber-600 font-black">
                        المتبقي دين: {formatDZD(mathResult.effectiveTotal - effectivePaid)}
                      </span>
                    ) : (
                      <span className="text-emerald-600 font-black">
                        الصرف المرجع: {formatDZD(effectivePaid - mathResult.effectiveTotal)}
                      </span>
                    )}
                  </div>

                  {isCardOverpaid && (
                    <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-xs font-bold text-rose-700 text-center flex items-center justify-center gap-2">
                      <AlertCircle size={14} className="shrink-0 text-rose-500" />
                      <span>
                        مبلغ البطاقة لا يمكن أن يتجاوز قيمة الفاتورة (
                        {formatDZD(mathResult.effectiveTotal)})
                      </span>
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-2">
                    <button
                      onClick={() => {
                        setCashReceived(mathResult.effectiveTotal);
                        setCardReceived?.(0);
                      }}
                      className="py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-bold border border-emerald-200 active:scale-95"
                    >
                      كاش كامل
                    </button>
                    <button
                      onClick={() => {
                        setCashReceived(0);
                        setCardReceived?.(mathResult.effectiveTotal);
                      }}
                      className="py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-bold border border-blue-200 active:scale-95"
                    >
                      بطاقة كاملة
                    </button>
                    <button
                      onClick={() => {
                        const half = Math.round(mathResult.effectiveTotal / 2);
                        setCashReceived(half);
                        setCardReceived?.(mathResult.effectiveTotal - half);
                      }}
                      className="py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold border border-indigo-200 active:scale-95"
                    >
                      مناصفة (50/50)
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-auto pt-4 border-t border-slate-200">
                  <label className="text-xs font-black text-slate-500 uppercase tracking-wider mb-2 block text-center flex items-center justify-center gap-1.5">
                    <Wallet size={15} />
                    المبلغ المستلم نقداً (كاش)
                  </label>
                  <div className="relative group">
                    <span className="absolute left-6 top-1/2 -translate-y-1/2 text-2xl font-black text-indigo-300 pointer-events-none transition-colors group-focus-within:text-indigo-500">
                      دج
                    </span>
                    <input
                      autoFocus
                      type="number"
                      value={cash || ''}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        setCashReceived(Number(e.target.value))
                      }
                      className="w-full text-center py-3 text-4xl sm:text-5xl lg:text-6xl font-black font-digital bg-white border-2 border-slate-200 text-slate-800 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/20 rounded-2xl outline-none transition-all placeholder:text-slate-200 shadow-inner"
                      placeholder="0"
                    />
                  </div>

                  {/* ── شريط الفئات النقدية السريعة (Quick Cash Tender Presets) ── */}
                  <div className="flex flex-wrap items-center gap-2 mt-3">
                    {/* زر مبلغ مطابق */}
                    {total > 0 && (
                      <button
                        type="button"
                        onClick={() => setCashReceived(mathResult.effectiveTotal)}
                        className="flex-1 min-w-[130px] py-2.5 px-3 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-extrabold text-xs border border-emerald-200 transition-all active:scale-95 flex items-center justify-center gap-1 shadow-xs"
                      >
                        <span>مبلغ مطابق</span>
                        <span className="font-mono text-emerald-600 font-black">
                          ({formatDZD(mathResult.effectiveTotal)})
                        </span>
                      </button>
                    )}

                    {/* أزرار الفئات النقدية الذكية المقربة */}
                    {smartPresets.map(val => {
                      const change = val - mathResult.effectiveTotal;
                      return (
                        <button
                          key={val}
                          type="button"
                          onClick={() => setCashReceived(val)}
                          className={`flex-1 min-w-[75px] py-1.5 px-2 rounded-xl font-mono border transition-all active:scale-95 flex flex-col items-center justify-center ${
                            cash === val
                              ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                              : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200 shadow-xs'
                          }`}
                        >
                          <span className="font-black text-xs">
                            {val.toLocaleString('fr-DZ')} دج
                          </span>
                          {change > 0 && (
                            <span
                              className={`text-[10px] font-bold ${
                                cash === val ? 'text-indigo-200' : 'text-slate-400'
                              }`}
                            >
                              (+{change.toLocaleString('fr-DZ')} فكة)
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {/* زر تسديد الفاتورة + كامل الديون السابقة للزبون إن وجدت */}
                  {(selectedCustomer?.debt || 0) > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setCashReceived(
                          total > 0
                            ? mathResult.effectiveTotal + (selectedCustomer?.debt || 0)
                            : selectedCustomer?.debt || 0
                        )
                      }
                      className="w-full mt-2.5 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 font-bold text-rose-700 text-xs transition-colors border border-rose-200 active:scale-95 flex items-center justify-center gap-2"
                    >
                      <span>تسديد الفاتورة + كامل الديون السابقة:</span>
                      <span className="font-mono font-black text-rose-600">
                        {formatDZD(mathResult.effectiveTotal + (selectedCustomer?.debt || 0))}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* LEFT COLUMN (THE LEDGER & ACTIONS) */}
            <div className="md:w-[50%] bg-slate-900 text-white flex flex-col relative overflow-hidden">
              {/* Modern Gradients */}
              <div className="absolute top-0 right-0 w-[40rem] h-[40rem] bg-indigo-500/20 rounded-full blur-[120px] pointer-events-none -translate-y-1/2 translate-x-1/4" />
              <div className="absolute bottom-0 left-0 w-[40rem] h-[40rem] bg-rose-500/10 rounded-full blur-[120px] pointer-events-none translate-y-1/3 -translate-x-1/4" />

              {/* Scrollable Ledger Body */}
              <div className="relative z-10 flex-1 overflow-y-auto custom-scrollbar p-5 sm:p-7 flex flex-col gap-5 sm:gap-6">
                <div className="flex items-center gap-3 text-indigo-300">
                  <div className="p-2 bg-indigo-500/20 rounded-xl">
                    <Calculator size={24} strokeWidth={2.5} className="text-indigo-400" />
                  </div>
                  <h3 className="font-black tracking-widest text-lg uppercase text-transparent bg-clip-text bg-gradient-to-r from-indigo-200 to-indigo-100">
                    كشف الحساب التفاعلي
                  </h3>
                </div>

                {/* Interactive Ledger */}
                <div className="bg-white/[0.03] backdrop-blur-2xl border border-white/10 rounded-2xl p-4 sm:p-6 flex flex-col gap-4 sm:gap-6 shadow-2xl">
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
                    <div className="flex flex-col gap-2 pb-6 border-b border-white/5">
                      <div className="flex justify-between items-center">
                        <span className="font-bold text-slate-300 text-lg">
                          مشتريات الفاتورة الحالية:
                        </span>
                        <span
                          className="font-black text-rose-400 text-3xl tracking-tight"
                          dir="ltr"
                        >
                          -{formatDZD(mathResult.effectiveTotal)}
                        </span>
                      </div>
                      {appliedDiscount > 0 && (
                        <div className="flex justify-between items-center text-xs font-bold text-emerald-400 bg-emerald-500/10 px-3 py-1.5 rounded-lg border border-emerald-500/20">
                          <span>الخصم المطبق على الفاتورة:</span>
                          <span dir="ltr">-{formatDZD(appliedDiscount)}</span>
                        </div>
                      )}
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

                  {/* Row 4: Card Received */}
                  {card > 0 && (
                    <div className="flex justify-between items-center pb-6 border-b border-white/5">
                      <span className="font-bold text-blue-300 text-lg">المبلغ بالبطاقة:</span>
                      <span
                        className="font-black text-blue-400 text-4xl tracking-tight drop-shadow-[0_0_15px_rgba(96,165,250,0.3)]"
                        dir="ltr"
                      >
                        +{formatDZD(card)}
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
                <div className="flex flex-col gap-3 min-h-[60px]">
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
                      <div className="flex items-center justify-between bg-white/5 border border-white/10 text-slate-200 px-4 py-3 rounded-xl font-bold text-sm">
                        <span className="flex items-center gap-2 text-slate-300">
                          <ArrowLeftRight size={16} className="text-amber-400" />
                          باقي الصرف المرجع للزبون:
                        </span>
                        <span className="font-mono font-bold text-emerald-400 text-lg">
                          {formatDZD(changeDue)}
                        </span>
                      </div>
                    )}
                  </AnimatePresence>
                </div>
              </div>

              {/* Action Buttons (Pinned Sticky Footer) */}
              <div className="relative z-10 p-4 sm:p-6 bg-slate-900/95 backdrop-blur-md border-t border-white/10 flex flex-col gap-3 shrink-0 mt-auto shadow-2xl">
                {hasCustomer && (
                  <button
                    disabled={isConfirmDisabled || isSubmitting || confirming}
                    onClick={handleConfirmWhatsApp}
                    className={`w-full py-3.5 sm:py-4 rounded-xl font-bold text-lg sm:text-xl flex items-center justify-center gap-3 transition-all duration-300 shadow-xl
                        ${isConfirmDisabled || isSubmitting || confirming ? 'bg-white/5 text-white/20 cursor-not-allowed border border-white/5' : 'bg-[#25D366] hover:bg-[#128C7E] text-white shadow-[#25D366]/30 border border-[#25D366]/50 active:scale-[0.98]'}`}
                  >
                    <svg
                      viewBox="0 0 24 24"
                      width="24"
                      height="24"
                      stroke="currentColor"
                      strokeWidth="2"
                      fill="none"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
                    </svg>
                    إتمام وإرسال الفاتورة عبر WhatsApp
                  </button>
                )}

                {/* Giant Confirm Button */}
                <button
                  disabled={isConfirmDisabled || isSubmitting || confirming}
                  onClick={handleConfirm}
                  className={`w-full py-4 sm:py-5 rounded-2xl font-black text-xl sm:text-2xl flex items-center justify-center gap-4 transition-all duration-300 shadow-2xl relative overflow-hidden group
                        ${isConfirmDisabled || isSubmitting || confirming ? 'bg-white/5 text-white/20 cursor-not-allowed border border-white/5' : 'bg-gradient-to-r from-indigo-500 via-purple-500 to-indigo-500 bg-[length:200%_auto] hover:bg-[position:right_center] text-white shadow-[0_0_40px_rgba(99,102,241,0.4)] active:scale-[0.98] border border-indigo-400/30'}`}
                >
                  {confirming || isSubmitting ? (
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
