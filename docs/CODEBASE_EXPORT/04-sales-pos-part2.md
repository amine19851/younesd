

===== FILE: src/modules/Sales/POS/components/CheckoutModal.tsx (523 lines) =====
```typescript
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
                  onChange={e => setCustomerSearchQuery(e.target.value)}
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
                onChange={e => setCashReceived(Number(e.target.value))}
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
                    onChange={e => setAddChangeToCredit(e.target.checked)}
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
                    onChange={e => setSendWhatsApp(e.target.checked)}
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

```


===== FILE: src/modules/Sales/POS/components/CustomerSelectModal.tsx (246 lines) =====
```typescript
import React, { useState } from 'react';
import { formatDZD } from '../../../../shared/utils/format';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Search, UserPlus, ShieldAlert } from 'lucide-react';
import { posSounds } from '../../../../utils/audioUtils';

import { Customer } from '../../../../shared/types';

import { uuid } from '../../../../lib/uuid';

interface CustomerSelectModalProps {
  isOpen: boolean;
  onClose: () => void;
  customers: Customer[];
  onSelectCustomer: (customer: Customer) => void;
  onAddCustomer: (customer: Customer) => void;
}

export const CustomerSelectModal: React.FC<CustomerSelectModalProps> = ({
  isOpen,
  onClose,
  customers,
  onSelectCustomer,
  onAddCustomer,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [isAddingNew, setIsAddingNew] = useState(false);
  const [newCustomer, setNewCustomer] = useState({
    name: '',
    phone: '',
    creditLimit: 50000,
    category: 'retail',
  });

  const filteredCustomers = customers.filter(
    c =>
      c.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (c.phone && c.phone.includes(searchTerm))
  );

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm"
          dir="rtl"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            className="bg-white/90 backdrop-blur-3xl w-full max-w-2xl rounded-3xl shadow-2xl border border-white flex flex-col h-[80vh] max-h-[600px] overflow-hidden"
          >
            {/* Header */}
            <div className="flex justify-between items-center p-5 border-b border-gray-100 bg-white/50">
              <h3 className="text-xl font-bold text-gray-800">
                {isAddingNew ? 'إضافة زبون جديد' : 'اختيار زبون للكريدي'}
              </h3>
              <button
                onClick={() => (isAddingNew ? setIsAddingNew(false) : onClose())}
                className="p-2 text-gray-400 hover:text-red-500 bg-white/50 rounded-full transition-colors"
              >
                <X size={20} />
              </button>
            </div>

            {isAddingNew ? (
              <div className="p-6 flex-1 overflow-y-auto">
                <div className="space-y-4">
                  <div>
                    <label className="block text-sm font-bold text-gray-700 mb-1">
                      الاسم الكامل <span className="text-red-500">*</span>
                    </label>
                    <input
                      autoFocus
                      type="text"
                      value={newCustomer.name}
                      onChange={e => setNewCustomer({ ...newCustomer, name: e.target.value })}
                      className="w-full p-3 rounded-xl border border-gray-200 bg-white focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                      placeholder="محمد كذا..."
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-bold text-gray-700 mb-1">رقم الهاتف</label>
                    <input
                      type="text"
                      value={newCustomer.phone}
                      onChange={e => setNewCustomer({ ...newCustomer, phone: e.target.value })}
                      className="w-full p-3 rounded-xl border border-gray-200 bg-white focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                      placeholder="055..."
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-bold text-gray-700 mb-1">
                      سقف الكريدي (دينار)
                    </label>
                    <input
                      type="number"
                      value={newCustomer.creditLimit}
                      onChange={e =>
                        setNewCustomer({ ...newCustomer, creditLimit: Number(e.target.value) })
                      }
                      className="w-full p-3 rounded-xl border border-gray-200 bg-white focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                    />
                  </div>
                  <div className="pt-4 flex gap-3">
                    <button
                      onClick={() => setIsAddingNew(false)}
                      className="flex-1 p-3 rounded-xl font-bold text-gray-600 bg-gray-100 hover:bg-gray-200 transition-colors"
                    >
                      إلغاء
                    </button>
                    <button
                      onClick={() => {
                        if (!newCustomer.name.trim()) return alert('يرجى إدخال اسم الزبون');
                        const customerData: Customer = {
                          id: `tmp_${uuid()}`,
                          name: newCustomer.name,
                          phone: newCustomer.phone,
                          creditLimit: newCustomer.creditLimit,
                          category: newCustomer.category as 'retail' | 'wholesale',
                          debt: 0,
                          creditBalance: 0,
                          balance: 0,
                          loyaltyPoints: 0,
                          lifetimeValue: 0,
                        };
                        onAddCustomer(customerData);
                        posSounds.playSuccess();
                        setIsAddingNew(false);
                        setNewCustomer({
                          name: '',
                          phone: '',
                          creditLimit: 50000,
                          category: 'retail',
                        });
                      }}
                      className="flex-1 p-3 rounded-xl font-bold text-white bg-blue-600 hover:bg-blue-700 transition-colors"
                    >
                      حفظ واختيار
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <>
                {/* Search Bar */}
                <div className="p-4 bg-slate-50/50">
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <Search
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400"
                        size={18}
                      />
                      <input
                        type="text"
                        autoFocus
                        placeholder="ابحث بالاسم أو رقم الهاتف..."
                        value={searchTerm || ''}
                        onChange={e => setSearchTerm(e.target.value)}
                        className="w-full pl-4 pr-10 py-3 rounded-xl border border-gray-200 bg-white shadow-sm focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                      />
                    </div>
                    <button
                      onClick={() => setIsAddingNew(true)}
                      className="flex items-center gap-2 px-4 py-2 bg-blue-50 text-blue-600 rounded-xl font-bold border border-blue-100 hover:bg-blue-100 transition-all"
                    >
                      <UserPlus size={18} />
                      <span>زبون جديد</span>
                    </button>
                  </div>
                </div>

                {/* Customer List */}
                <div className="flex-1 overflow-y-auto p-4 space-y-2 custom-scrollbar">
                  {filteredCustomers.length === 0 ? (
                    <div className="text-center py-10 text-gray-500">لا يوجد زبون مطابق للبحث</div>
                  ) : (
                    filteredCustomers.map(customer => {
                      const debt = customer.debt || 0;
                      const limit = customer.creditLimit || 0;
                      const availableCredit = limit > 0 ? limit - debt : 0;
                      const isOverLimit = limit > 0 && debt >= limit;

                      return (
                        <button
                          key={customer.id}
                          onClick={() => {
                            if (isOverLimit) {
                              posSounds.playError();
                              alert('هذا الزبون تجاوز سقف الكريدي المسموح به!');
                              return;
                            }
                            posSounds.playSuccess();
                            onSelectCustomer(customer);
                          }}
                          className={`w-full text-right p-4 rounded-2xl border transition-all flex items-center justify-between ${isOverLimit ? 'bg-red-50 border-red-100 opacity-60' : 'bg-white border-gray-100 hover:border-blue-300 hover:shadow-md'}`}
                        >
                          <div>
                            <div className="font-bold text-gray-800 text-lg">{customer.name}</div>
                            <div className="text-sm text-gray-500 flex gap-4 mt-1">
                              <span>الهاتف: {customer.phone || 'غير متوفر'}</span>
                              <span className="text-blue-600">
                                الفئة: {customer.category === 'wholesale' ? 'جملة' : 'تجزئة'}
                              </span>
                            </div>
                          </div>
                          <div className="text-left flex flex-col items-end">
                            <div
                              className={`font-bold text-lg font-digital ${debt > 0 ? 'text-red-500' : (customer.creditBalance || 0) > 0 ? 'text-emerald-500' : 'text-emerald-500'}`}
                            >
                              {debt > 0
                                ? `الديون: ${formatDZD(debt)}`
                                : (customer.creditBalance || 0) > 0
                                  ? `رصيد مسبق: ${formatDZD(customer.creditBalance)}`
                                  : `رصيد صافي`}
                            </div>
                            <div className="text-xs text-gray-500 mt-1 flex items-center gap-1">
                              {isOverLimit ? (
                                <span className="text-red-500 flex items-center gap-1 font-bold">
                                  <ShieldAlert size={12} /> متجاوز للسقف ({limit})
                                </span>
                              ) : (
                                <span>
                                  المتبقي من السقف:{' '}
                                  <span className="font-bold">
                                    {limit > 0 ? formatDZD(availableCredit) : 'غير محدد'}
                                  </span>
                                </span>
                              )}
                            </div>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};

```


===== FILE: src/modules/Sales/POS/components/HoldCartModal.tsx (120 lines) =====
```typescript
import React from 'react';
import { motion } from 'framer-motion';
import { Modal } from '../../../../shared/components/Modal';
import { Clock, User, Package, PlayCircle, Trash2 } from 'lucide-react';
import { posSounds } from '../../../../utils/audioUtils';
import { HeldCart, CartItem } from '../../../../shared/types';
import { lineTotal as calcLine, roundMoney } from '../../../../core/financial/money';
import { formatDZD } from '../../../../shared/utils/format';

interface HoldCartModalProps {
  isOpen: boolean;
  onClose: () => void;
  heldCarts: HeldCart[];
  onRestoreCart: (cartIndex: number) => void;
  onDeleteCart: (cartIndex: number) => void;
}

export const HoldCartModal: React.FC<HoldCartModalProps> = ({
  isOpen,
  onClose,
  heldCarts,
  onRestoreCart,
  onDeleteCart,
}) => {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        <>
          <Clock className="text-blue-500" />
          السلال المعلقة
          <span className="bg-blue-100 text-blue-700 text-sm px-2 py-0.5 rounded-full">
            {heldCarts.length}
          </span>
        </>
      }
    >
      <div className="flex-1 overflow-y-auto p-4 space-y-3 custom-scrollbar h-[70vh] max-h-[420px]">
        {heldCarts.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-gray-400">
            <Package size={64} className="opacity-20 mb-4" />
            <p className="text-xl font-bold">لا توجد سلال معلقة حالياً</p>
            <p className="text-sm mt-2">اضغط على زر (تعليق) أو (F8) لتعليق سلة زبون.</p>
          </div>
        ) : (
          heldCarts.map((heldCart, index) => {
            const total = roundMoney(
              heldCart.cart.reduce(
                (sum: number, item: CartItem) => sum + calcLine(item.price, item.qty),
                0
              )
            );
            const itemCount = heldCart.cart.reduce(
              (sum: number, item: CartItem) => sum + item.qty,
              0
            );
            const timeStr = new Date(heldCart.timestamp).toLocaleTimeString('ar-DZ', {
              hour: '2-digit',
              minute: '2-digit',
            });

            return (
              <motion.div
                key={heldCart.timestamp}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="flex items-center justify-between p-4 bg-white border border-gray-100 rounded-2xl shadow-sm hover:shadow-md transition-shadow"
              >
                <div className="flex-1">
                  <div className="flex items-center gap-3 mb-2">
                    <span className="font-bold text-gray-800 flex items-center gap-1">
                      <Clock size={14} className="text-gray-400" /> {timeStr}
                    </span>
                    {heldCart.customer && (
                      <span className="text-sm font-bold text-blue-600 bg-blue-50 px-2 py-0.5 rounded-md flex items-center gap-1">
                        <User size={14} /> {heldCart.customer.name}
                      </span>
                    )}
                  </div>
                  <div className="text-sm text-gray-500 flex gap-4">
                    <span>
                      المنتجات: <span className="font-bold text-gray-700">{itemCount}</span>
                    </span>
                    <span>
                      الإجمالي: <span className="font-bold text-gray-700">{formatDZD(total)}</span>
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      posSounds.playRemove();
                      onDeleteCart(index);
                    }}
                    className="p-3 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-xl transition-colors"
                    title="حذف نهائياً"
                  >
                    <Trash2 size={20} />
                  </button>
                  <button
                    onClick={() => {
                      posSounds.playSuccess();
                      onRestoreCart(index);
                    }}
                    className="px-6 py-3 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl shadow-lg shadow-blue-500/30 flex items-center gap-2 transition-all active:scale-95"
                  >
                    <PlayCircle size={20} />
                    استرجاع
                  </button>
                </div>
              </motion.div>
            );
          })
        )}
      </div>
    </Modal>
  );
};

```


===== FILE: src/modules/Sales/POS/components/ProductGrid.tsx (561 lines) =====
```typescript
import type { Product, CartItem } from '../../../../shared/types';
import React, { useState, useMemo } from 'react';
import { formatDZD } from '../../../../shared/utils/format';
import { motion } from 'framer-motion';
import { Search, Package } from 'lucide-react';
import { posSounds } from '../../../../utils/audioUtils';
import { useStore } from '../../../../store/useStore';
import { getAssetUrl } from '../../../../api/client';
import { useBarcodeScanner } from '../../../../hooks/useBarcodeScanner';

import { QuickEditProductModal } from './QuickEditProductModal';
import { Edit3 } from 'lucide-react';

// 1. مكون البطاقة المعزول (يمنع التشنج)
const getAvatarColor = (name: string) => {
  const colors = [
    'bg-rose-500',
    'bg-blue-500',
    'bg-emerald-500',
    'bg-amber-500',
    'bg-purple-500',
    'bg-teal-500',
    'bg-indigo-500',
    'bg-pink-500',
    'bg-fuchsia-500',
    'bg-cyan-500',
    'bg-sky-500',
    'bg-violet-500',
  ];
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  return colors[Math.abs(hash) % colors.length];
};

const MemoizedProductCard = React.memo(
  ({
    product,
    price,
    inCartQty,
    onAdd,
    onEdit,
    isFocused,
    allowNegativeStock,
  }: {
    product: Product;
    price: number;
    inCartQty: number;
    onAdd: (p: Product, qty: number, isScale: boolean) => void;
    onEdit?: (p: Product) => void;
    isFocused?: boolean;
    allowNegativeStock?: boolean;
  }) => {
    const cardRef = React.useRef<HTMLDivElement>(null);

    React.useEffect(() => {
      if (isFocused && cardRef.current) {
        cardRef.current.scrollIntoView({
          behavior: 'smooth',
          block: 'nearest',
        });
      }
    }, [isFocused]);

    const isOut = product.shopStock <= 0;
    const isDisabled = isOut && !allowNegativeStock;
    const minSt = product.minStock || 5;
    const isLow = !isOut && product.shopStock <= minSt;

    return (
      <div
        ref={cardRef}
        data-testid="product-tile"
        onClick={() => {
          if (!isDisabled) onAdd(product, 1, false);
          else posSounds.playError();
        }}
        onMouseDown={e => e.preventDefault()}
        className={`rounded-2xl shadow-sm border flex flex-col h-[155px] cursor-pointer select-none relative group transition-all active:scale-95 hover:shadow-md
        ${
          isFocused
            ? 'border-indigo-600 ring-2 ring-indigo-200 scale-95 shadow-md bg-indigo-50'
            : inCartQty > 0
              ? 'border-indigo-400 ring-2 ring-indigo-100 bg-white'
              : isDisabled
                ? 'border-rose-200 bg-rose-50/60 opacity-60 grayscale cursor-not-allowed'
                : isOut
                  ? 'border-rose-300 bg-rose-50 hover:border-rose-400'
                  : isLow
                    ? 'border-amber-300 bg-amber-50/40 hover:border-amber-400'
                    : 'border-slate-200 bg-white'
        }`}
      >
        {/* Edit Quick Button */}
        {onEdit && (
          <button
            onClick={e => {
              e.stopPropagation();
              onEdit(product);
            }}
            onMouseDown={e => e.stopPropagation()}
            className="absolute top-1.5 left-1.5 z-10 bg-white/80 backdrop-blur-md border shadow-sm p-1.5 rounded-lg text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 transition-colors opacity-0 group-hover:opacity-100"
          >
            <Edit3 className="w-3.5 h-3.5" />
          </button>
        )}

        <div className="w-full h-20 flex items-center justify-center relative rounded-t-2xl overflow-hidden">
          {product.imageUrl ? (
            <img
              src={getAssetUrl(product.imageUrl)}
              alt={product.name}
              className="w-full h-full object-contain p-1"
            />
          ) : (
            <div
              className={`w-full h-full flex items-center justify-center text-white text-3xl font-black ${getAvatarColor(product.name)} opacity-90`}
            >
              {product.name.charAt(0).toUpperCase()}
            </div>
          )}

          {/* Stock badge */}
          <span
            className={`absolute top-1.5 right-1.5 text-[8px] font-black px-1.5 py-0.5 rounded-lg border shadow-sm
          ${
            isOut
              ? 'bg-rose-600 text-white border-rose-700'
              : isLow
                ? 'bg-amber-400 text-white border-amber-500'
                : 'bg-white/90 text-slate-500 border-slate-100'
          }`}
          >
            {isOut ? 'نفد' : product.shopStock}
          </span>

          {/* Cart qty badge */}
          {inCartQty > 0 && (
            <span className="absolute top-8 left-1.5 bg-indigo-600 text-white text-[9px] font-black px-1.5 py-0.5 rounded-lg shadow-sm">
              ×{inCartQty}
            </span>
          )}
        </div>

        <div className="px-2.5 pt-1.5 pb-2 flex flex-col flex-1 text-right">
          <h3 className="font-bold text-slate-700 text-[11px] line-clamp-2 leading-tight">
            {product.name}
          </h3>
          <div className="flex items-center justify-between mt-auto">
            <p className={`font-black text-[13px] ${isOut ? 'text-rose-400' : 'text-emerald-600'}`}>
              {formatDZD(price)}
            </p>
            {isLow && !isOut && (
              <span className="text-[8px] font-black text-amber-600">⚠️ قليل</span>
            )}
          </div>
        </div>
      </div>
    );
  }
);

export interface ProductGridProps {
  products: Product[];
  categories: string[];
  cart: CartItem[];
  onProductSelect: (product: Product, qty: number, isScale: boolean, customPrice?: number) => void;
  allowNegativeStock?: boolean;
  resetSignal?: number;
}

export const ProductGrid = ({
  products,
  categories,
  cart = [],
  onProductSelect,
  allowNegativeStock: propAllowNegativeStock,
  resetSignal,
}: ProductGridProps) => {
  const storeAllowNegativeStock = useStore(state => state.settings.allowNegativeStock);
  const allowNegativeStock =
    propAllowNegativeStock !== undefined ? propAllowNegativeStock : storeAllowNegativeStock;
  const upsertProduct = useStore(state => state.upsertProduct);

  // searchQuery state removed for performance. using input ref instead.
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('الكل');
  const [displayLimit, setDisplayLimit] = useState(25);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [focusedIndex, setFocusedIndex] = useState(-1);

  const searchInputRef = React.useRef<HTMLInputElement>(null);

  // 🚀 New Global Barcode Scanner Hook
  useBarcodeScanner(scannedCode => {
    const matchedProduct = products.find((p: Product) => {
      const hasAdditional =
        p.metadata?.additionalBarcodes && Array.isArray(p.metadata.additionalBarcodes);
      return (
        p.barcode === scannedCode ||
        p.wholesaleBarcode === scannedCode ||
        (hasAdditional && p.metadata.additionalBarcodes.includes(scannedCode))
      );
    });

    if (matchedProduct) {
      onProductSelect(matchedProduct, 1, false);
      if (searchInputRef.current) searchInputRef.current.value = '';
      setDebouncedQuery('');
      setFocusedIndex(-1);
    } else {
      posSounds.playError();
      if (searchInputRef.current) searchInputRef.current.value = '';
      setDebouncedQuery('');
      setFocusedIndex(-1);
    }
  });

  // Manage debounce locally via ref
  const debounceTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    let val = e.target.value;

    // Normalize AZERTY/Arabic keyboard layout barcode symbols to digits
    const normalizedVal = val
      .split('')
      .map(char => {
        const map: Record<string, string> = {
          '&': '1',
          é: '2',
          É: '2',
          '"': '3',
          "'": '4',
          '(': '5',
          '-': '6',
          è: '7',
          È: '7',
          _: '8',
          ç: '9',
          Ç: '9',
          à: '0',
          À: '0',
        };
        return map[char] || char;
      })
      .join('');

    if (normalizedVal !== val) {
      val = normalizedVal;
      e.target.value = normalizedVal;
    }

    const trimmed = val.trim();

    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      setDebouncedQuery(trimmed);
    }, 300);
  };

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setFocusedIndex(-1);
  }, [debouncedQuery, selectedCategory]);

  React.useEffect(() => {
    if (resetSignal && resetSignal > 0) {
      if (searchInputRef.current) searchInputRef.current.value = '';
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDebouncedQuery('');
      setSelectedCategory('الكل');
    }
  }, [resetSignal]);

  // eslint-disable-next-line unused-imports/no-unused-vars
  const lastScanTimeRef = React.useRef(0);

  const getColumnsCount = () => {
    const width = window.innerWidth;
    if (width >= 1280) return 6; // xl:grid-cols-6
    if (width >= 1024) return 5; // lg:grid-cols-5
    if (width >= 768) return 4; // md:grid-cols-4
    if (width >= 640) return 3; // sm:grid-cols-3
    return 2; // grid-cols-2
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const columns = getColumnsCount();

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setFocusedIndex(prev => {
        if (prev === -1) return 0;
        const next = prev + columns;
        return next < visibleProducts.length ? next : prev;
      });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setFocusedIndex(prev => {
        if (prev === -1) return 0;
        const next = prev - columns;
        return next >= 0 ? next : prev;
      });
    } else if (e.key === 'ArrowLeft') {
      // RTL: left moves to the next element
      e.preventDefault();
      setFocusedIndex(prev => {
        if (prev === -1) return 0;
        const next = prev + 1;
        return next < visibleProducts.length ? next : prev;
      });
    } else if (e.key === 'ArrowRight') {
      // RTL: right moves to the previous element
      e.preventDefault();
      setFocusedIndex(prev => {
        if (prev === -1) return 0;
        const next = prev - 1;
        return next >= 0 ? next : prev;
      });
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (searchInputRef.current) searchInputRef.current.value = '';
      setDebouncedQuery('');
      setFocusedIndex(-1);
      setTimeout(() => searchInputRef.current?.focus(), 10);
    } else if (e.key === 'Tab') {
      // Prevent barcode scanner Tab suffix from stealing focus
      e.preventDefault();
      setTimeout(() => searchInputRef.current?.focus(), 10);
    } else if (e.key === 'Enter') {
      e.preventDefault();

      // If a user types something in the search box and manually hits Enter
      // We check if it matches perfectly, or if there's only 1 visible product
      const currentQuery = e.currentTarget.value.trim();

      // 1. Keyboard focused item
      if (focusedIndex >= 0 && visibleProducts[focusedIndex]) {
        const selectedProduct = visibleProducts[focusedIndex];
        onProductSelect(selectedProduct, 1, false);
        if (searchInputRef.current) searchInputRef.current.value = '';
        setDebouncedQuery('');
        setFocusedIndex(-1);
        return;
      }

      if (currentQuery === '') return;

      const matchedProduct = products.find((p: Product) => {
        const hasAdditional =
          p.metadata?.additionalBarcodes && Array.isArray(p.metadata.additionalBarcodes);
        return (
          p.barcode === currentQuery ||
          p.wholesaleBarcode === currentQuery ||
          (hasAdditional && p.metadata.additionalBarcodes.includes(currentQuery))
        );
      });

      if (matchedProduct) {
        onProductSelect(matchedProduct, 1, false);
        if (searchInputRef.current) searchInputRef.current.value = '';
        setDebouncedQuery('');
        setFocusedIndex(-1);
      } else if (visibleProducts.length === 1) {
        onProductSelect(visibleProducts[0], 1, false);
        if (searchInputRef.current) searchInputRef.current.value = '';
        setDebouncedQuery('');
        setFocusedIndex(-1);
      }
    }
  };

  const filteredProducts = useMemo(() => {
    return products.filter((p: Product) => {
      const matchesCategory = selectedCategory === 'الكل' || p.category === selectedCategory;
      const hasAdditional =
        p.metadata?.additionalBarcodes && Array.isArray(p.metadata.additionalBarcodes);
      const q = debouncedQuery.toLowerCase();
      const matchesSearch =
        !q ||
        (p.name && p.name.toLowerCase().includes(q)) ||
        (p.barcode && p.barcode.includes(debouncedQuery)) ||
        (hasAdditional &&
          p.metadata.additionalBarcodes.some((b: string) => b && b.includes(debouncedQuery)));
      return matchesCategory && matchesSearch;
    });
  }, [products, selectedCategory, debouncedQuery]);

  // eslint-disable-next-line react-hooks/preserve-manual-memoization
  const visibleProducts = useMemo(
    () => filteredProducts.slice(0, displayLimit),
    [filteredProducts, displayLimit]
  );

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const { scrollTop, scrollHeight, clientHeight } = e.currentTarget;
    if (scrollHeight - scrollTop <= clientHeight + 100) {
      if (displayLimit < filteredProducts.length) {
        setDisplayLimit(prev => prev + 25);
      }
    }
  };

  const handleSaveEdit = (updatedProduct: Product) => {
    upsertProduct(updatedProduct);
    setEditingProduct(null);
    posSounds.playSuccess();
  };

  return (
    <div className="flex flex-col h-full bg-slate-50 relative">
      {/* Quick Edit Modal */}
      {editingProduct && (
        <QuickEditProductModal
          product={editingProduct}
          onClose={() => setEditingProduct(null)}
          onSave={handleSaveEdit}
        />
      )}

      {/* شريط البحث */}
      <div className="px-5 py-4 bg-white border-b shrink-0 shadow-sm z-10 sticky top-0">
        <div className="relative mb-3">
          <input
            id="pos-product-search"
            ref={searchInputRef}
            type="text"
            defaultValue=""
            onChange={handleInputChange}
            onKeyDown={handleSearchKeyDown}
            placeholder="ابحث بالاسم أو امسح الباركود..."
            className="w-full h-12 pl-4 pr-12 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition-all outline-none text-base"
          />
          <div className="absolute right-4 top-1/2 -translate-y-1/2 p-1.5 bg-indigo-50 rounded-lg text-indigo-600">
            <Search className="w-5 h-5" />
          </div>
          {debouncedQuery && (
            <button
              onClick={() => {
                if (searchInputRef.current) searchInputRef.current.value = '';
                setDebouncedQuery('');
                setFocusedIndex(-1);
                setTimeout(() => searchInputRef.current?.focus(), 10);
              }}
              onMouseDown={e => e.preventDefault()}
              className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs font-bold"
            >
              مسح
            </button>
          )}
        </div>

        {/* Categories Single Row Shrinkable */}
        <div className="flex gap-1.5 pb-2 pt-1 px-1 w-full">
          <motion.button
            whileTap={{ scale: 0.95 }}
            onClick={() => {
              setSelectedCategory('الكل');
              setDisplayLimit(50);
            }}
            onMouseDown={e => e.preventDefault()}
            className={`flex-1 min-w-0 relative flex items-center justify-center gap-1 px-1 py-2 rounded-xl text-[10px] md:text-[11px] font-black transition-all duration-300 border ${
              selectedCategory === 'الكل'
                ? 'bg-gradient-to-r from-slate-800 to-slate-900 text-white shadow-md shadow-slate-900/20 border-slate-800'
                : 'bg-white text-slate-600 hover:bg-slate-50 hover:border-slate-300 border-slate-200'
            }`}
          >
            <span className="truncate text-center">الكل</span>
            <span
              className={`text-[9px] px-1 py-0.5 rounded font-bold hidden lg:inline-block ${selectedCategory === 'الكل' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'}`}
            >
              {products.length}
            </span>
          </motion.button>

          {categories.map((category: string) => {
            const cnt = products.filter((p: Product) => p.category === category).length;
            const isSelected = selectedCategory === category;

            const gradientColors = [
              'from-indigo-500 to-blue-600',
              'from-emerald-500 to-teal-600',
              'from-rose-500 to-pink-600',
              'from-amber-500 to-orange-600',
              'from-purple-500 to-fuchsia-600',
            ];
            const colorIdx = category.length % gradientColors.length;
            const bgGradient = gradientColors[colorIdx];

            return (
              <motion.button
                key={category}
                whileTap={{ scale: 0.95 }}
                onClick={() => {
                  setSelectedCategory(category);
                  setDisplayLimit(50);
                }}
                onMouseDown={e => e.preventDefault()}
                className={`flex-1 min-w-0 relative flex items-center justify-center gap-1 px-1 py-2 rounded-xl text-[10px] md:text-[11px] font-black transition-all duration-300 border overflow-hidden ${
                  isSelected
                    ? `bg-gradient-to-r ${bgGradient} text-white shadow-md border-transparent`
                    : 'bg-white text-slate-600 hover:bg-slate-50 hover:border-slate-300 border-slate-200 shadow-sm'
                }`}
              >
                {isSelected && (
                  <motion.div
                    layoutId="category-active-bg"
                    className="absolute inset-0 bg-black/10 mix-blend-overlay"
                  />
                )}

                <span className="truncate relative z-10 text-center">{category}</span>

                <span
                  className={`relative z-10 text-[9px] px-1 py-0.5 rounded font-bold transition-colors hidden lg:inline-block ${
                    isSelected ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {cnt}
                </span>
              </motion.button>
            );
          })}
        </div>
      </div>

      {/* شبكة المنتجات (Lazy Rendering) */}
      <div className="flex-1 overflow-y-auto p-4 custom-scrollbar" onScroll={handleScroll}>
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
          {visibleProducts.map((product: Product, index: number) => {
            const cartItem = cart.find((item: CartItem) => item.id === product.id);
            const qtyInCart = cartItem ? cartItem.qty : 0;
            return (
              <MemoizedProductCard
                key={product.id}
                product={product}
                price={product.sellPrice}
                inCartQty={qtyInCart}
                onAdd={onProductSelect}
                onEdit={setEditingProduct}
                isFocused={index === focusedIndex}
                allowNegativeStock={allowNegativeStock}
              />
            );
          })}
        </div>

        {visibleProducts.length === 0 && (
          <div className="h-full flex flex-col items-center justify-center text-slate-400 gap-4 opacity-70">
            <div className="w-24 h-24 bg-slate-100 rounded-full flex items-center justify-center">
              <Package className="w-12 h-12" />
            </div>
            <p className="text-lg font-bold">لا توجد منتجات مطابقة</p>
          </div>
        )}
      </div>
    </div>
  );
};

```
