import React, { useState, useMemo, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  X,
  Search,
  UserPlus,
  ShieldAlert,
  CheckCircle2,
  Wallet,
  Banknote,
  User,
  ArrowRight,
  Phone,
  Coins,
  Sparkles,
  Check,
} from 'lucide-react';
import { notify } from '../../../../shared/notify';
import { formatDZD, formatDZDPlain } from '../../../../shared/utils/format';
import { posSounds } from '../../../../shared/utils/audioUtils';
import type { Customer } from '../../../../shared/types';
import { uuid } from '../../../../lib/uuid';

export interface CustomerHubModalProps {
  isOpen: boolean;
  onClose: () => void;
  customers: Customer[];
  selectedCustomerId?: string | number | null;
  onSelectCustomer: (customer: Customer, mode?: 'credit' | 'cash') => void;
  onAddCustomer: (customer: Customer) => void;
  onCollectPayment?: (customerId: string | number, amount: number) => Promise<void> | void;
}

export const CustomerHubModal = ({
  isOpen,
  onClose,
  customers,
  selectedCustomerId,
  onSelectCustomer,
  onAddCustomer,
  onCollectPayment,
}: CustomerHubModalProps) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [isAddingNew, setIsAddingNew] = useState(false);
  const [activeCustomer, setActiveCustomer] = useState<Customer | null>(null);
  const [activeTab, setActiveTab] = useState<'assign' | 'settle'>('assign');
  const [paymentAmount, setPaymentAmount] = useState<number | ''>('');
  const [isSubmittingPayment, setIsSubmittingPayment] = useState(false);

  // New customer form state
  const [newCustomer, setNewCustomer] = useState({
    name: '',
    phone: '',
    creditLimit: 50000,
    category: 'retail',
  });

  // Keep activeCustomer in sync with customers list or selectedCustomerId
  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect */
    if (!isOpen) {
      setSearchTerm('');
      setIsAddingNew(false);
      setPaymentAmount('');
      return;
    }

    if (selectedCustomerId) {
      const match = customers.find(c => String(c.id) === String(selectedCustomerId));
      if (match) {
        setActiveCustomer(match);
        return;
      }
    }

    // Default to first customer with debt, or first in list
    if (customers.length > 0 && !activeCustomer) {
      const withDebt = customers.find(c => (c.debt || c.currentDebt || 0) > 0);
      setActiveCustomer(withDebt || customers[0] || null);
    }
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [isOpen, selectedCustomerId, customers, activeCustomer]);

  // When activeCustomer changes, reset settlement input
  useEffect(() => {
    /* eslint-disable-next-line react-hooks/set-state-in-effect */
    setPaymentAmount('');
  }, [activeCustomer?.id]);

  const filteredCustomers = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c: Customer) => c.name.toLowerCase().includes(q) || (c.phone && c.phone.includes(q))
    );
  }, [customers, searchTerm]);

  if (!isOpen) return null;

  // Active customer financials
  const activeDebt = activeCustomer
    ? Number(activeCustomer.debt ?? activeCustomer.currentDebt ?? 0)
    : 0;
  const activeCreditBalance = activeCustomer ? Number(activeCustomer.creditBalance ?? 0) : 0;
  const activeCreditLimit = activeCustomer ? Number(activeCustomer.creditLimit ?? 0) : 0;
  const availableCredit = activeCreditLimit > 0 ? Math.max(0, activeCreditLimit - activeDebt) : 0;
  const isOverLimit = activeCreditLimit > 0 && activeDebt >= activeCreditLimit;

  // Settle calculations
  const numericPayment = typeof paymentAmount === 'number' ? paymentAmount : 0;
  const remainingDebtAfterPay = Math.max(0, activeDebt - numericPayment);
  const surplusCreditAfterPay =
    numericPayment > activeDebt
      ? activeCreditBalance + (numericPayment - activeDebt)
      : activeCreditBalance;

  const handleCreateCustomer = () => {
    if (!newCustomer.name.trim()) {
      notify.warning('يرجى إدخال اسم الزبون');
      return;
    }
    const customerData: Customer = {
      id: `tmp_${uuid()}`,
      name: newCustomer.name.trim(),
      phone: newCustomer.phone.trim(),
      creditLimit: Number(newCustomer.creditLimit) || 0,
      category: newCustomer.category as 'retail' | 'wholesale',
      debt: 0,
      creditBalance: 0,
      balance: 0,
      loyaltyPoints: 0,
      lifetimeValue: 0,
    };
    onAddCustomer(customerData);
    posSounds.playSuccess();
    setActiveCustomer(customerData);
    setIsAddingNew(false);
    setNewCustomer({
      name: '',
      phone: '',
      creditLimit: 50000,
      category: 'retail',
    });
    notify.success(`تمت إضافة الزبون "${customerData.name}" بنجاح`);
  };

  const handleSettlePayment = async () => {
    if (!activeCustomer) return;
    if (numericPayment <= 0) {
      notify.warning('يرجى إدخال مبلغ تسديد صالح أكبر من الصفر');
      return;
    }
    if (!onCollectPayment) {
      notify.warning('خاصية التسديد المالي المباشر غير مهيأة');
      return;
    }

    try {
      setIsSubmittingPayment(true);
      await onCollectPayment(activeCustomer.id, numericPayment);
      posSounds.playSuccess();
      setPaymentAmount('');
    } catch {
      notify.error('تعذر تسجيل عملية التسديد، يرجى المحاولة مرة أخرى');
    } finally {
      setIsSubmittingPayment(false);
    }
  };

  return (
    <AnimatePresence>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/60 backdrop-blur-sm"
        dir="rtl"
        data-testid="customer-hub-modal"
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 15 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 15 }}
          className="bg-white w-full max-w-5xl rounded-3xl shadow-2xl border border-slate-200 flex flex-col h-[90vh] max-h-[720px] overflow-hidden"
        >
          {/* ── Top Header ── */}
          <div className="flex justify-between items-center px-6 py-4 border-b border-slate-100 bg-slate-50/75 shrink-0">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-md shadow-indigo-500/20">
                <User size={20} strokeWidth={2.5} />
              </div>
              <div>
                <h3 className="text-lg font-black text-slate-800">
                  {isAddingNew ? 'إضافة زبون جديد للنظام' : 'إدارة حساب الزبون والآجل والتسديد'}
                </h3>
                <p className="text-xs font-bold text-slate-500 mt-0.5">
                  {isAddingNew
                    ? 'أدخل بيانات الزبون وسقف الكريدي المسموح'
                    : 'اختيار زبون للبيع بالكريدي أو الكاش، وتسديد الديون فورياً دون مغادرة شاشة البيع'}
                </p>
              </div>
            </div>

            <button
              onClick={() => (isAddingNew ? setIsAddingNew(false) : onClose())}
              className="p-2 text-slate-400 hover:text-rose-600 bg-white hover:bg-rose-50 border border-slate-200 rounded-full transition-all"
              data-testid="close-customer-hub-btn"
            >
              <X size={18} strokeWidth={2.5} />
            </button>
          </div>

          {/* ── Form View (Add Customer) ── */}
          {isAddingNew ? (
            <div className="p-6 flex-1 overflow-y-auto bg-slate-50/40">
              <div className="max-w-xl mx-auto space-y-4 bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
                <div>
                  <label className="block text-xs font-black text-slate-700 mb-1.5">
                    الاسم الكامل للزبون <span className="text-rose-500">*</span>
                  </label>
                  <input
                    autoFocus
                    type="text"
                    value={newCustomer.name}
                    onChange={e => setNewCustomer({ ...newCustomer, name: e.target.value })}
                    className="w-full p-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:ring-2 focus:ring-indigo-500 outline-none transition-all font-bold text-sm"
                    placeholder="مثال: يوسف بلحاج..."
                  />
                </div>

                <div>
                  <label className="block text-xs font-black text-slate-700 mb-1.5">
                    رقم الهاتف (اختياري)
                  </label>
                  <input
                    type="text"
                    value={newCustomer.phone}
                    onChange={e => setNewCustomer({ ...newCustomer, phone: e.target.value })}
                    className="w-full p-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:ring-2 focus:ring-indigo-500 outline-none transition-all font-mono text-sm"
                    placeholder="0550..."
                    dir="ltr"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-black text-slate-700 mb-1.5">
                      سقف الكريدي (دج)
                    </label>
                    <input
                      type="number"
                      value={newCustomer.creditLimit}
                      onChange={e =>
                        setNewCustomer({ ...newCustomer, creditLimit: Number(e.target.value) })
                      }
                      className="w-full p-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:ring-2 focus:ring-indigo-500 outline-none transition-all font-mono font-bold text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-black text-slate-700 mb-1.5">
                      فئة التسعير
                    </label>
                    <select
                      value={newCustomer.category}
                      onChange={e => setNewCustomer({ ...newCustomer, category: e.target.value })}
                      className="w-full p-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:ring-2 focus:ring-indigo-500 outline-none transition-all font-bold text-sm"
                    >
                      <option value="retail">تجزئة (عادي)</option>
                      <option value="wholesale">جملة</option>
                    </select>
                  </div>
                </div>

                <div className="pt-4 flex gap-3">
                  <button
                    onClick={() => setIsAddingNew(false)}
                    className="flex-1 p-3 rounded-xl font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 transition-colors text-sm"
                  >
                    إلغاء
                  </button>
                  <button
                    onClick={handleCreateCustomer}
                    className="flex-1 p-3 rounded-xl font-black text-white bg-indigo-600 hover:bg-indigo-700 transition-colors shadow-md shadow-indigo-600/20 text-sm flex items-center justify-center gap-2"
                  >
                    <Check size={18} />
                    <span>حفظ وتحديد الزبون</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            /* ── Dual Pane View: List on Right, Action Hub on Left ── */
            <div className="flex-1 flex flex-col md:flex-row overflow-hidden bg-slate-100/50">
              {/* ── RIGHT COLUMN: Search & List (48%) ── */}
              <div className="w-full md:w-[48%] flex flex-col border-b md:border-b-0 md:border-l border-slate-200 bg-white">
                {/* Search Header */}
                <div className="p-3.5 bg-slate-50/75 border-b border-slate-200 flex gap-2 shrink-0">
                  <div className="relative flex-1">
                    <Search
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400"
                      size={17}
                    />
                    <input
                      type="text"
                      autoFocus
                      placeholder="ابحث بالاسم أو رقم الهاتف..."
                      value={searchTerm}
                      onChange={e => setSearchTerm(e.target.value)}
                      className="w-full pl-3 pr-9 py-2.5 rounded-xl border border-slate-200 bg-white focus:ring-2 focus:ring-indigo-500 outline-none transition-all font-bold text-xs"
                      data-testid="customer-search-input"
                    />
                    {searchTerm && (
                      <button
                        onClick={() => setSearchTerm('')}
                        className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                  <button
                    onClick={() => setIsAddingNew(true)}
                    className="flex items-center gap-1.5 px-3 py-2 bg-indigo-50 text-indigo-700 rounded-xl font-black border border-indigo-200 hover:bg-indigo-100 transition-all text-xs shrink-0"
                  >
                    <UserPlus size={15} />
                    <span>جديد</span>
                  </button>
                </div>

                {/* Customer List */}
                <div className="flex-1 overflow-y-auto p-3 space-y-2 custom-scrollbar">
                  {filteredCustomers.length === 0 ? (
                    <div className="text-center py-12 text-slate-400 font-bold text-xs">
                      لا يوجد زبون مطابق لكلمة البحث
                    </div>
                  ) : (
                    filteredCustomers.map(customer => {
                      const debt = Number(customer.debt ?? customer.currentDebt ?? 0);
                      const isSelected = activeCustomer?.id === customer.id;
                      const isCurrentlyActiveInPOS =
                        String(selectedCustomerId) === String(customer.id);

                      return (
                        <div
                          key={customer.id}
                          onClick={() => {
                            setActiveCustomer(customer);
                            posSounds.playBeep();
                          }}
                          className={`p-3 rounded-2xl border transition-all cursor-pointer flex items-center justify-between gap-3 ${
                            isSelected
                              ? 'bg-indigo-50/70 border-indigo-500 shadow-sm ring-1 ring-indigo-500'
                              : 'bg-white border-slate-200 hover:border-slate-300 hover:shadow-xs'
                          }`}
                          data-testid={`customer-row-${customer.id}`}
                        >
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-black text-slate-900 text-sm truncate">
                                {customer.name}
                              </span>
                              {isCurrentlyActiveInPOS && (
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-black bg-emerald-100 text-emerald-800">
                                  زبون السلة
                                </span>
                              )}
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-600">
                                {customer.category === 'wholesale' ? 'جملة' : 'تجزئة'}
                              </span>
                            </div>

                            <div className="flex items-center gap-3 mt-1 text-xs text-slate-500">
                              <span className="flex items-center gap-1 font-mono text-[11px]">
                                <Phone size={12} className="text-slate-400" />
                                {customer.phone || 'بدون هاتف'}
                              </span>
                            </div>
                          </div>

                          <div className="text-left flex flex-col items-end shrink-0">
                            {debt > 0 ? (
                              <span className="font-mono font-black text-xs text-rose-600 bg-rose-50 px-2 py-0.5 rounded-lg border border-rose-100">
                                دين: {formatDZDPlain(debt)} دج
                              </span>
                            ) : (customer.creditBalance || 0) > 0 ? (
                              <span className="font-mono font-black text-xs text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded-lg border border-emerald-100">
                                رصيد: {formatDZDPlain(customer.creditBalance || 0)} دج
                              </span>
                            ) : (
                              <span className="font-bold text-xs text-slate-400">رصيد صافي</span>
                            )}

                            {/* Direct Quick 1-Click Select Button */}
                            <button
                              type="button"
                              onClick={e => {
                                e.stopPropagation();
                                posSounds.playSuccess();
                                onSelectCustomer(customer, 'credit');
                                onClose();
                              }}
                              className="mt-1 text-[11px] font-black text-indigo-600 hover:text-indigo-800 hover:underline flex items-center gap-0.5"
                            >
                              <span>اختيار سريع</span>
                              <ArrowRight size={11} className="rotate-180" />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* ── LEFT COLUMN: Action Console & Settlement (52%) ── */}
              <div className="w-full md:w-[52%] flex flex-col bg-slate-50 overflow-y-auto custom-scrollbar">
                {activeCustomer ? (
                  <div className="p-5 flex flex-col h-full gap-4">
                    {/* Active Customer Profile Card */}
                    <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-col gap-3 shrink-0">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <div className="w-12 h-12 rounded-2xl bg-indigo-100 text-indigo-700 flex items-center justify-center font-black text-xl shadow-inner">
                            {activeCustomer.name.charAt(0)}
                          </div>
                          <div>
                            <h4 className="font-black text-base text-slate-900">
                              {activeCustomer.name}
                            </h4>
                            <p className="text-xs font-bold text-slate-500 flex items-center gap-2 mt-0.5">
                              <span>الهاتف: {activeCustomer.phone || 'غير مسجل'}</span>
                              <span>•</span>
                              <span>
                                {activeCustomer.category === 'wholesale'
                                  ? 'سعر الجملة'
                                  : 'سعر التجزئة'}
                              </span>
                            </p>
                          </div>
                        </div>

                        {isOverLimit && (
                          <span className="flex items-center gap-1 text-[11px] font-black text-rose-700 bg-rose-50 border border-rose-200 px-2 py-1 rounded-xl">
                            <ShieldAlert size={14} /> متجاوز للسقف
                          </span>
                        )}
                      </div>

                      {/* Financial KPI Grid */}
                      <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100">
                        <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                          <span className="text-[11px] font-bold text-slate-500 block">
                            الدين الحالي المستحق:
                          </span>
                          <span
                            className={`text-lg font-mono font-black ${
                              activeDebt > 0 ? 'text-rose-600' : 'text-slate-700'
                            }`}
                          >
                            {formatDZD(activeDebt)}
                          </span>
                        </div>

                        <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                          <span className="text-[11px] font-bold text-slate-500 block">
                            المتبقي من سقف الكريدي:
                          </span>
                          <span className="text-lg font-mono font-black text-indigo-700">
                            {activeCreditLimit > 0 ? formatDZD(availableCredit) : 'غير محدد'}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Operational Tabs */}
                    <div className="flex bg-slate-200/70 p-1 rounded-xl shrink-0">
                      <button
                        onClick={() => setActiveTab('assign')}
                        className={`flex-1 py-2 text-xs font-black rounded-lg transition-all flex items-center justify-center gap-1.5 ${
                          activeTab === 'assign'
                            ? 'bg-white text-indigo-700 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Wallet size={15} />
                        <span>تفعيل الزبون للسلة الحالية</span>
                      </button>
                      <button
                        onClick={() => setActiveTab('settle')}
                        className={`flex-1 py-2 text-xs font-black rounded-lg transition-all flex items-center justify-center gap-1.5 ${
                          activeTab === 'settle'
                            ? 'bg-white text-emerald-700 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Coins size={15} />
                        <span>تسديد الديون وتبرئة الذمة</span>
                      </button>
                    </div>

                    {/* Tab 1: Assign to Cart */}
                    {activeTab === 'assign' && (
                      <div className="flex-1 flex flex-col justify-between gap-4 bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
                        <div className="space-y-3">
                          <div className="p-3 bg-amber-50/80 rounded-xl border border-amber-200 text-xs text-amber-900 font-bold">
                            <p className="flex items-center gap-1.5 font-black text-amber-800 mb-1">
                              <Sparkles size={16} /> تفعيل البيع بالآجل (الكريدي)
                            </p>
                            عند تفعيل هذا الخيار، سيتحول زر الدفع في السلة تلقائياً إلى الكريدي،
                            وتطبيق نسبة الزيادة المقررة مع تسجيل الفاتورة على حساب هذا الزبون.
                          </div>

                          <div className="p-3 bg-emerald-50/80 rounded-xl border border-emerald-200 text-xs text-emerald-900 font-bold">
                            <p className="flex items-center gap-1.5 font-black text-emerald-800 mb-1">
                              <Banknote size={16} /> تفعيل البيع نقداً (كاش)
                            </p>
                            ربط الفاتورة باسم الزبون لتسجيلها في سجله مع الدفع الفوري كاش دون تسجيل
                            دين.
                          </div>
                        </div>

                        <div className="flex flex-col gap-2 pt-2 border-t border-slate-100">
                          <button
                            type="button"
                            onClick={() => {
                              posSounds.playSuccess();
                              onSelectCustomer(activeCustomer, 'credit');
                              onClose();
                            }}
                            className="w-full py-3 px-4 rounded-xl bg-gradient-to-l from-amber-600 to-amber-500 hover:from-amber-700 hover:to-amber-600 text-white font-black text-sm shadow-md shadow-amber-500/20 transition-all flex items-center justify-between"
                            data-testid="assign-credit-btn"
                          >
                            <div className="flex items-center gap-2">
                              <Wallet size={18} />
                              <span>تفعيل الشراء بالكريدي (آجل)</span>
                            </div>
                            <span className="text-xs bg-black/20 px-2 py-0.5 rounded font-mono">
                              ↵ Enter
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              posSounds.playSuccess();
                              onSelectCustomer(activeCustomer, 'cash');
                              onClose();
                            }}
                            className="w-full py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-black text-xs transition-all flex items-center justify-center gap-2"
                            data-testid="assign-cash-btn"
                          >
                            <Banknote size={16} className="text-emerald-600" />
                            <span>تفعيل الشراء نقداً (كاش)</span>
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Tab 2: Settle Debt */}
                    {activeTab === 'settle' && (
                      <div className="flex-1 flex flex-col justify-between gap-3 bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
                        <div className="space-y-3">
                          {activeDebt <= 0 ? (
                            <div className="text-center py-6 bg-emerald-50/70 border border-emerald-200 rounded-xl p-4">
                              <CheckCircle2 size={36} className="text-emerald-500 mx-auto mb-2" />
                              <h5 className="font-black text-emerald-800 text-sm">
                                الزبون بريء الذمة تماماً
                              </h5>
                              <p className="text-xs font-bold text-emerald-600 mt-1">
                                لا توجد أي ديون مستحقة على هذا الزبون حالياً. يمكنك تسجيل دفعة مسبقة
                                (تسبيق) إن رغب الزبون.
                              </p>
                            </div>
                          ) : (
                            <div className="bg-rose-50/60 p-3 rounded-xl border border-rose-200">
                              <span className="text-xs font-bold text-rose-700 block">
                                إجمالي الدين المطالب به:
                              </span>
                              <span className="text-2xl font-mono font-black text-rose-600">
                                {formatDZD(activeDebt)}
                              </span>
                            </div>
                          )}

                          {/* Amount Input */}
                          <div>
                            <label className="block text-xs font-black text-slate-700 mb-1.5">
                              المبلغ المستلم نقداً للتسديد:
                            </label>
                            <div className="relative">
                              <input
                                type="number"
                                min="0"
                                step="100"
                                value={paymentAmount}
                                onChange={e =>
                                  setPaymentAmount(
                                    e.target.value === '' ? '' : Number(e.target.value)
                                  )
                                }
                                placeholder="0"
                                className="w-full text-center py-2.5 px-4 text-2xl font-mono font-black rounded-xl border-2 border-slate-200 focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10 outline-none transition-all"
                                data-testid="payment-amount-input"
                              />
                              <span className="absolute left-3 top-1/2 -translate-y-1/2 font-bold text-xs text-slate-400">
                                دج
                              </span>
                            </div>
                          </div>

                          {/* Quick Cash Buttons */}
                          <div className="grid grid-cols-4 gap-1.5">
                            {[500, 1000, 2000, 5000].map(val => (
                              <button
                                key={val}
                                type="button"
                                onClick={() => setPaymentAmount(val)}
                                className={`py-1.5 px-1 text-center rounded-lg font-mono font-black text-xs border transition-all ${
                                  paymentAmount === val
                                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                                    : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                                }`}
                              >
                                {val.toLocaleString()} دج
                              </button>
                            ))}
                          </div>

                          {/* Full Debt Button */}
                          {activeDebt > 0 && (
                            <button
                              type="button"
                              onClick={() => setPaymentAmount(activeDebt)}
                              className="w-full py-1.5 px-2 bg-rose-50 hover:bg-rose-100 text-rose-700 font-extrabold text-xs rounded-lg border border-rose-200 transition-all flex items-center justify-center gap-1.5"
                            >
                              <span>تسديد كامل الدين:</span>
                              <span className="font-mono font-black">{formatDZD(activeDebt)}</span>
                            </button>
                          )}

                          {/* Preview After Payment */}
                          {numericPayment > 0 && (
                            <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-200 text-xs space-y-1 font-bold">
                              <div className="flex justify-between text-slate-600">
                                <span>المتبقي من الدين:</span>
                                <span className="font-mono font-black text-slate-900">
                                  {formatDZD(remainingDebtAfterPay)}
                                </span>
                              </div>
                              {numericPayment > activeDebt && (
                                <div className="flex justify-between text-emerald-600">
                                  <span>يتحول لرصيد دائن:</span>
                                  <span className="font-mono font-black">
                                    {formatDZD(surplusCreditAfterPay)}
                                  </span>
                                </div>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Submit Payment Button */}
                        <button
                          type="button"
                          disabled={numericPayment <= 0 || isSubmittingPayment}
                          onClick={handleSettlePayment}
                          className="w-full py-3 px-4 rounded-xl bg-gradient-to-l from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-black text-sm shadow-md shadow-emerald-600/20 transition-all flex items-center justify-center gap-2"
                          data-testid="confirm-payment-btn"
                        >
                          <CheckCircle2 size={18} />
                          <span>
                            {isSubmittingPayment
                              ? 'جاري حفظ التسديد...'
                              : `تأكيد تسجيل تسديد (${formatDZDPlain(numericPayment)} دج)`}
                          </span>
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-400">
                    <User size={48} className="text-slate-300 mb-3" />
                    <p className="font-bold text-sm">اختر زبوناً من القائمة لعرض تفاصيله</p>
                    <p className="text-xs mt-1 text-slate-400">
                      يمكنك تفعيل البيع بالآجل أو تسديد الديون فورياً
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
