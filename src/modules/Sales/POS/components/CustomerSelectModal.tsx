import React, { useState, useEffect } from 'react';
import { notify } from '../../../../shared/notify';
import { formatDZD } from '../../../../shared/utils/format';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Search, UserPlus, ShieldAlert } from 'lucide-react';
import { posSounds } from '../../../../shared/utils/audioUtils';

import { Customer } from '../../../../shared/types';

import { uuid } from '../../../../lib/uuid';

interface CustomerSelectModalProps {
  isOpen: boolean;
  onClose: () => void;
  customers: Customer[];
  onSelectCustomer: (customer: Customer) => void;
  onAddCustomer: (customer: Customer) => void | boolean | Promise<void | boolean>;
}

const getCategoryLabel = (cat?: string | null) => {
  if (!cat) return 'تجزئة';
  const c = cat.trim().toLowerCase();
  if (c === 'wholesale' || c === 'تاجر جملة' || c === 'جملة') return 'جملة';
  if (c === 'semi_wholesale' || c === 'semi-wholesale' || c === 'شبه جملة' || c === 'نصف جملة')
    return 'شبه جملة';
  return 'تجزئة';
};

export const CustomerSelectModal = ({
  isOpen,
  onClose,
  customers,
  onSelectCustomer,
  onAddCustomer,
}: CustomerSelectModalProps) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [isAddingNew, setIsAddingNew] = useState(false);
  const [newCustomer, setNewCustomer] = useState({
    name: '',
    phone: '',
    creditLimit: 50000,
    category: 'retail',
  });

  const filteredCustomers = customers.filter(
    (c: Customer) =>
      c.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (c.phone && c.phone.includes(searchTerm))
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHighlightedIndex(0);
  }, [searchTerm, isOpen]);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (isAddingNew) {
          setIsAddingNew(false);
        } else {
          onClose();
        }
        return;
      }

      if (isAddingNew) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setHighlightedIndex(prev => Math.min(prev + 1, filteredCustomers.length - 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setHighlightedIndex(prev => Math.max(prev - 1, 0));
      } else if (e.key === 'Enter') {
        if (e.target instanceof HTMLElement && e.target.closest('button')) {
          return;
        }
        const selected = filteredCustomers[highlightedIndex];
        if (selected) {
          e.preventDefault();
          const debt =
            selected.debt && selected.debt > 0
              ? selected.debt
              : selected.currentDebt && selected.currentDebt > 0
                ? selected.currentDebt
                : selected.balance && selected.balance > 0
                  ? selected.balance
                  : 0;
          const limit = selected.creditLimit || 0;
          if (limit > 0 && debt >= limit) {
            notify.warning('تنبيه: هذا الزبون تجاوز سقف الكريدي المسموح به!');
          }
          posSounds.playSuccess();
          onSelectCustomer(selected);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isAddingNew, filteredCustomers, highlightedIndex, onSelectCustomer, onClose]);

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm"
          dir="rtl"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            className="bg-white/95 backdrop-blur-3xl w-full max-w-2xl rounded-2xl shadow-2xl border border-slate-200/80 flex flex-col max-h-[85vh] h-auto overflow-hidden pos-modal-container"
          >
            {/* Header */}
            <div className="flex justify-between items-center p-5 border-b border-gray-100 bg-white/50 shrink-0">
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
              <div className="p-6 flex-1 overflow-y-auto custom-scrollbar">
                <div className="space-y-4">
                  <div>
                    <label className="block text-sm font-bold text-gray-700 mb-1">
                      الاسم الكامل <span className="text-red-500">*</span>
                    </label>
                    <input
                      autoFocus
                      type="text"
                      value={newCustomer.name}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        setNewCustomer({ ...newCustomer, name: e.target.value })
                      }
                      className="w-full p-3 rounded-xl border border-gray-200 bg-white focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                      placeholder="محمد كذا..."
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-bold text-gray-700 mb-1">رقم الهاتف</label>
                    <input
                      type="text"
                      value={newCustomer.phone}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        setNewCustomer({ ...newCustomer, phone: e.target.value })
                      }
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
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        setNewCustomer({ ...newCustomer, creditLimit: Number(e.target.value) })
                      }
                      className="w-full p-3 rounded-xl border border-gray-200 bg-white focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-bold text-gray-700 mb-1">
                      الفئة السعرية
                    </label>
                    <select
                      value={newCustomer.category}
                      onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                        setNewCustomer({ ...newCustomer, category: e.target.value })
                      }
                      className="w-full p-3 rounded-xl border border-gray-200 bg-white focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                    >
                      <option value="retail">تجزئة (سعر عادي)</option>
                      <option value="wholesale">تاجر جملة (سعر الجملة)</option>
                      <option value="semi_wholesale">شبه جملة (سعر نصف الجملة)</option>
                    </select>
                  </div>
                  <div className="pt-4 flex gap-3">
                    <button
                      onClick={() => setIsAddingNew(false)}
                      className="flex-1 p-3 rounded-xl font-bold text-gray-600 bg-gray-100 hover:bg-gray-200 transition-colors"
                    >
                      إلغاء
                    </button>
                    <button
                      onClick={async () => {
                        if (!newCustomer.name.trim()) {
                          notify.warning('يرجى إدخال اسم الزبون');
                          return;
                        }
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
                        try {
                          const res = onAddCustomer(customerData);
                          if (res && typeof (res as Promise<unknown>).then === 'function') {
                            const awaited = await res;
                            if (awaited === false) return;
                          } else if (res === false) {
                            return;
                          }
                          posSounds.playSuccess();
                          setIsAddingNew(false);
                          setNewCustomer({
                            name: '',
                            phone: '',
                            creditLimit: 50000,
                            category: 'retail',
                          });
                        } catch {
                          // errors handled in onAddCustomer
                        }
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
                <div className="p-4 bg-slate-50/50 shrink-0">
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
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                          setSearchTerm(e.target.value)
                        }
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
                    filteredCustomers.map((customer: Customer, index: number) => {
                      const debt =
                        customer.debt && customer.debt > 0
                          ? customer.debt
                          : customer.currentDebt && customer.currentDebt > 0
                            ? customer.currentDebt
                            : customer.balance && customer.balance > 0
                              ? customer.balance
                              : 0;
                      const limit = customer.creditLimit || 0;
                      const availableCredit = limit > 0 ? limit - debt : 0;
                      const isOverLimit = limit > 0 && debt >= limit;
                      const debtPct =
                        limit > 0 ? Math.min(100, Math.round((debt / limit) * 100)) : 0;
                      const isHighlighted = !isAddingNew && index === highlightedIndex;

                      return (
                        <button
                          key={customer.id}
                          onClick={() => {
                            if (isOverLimit) {
                              notify.warning('تنبيه: هذا الزبون تجاوز سقف الكريدي المسموح به!');
                            }
                            posSounds.playSuccess();
                            onSelectCustomer(customer);
                          }}
                          className={`w-full text-right p-4 rounded-2xl border transition-all flex items-center justify-between ${
                            isHighlighted
                              ? 'ring-2 ring-blue-500 bg-blue-50/70 border-blue-400 shadow-md'
                              : isOverLimit
                                ? 'bg-red-50/50 border-red-200 hover:border-red-400 hover:shadow-md'
                                : 'bg-white border-gray-100 hover:border-blue-300 hover:shadow-md'
                          }`}
                        >
                          <div>
                            <div className="font-bold text-gray-800 text-lg flex items-center gap-2">
                              <span>{customer.name}</span>
                              {isHighlighted && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-600 text-white font-mono">
                                  Enter ↵
                                </span>
                              )}
                            </div>
                            <div className="text-sm text-gray-500 flex gap-4 mt-1">
                              <span>الهاتف: {customer.phone || 'غير متوفر'}</span>
                              <span className="text-blue-600">
                                الفئة: {getCategoryLabel(customer.category)}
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
                            {limit > 0 && (
                              <div className="w-28 bg-gray-100 dark:bg-gray-700 h-1.5 rounded-full overflow-hidden mt-1.5">
                                <div
                                  className={`h-full rounded-full transition-all duration-300 ${
                                    isOverLimit
                                      ? 'bg-rose-500'
                                      : debtPct >= 70
                                        ? 'bg-amber-500'
                                        : 'bg-emerald-500'
                                  }`}
                                  style={{ width: `${debtPct}%` }}
                                />
                              </div>
                            )}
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
