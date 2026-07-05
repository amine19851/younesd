

===== FILE: src/modules/Sales/Customers/components/QuickPaymentModal.tsx (245 lines) =====
```typescript
import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { X, CornerDownLeft, User, Calculator, CheckCircle2 } from 'lucide-react';
import type { Customer } from '../../../../shared/types';
import { formatDZD } from '../../../../shared/utils/format';
import { subMoney, addMoney, moneyGt } from '../../../../core/financial/money';

interface QuickPaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  customer: Customer | null;
  onConfirmPayment: (customerId: string | number, amount: number) => void;
}

export const QuickPaymentModal: React.FC<QuickPaymentModalProps> = ({
  isOpen,
  onClose,
  customer,
  onConfirmPayment,
}) => {
  const [cashReceived, setCashReceived] = useState(0);

  // Reset when opened
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (isOpen) setCashReceived(0);
  }, [isOpen]);

  if (!isOpen || !customer) return null;

  const handleConfirm = () => {
    if (cashReceived <= 0) return;
    onConfirmPayment(customer.id, cashReceived);
    onClose();
  };

  const cDebt = customer.debt || 0;
  const cCred = customer.creditBalance || 0;
  const remainingDebt = Math.max(0, subMoney(cDebt, cashReceived));
  const newCredit = moneyGt(cashReceived, cDebt)
    ? addMoney(cCred, subMoney(cashReceived, cDebt))
    : cCred;
  const isFullySettled = remainingDebt === 0 && cDebt > 0;
  const isConfirmDisabled = cashReceived <= 0;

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
        initial={{ opacity: 0, scale: 0.94, y: 24 }}
        animate={{
          opacity: 1,
          scale: 1,
          y: 0,
          transition: { type: 'spring', damping: 28, stiffness: 340 },
        }}
        exit={{ opacity: 0, scale: 0.96, y: 16 }}
        className="relative w-full max-w-5xl bg-slate-50 rounded-[2rem] shadow-[0_24px_80px_-12px_rgba(0,0,0,0.25)] overflow-hidden flex flex-col max-h-[95vh]"
      >
        {/* ── Header ── */}
        <div className="flex items-center justify-between px-7 py-5 border-b border-slate-200 bg-white">
          <div>
            <h2 className="text-xl font-black text-slate-800 tracking-tight">تسوية الديون</h2>
            <p className="text-slate-400 text-xs font-bold mt-0.5">
              أدخل المبلغ المستلم لتسوية حساب الزبون
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-700 rounded-full transition-all"
          >
            <X size={20} />
          </button>
        </div>

        {/* ── Body ── */}
        <div className="flex flex-col md:flex-row flex-1 overflow-hidden">
          {/* RIGHT COLUMN: Settings & Input */}
          <div className="md:w-[45%] p-6 bg-white border-l border-slate-200 flex flex-col gap-6 overflow-y-auto">
            {/* Customer Widget */}
            <div className="flex flex-col gap-3">
              <h3 className="text-xs font-black text-slate-400 uppercase tracking-widest">
                معلومات الزبون
              </h3>
              <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 shadow-sm flex items-center gap-4 relative">
                <div className="w-12 h-12 bg-indigo-50 text-indigo-600 rounded-xl flex items-center justify-center shrink-0">
                  <User size={24} />
                </div>
                <div className="flex-1">
                  <p className="font-black text-lg text-slate-800">{customer.name}</p>
                  <p className="text-xs font-bold text-slate-400" dir="ltr">
                    {customer.phone || 'لا يوجد هاتف'}
                  </p>
                </div>
              </div>
            </div>

            {/* Big Amount Input */}
            <div className="mt-auto pt-6">
              <label className="text-sm font-black text-slate-500 mb-4 block text-center">
                المبلغ المُستلم للتسوية
              </label>
              <div className="relative group">
                <div className="absolute inset-y-0 left-0 pl-5 flex items-center pointer-events-none">
                  <span className="text-emerald-600/30 font-black text-xl group-focus-within:text-emerald-500/50 transition-colors">
                    DZD
                  </span>
                </div>
                <input
                  type="number"
                  value={cashReceived || ''}
                  onChange={e => setCashReceived(Number(e.target.value))}
                  className="w-full text-center py-8 text-6xl font-black font-digital bg-slate-50 border-2 border-slate-200 text-emerald-600 focus:bg-white focus:border-emerald-500 focus:ring-8 focus:ring-emerald-500/10 rounded-[2rem] outline-none transition-all shadow-inner focus:shadow-sm placeholder:text-slate-300"
                  placeholder="0"
                />
              </div>

              {cDebt > 0 && (
                <button
                  onClick={() => setCashReceived(cDebt)}
                  className="w-full mt-3 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold text-sm transition-colors border border-slate-200 flex items-center justify-center gap-2"
                >
                  <CheckCircle2 size={16} /> تعبئة إجمالي الديون ({formatDZD(cDebt)})
                </button>
              )}
            </div>
          </div>

          {/* LEFT COLUMN: Summary & Confirm */}
          <div className="md:w-[55%] p-6 bg-slate-50 flex flex-col overflow-y-auto relative">
            <div className="absolute inset-0 bg-slate-100/50 pointer-events-none" />
            <div className="relative z-10 flex-1 flex flex-col gap-6">
              {/* Top Status */}
              <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-sm flex flex-col justify-center overflow-hidden">
                <h3 className="text-sm font-bold text-slate-500 mb-4">الوضع المالي للزبون</h3>
                {cDebt > 0 ? (
                  <div className="bg-rose-50 p-5 rounded-2xl border border-rose-100 flex items-center justify-between">
                    <div className="flex flex-col">
                      <span className="text-rose-800/70 font-bold text-xs">
                        ديون متراكمة (الزبون مدين)
                      </span>
                      <span className="font-black font-digital text-4xl text-rose-600">
                        {formatDZD(cDebt)}
                      </span>
                    </div>
                  </div>
                ) : cCred > 0 ? (
                  <div className="bg-emerald-50 p-5 rounded-2xl border border-emerald-100 flex items-center justify-between">
                    <div className="flex flex-col">
                      <span className="text-emerald-800/70 font-bold text-xs">
                        تسبيق متوفر (الزبون دائن)
                      </span>
                      <span className="font-black font-digital text-4xl text-emerald-600">
                        +{formatDZD(cCred)}
                      </span>
                    </div>
                  </div>
                ) : (
                  <p className="font-black text-xl text-slate-500">حساب مسوّى (صفر)</p>
                )}
              </div>

              {/* Smart Results Logic */}
              <div className="flex-1 bg-white rounded-3xl p-6 border border-slate-200 shadow-sm">
                <h3 className="text-sm font-bold text-slate-500 mb-4 border-b border-slate-100 pb-3">
                  النتيجة بعد السداد
                </h3>

                {cashReceived > 0 ? (
                  <div
                    className={`p-6 rounded-2xl border ${remainingDebt === 0 ? 'bg-emerald-50 border-emerald-200' : 'bg-amber-50 border-amber-200'}`}
                  >
                    <div className="flex justify-between items-center mb-6">
                      <span
                        className={`font-bold ${remainingDebt === 0 ? 'text-emerald-800' : 'text-amber-800'}`}
                      >
                        وضعية الحساب الجديدة:
                      </span>
                      {isFullySettled ? (
                        <span className="text-xs font-black px-3 py-1.5 bg-emerald-200 text-emerald-800 rounded-lg flex items-center gap-1">
                          <CheckCircle2 size={14} /> تمت تصفية الدين
                        </span>
                      ) : remainingDebt > 0 ? (
                        <span className="text-xs font-black px-3 py-1.5 bg-amber-200 text-amber-800 rounded-lg">
                          يوجد ديون متبقية
                        </span>
                      ) : newCredit > 0 ? (
                        <span className="text-xs font-black px-3 py-1.5 bg-emerald-200 text-emerald-800 rounded-lg">
                          إيداع تسبيق
                        </span>
                      ) : null}
                    </div>

                    {remainingDebt > 0 ? (
                      <div className="flex justify-between items-baseline">
                        <span className="font-black text-rose-800 text-xl">الديون المتبقية:</span>
                        <span className="font-black font-digital text-4xl text-rose-600 tracking-tighter">
                          {formatDZD(remainingDebt)}
                        </span>
                      </div>
                    ) : (
                      <div className="flex justify-between items-baseline">
                        <span className="font-black text-emerald-800 text-xl">
                          إجمالي التسبيق (دائن):
                        </span>
                        <span className="font-black font-digital text-4xl text-emerald-600 tracking-tighter">
                          +{formatDZD(newCredit)}
                        </span>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-8 text-slate-400 gap-3">
                    <Calculator size={48} className="opacity-50" />
                    <p className="font-bold">أدخل المبلغ المستلم لرؤية النتيجة هنا</p>
                  </div>
                )}
              </div>

              {/* Confirm Actions */}
              <div className="flex flex-col gap-3 mt-auto pt-2">
                <button
                  disabled={isConfirmDisabled}
                  onClick={handleConfirm}
                  className={`w-full h-16 rounded-2xl font-black text-xl text-white shadow-xl transition-all active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed bg-slate-900 hover:bg-black flex items-center justify-center gap-3`}
                >
                  <CornerDownLeft size={24} className="opacity-90" />
                  <span>تأكيد التسوية</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
};

```


===== FILE: src/modules/Sales/Customers/index.tsx (267 lines) =====
```typescript
import { logger } from '../../../shared/utils/logger';
import type { Customer, LedgerEntry } from '../../../shared/types';
import React, { useState, useCallback, useMemo, useEffect } from 'react';
import { motion } from 'framer-motion';
import { UserPlus } from 'lucide-react';
import { CustomersList } from './components/CustomersList';
import { DebtKPICards } from './components/DebtKPICards';
import { QuickPaymentModal } from './components/QuickPaymentModal';
import { CustomerFormModal } from './components/CustomerFormModal';
import { CustomerProfile } from './components/CustomerProfile';
import { useStore } from '../../../store/useStore';
import { CustomersAPI } from '../../../api/client';
import { db } from '../../../db/database';

import { uuid } from '../../../lib/uuid';

/**
 * المنسّق الرئيسي لوحدة الزبائن
 * يربط بين: قائمة الزبائن، بطاقات KPI، نافذة الدفع، نافذة الإضافة/التعديل، وسجل الحركات.
 */
export default function CustomersModule({
  // eslint-disable-next-line unused-imports/no-unused-vars
  lang = 'ar',
  setActiveTab,
}: {
  lang?: 'ar' | 'fr';
  setActiveTab?: (tab: string, subTab?: string, filter?: string) => void;
}) {
  const storeCustomers = useStore(state => state.customers);
  const setCustomers = useStore(state => state.setCustomers);
  const setDocuments = useStore(state => state.setDocuments);
  const setLedger = useStore(state => state.setLedger);

  // تحويل بيانات الـ Store إلى الواجهة الجزائرية
  const customers: Customer[] = (storeCustomers || []).map((c: Customer) => ({
    ...c,
    id: c.id,
    name: c.name || '',
    phone: c.phone || '',
    category: c.category || 'عادي',
    creditLimit: c.creditLimit ?? 10000,
    debt: c.debt ?? c.balance ?? 0,
    balance: c.balance ?? 0,
    creditBalance: c.creditBalance ?? 0,
    lifetimeValue: c.lifetimeValue ?? 0,
    loyaltyPoints: c.loyaltyPoints ?? 0,
    blacklist: c.blacklist ?? false,
    address: c.address || '',
    note: c.note || '',
  }));

  const [selectedCustomerId, setSelectedCustomerId] = useState<string | number | null>(null);
  const selectedCustomer = useMemo(() => {
    return customers.find(c => c.id === selectedCustomerId) || null;
  }, [customers, selectedCustomerId]);

  const [isPaymentOpen, setIsPaymentOpen] = useState(false);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);

  // حركات الزبون المحدد
  const [ledgerEntries, setLedgerEntries] = useState<LedgerEntry[]>([]);

  const handleSelectCustomer = useCallback((c: Customer) => {
    setSelectedCustomerId(c.id);
  }, []);

  const storeLedger = useStore(state => state.ledger);

  useEffect(() => {
    if (!selectedCustomerId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLedgerEntries([]);
      return;
    }
    CustomersAPI.getLedger(selectedCustomerId)
      .then(data => {
        if (Array.isArray(data)) {
          setLedgerEntries(data);
        }
      })
      .catch(err => logger.error('Error fetching ledger:', err));
  }, [selectedCustomerId, storeCustomers, storeLedger]);

  const handleEditCustomer = useCallback((c: Customer) => {
    setEditingCustomer(c);
    setIsFormOpen(true);
  }, []);

  const handleToggleBlacklist = useCallback(
    (c: Customer) => {
      const updated = { ...c, blacklist: !c.blacklist };
      CustomersAPI.update(c.id, updated)
        .then(async res => {
          if (res.success && res.customer) {
            setCustomers((prev: Customer[]) =>
              prev.map((item: Customer) => (item.id === c.id ? res.customer : item))
            );
            await db.customers.put(res.customer);
          }
        })
        .catch(err => logger.error('Error toggling blacklist:', err));
    },
    [setCustomers]
  );

  const handleDeleteCustomer = useCallback(
    (id: string | number) => {
      if (confirm('هل أنت متأكد من حذف هذا الزبون بالكامل من السجل؟')) {
        CustomersAPI.remove(id)
          .then(async () => {
            setCustomers((prev: Customer[]) => prev.filter((c: Customer) => c.id !== id));
            if (selectedCustomerId === id) {
              setSelectedCustomerId(null);
            }
            await db.customers.delete(id as unknown);
          })
          .catch(err => logger.error('Error deleting customer:', err));
      }
    },
    [setCustomers, selectedCustomerId]
  );

  const handleSaveCustomer = useCallback(
    (data: Partial<Customer>) => {
      const isEdit = !!data.id;
      const apiCall = isEdit
        ? CustomersAPI.update(data.id as string | number, data)
        : CustomersAPI.create(data);

      apiCall
        .then(async result => {
          if (result.success) {
            const savedCustomer = result.customer;
            setCustomers((prev: Customer[]) => {
              if (isEdit) {
                return prev.map((c: Customer) => (c.id === savedCustomer.id ? savedCustomer : c));
              } else {
                if (prev.some((c: Customer) => c.id === savedCustomer.id)) return prev;
                return [...prev, savedCustomer];
              }
            });
            await db.customers.put(savedCustomer);
            setEditingCustomer(null);
            setIsFormOpen(false);
          }
        })
        .catch(err => logger.error('Error saving customer:', err));
    },
    [setCustomers]
  );

  const handleConfirmPayment = useCallback(
    (customerId: string | number, amount: number) => {
      const customer = customers.find(c => c.id === customerId);
      if (!customer) return;
      const idempotencyKey = uuid();

      CustomersAPI.pay(customerId, { amount, idempotencyKey })
        .then(async res => {
          // res.ok is undefined since apiFetch returns parsed JSON, but it throws if !res.ok
          // We read the server-authoritative document returned
          // eslint-disable-next-line unused-imports/no-unused-vars
          const serverDoc = (res as unknown).document;

          const updatedCustomer = {
            ...customer,
            debt: Math.max(0, (customer.debt || 0) - amount),
          };

          setCustomers((prev: Customer[]) =>
            prev.map((c: Customer) => {
              if (c.id === customerId) {
                return updatedCustomer;
              }
              return c;
            })
          );
          // Server will broadcast ledger and documents updates via socket.

          await db.customers.put(updatedCustomer);

          setIsPaymentOpen(false);
          alert(
            `تم بنجاح تسجيل دفعة بقيمة ${amount.toLocaleString()} دج من الزبون ${customer.name} وتخفيض الدين.`
          );
        })
        .catch(err => logger.error('Error confirming payment:', err));
      // eslint-disable-next-line react-hooks/exhaustive-deps
    },
    [customers, setCustomers, setDocuments, setLedger]
  );

  return (
    <div
      className="flex flex-col gap-5 p-1 pb-12"
      dir="rtl"
      style={{ fontFamily: "'Tajawal','Cairo','Inter',system-ui,sans-serif" }}
    >
      {!selectedCustomer ? (
        <motion.div
          initial={{ opacity: 0, scale: 0.98 }}
          animate={{ opacity: 1, scale: 1 }}
          className="flex flex-col gap-5"
        >
          {/* صف البطاقات العلوية (KPI) */}
          <DebtKPICards customers={customers} />

          {/* زر إضافة زبون */}
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-black text-slate-800">سجل الزبائن</h2>
            <button
              onClick={() => {
                setEditingCustomer(null);
                setIsFormOpen(true);
              }}
              className="flex items-center gap-2 px-5 py-2.5 bg-gradient-to-r from-blue-500 to-blue-600 hover:from-blue-600 hover:to-blue-700 text-white rounded-xl shadow-lg shadow-blue-500/20 font-bold text-sm transition-all active:scale-95 cursor-pointer"
            >
              <UserPlus size={18} /> إضافة زبون جديد
            </button>
          </div>

          {/* جدول الزبائن (يأخذ عرض الشاشة بالكامل) */}
          <div className="w-full">
            <CustomersList
              customers={customers}
              onSelectCustomer={handleSelectCustomer}
              onEditCustomer={handleEditCustomer}
              onToggleBlacklist={handleToggleBlacklist}
              onDeleteCustomer={handleDeleteCustomer}
              onViewDetails={() => {}}
              onPayment={() => {}}
            />
          </div>
        </motion.div>
      ) : (
        <CustomerProfile
          customer={selectedCustomer}
          ledgerEntries={ledgerEntries as unknown}
          onBack={() => setSelectedCustomerId(null)}
          onEdit={handleEditCustomer}
          onCollectPayment={() => setIsPaymentOpen(true)}
          onViewInvoice={docId => setActiveTab && setActiveTab('reports', 'invoices', docId)}
        />
      )}

      {/* النوافذ المنبثقة */}
      <QuickPaymentModal
        isOpen={isPaymentOpen}
        onClose={() => setIsPaymentOpen(false)}
        customer={selectedCustomer}
        onConfirmPayment={handleConfirmPayment}
      />

      <CustomerFormModal
        isOpen={isFormOpen}
        onClose={() => {
          setIsFormOpen(false);
          setEditingCustomer(null);
        }}
        onSave={handleSaveCustomer}
        editingCustomer={editingCustomer}
      />
    </div>
  );
}

```
