import React, { useState, useEffect, useMemo } from 'react';
import { Search, UserPlus, Phone, CreditCard, ChevronLeft, ShieldAlert } from 'lucide-react';
import { Modal } from '../../../../shared/components/Modal';
import { Customer } from '../../../../shared/types';
import { formatDZD } from '../../../../shared/utils/format';
import { uuid } from '../../../../lib/uuid';
import { notify } from '../../../../shared/notify';
import { posSounds } from '../../../../shared/utils/audioUtils';

interface CustomerSelectModalProps {
  isOpen: boolean;
  onClose: () => void;
  customers: Customer[];
  onSelectCustomer: (customer: Customer) => void;
  onAddCustomer: (customer: Customer) => Promise<boolean | unknown> | boolean | void;
}

const getCategoryLabel = (cat?: string | null) => {
  if (!cat) return 'تجزئة';
  const c = cat.trim().toLowerCase();
  if (c === 'wholesale' || c === 'تاجر جملة' || c === 'جملة') return 'جملة';
  if (c === 'semi_wholesale' || c === 'semi-wholesale' || c === 'شبه جملة' || c === 'نصف جملة')
    return 'شبه جملة';
  return 'تجزئة';
};

export const CustomerSelectModal: React.FC<CustomerSelectModalProps> = ({
  isOpen,
  onClose,
  customers,
  onSelectCustomer,
  onAddCustomer,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [isAddingNew, setIsAddingNew] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [newCustomer, setNewCustomer] = useState({
    name: '',
    phone: '',
    creditLimit: 50000,
    category: 'retail',
  });

  const filteredCustomers = useMemo(() => {
    const q = (searchTerm || '').trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      c =>
        (c.name && c.name.toLowerCase().includes(q)) ||
        (c.phone && c.phone.toLowerCase().includes(q))
    );
  }, [customers, searchTerm]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHighlightedIndex(0);
  }, [searchTerm, isAddingNew]);

  useEffect(() => {
    if (!isOpen) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSearchTerm('');
      setIsAddingNew(false);
      setHighlightedIndex(0);
    }
  }, [isOpen]);

  // Keyboard navigation for customer selection
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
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
  }, [isOpen, isAddingNew, filteredCustomers, highlightedIndex, onSelectCustomer]);

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => (isAddingNew ? setIsAddingNew(false) : onClose())}
      maxWidth="max-w-2xl"
      title={isAddingNew ? 'إضافة زبون جديد' : 'اختيار زبون للكريدي'}
    >
      {isAddingNew ? (
        <div className="p-6 flex-1 overflow-y-auto custom-scrollbar">
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-bold text-gray-700 dark:text-slate-300 mb-1">
                الاسم الكامل <span className="text-red-500">*</span>
              </label>
              <input
                autoFocus
                type="text"
                value={newCustomer.name}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                  setNewCustomer({ ...newCustomer, name: e.target.value })
                }
                className="w-full p-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                placeholder="محمد كذا..."
              />
            </div>
            <div>
              <label className="block text-sm font-bold text-gray-700 dark:text-slate-300 mb-1">
                رقم الهاتف
              </label>
              <input
                type="text"
                value={newCustomer.phone}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                  setNewCustomer({ ...newCustomer, phone: e.target.value })
                }
                className="w-full p-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                placeholder="055..."
              />
            </div>
            <div>
              <label className="block text-sm font-bold text-gray-700 dark:text-slate-300 mb-1">
                سقف الكريدي الأقصى (دج)
              </label>
              <input
                type="number"
                value={newCustomer.creditLimit}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                  setNewCustomer({ ...newCustomer, creditLimit: Number(e.target.value) })
                }
                className="w-full p-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-blue-500 outline-none transition-all font-mono"
              />
            </div>
            <div>
              <label className="block text-sm font-bold text-gray-700 dark:text-slate-300 mb-1">
                الفئة السعرية
              </label>
              <select
                value={newCustomer.category}
                onChange={(e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
                  setNewCustomer({ ...newCustomer, category: e.target.value })
                }
                className="w-full p-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-blue-500 outline-none transition-all"
              >
                <option value="retail">تجزئة (سعر عادي)</option>
                <option value="wholesale">تاجر جملة (سعر الجملة)</option>
                <option value="semi_wholesale">شبه جملة (سعر نصف الجملة)</option>
              </select>
            </div>
            <div className="pt-4 flex gap-3">
              <button
                onClick={() => setIsAddingNew(false)}
                className="flex-1 p-3 rounded-xl font-bold text-gray-600 dark:text-slate-300 bg-gray-100 dark:bg-slate-800 hover:bg-gray-200 dark:hover:bg-slate-700 transition-colors"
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
          <div className="p-4 bg-slate-50/50 dark:bg-slate-800/50 shrink-0">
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
                  className="w-full pl-4 pr-10 py-3 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 shadow-sm focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                />
              </div>
              <button
                onClick={() => setIsAddingNew(true)}
                className="flex items-center gap-2 px-4 py-2 bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 rounded-xl font-bold border border-blue-100 dark:border-blue-900/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 transition-all"
              >
                <UserPlus size={18} />
                <span>زبون جديد</span>
              </button>
            </div>
          </div>

          {/* Customers List */}
          <div className="flex-1 overflow-y-auto divide-y divide-gray-100 dark:divide-slate-800 p-2 custom-scrollbar">
            {filteredCustomers.length === 0 ? (
              <div className="text-center py-12 text-gray-400 dark:text-slate-500 font-medium">
                <p>لا يوجد زبون مطابق للبحث</p>
                <button
                  onClick={() => setIsAddingNew(true)}
                  className="mt-3 text-sm text-blue-600 dark:text-blue-400 font-bold hover:underline"
                >
                  إضافة &quot;{searchTerm}&quot; كزبون جديد الآن؟
                </button>
              </div>
            ) : (
              filteredCustomers.map((customer, idx) => {
                const debt =
                  customer.debt && customer.debt > 0
                    ? customer.debt
                    : customer.currentDebt && customer.currentDebt > 0
                      ? customer.currentDebt
                      : customer.balance && customer.balance > 0
                        ? customer.balance
                        : 0;

                const limit = customer.creditLimit || 0;
                const isOverLimit = limit > 0 && debt >= limit;
                const availableCredit = Math.max(0, limit - debt);
                const debtPct = limit > 0 ? Math.min(100, Math.round((debt / limit) * 100)) : 0;
                const isHighlighted = idx === highlightedIndex;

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
                    onMouseEnter={() => setHighlightedIndex(idx)}
                    className={`w-full p-4 flex items-center justify-between text-right rounded-xl transition-all ${
                      isHighlighted
                        ? 'bg-blue-50 dark:bg-blue-950/50 border-2 border-blue-500 shadow-sm'
                        : isOverLimit
                          ? 'bg-rose-50/40 dark:bg-rose-950/30 hover:bg-rose-50/80 dark:hover:bg-rose-950/50 border border-transparent'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/60 border border-transparent'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div
                        className={`w-11 h-11 rounded-full flex items-center justify-center font-bold text-base shrink-0 ${
                          isHighlighted
                            ? 'bg-blue-600 text-white shadow-sm'
                            : isOverLimit
                              ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                              : 'bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-slate-300'
                        }`}
                      >
                        {customer.name ? customer.name[0] : '؟'}
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <h4 className="font-bold text-gray-800 dark:text-slate-100 text-base">
                            {customer.name}
                          </h4>
                          {isOverLimit && (
                            <span className="text-[10px] bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 px-1.5 py-0.5 rounded font-black">
                              تجاوز السقف
                            </span>
                          )}
                          <span className="text-xs text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50 border border-blue-100 dark:border-blue-900/60 px-1.5 py-0.5 rounded font-bold">
                            الفئة: {getCategoryLabel(customer.category)}
                          </span>
                        </div>
                        <div className="flex items-center gap-3 text-xs text-gray-400 dark:text-slate-400 mt-1">
                          {customer.phone && (
                            <span className="flex items-center gap-1 font-mono">
                              <Phone size={12} />
                              {customer.phone}
                            </span>
                          )}
                          {limit > 0 && (
                            <span className="flex items-center gap-1 font-mono">
                              <CreditCard size={12} />
                              سقف:{formatDZD(limit)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col items-end">
                      <div className="flex items-center gap-1">
                        <span className="text-xs text-gray-400 dark:text-slate-500">الكريدي:</span>
                        <span
                          className={`font-black font-mono text-base ${
                            isOverLimit
                              ? 'text-rose-600 dark:text-rose-400'
                              : debt > 0
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {formatDZD(debt)}
                        </span>
                        <ChevronLeft size={16} className="text-gray-300 dark:text-slate-600 mr-1" />
                      </div>
                      <div className="text-[11px] text-gray-400 dark:text-slate-400 mt-0.5">
                        {isOverLimit ? (
                          <span className="text-rose-600 dark:text-rose-400 flex items-center gap-1 font-bold">
                            <ShieldAlert size={12} /> متجاوز للسقف ({limit})
                          </span>
                        ) : debt <= 0 ? (
                          <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                            لا توجد ديون سابقة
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
    </Modal>
  );
};
