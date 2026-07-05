

===== FILE: src/modules/Sales/Customers/__tests__/customerPaymentMath.test.ts (21 lines) =====
```typescript
import { describe, it, expect } from 'vitest';
import { subMoney } from '../../../../core/financial/money';

describe('Customer Payment Math Consistency', () => {
  it('paying an amount less than debt reduces debt exactly (no drift)', () => {
    // example of float issue: 100.05 - 0.05 is 100 in math, but JS floats could be weird (e.g. 0.3 - 0.2)
    // 0.3 - 0.2 = 0.09999999999999998
    const debt = 0.3;
    const payment = 0.2;
    const remainingDebt = Math.max(0, subMoney(debt, payment));
    expect(remainingDebt).toBe(0.1);
  });

  it('paying an amount more than debt keeps remainingDebt 0', () => {
    const debt = 50;
    const payment = 60;
    const remainingDebt = Math.max(0, subMoney(debt, payment));
    expect(remainingDebt).toBe(0);
  });
});

```


===== FILE: src/modules/Sales/Customers/components/CustomerFormModal.tsx (205 lines) =====
```typescript
import React, { useState, useEffect } from 'react';
import { UserPlus, Phone, MapPin, StickyNote, Shield, AlertTriangle } from 'lucide-react';
import type { Customer } from '../../../../shared/types';
import { Modal } from '../../../../shared/components/Modal';
import { Button } from '../../../../shared/components/ui/Button';
import toast from 'react-hot-toast';

interface CustomerFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (customer: Partial<Customer>) => void;
  editingCustomer?: Customer | null;
}

export const CustomerFormModal: React.FC<CustomerFormModalProps> = ({
  isOpen,
  onClose,
  onSave,
  editingCustomer,
}) => {
  const isEditing = !!editingCustomer;
  const [form, setForm] = useState<Partial<Customer>>(
    editingCustomer ?? {
      name: '',
      phone: '',
      category: 'عادي',
      creditLimit: 10000,
      address: '',
      note: '',
      blacklist: false,
    }
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (editingCustomer) setForm(editingCustomer);
    else
      setForm({
        name: '',
        phone: '',
        category: 'عادي',
        creditLimit: 10000,
        address: '',
        note: '',
        blacklist: false,
      });
  }, [editingCustomer, isOpen]);

  const handleSave = () => {
    if (!form.name?.trim()) {
      toast.error('الرجاء إدخال اسم الزبون');
      return;
    }
    if (!form.phone?.trim()) {
      toast.error('الرجاء إدخال رقم الهاتف');
      return;
    }
    onSave(form);
    onClose();
  };

  const categories = ['عادي', 'زبون حي', 'VIP', 'تاجر جملة'];

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        <div className="flex items-center gap-3 text-slate-800">
          <div className="p-2 rounded-xl bg-blue-50 text-blue-600">
            <UserPlus size={22} />
          </div>
          <span>{isEditing ? 'تعديل بيانات الزبون' : 'إضافة زبون جديد'}</span>
        </div>
      }
    >
      <div className="p-6 space-y-5 flex-1 overflow-y-auto custom-scrollbar max-h-[60vh]">
        {/* Name */}
        <div>
          <label className="text-sm font-bold text-slate-600 mb-1.5 block">
            الاسم الكامل <span className="text-rose-500">*</span>
          </label>
          <input
            type="text"
            value={form.name || ''}
            onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
            placeholder="مثال: محمد بن عبد الله"
            className="w-full py-3 px-4 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-100 focus:border-blue-400 transition-all font-bold text-slate-800"
          />
        </div>

        {/* Phone + Address Row */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="text-sm font-bold text-slate-600 mb-1.5 flex items-center gap-1">
              <Phone size={14} /> رقم الهاتف <span className="text-rose-500">*</span>
            </label>
            <input
              type="tel"
              value={form.phone || ''}
              onChange={e => setForm(f => ({ ...f, phone: e.target.value }))}
              placeholder="07XXXXXXXX"
              className="w-full py-3 px-4 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-100 focus:border-blue-400 transition-all font-mono font-bold text-slate-800 text-left"
              dir="ltr"
            />
          </div>
          <div>
            <label className="text-sm font-bold text-slate-600 mb-1.5 flex items-center gap-1">
              <MapPin size={14} /> العنوان
            </label>
            <input
              type="text"
              value={form.address || ''}
              onChange={e => setForm(f => ({ ...f, address: e.target.value }))}
              placeholder="حي / مدينة..."
              className="w-full py-3 px-4 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-100 focus:border-blue-400 transition-all font-semibold text-slate-800"
            />
          </div>
        </div>

        {/* Category + Credit Limit */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="text-sm font-bold text-slate-600 mb-1.5 block">التصنيف</label>
            <select
              value={form.category || 'عادي'}
              onChange={e => setForm(f => ({ ...f, category: e.target.value }))}
              className="w-full py-3 px-4 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-100 focus:border-blue-400 transition-all font-bold text-slate-800 cursor-pointer"
            >
              {categories.map(c => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-sm font-bold text-slate-600 mb-1.5 flex items-center gap-1">
              <Shield size={14} /> سقف الكريدي المسموح (د.ج)
            </label>
            <input
              type="number"
              value={form.creditLimit || ''}
              onChange={e => setForm(f => ({ ...f, creditLimit: Number(e.target.value) }))}
              placeholder="10000"
              className="w-full py-3 px-4 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-100 focus:border-blue-400 transition-all font-mono font-bold text-slate-800 text-left"
              dir="ltr"
            />
          </div>
        </div>

        {/* Notes */}
        <div>
          <label className="text-sm font-bold text-slate-600 mb-1.5 flex items-center gap-1">
            <StickyNote size={14} /> ملاحظات داخلية
          </label>
          <textarea
            value={form.note || ''}
            onChange={e => setForm(f => ({ ...f, note: e.target.value }))}
            placeholder="ملاحظة خاصة عن هذا الزبون..."
            rows={2}
            className="w-full py-3 px-4 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-100 focus:border-blue-400 transition-all font-semibold text-slate-800 resize-none custom-scrollbar"
          />
        </div>

        {/* Blacklist Toggle */}
        <label
          className={`flex items-center gap-3 p-4 rounded-xl border cursor-pointer transition-colors ${form.blacklist ? 'bg-rose-50 border-rose-200 text-rose-700' : 'bg-slate-50 border-slate-200 text-slate-600'}`}
        >
          <input
            type="checkbox"
            checked={form.blacklist || false}
            onChange={e => setForm(f => ({ ...f, blacklist: e.target.checked }))}
            className="w-5 h-5 rounded text-rose-600 focus:ring-rose-500 cursor-pointer"
          />
          <div className="flex flex-col">
            <span className="font-bold flex items-center gap-1">
              <AlertTriangle size={16} />
              إضافة للقائمة السوداء (ممنوع من الكريدي)
            </span>
            <span className="text-xs opacity-80 mt-0.5">
              سيتم منع الزبون من أخذ ديون جديدة إذا تم تفعيل هذا الخيار.
            </span>
          </div>
        </label>
      </div>

      {/* Footer */}
      <div className="p-6 bg-slate-50/80 border-t border-slate-200 flex justify-end gap-3">
        <Button variant="ghost" onClick={onClose} className="px-6 font-bold">
          إلغاء
        </Button>
        <Button
          variant="primary"
          onClick={handleSave}
          className="px-8 font-bold flex items-center gap-2"
        >
          <UserPlus size={18} />
          {isEditing ? 'حفظ التعديلات' : 'إضافة الزبون'}
        </Button>
      </div>
    </Modal>
  );
};

```


===== FILE: src/modules/Sales/Customers/components/CustomerLedger.tsx (157 lines) =====
```typescript
import React, { useMemo } from 'react';
import { motion } from 'framer-motion';
import { Clock, ArrowUpRight, Banknote, ShoppingCart } from 'lucide-react';
import type { Customer } from '../../../../shared/types';
import { formatDZD } from '../../../../shared/utils/format';
import { lineTotal } from '../../../../core/financial/money';

/**
 * ✅ ميزة خبير #4: سجل حركات الزبون (Customer Ledger)
 * يعرض تاريخ كل العمليات (شراء بالكريدي + تسديد) لزبون محدد
 * مع ملخص الرصيد. هذا ما يسأل عنه كل مول حانوت في الجزائر!
 */

export interface LedgerEntry {
  id: string;
  date: string;
  type: 'credit_sale' | 'payment';
  amount: number;
  description: string;
  balanceAfter: number;
  details?: { id: number; name: string; qty: number; price: number }[];
  documentRef?: string;
}

interface CustomerLedgerProps {
  customer: Customer;
  ledgerEntries: LedgerEntry[];
  onCollectPayment: () => void;
}

export const CustomerLedger: React.FC<CustomerLedgerProps> = ({
  customer,
  ledgerEntries,
  onCollectPayment,
}) => {
  const { totalPurchases, totalPayments } = useMemo(() => {
    let purchases = 0;
    let payments = 0;
    ledgerEntries.forEach(e => {
      if (e.type === 'credit_sale') purchases += e.amount;
      else payments += e.amount;
    });
    return { totalPurchases: purchases, totalPayments: payments };
  }, [ledgerEntries]);

  return (
    <div
      className="bg-white/60 backdrop-blur-2xl border border-white/80 rounded-3xl shadow-sm overflow-hidden flex flex-col h-full"
      dir="rtl"
    >
      {/* Header */}
      <div className="p-5 border-b border-slate-100/80 bg-slate-50/40">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-lg font-black text-slate-800">{customer.name}</h3>
            <p className="text-xs font-mono text-slate-400 mt-0.5">{customer.phone}</p>
          </div>
          <button
            onClick={onCollectPayment}
            className="px-5 py-2.5 bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 text-white rounded-xl shadow-sm font-bold text-sm flex items-center gap-2 transition-all active:scale-95"
          >
            <Banknote size={18} /> تحصيل دفعة
          </button>
        </div>

        {/* Mini Stats */}
        <div className="grid grid-cols-3 gap-3">
          <div className="bg-rose-50/60 border border-rose-200/40 rounded-xl p-3 text-center">
            <p className="text-xs font-bold text-rose-500 mb-0.5">إجمالي المشتريات</p>
            <p className="text-lg font-black font-mono text-rose-700">
              {formatDZD(totalPurchases)}
            </p>
          </div>
          <div className="bg-emerald-50/60 border border-emerald-200/40 rounded-xl p-3 text-center">
            <p className="text-xs font-bold text-emerald-500 mb-0.5">إجمالي التسديدات</p>
            <p className="text-lg font-black font-mono text-emerald-700">
              {formatDZD(totalPayments)}
            </p>
          </div>
          <div className="bg-blue-50/60 border border-blue-200/40 rounded-xl p-3 text-center">
            <p className="text-xs font-bold text-blue-500 mb-0.5">الرصيد المتبقي</p>
            <p className="text-lg font-black font-mono text-blue-700">{formatDZD(customer.debt)}</p>
          </div>
        </div>
      </div>

      {/* Ledger Entries Timeline */}
      <div className="flex-1 overflow-y-auto p-5 space-y-3 custom-scrollbar">
        {ledgerEntries.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-slate-400 gap-3">
            <Clock size={48} className="opacity-20" />
            <p className="font-bold">لا توجد حركات مسجلة بعد</p>
          </div>
        ) : (
          ledgerEntries.map((entry, i) => {
            const isSale = entry.type === 'credit_sale';
            return (
              <motion.div
                key={entry.id}
                initial={{ opacity: 0, x: 15 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: i * 0.03 }}
                className={`flex items-center gap-4 p-4 rounded-xl border transition-colors ${
                  isSale
                    ? 'bg-rose-50/40 border-rose-100/60 hover:bg-rose-50/60'
                    : 'bg-emerald-50/40 border-emerald-100/60 hover:bg-emerald-50/60'
                }`}
              >
                <div
                  className={`p-2 rounded-xl ${isSale ? 'bg-rose-100 text-rose-600' : 'bg-emerald-100 text-emerald-600'}`}
                >
                  {isSale ? <ShoppingCart size={18} /> : <ArrowUpRight size={18} />}
                </div>
                <div className="flex-1 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-sm text-slate-800">{entry.description}</span>
                    <span
                      className={`font-black font-mono text-base ${isSale ? 'text-rose-600' : 'text-emerald-600'}`}
                    >
                      {isSale ? '+' : '-'}
                      {formatDZD(entry.amount)}
                    </span>
                  </div>

                  {isSale && entry.details && entry.details.length > 0 && (
                    <div className="bg-white/50 rounded-lg p-2 border border-rose-100 space-y-1">
                      <p className="text-[10px] font-bold text-slate-400 mb-1">تفاصيل السلة:</p>
                      {entry.details.map((item, idx) => (
                        <div
                          key={idx}
                          className="flex justify-between text-xs font-semibold text-slate-600"
                        >
                          <span>
                            {item.name || 'منتج غير معروف'} (×{item.qty})
                          </span>
                          <span>{formatDZD(lineTotal(item.price, item.qty))}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center justify-between mt-1 border-t border-slate-100/50 pt-1.5">
                    <span className="text-xs text-slate-400 font-mono">{entry.date}</span>
                    <span className="text-xs font-bold text-slate-500">
                      الرصيد: {formatDZD(entry.balanceAfter)}
                    </span>
                  </div>
                </div>
              </motion.div>
            );
          })
        )}
      </div>
    </div>
  );
};

```


===== FILE: src/modules/Sales/Customers/components/CustomerProfile.tsx (499 lines) =====
```typescript
import React, { useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ArrowRight,
  Phone,
  MapPin,
  Edit2,
  ShieldAlert,
  Ban,
  CheckCircle2,
  Wallet,
  ShoppingCart,
  ArrowDownRight,
  Receipt,
  Calendar,
  ArrowUpRight,
  ExternalLink,
  TrendingUp,
} from 'lucide-react';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
} from 'recharts';
import type { Customer } from '../../../../shared/types';
import type { LedgerEntry } from './CustomerLedger';
import { useStore } from '../../../../store/useStore';
import { formatDZD } from '../../../../shared/utils/format';
import { lineTotal } from '../../../../core/financial/money';

interface CustomerProfileProps {
  customer: Customer;
  ledgerEntries: LedgerEntry[];
  onBack: () => void;
  onEdit: (c: Customer) => void;
  onCollectPayment: () => void;
  onViewInvoice?: (docId: string) => void;
}

export const CustomerProfile: React.FC<CustomerProfileProps> = ({
  customer,
  ledgerEntries,
  onBack,
  onEdit,
  onCollectPayment,
  onViewInvoice,
}) => {
  const hideNumbers = useStore(state => state.hideNumbers);

  // Calculations for stats
  const { totalPurchases, totalPayments, chartData } = useMemo(() => {
    let purchases = 0;
    let payments = 0;

    // Group by month for chart (mocking months based on entries or just last 6 records if not enough data)
    const groupedData: Record<string, { name: string; debt: number; pay: number }> = {};

    ledgerEntries.forEach(e => {
      if (e.type === 'credit_sale') purchases += e.amount;
      else payments += e.amount;

      const dateStr = e.date.split(' ')[0] || '';
      const month = dateStr.substring(0, 7) || 'Unknown'; // YYYY-MM

      if (!groupedData[month]) {
        groupedData[month] = { name: month, debt: 0, pay: 0 };
      }
      if (e.type === 'credit_sale') {
        groupedData[month].debt += e.amount;
      } else {
        groupedData[month].pay += e.amount;
      }
    });

    let chartDataArray = Object.values(groupedData).sort((a, b) => a.name.localeCompare(b.name));
    if (chartDataArray.length === 0) {
      // Mock data for empty state
      chartDataArray = [
        { name: 'Jan', debt: 0, pay: 0 },
        { name: 'Feb', debt: 0, pay: 0 },
        { name: 'Mar', debt: 0, pay: 0 },
      ];
    }

    return { totalPurchases: purchases, totalPayments: payments, chartData: chartDataArray };
  }, [ledgerEntries]);

  // Credit Limit Calculations
  const limitUsedPercentage =
    customer.creditLimit === null
      ? 0 // unlimited
      : customer.creditLimit === 0
        ? customer.debt > 0
          ? 100
          : 0 // zero limit
        : Math.min((customer.debt / customer.creditLimit) * 100, 100);

  const isNearLimit = limitUsedPercentage >= 85;
  const isOverLimit = limitUsedPercentage >= 100;

  return (
    <motion.div
      initial={{ opacity: 0, x: -20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 20 }}
      className="flex flex-col gap-6 pb-12"
      dir="rtl"
    >
      {/* ── شريط التنقل العلوي والإجراءات ── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between bg-white/60 backdrop-blur-2xl border border-white/80 rounded-3xl p-5 shadow-sm gap-4">
        <div className="flex items-center gap-4">
          <button
            onClick={onBack}
            className="p-3 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-2xl transition-all active:scale-95"
            title="رجوع للقائمة"
          >
            <ArrowRight size={22} />
          </button>

          <div>
            <div className="flex items-center gap-3">
              <h2 className="text-2xl sm:text-3xl font-black text-slate-800 tracking-tight">
                {customer.name}
              </h2>
              <span
                className={`px-3 py-1 rounded-xl text-xs font-black border ${
                  customer.category === 'VIP'
                    ? 'bg-purple-50 text-purple-700 border-purple-100'
                    : customer.category === 'تاجر جملة'
                      ? 'bg-blue-50 text-blue-700 border-blue-100'
                      : 'bg-slate-100 text-slate-600 border-slate-200'
                }`}
              >
                {customer.category}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-3 sm:gap-4 mt-2 text-sm font-semibold text-slate-500">
              <span className="flex items-center gap-1.5 font-mono bg-slate-50 px-2 py-1 rounded-lg border border-slate-100">
                <Phone size={14} /> {hideNumbers ? '05•• •• •• ••' : customer.phone}
              </span>
              {customer.address && (
                <span className="flex items-center gap-1.5 bg-slate-50 px-2 py-1 rounded-lg border border-slate-100">
                  <MapPin size={14} /> {customer.address}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={() => onEdit(customer)}
            className="flex items-center justify-center gap-2 px-5 py-3.5 bg-white hover:bg-slate-50 text-slate-600 border border-slate-200 rounded-2xl font-bold shadow-sm transition-all flex-1 sm:flex-none"
          >
            <Edit2 size={18} /> تعديل البيانات
          </button>
          <button
            onClick={onCollectPayment}
            className="flex items-center justify-center gap-2 px-6 py-3.5 bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 text-white border border-emerald-400/50 rounded-2xl font-black shadow-lg shadow-emerald-500/20 transition-all active:scale-95 text-lg flex-1 sm:flex-none"
          >
            <Wallet size={20} /> تحصيل دفعة نقدية
          </button>
        </div>
      </div>

      {/* ── لوحة المؤشرات المالية (Financial Dashboard) ── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* بطاقة الدين الحالي وسقف الكريدي المدمجة */}
        <div className="card-premium p-6 border bg-white/80 backdrop-blur-sm border-slate-200 relative overflow-hidden flex flex-col justify-between col-span-1 lg:col-span-2">
          <div className="absolute -right-10 -top-10 w-40 h-40 bg-indigo-50 rounded-full blur-3xl opacity-50 pointer-events-none" />
          <div className="flex justify-between items-start mb-6 relative z-10">
            <div className="flex items-center gap-3">
              <div className="p-3 bg-indigo-50 rounded-2xl text-indigo-600 shadow-inner">
                <Receipt size={24} />
              </div>
              <div>
                <span className="text-slate-500 font-black text-xs uppercase tracking-wider block mb-1">
                  الوضع المالي الحالي
                </span>
                <div className="flex items-baseline gap-2">
                  <span className="text-4xl font-black font-mono text-indigo-600 tracking-tight">
                    {hideNumbers ? '••••' : formatDZD(customer.debt)}
                  </span>
                </div>
              </div>
            </div>
            <div className="text-left flex flex-col items-end">
              <span className="text-slate-400 font-bold text-xs uppercase mb-1">
                سقف الكريدي المسموح
              </span>
              <span className="text-xl font-bold font-mono text-slate-600">
                {hideNumbers
                  ? '••••'
                  : customer.creditLimit === null
                    ? 'غير محدود'
                    : formatDZD(customer.creditLimit)}
              </span>
            </div>
          </div>

          <div className="relative z-10 mt-auto">
            <div className="flex justify-between items-end mb-2">
              <span className="text-xs font-bold text-slate-400">معدل استهلاك السقف</span>
              <span
                className={`text-sm font-black ${isOverLimit ? 'text-rose-500' : isNearLimit ? 'text-amber-500' : 'text-indigo-500'}`}
              >
                {hideNumbers ? '••%' : `${limitUsedPercentage.toFixed(1)}%`}
              </span>
            </div>
            <div className="w-full bg-slate-100 rounded-full h-3 overflow-hidden">
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${limitUsedPercentage}%` }}
                transition={{ duration: 1, delay: 0.2, ease: 'easeOut' }}
                className={`h-full rounded-full ${
                  isOverLimit ? 'bg-rose-500' : isNearLimit ? 'bg-amber-500' : 'bg-indigo-500'
                }`}
              />
            </div>
            <div className="mt-4 flex items-center justify-between">
              <div>
                {customer.blacklist ? (
                  <span className="flex items-center gap-1.5 text-rose-600 font-bold text-xs bg-rose-50 border border-rose-100 w-fit px-3 py-1.5 rounded-lg">
                    <Ban size={14} /> هذا الحساب محظور حالياً!
                  </span>
                ) : isOverLimit ? (
                  <span className="flex items-center gap-1.5 text-rose-600 font-bold text-xs bg-rose-50 border border-rose-100 px-3 py-1.5 rounded-lg">
                    <ShieldAlert size={14} /> تم تجاوز السقف! ممنوع البيع بالكريدي.
                  </span>
                ) : isNearLimit ? (
                  <span className="flex items-center gap-1.5 text-amber-600 font-bold text-xs bg-amber-50 border border-amber-100 px-3 py-1.5 rounded-lg">
                    <ShieldAlert size={14} /> اقترب الزبون من الحد الأقصى للديون!
                  </span>
                ) : (
                  <span className="flex items-center gap-1.5 text-emerald-600 font-bold text-xs bg-emerald-50 border border-emerald-100 px-3 py-1.5 rounded-lg">
                    <CheckCircle2 size={14} /> وضع الحساب سليم ومسموح بالكريدي
                  </span>
                )}
              </div>
              {customer.debt > 0 && (
                <span className="text-xs font-bold text-indigo-400 flex items-center gap-1">
                  <ArrowUpRight size={14} /> مطلوب الدفع
                </span>
              )}
            </div>
          </div>
        </div>

        {/* بطاقة ملخص المشتريات والتسديدات */}
        <div className="card-premium p-6 border bg-white/70 border-slate-150 flex flex-col justify-between h-full">
          <div className="flex justify-between items-start mb-6">
            <span className="text-slate-500 font-black text-xs uppercase tracking-wider">
              الملخص التاريخي
            </span>
            <div className="p-2 bg-white rounded-xl text-emerald-500 shadow-inner">
              <TrendingUp size={20} />
            </div>
          </div>
          <div className="space-y-5 mt-auto">
            <div className="flex flex-col gap-1 p-3 bg-slate-50 rounded-xl border border-slate-100">
              <div className="flex items-center gap-2 text-slate-500 font-bold text-xs">
                <ShoppingCart size={14} className="text-rose-400" /> إجمالي مشتريات الكريدي
              </div>
              <span className="font-mono font-black text-slate-800 text-xl pl-6">
                {hideNumbers ? '••••' : formatDZD(totalPurchases)}
              </span>
            </div>
            <div className="flex flex-col gap-1 p-3 bg-emerald-50/50 rounded-xl border border-emerald-100">
              <div className="flex items-center gap-2 text-emerald-700 font-bold text-xs">
                <ArrowDownRight size={14} className="text-emerald-500" /> إجمالي المدفوعات
                والتسديدات
              </div>
              <span className="font-mono font-black text-emerald-600 text-xl pl-6">
                {hideNumbers ? '••••' : formatDZD(totalPayments)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* ── الرسم البياني (Mini Chart) ── */}
      <div className="bg-white/80 backdrop-blur-sm border border-slate-200 rounded-3xl shadow-sm p-6 overflow-hidden">
        <div className="flex items-center justify-between mb-6">
          <h3 className="text-lg font-black text-slate-800 flex items-center gap-2">
            <Calendar className="text-indigo-500" size={20} /> حركة الحساب (مشتريات مقابل تسديد)
          </h3>
          <div className="flex items-center gap-4 text-xs font-bold">
            <span className="flex items-center gap-1.5">
              <div className="w-3 h-3 rounded-md bg-rose-500" /> مشتريات دين
            </span>
            <span className="flex items-center gap-1.5">
              <div className="w-3 h-3 rounded-md bg-emerald-500" /> تسديد نقد
            </span>
          </div>
        </div>
        <div className="h-64 w-full" dir="ltr">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
              <defs>
                <linearGradient id="colorDebt" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#f43f5e" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="#f43f5e" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="colorPay" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#10b981" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
              <XAxis
                dataKey="name"
                tick={{ fontSize: 12, fill: '#64748b' }}
                axisLine={false}
                tickLine={false}
                dy={10}
              />
              <YAxis
                tick={{ fontSize: 12, fill: '#64748b' }}
                axisLine={false}
                tickLine={false}
                tickFormatter={val => (!hideNumbers ? formatDZD(val) : '•••')}
              />
              <RechartsTooltip
                contentStyle={{
                  borderRadius: '12px',
                  border: 'none',
                  boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)',
                  fontFamily: 'inherit',
                }}
                formatter={(value: unknown) => [!hideNumbers ? formatDZD(value) : '••••', '']}
              />
              <Area
                type="monotone"
                dataKey="debt"
                name="مشتريات دين"
                stroke="#f43f5e"
                strokeWidth={3}
                fillOpacity={1}
                fill="url(#colorDebt)"
              />
              <Area
                type="monotone"
                dataKey="pay"
                name="تسديد دفعة"
                stroke="#10b981"
                strokeWidth={3}
                fillOpacity={1}
                fill="url(#colorPay)"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* ── جدول سجل الحركات (Detailed Transactions Table) ── */}
      <div className="bg-white/80 border border-slate-200 rounded-3xl shadow-sm flex flex-col overflow-hidden">
        <div className="p-5 border-b border-slate-200 bg-slate-50/50">
          <h3 className="text-lg font-black text-slate-800">
            التفاصيل الكاملة للعمليات (كشف الحساب)
          </h3>
        </div>

        <div className="overflow-x-auto custom-scrollbar pb-6">
          <table className="w-full text-right border-collapse min-w-[800px]">
            <thead>
              <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-500 text-sm select-none sticky top-0 backdrop-blur z-10">
                <th className="p-4 font-black w-48">التاريخ والوقت</th>
                <th className="p-4 font-black w-32 text-center">نوع العملية</th>
                <th className="p-4 font-black w-36 text-center">رقم الفاتورة</th>
                <th className="p-4 font-black">المشتريات والتفاصيل</th>
                <th className="p-4 font-black text-center w-40">المبلغ</th>
                <th className="p-4 font-black text-center w-40">الرصيد بعدها</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100/80">
              <AnimatePresence>
                {ledgerEntries.length === 0 ? (
                  <tr>
                    <td colSpan={6}>
                      <div className="flex flex-col items-center justify-center py-20 text-slate-400 gap-3">
                        <Receipt size={56} className="opacity-20" />
                        <p className="font-bold text-lg">لا توجد حركات مسجلة لهذا الزبون</p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  ledgerEntries.map((entry, i) => {
                    const isSale = entry.type === 'credit_sale';
                    return (
                      <motion.tr
                        key={entry.id}
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: i * 0.05 }}
                        className="hover:bg-slate-50/50 transition-colors"
                      >
                        <td className="p-4">
                          <div className="font-mono font-bold text-slate-600 text-sm">
                            {entry.date}
                          </div>
                        </td>
                        <td className="p-4 text-center">
                          <span
                            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-black border ${
                              isSale
                                ? 'bg-rose-50 text-rose-600 border-rose-100'
                                : 'bg-emerald-50 text-emerald-600 border-emerald-100'
                            }`}
                          >
                            {isSale ? <ShoppingCart size={14} /> : <ArrowDownRight size={14} />}
                            {isSale ? 'شراء بالكريدي' : 'تسديد دفعة'}
                          </span>
                        </td>
                        <td className="p-4 text-center">
                          {entry.documentRef ? (
                            <button
                              onClick={() => onViewInvoice && onViewInvoice(entry.documentRef!)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-600 hover:text-indigo-800 border border-indigo-100 rounded-xl font-mono font-black text-xs transition-all active:scale-95 cursor-pointer"
                              title="انقر لمراجعة الفاتورة بالكامل"
                            >
                              <span>{entry.documentRef}</span>
                              <ExternalLink size={11} />
                            </button>
                          ) : (
                            <span className="text-slate-400">-</span>
                          )}
                        </td>
                        <td className="p-4 font-bold text-slate-700 text-sm group relative">
                          <div className="space-y-1.5">
                            <div className="flex items-center gap-2">
                              <p className="font-bold text-slate-800">{entry.description}</p>
                              {isSale && entry.details && entry.details.length > 0 && (
                                <span className="text-[10px] text-indigo-500 bg-indigo-50/80 px-2 py-0.5 rounded-lg font-black select-none group-hover:opacity-0 transition-opacity duration-150 border border-indigo-100">
                                  🛒 مرر الفأرة لعرض التفاصيل
                                </span>
                              )}
                            </div>

                            {/* سلة المشتريات التفصيلية للفاتورة */}
                            {isSale && entry.details && entry.details.length > 0 && (
                              <div className="absolute top-full right-4 z-50 w-80 invisible opacity-0 scale-95 group-hover:visible group-hover:opacity-100 group-hover:scale-100 mt-2 bg-white/95 backdrop-blur-xl shadow-2xl border border-slate-200/60 rounded-2xl p-4 space-y-1.5 transition-all duration-300 origin-top-right">
                                <div className="text-[10px] font-black text-slate-400 border-b border-slate-200/50 pb-2 flex justify-between mb-2">
                                  <span>تفاصيل المشتريات للفاتورة:</span>
                                  <span className="bg-slate-100 px-2 py-0.5 rounded text-slate-500">
                                    {entry.details.length} أصناف
                                  </span>
                                </div>
                                <div className="divide-y divide-slate-100/60 space-y-1 max-h-48 overflow-y-auto custom-scrollbar pr-1">
                                  {entry.details.map((item, idx) => (
                                    <div
                                      key={idx}
                                      className="flex justify-between py-2 text-xs font-semibold text-slate-650"
                                    >
                                      <span className="flex items-center gap-2">
                                        <span className="w-1.5 h-1.5 rounded-full bg-rose-400 shrink-0" />
                                        <span className="truncate max-w-[150px]">
                                          {item.name || 'منتج غير معروف'}
                                        </span>
                                        <span className="text-[10px] text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded-md font-bold">
                                          × {item.qty}
                                        </span>
                                      </span>
                                      <span className="font-mono font-black text-slate-800 shrink-0">
                                        {hideNumbers
                                          ? '••••'
                                          : formatDZD(lineTotal(item.price, item.qty))}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        </td>
                        <td
                          className={`p-4 text-center font-mono font-black text-base ${isSale ? 'text-rose-600' : 'text-emerald-600'}`}
                        >
                          {hideNumbers ? '••••' : `${isSale ? '+' : '-'}${formatDZD(entry.amount)}`}
                        </td>
                        <td className="p-4 text-center font-mono font-black text-indigo-700 bg-indigo-50/20">
                          {hideNumbers ? '••••' : formatDZD(entry.balanceAfter)}
                        </td>
                      </motion.tr>
                    );
                  })
                )}
              </AnimatePresence>
            </tbody>
          </table>
        </div>
      </div>
    </motion.div>
  );
};

```


===== FILE: src/modules/Sales/Customers/components/CustomersList.tsx (452 lines) =====
```typescript
import React, { useState, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Search,
  Phone,
  Ban,
  ShieldAlert,
  Check,
  Edit2,
  Trash2,
  UsersRound,
  LayoutGrid,
  LayoutList,
  MessageCircle,
  Wallet,
} from 'lucide-react';
import { useStore } from '../../../../store/useStore';
import type { Customer } from '../../../../shared/types';
import { formatDZD } from '../../../../shared/utils/format';

interface CustomersListProps {
  customers: Customer[];
  onSelectCustomer: (customer: Customer) => void;
  onEditCustomer: (customer: Customer) => void;
  onToggleBlacklist: (customer: Customer) => void;
  onDeleteCustomer: (id: string | number) => void;
  onViewDetails: (id: string | number) => void;
  onPayment: (id: string | number) => void;
}

export const CustomersList: React.FC<CustomersListProps> = ({
  customers,
  onSelectCustomer,
  onEditCustomer,
  onToggleBlacklist,
  onDeleteCustomer,
  // eslint-disable-next-line unused-imports/no-unused-vars
  onViewDetails,
  // eslint-disable-next-line unused-imports/no-unused-vars
  onPayment,
}) => {
  const [search, setSearch] = useState('');
  const [filterCategory, setFilterCategory] = useState('الكل');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const hideNumbers = useStore(state => state.hideNumbers);

  const categories = ['الكل', 'عادي', 'زبون حي', 'VIP', 'تاجر جملة'];

  const filteredCustomers = useMemo(() => {
    return customers.filter(c => {
      const matchesSearch =
        c.name.toLowerCase().includes(search.toLowerCase()) || (c.phone || '').includes(search);
      const matchesCategory = filterCategory === 'الكل' || c.category === filterCategory;
      return matchesSearch && matchesCategory;
    });
  }, [customers, search, filterCategory]);

  const sendWhatsAppReminder = (e: React.MouseEvent, cust: Customer) => {
    e.stopPropagation();
    if (!cust.phone) {
      alert('لا يوجد رقم هاتف مسجل لهذا الزبون');
      return;
    }

    // Formatting phone number assuming Algerian format (+213)
    let formattedPhone = cust.phone.replace(/[^0-9]/g, '');
    if (formattedPhone.startsWith('0')) {
      formattedPhone = '213' + formattedPhone.substring(1);
    }

    const message = `مرحباً ${cust.name}،\nنود تذكيركم بأن رصيد ديونكم الحالي هو: ${formatDZD(cust.debt)}.\nيُرجى تسوية الوضعية في أقرب وقت. شكراً لتفهمكم.`;
    const whatsappUrl = `https://wa.me/${formattedPhone}?text=${encodeURIComponent(message)}`;
    window.open(whatsappUrl, '_blank');
  };

  const getAvatarColor = (name: string) => {
    const colors = [
      'bg-rose-500',
      'bg-blue-500',
      'bg-emerald-500',
      'bg-amber-500',
      'bg-indigo-500',
      'bg-purple-500',
      'bg-cyan-500',
    ];
    let hash = 0;
    for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
    return colors[Math.abs(hash) % colors.length];
  };

  return (
    <div
      className="flex flex-col h-full bg-slate-50/50 rounded-2xl border border-slate-200 overflow-hidden shadow-sm"
      dir="rtl"
    >
      {/* Header and Toolbar */}
      <div className="p-4 sm:p-5 bg-white border-b border-slate-200 flex flex-col xl:flex-row xl:items-center justify-between gap-4 z-10 relative">
        <div className="relative w-full xl:w-96">
          <Search className="w-5 h-5 absolute top-1/2 -translate-y-1/2 text-slate-400 right-4" />
          <input
            type="text"
            placeholder="ابحث باسم الزبون أو رقم الهاتف..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="w-full py-3 pr-12 pl-4 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-400 transition-all font-semibold text-sm shadow-sm"
          />
        </div>

        <div className="flex items-center justify-between xl:justify-end gap-3 overflow-hidden">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 hide-scrollbar bg-slate-100 p-1.5 rounded-xl flex-1">
            {categories.map(cat => (
              <button
                key={cat}
                onClick={() => setFilterCategory(cat)}
                className={`px-4 py-2 rounded-lg text-xs font-black whitespace-nowrap transition-all cursor-pointer ${
                  filterCategory === cat
                    ? 'bg-white text-indigo-700 shadow-sm'
                    : 'text-slate-600 hover:bg-slate-200/50'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="flex items-center bg-slate-100 p-1.5 rounded-xl shrink-0">
            <button
              onClick={() => setViewMode('grid')}
              className={`p-2 rounded-lg transition-colors cursor-pointer ${viewMode === 'grid' ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-500 hover:text-indigo-600'}`}
            >
              <LayoutGrid className="w-5 h-5" />
            </button>
            <button
              onClick={() => setViewMode('list')}
              className={`p-2 rounded-lg transition-colors cursor-pointer ${viewMode === 'list' ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-500 hover:text-indigo-600'}`}
            >
              <LayoutList className="w-5 h-5" />
            </button>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto custom-scrollbar p-4 sm:p-5">
        {filteredCustomers.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-32 text-slate-400 gap-4">
            <div className="w-24 h-24 bg-slate-100 rounded-full flex items-center justify-center mb-2">
              <UsersRound size={48} className="text-slate-300" />
            </div>
            <p className="font-black text-xl text-slate-500">لا يوجد زبائن مطابقون للبحث</p>
            <p className="text-sm font-semibold">جرب تغيير كلمات البحث أو الفئة المحددة.</p>
          </div>
        ) : (
          <AnimatePresence mode="popLayout">
            {viewMode === 'grid' ? (
              <motion.div
                layout
                className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-4 sm:gap-5"
              >
                {filteredCustomers.map(cust => {
                  const percentDebt =
                    cust.creditLimit === null
                      ? 0
                      : cust.creditLimit === 0
                        ? cust.debt > 0
                          ? 100
                          : 0
                        : (cust.debt / cust.creditLimit) * 100;
                  const isNearLimit = percentDebt >= 85;

                  return (
                    <motion.div
                      layout
                      initial={{ opacity: 0, scale: 0.95 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.95 }}
                      key={cust.id}
                      onClick={() => onSelectCustomer(cust)}
                      className={`relative bg-white rounded-2xl border p-5 shadow-sm hover:shadow-md transition-all cursor-pointer group flex flex-col ${
                        cust.blacklist
                          ? 'border-rose-200 bg-rose-50/30'
                          : 'border-slate-200 hover:border-indigo-300'
                      }`}
                    >
                      {/* Top Section */}
                      <div className="flex items-start justify-between mb-4">
                        <div className="flex items-center gap-3">
                          <div
                            className={`w-12 h-12 rounded-full flex items-center justify-center text-white text-xl font-black shadow-sm ${getAvatarColor(cust.name)}`}
                          >
                            {cust.name.charAt(0)}
                          </div>
                          <div>
                            <h4 className="font-black text-slate-800 text-base leading-tight">
                              {cust.name}
                            </h4>
                            <span
                              className={`inline-block mt-1 px-2 py-0.5 rounded-md text-[10px] font-black ${
                                cust.category === 'VIP'
                                  ? 'bg-purple-100 text-purple-700'
                                  : cust.category === 'تاجر جملة'
                                    ? 'bg-blue-100 text-blue-700'
                                    : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {cust.category}
                            </span>
                          </div>
                        </div>

                        {/* Quick Action Hover Menu */}
                        <div className="opacity-0 group-hover:opacity-100 transition-opacity flex flex-col gap-1 absolute top-3 left-3 bg-white/95 backdrop-blur-sm p-1 rounded-xl shadow-sm border border-slate-100 z-10">
                          <button
                            onClick={e => {
                              e.stopPropagation();
                              onEditCustomer(cust);
                            }}
                            className="p-2 hover:bg-slate-100 rounded-lg text-slate-500 hover:text-indigo-600"
                            title="تعديل"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          <button
                            onClick={e => {
                              e.stopPropagation();
                              onToggleBlacklist(cust);
                            }}
                            className={`p-2 rounded-lg ${cust.blacklist ? 'bg-rose-100 text-rose-600' : 'hover:bg-rose-50 text-slate-500 hover:text-rose-600'}`}
                            title="حظر/فك حظر"
                          >
                            <Ban className="w-4 h-4" />
                          </button>
                          <button
                            onClick={e => sendWhatsAppReminder(e, cust)}
                            className="p-2 hover:bg-emerald-50 rounded-lg text-slate-500 hover:text-emerald-600"
                            title="تذكير عبر واتساب"
                          >
                            <MessageCircle className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {/* Phone Info */}
                      <div className="flex items-center gap-2 text-slate-500 text-xs font-semibold mb-5 bg-slate-50 border border-slate-100 p-2.5 rounded-xl w-fit">
                        <Phone className="w-3.5 h-3.5" />
                        <span dir="ltr">{hideNumbers ? '05•• •• •• ••' : cust.phone}</span>
                      </div>

                      {/* Debt Section */}
                      <div className="mt-auto">
                        <div className="flex items-end justify-between mb-2.5">
                          <div className="flex flex-col">
                            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-0.5">
                              الدين الحالي
                            </span>
                            <span
                              className={`font-black text-xl font-mono ${cust.debt > 0 ? 'text-rose-600' : 'text-emerald-600'}`}
                            >
                              {hideNumbers ? '••••' : formatDZD(cust.debt)}
                            </span>
                          </div>
                          <div className="flex flex-col text-left">
                            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-0.5">
                              سقف الكريدي
                            </span>
                            <span className="font-bold text-sm font-mono text-slate-600">
                              {hideNumbers
                                ? '••••'
                                : cust.creditLimit === null
                                  ? 'غير محدود'
                                  : formatDZD(cust.creditLimit)}
                            </span>
                          </div>
                        </div>

                        {/* Progress Bar */}
                        <div className="h-2.5 w-full bg-slate-100 rounded-full overflow-hidden relative">
                          <motion.div
                            initial={{ width: 0 }}
                            animate={{ width: `${Math.min(percentDebt, 100)}%` }}
                            transition={{ duration: 1, ease: 'easeOut' }}
                            className={`h-full rounded-full ${
                              percentDebt >= 100
                                ? 'bg-rose-600'
                                : isNearLimit
                                  ? 'bg-amber-500'
                                  : cust.debt > 0
                                    ? 'bg-indigo-500'
                                    : 'bg-emerald-400'
                            }`}
                          />
                        </div>

                        {/* Status Badge */}
                        <div className="mt-3.5 flex justify-end">
                          {cust.blacklist ? (
                            <span className="inline-flex items-center gap-1.5 text-[10px] font-black text-rose-600 bg-rose-50 border border-rose-100 px-2.5 py-1 rounded-lg">
                              <Ban className="w-3 h-3" /> محظور
                            </span>
                          ) : isNearLimit ? (
                            <span className="inline-flex items-center gap-1.5 text-[10px] font-black text-amber-600 bg-amber-50 border border-amber-100 px-2.5 py-1 rounded-lg">
                              <ShieldAlert className="w-3 h-3" /> اقترب من الحد
                            </span>
                          ) : cust.debt > 0 ? (
                            <span className="inline-flex items-center gap-1.5 text-[10px] font-black text-indigo-600 bg-indigo-50 border border-indigo-100 px-2.5 py-1 rounded-lg">
                              <Wallet className="w-3 h-3" /> مدين
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-[10px] font-black text-emerald-600 bg-emerald-50 border border-emerald-100 px-2.5 py-1 rounded-lg">
                              <Check className="w-3 h-3" /> رصيد صافي
                            </span>
                          )}
                        </div>
                      </div>
                    </motion.div>
                  );
                })}
              </motion.div>
            ) : (
              <motion.div
                layout
                className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm"
              >
                <div className="overflow-x-auto">
                  <table className="w-full text-right border-collapse min-w-[800px]">
                    <thead>
                      <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-500 text-xs select-none">
                        <th className="p-4 font-black">الزبون</th>
                        <th className="p-4 font-black">التصنيف</th>
                        <th className="p-4 font-black">الدين الحالي</th>
                        <th className="p-4 font-black w-48">مؤشر الدين</th>
                        <th className="p-4 font-black text-center">إجراءات</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm font-semibold">
                      {filteredCustomers.map(cust => {
                        const percentDebt =
                          cust.creditLimit === null
                            ? 0
                            : cust.creditLimit === 0
                              ? cust.debt > 0
                                ? 100
                                : 0
                              : (cust.debt / cust.creditLimit) * 100;
                        return (
                          <tr
                            key={cust.id}
                            onClick={() => onSelectCustomer(cust)}
                            className="hover:bg-slate-50 transition-colors cursor-pointer group"
                          >
                            <td className="p-4">
                              <div className="flex items-center gap-3">
                                <div
                                  className={`w-10 h-10 rounded-full flex items-center justify-center text-white text-sm font-black shadow-sm ${getAvatarColor(cust.name)}`}
                                >
                                  {cust.name.charAt(0)}
                                </div>
                                <div>
                                  <h4 className="font-black text-slate-800">{cust.name}</h4>
                                  <p
                                    className="text-xs text-slate-400 font-mono mt-0.5 flex items-center gap-1"
                                    dir="ltr"
                                  >
                                    <Phone className="w-3 h-3" />{' '}
                                    {hideNumbers ? '05•• •• •• ••' : cust.phone}
                                  </p>
                                </div>
                              </div>
                            </td>
                            <td className="p-4">
                              <span
                                className={`inline-block px-2.5 py-1 rounded-lg text-xs font-black ${
                                  cust.category === 'VIP'
                                    ? 'bg-purple-50 text-purple-700 border border-purple-100'
                                    : cust.category === 'تاجر جملة'
                                      ? 'bg-blue-50 text-blue-700 border border-blue-100'
                                      : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {cust.category}
                              </span>
                            </td>
                            <td className="p-4 font-mono font-black text-rose-600 text-base">
                              {hideNumbers ? '••••' : formatDZD(cust.debt)}
                            </td>
                            <td className="p-4 pr-0">
                              <div className="flex flex-col gap-1.5">
                                <div className="flex items-center justify-between text-[10px] font-bold text-slate-400 px-1">
                                  <span>{Math.round(percentDebt)}%</span>
                                  <span>سقف: {cust.creditLimit}</span>
                                </div>
                                <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden w-full">
                                  <div
                                    className={`h-full rounded-full ${percentDebt >= 85 ? 'bg-rose-500' : 'bg-indigo-500'}`}
                                    style={{ width: `${Math.min(percentDebt, 100)}%` }}
                                  />
                                </div>
                              </div>
                            </td>
                            <td className="p-4 text-center">
                              <div className="flex items-center justify-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                <button
                                  onClick={e => {
                                    e.stopPropagation();
                                    onEditCustomer(cust);
                                  }}
                                  className="p-2 hover:bg-slate-100 rounded-xl text-slate-500 hover:text-indigo-600"
                                  title="تعديل"
                                >
                                  <Edit2 className="w-4 h-4" />
                                </button>
                                <button
                                  onClick={e => {
                                    e.stopPropagation();
                                    onToggleBlacklist(cust);
                                  }}
                                  className={`p-2 rounded-xl transition-colors ${cust.blacklist ? 'bg-rose-100 text-rose-600' : 'text-slate-400 hover:text-rose-600 hover:bg-rose-50'}`}
                                >
                                  <Ban className="w-4 h-4" />
                                </button>
                                <button
                                  onClick={e => sendWhatsAppReminder(e, cust)}
                                  className="p-2 hover:bg-emerald-50 rounded-xl text-slate-400 hover:text-emerald-600"
                                  title="واتساب"
                                >
                                  <MessageCircle className="w-4 h-4" />
                                </button>
                                <button
                                  onClick={e => {
                                    e.stopPropagation();
                                    if (confirm('متأكد من الحذف؟')) onDeleteCustomer(cust.id);
                                  }}
                                  className="p-2 hover:bg-rose-50 rounded-xl text-slate-400 hover:text-rose-600"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        )}
      </div>
    </div>
  );
};

```


===== FILE: src/modules/Sales/Customers/components/DebtKPICards.tsx (128 lines) =====
```typescript
import React, { useMemo } from 'react';
import { motion } from 'framer-motion';
import { Users, AlertTriangle, Ban, Banknote } from 'lucide-react';
import type { Customer } from '../../../../shared/types';
import { useStore } from '../../../../store/useStore';
import { AreaChart, Area, ResponsiveContainer } from 'recharts';
import { formatDZD } from '../../../../shared/utils/format';

interface DebtKPICardsProps {
  customers: Customer[];
}

export const DebtKPICards: React.FC<DebtKPICardsProps> = ({ customers }) => {
  const hideNumbers = useStore(state => state.hideNumbers);

  const stats = useMemo(() => {
    let totalReceivables = 0;
    let debtorsCount = 0;
    let blacklistedCount = 0;
    let nearLimitCount = 0;

    customers.forEach(c => {
      if (c.debt > 0) {
        totalReceivables += c.debt;
        debtorsCount++;
      }
      if (c.blacklist) blacklistedCount++;
      if (c.creditLimit !== null && c.creditLimit > 0 && (c.debt / c.creditLimit) * 100 >= 85)
        nearLimitCount++;
    });

    // Mock trend data for sparklines to make it look premium
    // eslint-disable-next-line unused-imports/no-unused-vars
    const trendData = Array.from({ length: 10 }).map((_, i) => ({
      // eslint-disable-next-line react-hooks/purity
      val: Math.random() * 100 + 50,
    }));

    return { totalReceivables, debtorsCount, blacklistedCount, nearLimitCount, trendData };
  }, [customers]);

  const cards = [
    {
      label: 'مجموع الكريدي',
      value: hideNumbers ? '•••• د.ج' : `${formatDZD(stats.totalReceivables)}`,
      icon: Banknote,
      bg: 'bg-gradient-to-br from-rose-50 to-rose-100/50 border-rose-200/60',
      textColor: 'text-rose-700',
      iconColor: 'text-rose-600',
      chartColor: '#e11d48',
    },
    {
      label: 'زبائن مدينون',
      value: stats.debtorsCount.toString(),
      icon: Users,
      bg: 'bg-gradient-to-br from-blue-50 to-indigo-50/50 border-indigo-200/60',
      textColor: 'text-indigo-700',
      iconColor: 'text-indigo-600',
      chartColor: '#4f46e5',
    },
    {
      label: 'تجاوزوا الحد',
      value: stats.nearLimitCount.toString(),
      icon: AlertTriangle,
      bg: 'bg-gradient-to-br from-amber-50 to-orange-50/50 border-amber-200/60',
      textColor: 'text-amber-700',
      iconColor: 'text-amber-600',
      chartColor: '#d97706',
    },
    {
      label: 'في القائمة السوداء',
      value: stats.blacklistedCount.toString(),
      icon: Ban,
      bg: 'bg-gradient-to-br from-slate-100 to-slate-200/50 border-slate-300/60',
      textColor: 'text-slate-700',
      iconColor: 'text-slate-600',
      chartColor: '#475569',
    },
  ];

  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4" dir="rtl">
      {cards.map((card, i) => {
        const Icon = card.icon;
        return (
          <motion.div
            key={card.label}
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.08, type: 'spring', stiffness: 300, damping: 24 }}
            className={`relative overflow-hidden p-5 flex flex-col justify-between border rounded-2xl shadow-sm hover:shadow-md transition-shadow ${card.bg}`}
          >
            {/* Sparkline Chart Background */}
            <div className="absolute -bottom-2 left-0 right-0 h-16 opacity-20 pointer-events-none">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={stats.trendData}>
                  <Area
                    type="monotone"
                    dataKey="val"
                    stroke={card.chartColor}
                    fill={card.chartColor}
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>

            <div className="relative z-10 flex items-center justify-between mb-4">
              <span className="text-xs font-black text-slate-600 uppercase tracking-wider">
                {card.label}
              </span>
              <div className="p-2 rounded-xl bg-white/60 backdrop-blur-md shadow-sm shrink-0 ml-2">
                <Icon className={`w-5 h-5 ${card.iconColor}`} />
              </div>
            </div>

            <p
              className={`relative z-10 text-2xl lg:text-3xl font-black ${card.textColor} font-mono tracking-tight drop-shadow-sm`}
            >
              {card.value}
            </p>
          </motion.div>
        );
      })}
    </div>
  );
};

```
