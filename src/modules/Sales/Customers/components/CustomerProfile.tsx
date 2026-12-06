import React, { useMemo, useState } from 'react';
import { getAlgiersYMD } from '../../../Reports/utils/algiersDateRanges';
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
  Scale,
  MessageCircle,
  RotateCcw,
  FileSpreadsheet,
  Paperclip,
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
import { formatDZD } from '../../../../shared/utils/format';
import { lineTotal } from '../../../../core/financial/money';
import type { Customer } from '../../../../shared/types';
import type { LedgerEntry } from './CustomerLedger';
import { CustomersAPI } from '../../../../api/client';
import { notify } from '../../../../shared/notify';
import { ReceiptVoucherModal } from './ReceiptVoucherModal';
import { EntityAttachmentsModal } from '../../../../shared/components/ocr/EntityAttachmentsModal';
import { generateDebtReminderLink } from '../../../../utils/whatsapp';
import { useStore } from '../../../../store/useStore';
import { exportCustomerStatementToCsv } from '../utils/exportCustomersCsv';

interface CustomerProfileProps {
  customer: Customer;
  ledgerEntries: LedgerEntry[];
  onBack: () => void;
  onEdit: (c: Customer) => void;
  onCollectPayment: () => void;
  onViewInvoice?: (docId: string) => void;
}

export const CustomerProfile = ({
  customer,
  ledgerEntries,
  onBack,
  onEdit,
  onCollectPayment,
  onViewInvoice,
}: CustomerProfileProps) => {
  const settings = useStore(state => state.settings);
  const [receiptDoc, setReceiptDoc] = useState<{ id: string; date: string; amount: number } | null>(
    null
  );
  const [attachmentsEntityId, setAttachmentsEntityId] = useState<string | null>(null);
  const [isReconciling, setIsReconciling] = useState(false);
  const [ledgerTypeFilter, setLedgerTypeFilter] = useState<
    'all' | 'credit_sale' | 'payment' | 'return_credit'
  >('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const filteredLedgerEntries = useMemo(() => {
    return (ledgerEntries || []).filter((entry: LedgerEntry) => {
      if (ledgerTypeFilter !== 'all' && entry.type !== ledgerTypeFilter) {
        return false;
      }
      const entryDate = entry.date ? entry.date.slice(0, 10) : '';
      if (startDate && entryDate < startDate) {
        return false;
      }
      if (endDate && entryDate > endDate) {
        return false;
      }
      return true;
    });
  }, [ledgerEntries, ledgerTypeFilter, startDate, endDate]);

  const setDateShortcut = (type: 'today' | '7days' | 'month' | 'all') => {
    const today = getAlgiersYMD();
    if (type === 'today') {
      setStartDate(today);
      setEndDate(today);
    } else if (type === '7days') {
      const [y, m, day] = today.split('-').map(Number);
      const d = new Date(Date.UTC(y!, m! - 1, day!) - 7 * 86400000);
      setStartDate(getAlgiersYMD(d));
      setEndDate(today);
    } else if (type === 'month') {
      setStartDate(`${today.slice(0, 7)}-01`);
      setEndDate(today);
    } else {
      setStartDate('');
      setEndDate('');
    }
  };

  const handleReconcile = async () => {
    try {
      setIsReconciling(true);
      const res = await CustomersAPI.reconcile(customer.id);
      if (res.reconciled) {
        notify.success('تم تسوية الحساب (تطابق 100%)');
      } else {
        notify.error(`يوجد فارق! الفرق: ${res.discrepancyCents / 100} دج`);
      }
    } catch (e: unknown) {
      notify.error('فشل التسوية: ' + (e as Error).message);
    } finally {
      setIsReconciling(false);
    }
  };

  // Calculations for stats
  const { totalPurchases, totalPayments, totalReturns, chartData } = useMemo(() => {
    let purchases = 0;
    let payments = 0;
    let returns = 0;

    // Group by month for chart (mocking months based on entries or just last 6 records if not enough data)
    const groupedData: Record<string, { name: string; debt: number; pay: number }> = {};

    (ledgerEntries || []).forEach((e: LedgerEntry) => {
      if (e.type === 'credit_sale') {
        purchases += e.amount;
      } else if (e.type === 'return_credit') {
        returns += e.amount;
      } else if (e.type === 'payment') {
        payments += e.amount;
      }

      const dateStr = e.date.split(' ')[0] || '';
      const month = dateStr.substring(0, 7) || 'Unknown'; // YYYY-MM

      if (!groupedData[month]) {
        groupedData[month] = { name: month, debt: 0, pay: 0 };
      }
      if (e.type === 'credit_sale') {
        groupedData[month].debt += e.amount;
      } else if (e.type === 'payment') {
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

    return {
      totalPurchases: purchases,
      totalPayments: payments,
      totalReturns: returns,
      chartData: chartDataArray,
    };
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
      <div className="flex flex-col sm:flex-row sm:items-center justify-between bg-white/60 dark:bg-slate-900/60 backdrop-blur-2xl border border-white/80 dark:border-slate-800 rounded-3xl p-5 shadow-sm gap-4">
        <div className="flex items-center gap-4">
          <button
            onClick={onBack}
            className="p-3 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-2xl transition-all active:scale-95 cursor-pointer"
            title="رجوع للقائمة"
          >
            <ArrowRight size={22} />
          </button>

          <div>
            <div className="flex items-center gap-3">
              <h2 className="text-2xl sm:text-3xl font-black text-slate-800 dark:text-slate-100 tracking-tight">
                {customer.name}
              </h2>
              <span
                className={`px-3 py-1 rounded-xl text-xs font-black border ${
                  customer.category === 'VIP'
                    ? 'bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 border-purple-100 dark:border-purple-800/40'
                    : customer.category === 'تاجر جملة'
                      ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border-blue-100 dark:border-blue-800/40'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                }`}
              >
                {customer.category}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-3 sm:gap-4 mt-2 text-sm font-semibold text-slate-500 dark:text-slate-400">
              {customer.phone ? (
                <a
                  href={`tel:${customer.phone}`}
                  className="flex items-center gap-1.5 font-mono bg-slate-50 dark:bg-slate-800/60 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 text-slate-700 dark:text-slate-200 hover:text-indigo-600 dark:hover:text-indigo-400 px-2 py-1 rounded-lg border border-slate-100 dark:border-slate-700 transition-colors"
                  title="اتصال هاتفي بالزبون"
                >
                  <Phone size={14} /> {customer.phone}
                </a>
              ) : (
                <span className="flex items-center gap-1.5 font-mono bg-slate-50 dark:bg-slate-800/60 px-2 py-1 rounded-lg border border-slate-100 dark:border-slate-700 text-slate-400">
                  <Phone size={14} /> —
                </span>
              )}
              {customer.address && (
                <span className="flex items-center gap-1.5 bg-slate-50 dark:bg-slate-800/60 px-2 py-1 rounded-lg border border-slate-100 dark:border-slate-700 text-slate-600 dark:text-slate-300">
                  <MapPin size={14} /> {customer.address}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={() => exportCustomerStatementToCsv(customer, filteredLedgerEntries)}
            className="flex items-center justify-center gap-2 px-5 py-3.5 bg-white dark:bg-slate-800/80 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-2xl font-bold shadow-sm transition-all flex-1 sm:flex-none cursor-pointer"
            title="تصدير كشف حساب الزبون إلى Excel / CSV"
          >
            <FileSpreadsheet size={18} className="text-emerald-600 dark:text-emerald-400" /> تصدير
            كشف الحساب
          </button>
          <button
            onClick={() => onEdit(customer)}
            className="flex items-center justify-center gap-2 px-5 py-3.5 bg-white dark:bg-slate-800/80 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-2xl font-bold shadow-sm transition-all flex-1 sm:flex-none cursor-pointer"
          >
            <Edit2 size={18} /> تعديل البيانات
          </button>
          <button
            onClick={handleReconcile}
            disabled={isReconciling}
            className="flex items-center justify-center gap-2 px-5 py-3.5 bg-white dark:bg-slate-800/80 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-2xl font-bold shadow-sm transition-all flex-1 sm:flex-none disabled:opacity-50 cursor-pointer"
          >
            <Scale size={18} /> {isReconciling ? 'جاري التسوية...' : 'تسوية الرصيد'}
          </button>
          <button
            onClick={onCollectPayment}
            className="flex items-center justify-center gap-2 px-6 py-3.5 bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 text-white border border-emerald-400/50 rounded-2xl font-black shadow-lg shadow-emerald-500/20 transition-all active:scale-95 text-lg flex-1 sm:flex-none cursor-pointer"
          >
            <Wallet size={20} /> تسديد دفعة للزبون
          </button>
          {customer.phone && (
            <a
              href={generateDebtReminderLink(customer, settings?.storeName || 'SuperPOS')}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center gap-2 px-5 py-3.5 bg-[#25D366] hover:bg-[#128C7E] text-white rounded-2xl font-bold shadow-md shadow-emerald-500/10 transition-all active:scale-95 flex-1 sm:flex-none text-base cursor-pointer"
              title="مراسلة الزبون عبر WhatsApp"
            >
              <MessageCircle size={18} />{' '}
              {(customer.debt || 0) > 0 ? 'تذكير WhatsApp' : 'مراسلة WhatsApp'}
            </a>
          )}
        </div>
      </div>

      {/* ── لوحة المؤشرات المالية (Financial Dashboard) ── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* بطاقة الدين الحالي وسقف الائتمان المدمجة */}
        <div className="card-premium p-6 border bg-white/80 dark:bg-slate-900/80 backdrop-blur-sm border-slate-200 dark:border-slate-800 relative overflow-hidden flex flex-col justify-between col-span-1 lg:col-span-2">
          <div className="absolute -right-10 -top-10 w-40 h-40 bg-indigo-50 dark:bg-indigo-950/20 rounded-full blur-3xl opacity-50 pointer-events-none" />
          <div className="flex justify-between items-start mb-6 relative z-10">
            <div className="flex items-center gap-3">
              <div className="p-3 bg-indigo-50 dark:bg-indigo-950/40 rounded-2xl text-indigo-600 dark:text-indigo-400 shadow-inner">
                <Receipt size={24} />
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400 font-black text-xs uppercase tracking-wider block mb-1">
                  الوضع المالي الحالي
                </span>
                <div className="flex items-baseline gap-2">
                  <span className="text-4xl font-black font-mono text-indigo-600 dark:text-indigo-400 tracking-tight">
                    {formatDZD(customer.debt)}
                  </span>
                </div>
              </div>
            </div>
            <div className="text-left flex flex-col items-end">
              <span className="text-slate-400 dark:text-slate-500 font-bold text-xs uppercase mb-1">
                سقف الائتمان المسموح
              </span>
              <span className="text-xl font-bold font-mono text-slate-600 dark:text-slate-300">
                {customer.creditLimit === null ? 'غير محدود' : formatDZD(customer.creditLimit)}
              </span>
            </div>
          </div>

          <div className="relative z-10 mt-auto">
            <div className="flex justify-between items-end mb-2">
              <span className="text-xs font-bold text-slate-400 dark:text-slate-500">
                معدل استهلاك السقف
              </span>
              <span
                className={`text-sm font-black ${isOverLimit ? 'text-rose-500 dark:text-rose-400' : isNearLimit ? 'text-amber-500 dark:text-amber-400' : 'text-indigo-500 dark:text-indigo-400'}`}
              >
                {limitUsedPercentage.toFixed(1)}%
              </span>
            </div>
            <div className="w-full bg-slate-100 dark:bg-slate-800 rounded-full h-3 overflow-hidden">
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
                  <span className="flex items-center gap-1.5 text-rose-600 dark:text-rose-400 font-bold text-xs bg-rose-50 dark:bg-rose-950/40 border border-rose-100 dark:border-rose-900/50 w-fit px-3 py-1.5 rounded-lg">
                    <Ban size={14} /> هذا الحساب محظور حالياً!
                  </span>
                ) : isOverLimit ? (
                  <span className="flex items-center gap-1.5 text-rose-600 dark:text-rose-400 font-bold text-xs bg-rose-50 dark:bg-rose-950/40 border border-rose-100 dark:border-rose-900/50 px-3 py-1.5 rounded-lg">
                    <ShieldAlert size={14} /> تم تجاوز السقف! حظر البيع الآجل.
                  </span>
                ) : isNearLimit ? (
                  <span className="flex items-center gap-1.5 text-amber-600 dark:text-amber-400 font-bold text-xs bg-amber-50 dark:bg-amber-950/40 border border-amber-100 dark:border-amber-900/50 px-3 py-1.5 rounded-lg">
                    <ShieldAlert size={14} /> اقترب الزبون من الحد الأقصى للديون!
                  </span>
                ) : (
                  <span className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-bold text-xs bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-100 dark:border-emerald-900/50 px-3 py-1.5 rounded-lg">
                    <CheckCircle2 size={14} /> وضع الحساب سليم ومسموح بالبيع الآجل
                  </span>
                )}
              </div>
              {customer.debt > 0 && (
                <span className="text-xs font-bold text-indigo-400 dark:text-indigo-400 flex items-center gap-1">
                  <ArrowUpRight size={14} /> مطلوب الدفع
                </span>
              )}
            </div>
          </div>
        </div>

        {/* بطاقة ملخص المشتريات والتسديدات */}
        <div className="card-premium p-6 border bg-white/70 dark:bg-slate-900/70 border-slate-150 dark:border-slate-800 flex flex-col justify-between h-full">
          <div className="flex justify-between items-start mb-6">
            <span className="text-slate-500 dark:text-slate-400 font-black text-xs uppercase tracking-wider">
              الملخص التاريخي
            </span>
            <div className="p-2 bg-white dark:bg-slate-800 rounded-xl text-emerald-500 dark:text-emerald-400 shadow-inner">
              <TrendingUp size={20} />
            </div>
          </div>
          <div className="space-y-5 mt-auto">
            <div className="flex flex-col gap-1 p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-100 dark:border-slate-700/60">
              <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400 font-bold text-xs">
                <ShoppingCart size={14} className="text-rose-400" /> إجمالي مشتريات البيع الآجل
              </div>
              <span className="font-mono font-black text-slate-800 dark:text-slate-100 text-xl pl-6">
                {formatDZD(totalPurchases)}
              </span>
            </div>
            <div className="flex flex-col gap-1 p-3 bg-emerald-50/50 dark:bg-emerald-950/30 rounded-xl border border-emerald-100 dark:border-emerald-800/40">
              <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-bold text-xs">
                <ArrowDownRight size={14} className="text-emerald-500 dark:text-emerald-400" />{' '}
                إجمالي المدفوعات والتسديدات
              </div>
              <span className="font-mono font-black text-emerald-600 dark:text-emerald-400 text-xl pl-6">
                {formatDZD(totalPayments)}
              </span>
            </div>
            {totalReturns > 0 && (
              <div className="flex flex-col gap-1 p-3 bg-amber-50/50 dark:bg-amber-950/30 rounded-xl border border-amber-100 dark:border-amber-800/40">
                <div className="flex items-center gap-2 text-amber-700 dark:text-amber-300 font-bold text-xs">
                  <RotateCcw size={14} className="text-amber-500 dark:text-amber-400" /> إجمالي
                  المرتجعات الدائنة
                </div>
                <span className="font-mono font-black text-amber-600 dark:text-amber-400 text-xl pl-6">
                  {formatDZD(totalReturns)}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ── الرسم البياني (Mini Chart) ── */}
      <div className="bg-white/80 dark:bg-slate-900/80 backdrop-blur-sm border border-slate-200 dark:border-slate-800 rounded-3xl shadow-sm p-6 overflow-hidden">
        <div className="flex items-center justify-between mb-6">
          <h3 className="text-lg font-black text-slate-800 dark:text-slate-100 flex items-center gap-2">
            <Calendar className="text-indigo-500 dark:text-indigo-400" size={20} /> حركة الحساب
            (مشتريات مقابل تسديد)
          </h3>
          <div className="flex items-center gap-4 text-xs font-bold text-slate-600 dark:text-slate-400">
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
                tickFormatter={(val: number) => formatDZD(val)}
              />
              <RechartsTooltip
                contentStyle={{
                  borderRadius: '12px',
                  border: 'none',
                  boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)',
                  fontFamily: 'inherit',
                }}
                formatter={(value: unknown) => [formatDZD(Number(value) || 0), '']}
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
      <div className="bg-white/80 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 rounded-3xl shadow-sm flex flex-col overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/50 flex flex-col gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-lg font-black text-slate-800 dark:text-slate-100">
                التفاصيل الكاملة للعمليات (كشف الحساب)
              </h3>
              <p className="text-xs font-bold text-slate-400 mt-0.5">
                عرض {filteredLedgerEntries.length} من أصل {ledgerEntries.length} حركة مسجلة
              </p>
            </div>

            {/* فلتر نوع الحركة */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 hide-scrollbar bg-slate-100 dark:bg-slate-800/80 p-1.5 rounded-xl text-xs font-bold">
              {[
                { id: 'all', label: 'كافة العمليات' },
                { id: 'credit_sale', label: 'شراء آجل' },
                { id: 'payment', label: 'تسديد نقدي' },
                { id: 'return_credit', label: 'مرتجع بيع آجل' },
              ].map(t => (
                <button
                  key={t.id}
                  onClick={() => setLedgerTypeFilter(t.id as typeof ledgerTypeFilter)}
                  className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                    ledgerTypeFilter === t.id
                      ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-sm font-black'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/50 dark:hover:bg-slate-700/50'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {/* فلتر التاريخ وأزرار الاختصارات */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200/60 dark:border-slate-700/60 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-bold text-slate-500 dark:text-slate-400">الفترة:</span>
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  aria-label="من تاريخ"
                  value={startDate}
                  onChange={e => setStartDate(e.target.value)}
                  className="px-2.5 py-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 font-mono font-bold text-xs outline-none focus:border-indigo-400"
                />
                <span className="text-slate-400 font-bold">إلى</span>
                <input
                  type="date"
                  aria-label="إلى تاريخ"
                  value={endDate}
                  onChange={e => setEndDate(e.target.value)}
                  className="px-2.5 py-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 font-mono font-bold text-xs outline-none focus:border-indigo-400"
                />
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              {[
                { id: 'today', label: 'اليوم' },
                { id: '7days', label: 'آخر 7 أيام' },
                { id: 'month', label: 'هذا الشهر' },
                { id: 'all', label: 'الكل' },
              ].map(s => (
                <button
                  key={s.id}
                  onClick={() => setDateShortcut(s.id as 'today' | '7days' | 'month' | 'all')}
                  className="px-2.5 py-1 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-md font-bold text-[11px] transition-colors cursor-pointer"
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto custom-scrollbar pb-6">
          <table className="w-full text-right border-collapse min-w-[800px]">
            <thead>
              <tr className="bg-slate-50/80 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 text-sm select-none sticky top-0 backdrop-blur z-10">
                <th className="p-4 font-black w-48">التاريخ والوقت</th>
                <th className="p-4 font-black w-32 text-center">نوع العملية</th>
                <th className="p-4 font-black w-36 text-center">رقم الفاتورة</th>
                <th className="p-4 font-black">المشتريات والتفاصيل</th>
                <th className="p-4 font-black text-center w-40">المبلغ</th>
                <th className="p-4 font-black text-center w-40">الرصيد بعدها</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100/80 dark:divide-slate-800/80">
              <AnimatePresence>
                {filteredLedgerEntries.length === 0 ? (
                  <tr>
                    <td colSpan={6}>
                      <div className="flex flex-col items-center justify-center py-20 text-slate-400 gap-3">
                        <Receipt size={56} className="opacity-20" />
                        <p className="font-bold text-lg">
                          {(ledgerEntries || []).length === 0
                            ? 'لا توجد حركات مسجلة لهذا الزبون'
                            : 'لا توجد حركات مطابقة لشروط الفلترة المحددة'}
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  filteredLedgerEntries.map((entry: LedgerEntry, i: number) => {
                    const isSale = entry.type === 'credit_sale';
                    const isReturn = entry.type === 'return_credit';
                    return (
                      <motion.tr
                        key={entry.id}
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: i * 0.05 }}
                        className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="p-4">
                          <div className="font-mono font-bold text-slate-600 dark:text-slate-400 text-sm">
                            {entry.date}
                          </div>
                        </td>
                        <td className="p-4 text-center">
                          <span
                            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-black border ${
                              isSale
                                ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 border-rose-100 dark:border-rose-900/50'
                                : isReturn
                                  ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-900/50'
                                  : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 border-emerald-100 dark:border-emerald-900/50'
                            }`}
                          >
                            {isSale ? (
                              <ShoppingCart size={14} />
                            ) : isReturn ? (
                              <RotateCcw size={14} />
                            ) : (
                              <ArrowDownRight size={14} />
                            )}
                            {isSale ? 'شراء آجل' : isReturn ? 'مرتجع بيع آجل' : 'تسديد دفعة'}
                          </span>
                        </td>
                        <td className="p-4 text-center">
                          {entry.documentRef ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                onClick={() => {
                                  if (isSale || entry.type === 'return_credit') {
                                    if (onViewInvoice) onViewInvoice(entry.documentRef!);
                                  } else {
                                    setReceiptDoc({
                                      id: entry.documentRef!,
                                      date: entry.date,
                                      amount: entry.amount,
                                    });
                                  }
                                }}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-indigo-50 dark:bg-indigo-950/40 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-indigo-600 dark:text-indigo-400 border border-indigo-100 dark:border-indigo-800/50 rounded-xl font-mono font-black text-xs transition-all active:scale-95 cursor-pointer"
                                title={
                                  isSale || entry.type === 'return_credit'
                                    ? 'عرض الفاتورة'
                                    : 'عرض سند القبض'
                                }
                              >
                                <span>{entry.documentRef}</span>
                                {isSale || entry.type === 'return_credit' ? (
                                  <ExternalLink size={11} />
                                ) : (
                                  <Receipt size={11} />
                                )}
                              </button>
                              {!isSale && entry.type !== 'return_credit' && (
                                <button
                                  type="button"
                                  onClick={() => setAttachmentsEntityId(entry.documentRef!)}
                                  className="inline-flex items-center justify-center p-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-xl transition-all cursor-pointer"
                                  title="عرض المرفقات الرقمية"
                                  aria-label="عرض المرفقات الرقمية"
                                >
                                  <Paperclip size={12} />
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400">-</span>
                          )}
                        </td>
                        <td className="p-4 font-bold text-slate-700 dark:text-slate-300 text-sm group relative">
                          <div className="space-y-1.5">
                            <div className="flex items-center gap-2">
                              <p className="font-bold text-slate-800 dark:text-slate-200">
                                {entry.description}
                              </p>
                              {isSale && entry.details && entry.details.length > 0 && (
                                <span className="text-[10px] text-indigo-500 dark:text-indigo-400 bg-indigo-50/80 dark:bg-indigo-950/60 px-2 py-0.5 rounded-lg font-black select-none group-hover:opacity-0 transition-opacity duration-150 border border-indigo-100 dark:border-indigo-800/40">
                                  🛒 مرر الفأرة لعرض التفاصيل
                                </span>
                              )}
                            </div>

                            {/* سلة المشتريات التفصيلية للفاتورة */}
                            {isSale && entry.details && entry.details.length > 0 && (
                              <div className="absolute top-full right-4 z-50 w-80 invisible opacity-0 scale-95 group-hover:visible group-hover:opacity-100 group-hover:scale-100 mt-2 bg-white/95 dark:bg-slate-800/95 backdrop-blur-xl shadow-2xl border border-slate-200/60 dark:border-slate-700 rounded-2xl p-4 space-y-1.5 transition-all duration-300 origin-top-right">
                                <div className="text-[10px] font-black text-slate-400 border-b border-slate-200/50 dark:border-slate-700/60 pb-2 flex justify-between mb-2">
                                  <span>تفاصيل المشتريات للفاتورة:</span>
                                  <span className="bg-slate-100 dark:bg-slate-700 px-2 py-0.5 rounded text-slate-500 dark:text-slate-300">
                                    {entry.details.length} أصناف
                                  </span>
                                </div>
                                <div className="divide-y divide-slate-100/60 dark:divide-slate-700/60 space-y-1 max-h-48 overflow-y-auto custom-scrollbar pr-1">
                                  {entry.details.map(
                                    (
                                      item: NonNullable<LedgerEntry['details']>[number],
                                      idx: number
                                    ) => (
                                      <div
                                        key={idx}
                                        className="flex justify-between py-2 text-xs font-semibold text-slate-650 dark:text-slate-300"
                                      >
                                        <span className="flex items-center gap-2">
                                          <span className="w-1.5 h-1.5 rounded-full bg-rose-400 shrink-0" />
                                          <span className="truncate max-w-[150px]">
                                            {item.name || 'منتج غير معروف'}
                                          </span>
                                          <span className="text-[10px] text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-700 px-1.5 py-0.5 rounded-md font-bold">
                                            × {item.qty}
                                          </span>
                                        </span>
                                        <span className="font-mono font-black text-slate-800 dark:text-slate-100 shrink-0">
                                          {formatDZD(lineTotal(item.price, item.qty))}
                                        </span>
                                      </div>
                                    )
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        </td>
                        <td
                          className={`p-4 text-center font-mono font-black text-base ${
                            isSale
                              ? 'text-rose-600 dark:text-rose-400'
                              : isReturn
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {`${isSale ? '+' : '-'}${formatDZD(entry.amount)}`}
                        </td>
                        <td className="p-4 text-center font-mono font-black text-indigo-700 dark:text-indigo-300 bg-indigo-50/20 dark:bg-indigo-950/20">
                          {formatDZD(entry.balanceAfter)}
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

      <ReceiptVoucherModal
        isOpen={!!receiptDoc}
        onClose={() => setReceiptDoc(null)}
        document={receiptDoc}
        customerName={customer.name}
      />

      <EntityAttachmentsModal
        isOpen={Boolean(attachmentsEntityId)}
        onClose={() => setAttachmentsEntityId(null)}
        entityType="customer_payment"
        entityId={attachmentsEntityId}
        title={`مرفقات سند القبض #${attachmentsEntityId || ''}`}
      />
    </motion.div>
  );
};
