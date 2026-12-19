import React, { useState, useMemo } from 'react';
import { notify } from '../../../../shared/notify';
import { useStore } from '../../../../store/useStore';
import { generateDebtReminderLink } from '../../../../utils/whatsapp';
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
  Eye,
  ArrowUpDown,
  Filter,
} from 'lucide-react';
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
  defaultItemsPerPage?: number;
}

const CATEGORIES = ['الكل', 'عادي', 'زبون حي', 'VIP', 'تاجر جملة'];

export type FilterStatus = 'all' | 'has_debt' | 'over_limit' | 'has_credit' | 'blacklisted';
export type SortOption = 'debt_desc' | 'debt_asc' | 'name_asc' | 'recent';

const STATUS_FILTERS: { id: FilterStatus; label: string }[] = [
  { id: 'all', label: 'كافة الحالات' },
  { id: 'has_debt', label: 'عليهم ديون' },
  { id: 'over_limit', label: 'تجاوزوا السقف' },
  { id: 'has_credit', label: 'أصحاب تسبيق' },
  { id: 'blacklisted', label: 'القائمة السوداء' },
];

export const CustomersList = ({
  customers,
  onSelectCustomer,
  onEditCustomer,
  onToggleBlacklist,
  onDeleteCustomer,
  onViewDetails,
  onPayment,
  defaultItemsPerPage = 50,
}: CustomersListProps) => {
  const [search, setSearch] = useState('');
  const [filterCategory, setFilterCategory] = useState('الكل');
  const [filterStatus, setFilterStatus] = useState<FilterStatus>('all');
  const [sortBy, setSortBy] = useState<SortOption>('debt_desc');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState<number>(defaultItemsPerPage);
  const [prevFilters, setPrevFilters] = useState({ search, filterCategory, filterStatus, sortBy });

  if (
    prevFilters.search !== search ||
    prevFilters.filterCategory !== filterCategory ||
    prevFilters.filterStatus !== filterStatus ||
    prevFilters.sortBy !== sortBy
  ) {
    setPrevFilters({ search, filterCategory, filterStatus, sortBy });
    setCurrentPage(1);
  }

  const statusCounts = useMemo(() => {
    let hasDebt = 0;
    let overLimit = 0;
    let hasCredit = 0;
    let blacklisted = 0;

    customers.forEach(c => {
      const debt = c.debt ?? c.balance ?? 0;
      const limit = c.creditLimit ?? 0;
      const credit = c.creditBalance ?? 0;
      if (debt > 0) hasDebt++;
      if (limit > 0 && debt >= limit) overLimit++;
      if (credit > 0) hasCredit++;
      if (c.blacklist) blacklisted++;
    });

    return { hasDebt, overLimit, hasCredit, blacklisted };
  }, [customers]);

  const filteredCustomers = useMemo(() => {
    const list = customers.filter((c: Customer) => {
      const q = search.trim().toLowerCase();
      const matchesSearch =
        !q ||
        c.name.toLowerCase().includes(q) ||
        (c.phone || '').includes(q) ||
        (c.address || '').toLowerCase().includes(q);

      const matchesCategory = filterCategory === 'الكل' || c.category === filterCategory;

      const debt = c.debt ?? c.balance ?? 0;
      const limit = c.creditLimit ?? 0;
      const credit = c.creditBalance ?? 0;

      let matchesStatus = true;
      if (filterStatus === 'has_debt') {
        matchesStatus = debt > 0;
      } else if (filterStatus === 'over_limit') {
        matchesStatus = limit > 0 && debt >= limit;
      } else if (filterStatus === 'has_credit') {
        matchesStatus = credit > 0;
      } else if (filterStatus === 'blacklisted') {
        matchesStatus = !!c.blacklist;
      }

      return matchesSearch && matchesCategory && matchesStatus;
    });

    return list.sort((a, b) => {
      const debtA = a.debt ?? a.balance ?? 0;
      const debtB = b.debt ?? b.balance ?? 0;

      if (sortBy === 'debt_desc') {
        return debtB - debtA;
      }
      if (sortBy === 'debt_asc') {
        return debtA - debtB;
      }
      if (sortBy === 'name_asc') {
        return a.name.localeCompare(b.name, 'ar');
      }
      // 'recent'
      return String(b.id).localeCompare(String(a.id));
    });
  }, [customers, search, filterCategory, filterStatus, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filteredCustomers.length / itemsPerPage));
  const paginatedCustomers = useMemo(() => {
    if (itemsPerPage >= 100000) return filteredCustomers;
    const start = (currentPage - 1) * itemsPerPage;
    return filteredCustomers.slice(start, start + itemsPerPage);
  }, [filteredCustomers, currentPage, itemsPerPage]);

  const settings = useStore(state => state.settings);
  const storeName = settings?.storeName?.trim() || 'SuperPOS';

  const sendWhatsAppReminder = (e: React.MouseEvent, cust: Customer) => {
    e.stopPropagation();
    if (!cust.phone) {
      notify.warning('لا يوجد رقم هاتف مسجل لهذا الزبون');
      return;
    }

    const whatsappUrl = generateDebtReminderLink(cust, storeName);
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
      className="flex flex-col h-full bg-slate-50/50 dark:bg-slate-900/50 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm"
      dir="rtl"
    >
      {/* Header and Toolbar */}
      <div className="p-4 sm:p-5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-col xl:flex-row xl:items-center justify-between gap-4 z-10 relative">
        <div className="relative w-full xl:w-96">
          <Search className="w-5 h-5 absolute top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500 right-4" />
          <input
            type="text"
            placeholder="ابحث باسم الزبون أو رقم الهاتف..."
            value={search}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearch(e.target.value)}
            className="w-full py-3 pr-12 pl-4 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-xl focus:outline-none focus:ring-4 focus:ring-indigo-100 dark:focus:ring-indigo-900/40 focus:border-indigo-400 transition-all font-semibold text-sm shadow-sm"
          />
        </div>

        <div className="flex items-center justify-between xl:justify-end gap-3 overflow-hidden">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 hide-scrollbar bg-slate-100 dark:bg-slate-800 p-1.5 rounded-xl flex-1">
            {CATEGORIES.map(cat => (
              <button
                key={cat}
                onClick={() => setFilterCategory(cat)}
                className={`px-4 py-2 rounded-lg text-xs font-black whitespace-nowrap transition-all cursor-pointer ${
                  filterCategory === cat
                    ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/50 dark:hover:bg-slate-700/50'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-1.5 rounded-xl shrink-0">
            <button
              aria-label="عرض شبكي"
              onClick={() => setViewMode('grid')}
              className={`p-2 rounded-lg transition-colors cursor-pointer ${viewMode === 'grid' ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-sm' : 'text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400'}`}
            >
              <LayoutGrid className="w-5 h-5" />
            </button>
            <button
              aria-label="عرض قائمة"
              onClick={() => setViewMode('list')}
              className={`p-2 rounded-lg transition-colors cursor-pointer ${viewMode === 'list' ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-sm' : 'text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400'}`}
            >
              <LayoutList className="w-5 h-5" />
            </button>
          </div>
        </div>
      </div>

      {/* Status Filters and Sorting Toolbar */}
      <div className="px-4 py-2.5 sm:px-5 bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 hide-scrollbar">
          <span className="flex items-center gap-1 font-bold text-slate-500 dark:text-slate-400 me-1">
            <Filter size={13} /> الحالة:
          </span>
          {STATUS_FILTERS.map(st => {
            const count =
              st.id === 'has_debt'
                ? statusCounts.hasDebt
                : st.id === 'over_limit'
                  ? statusCounts.overLimit
                  : st.id === 'has_credit'
                    ? statusCounts.hasCredit
                    : st.id === 'blacklisted'
                      ? statusCounts.blacklisted
                      : null;
            return (
              <button
                key={st.id}
                onClick={() => setFilterStatus(st.id)}
                className={`px-3 py-1.5 rounded-lg font-bold transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                  filterStatus === st.id
                    ? 'bg-slate-800 dark:bg-slate-100 text-white dark:text-slate-900 shadow-sm'
                    : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700 border border-slate-200/80 dark:border-slate-700'
                }`}
              >
                <span>{st.label}</span>
                {count !== null && count > 0 && (
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono font-black ${
                      filterStatus === st.id
                        ? 'bg-slate-700 dark:bg-slate-200 text-white dark:text-slate-900'
                        : st.id === 'has_debt'
                          ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                          : st.id === 'over_limit'
                            ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                            : st.id === 'has_credit'
                              ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                              : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Sorting Dropdown */}
        <div className="flex items-center gap-2 mr-auto sm:mr-0">
          <ArrowUpDown size={14} className="text-slate-400 dark:text-slate-500" />
          <select
            aria-label="ترتيب حسب"
            value={sortBy}
            onChange={e => setSortBy(e.target.value as SortOption)}
            className="bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold text-xs py-1.5 px-3 rounded-lg border border-slate-200 dark:border-slate-700 shadow-sm cursor-pointer outline-none focus:border-indigo-400"
          >
            <option value="debt_desc">الترتيب: الأكثر ديناً (تنازلي)</option>
            <option value="debt_asc">الترتيب: الأقل ديناً (تصاعدي)</option>
            <option value="name_asc">الترتيب: أبجدياً (أ - ي)</option>
            <option value="recent">الترتيب: الأحدث</option>
          </select>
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
                {paginatedCustomers.map((cust: Customer) => {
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
                      className={`relative bg-white dark:bg-slate-800/90 rounded-2xl border p-5 shadow-sm hover:shadow-md transition-all cursor-pointer group flex flex-col ${
                        cust.blacklist
                          ? 'border-rose-200 dark:border-rose-800/40 bg-rose-50/30 dark:bg-rose-950/20'
                          : 'border-slate-200 dark:border-slate-700/80 hover:border-indigo-300 dark:hover:border-indigo-500'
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
                            <h4 className="font-black text-slate-800 dark:text-slate-100 text-base leading-tight">
                              {cust.name}
                            </h4>
                            <span
                              className={`inline-block mt-1 px-2 py-0.5 rounded-md text-[10px] font-black ${
                                cust.category === 'VIP'
                                  ? 'bg-purple-100 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300'
                                  : cust.category === 'تاجر جملة'
                                    ? 'bg-blue-100 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                                    : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              {cust.category}
                            </span>
                          </div>
                        </div>

                        {/* Quick Action Hover Menu */}
                        <div className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity flex flex-col gap-1 absolute top-3 left-3 bg-white/95 dark:bg-slate-800/95 backdrop-blur-sm p-1 rounded-xl shadow-sm border border-slate-100 dark:border-slate-700 z-10">
                          <button
                            type="button"
                            onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                              e.stopPropagation();
                              onViewDetails(cust.id);
                            }}
                            className="p-2 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 rounded-lg text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400"
                            title="عرض التفاصيل"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                              e.stopPropagation();
                              onPayment(cust.id);
                            }}
                            className="p-2 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 rounded-lg text-slate-500 dark:text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400"
                            title="تسديد دفعة"
                          >
                            <Wallet className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                              e.stopPropagation();
                              onEditCustomer(cust);
                            }}
                            className="p-2 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400"
                            title="تعديل"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          <button
                            onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                              e.stopPropagation();
                              onToggleBlacklist(cust);
                            }}
                            className={`p-2 rounded-lg ${cust.blacklist ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400' : 'hover:bg-rose-50 dark:hover:bg-rose-950/40 text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400'}`}
                            title="حظر/فك حظر"
                          >
                            <Ban className="w-4 h-4" />
                          </button>
                          <button
                            onClick={(e: React.MouseEvent<HTMLButtonElement>) =>
                              sendWhatsAppReminder(e, cust)
                            }
                            className="p-2 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 rounded-lg text-slate-500 dark:text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400"
                            title="تذكير عبر واتساب"
                          >
                            <MessageCircle className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                              e.stopPropagation();
                              onDeleteCustomer(cust.id);
                            }}
                            className="p-2 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400"
                            title="حذف"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {/* Phone Info */}
                      {cust.phone ? (
                        <a
                          href={`tel:${cust.phone}`}
                          onClick={(e: React.MouseEvent) => e.stopPropagation()}
                          className="flex items-center gap-2 text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 text-xs font-semibold mb-5 bg-slate-50 dark:bg-slate-700/50 border border-slate-100 dark:border-slate-600/60 p-2.5 rounded-xl w-fit transition-colors"
                          title="اتصال هاتفي بالزبون"
                        >
                          <Phone className="w-3.5 h-3.5" />
                          <span dir="ltr">{cust.phone}</span>
                        </a>
                      ) : (
                        <div className="flex items-center gap-2 text-slate-400 dark:text-slate-500 text-xs font-semibold mb-5 bg-slate-50 dark:bg-slate-700/50 border border-slate-100 dark:border-slate-600/60 p-2.5 rounded-xl w-fit">
                          <Phone className="w-3.5 h-3.5" />
                          <span dir="ltr">—</span>
                        </div>
                      )}

                      {/* Debt Section */}
                      <div className="mt-auto">
                        <div className="flex items-end justify-between mb-2.5">
                          <div className="flex flex-col">
                            <span className="text-[10px] font-bold text-slate-400 dark:text-slate-400 uppercase tracking-wider mb-0.5">
                              الدين الحالي
                            </span>
                            <span
                              className={`font-black text-xl font-mono ${cust.debt > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}
                            >
                              {formatDZD(cust.debt)}
                            </span>
                          </div>
                          <div className="flex flex-col text-left">
                            <span className="text-[10px] font-bold text-slate-400 dark:text-slate-400 uppercase tracking-wider mb-0.5">
                              سقف الائتمان
                            </span>
                            <span className="font-bold text-sm font-mono text-slate-600 dark:text-slate-300">
                              {cust.creditLimit === null
                                ? 'غير محدود'
                                : formatDZD(cust.creditLimit)}
                            </span>
                          </div>
                        </div>

                        {/* Progress Bar */}
                        <div className="h-2.5 w-full bg-slate-100 dark:bg-slate-700 rounded-full overflow-hidden relative">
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
                            <span className="inline-flex items-center gap-1.5 text-[10px] font-black text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-100 dark:border-rose-900/50 px-2.5 py-1 rounded-lg">
                              <Ban className="w-3 h-3" /> محظور
                            </span>
                          ) : isNearLimit ? (
                            <span className="inline-flex items-center gap-1.5 text-[10px] font-black text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 border border-amber-100 dark:border-amber-900/50 px-2.5 py-1 rounded-lg">
                              <ShieldAlert className="w-3 h-3" /> اقترب من الحد
                            </span>
                          ) : cust.debt > 0 ? (
                            <span className="inline-flex items-center gap-1.5 text-[10px] font-black text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-100 dark:border-indigo-900/50 px-2.5 py-1 rounded-lg">
                              <Wallet className="w-3 h-3" /> مدين
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-[10px] font-black text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-100 dark:border-emerald-900/50 px-2.5 py-1 rounded-lg">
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
                className="bg-white dark:bg-slate-800/90 rounded-2xl border border-slate-200 dark:border-slate-700 overflow-hidden shadow-sm"
              >
                <div className="overflow-x-auto">
                  <table className="w-full text-right border-collapse min-w-[800px]">
                    <thead>
                      <tr className="bg-slate-50/80 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 text-xs select-none">
                        <th className="p-4 font-black">الزبون</th>
                        <th className="p-4 font-black">التصنيف</th>
                        <th className="p-4 font-black">الدين الحالي</th>
                        <th className="p-4 font-black w-48">مؤشر الدين</th>
                        <th className="p-4 font-black text-center">إجراءات</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60 text-sm font-semibold">
                      {paginatedCustomers.map((cust: Customer) => {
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
                            className="hover:bg-slate-50 dark:hover:bg-slate-700/40 transition-colors cursor-pointer group"
                          >
                            <td className="p-4">
                              <div className="flex items-center gap-3">
                                <div
                                  className={`w-10 h-10 rounded-full flex items-center justify-center text-white text-sm font-black shadow-sm ${getAvatarColor(cust.name)}`}
                                >
                                  {cust.name.charAt(0)}
                                </div>
                                <div>
                                  <h4 className="font-black text-slate-800 dark:text-slate-100">
                                    {cust.name}
                                  </h4>
                                  {cust.phone ? (
                                    <a
                                      href={`tel:${cust.phone}`}
                                      onClick={(e: React.MouseEvent) => e.stopPropagation()}
                                      className="text-xs text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 font-mono mt-0.5 flex items-center gap-1 transition-colors"
                                      dir="ltr"
                                      title="اتصال هاتفي"
                                    >
                                      <Phone className="w-3 h-3" /> {cust.phone}
                                    </a>
                                  ) : (
                                    <p
                                      className="text-xs text-slate-400 dark:text-slate-500 font-mono mt-0.5 flex items-center gap-1"
                                      dir="ltr"
                                    >
                                      <Phone className="w-3 h-3" /> —
                                    </p>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="p-4">
                              <span
                                className={`inline-block px-2.5 py-1 rounded-lg text-xs font-black ${
                                  cust.category === 'VIP'
                                    ? 'bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 border border-purple-100 dark:border-purple-800/40'
                                    : cust.category === 'تاجر جملة'
                                      ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border border-blue-100 dark:border-blue-800/40'
                                      : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                {cust.category}
                              </span>
                            </td>
                            <td className="p-4 font-mono font-black text-rose-600 dark:text-rose-400 text-base">
                              {formatDZD(cust.debt)}
                            </td>
                            <td className="p-4 pr-0">
                              <div className="flex flex-col gap-1.5">
                                <div className="flex items-center justify-between text-[10px] font-bold text-slate-400 dark:text-slate-400 px-1">
                                  <span>{Math.round(percentDebt)}%</span>
                                  <span>
                                    سقف:{' '}
                                    {cust.creditLimit === null
                                      ? 'غير محدود'
                                      : formatDZD(cust.creditLimit)}
                                  </span>
                                </div>
                                <div className="h-1.5 bg-slate-100 dark:bg-slate-700 rounded-full overflow-hidden w-full">
                                  <div
                                    className={`h-full rounded-full ${percentDebt >= 85 ? 'bg-rose-500' : 'bg-indigo-500'}`}
                                    style={{ width: `${Math.min(percentDebt, 100)}%` }}
                                  />
                                </div>
                              </div>
                            </td>
                            <td className="p-4 text-center">
                              <div className="flex items-center justify-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                                <button
                                  type="button"
                                  onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                                    e.stopPropagation();
                                    onViewDetails(cust.id);
                                  }}
                                  className="p-2 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 rounded-xl text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400"
                                  title="عرض التفاصيل"
                                >
                                  <Eye className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                                    e.stopPropagation();
                                    onPayment(cust.id);
                                  }}
                                  className="p-2 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 rounded-xl text-slate-500 dark:text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400"
                                  title="تسديد دفعة"
                                >
                                  <Wallet className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                                    e.stopPropagation();
                                    onEditCustomer(cust);
                                  }}
                                  className="p-2 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-xl text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400"
                                  title="تعديل"
                                >
                                  <Edit2 className="w-4 h-4" />
                                </button>
                                <button
                                  onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                                    e.stopPropagation();
                                    onToggleBlacklist(cust);
                                  }}
                                  className={`p-2 rounded-xl transition-colors ${cust.blacklist ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400' : 'text-slate-400 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'}`}
                                >
                                  <Ban className="w-4 h-4" />
                                </button>
                                <button
                                  onClick={(e: React.MouseEvent<HTMLButtonElement>) =>
                                    sendWhatsAppReminder(e, cust)
                                  }
                                  className="p-2 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 rounded-xl text-slate-400 dark:text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400"
                                  title="واتساب"
                                >
                                  <MessageCircle className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                                    e.stopPropagation();
                                    onDeleteCustomer(cust.id);
                                  }}
                                  className="p-2 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl text-slate-400 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400"
                                  title="حذف"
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

      {/* Pagination Bar */}
      <div className="p-4 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-4 bg-white dark:bg-slate-900 shrink-0">
        <div className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
          <span>عرض:</span>
          <select
            value={itemsPerPage}
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) => {
              setItemsPerPage(Number(e.target.value));
              setCurrentPage(1);
            }}
            className="px-2 py-1 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-sm text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            aria-label="عدد الزبائن في الصفحة"
          >
            {defaultItemsPerPage && ![25, 50, 100, 100000].includes(defaultItemsPerPage) && (
              <option value={defaultItemsPerPage}>{defaultItemsPerPage}</option>
            )}
            <option value={25}>25</option>
            <option value={50}>50</option>
            <option value={100}>100</option>
            <option value={100000}>الكل</option>
          </select>
          <span className="text-xs text-slate-400">
            (إجمالي الزبائن: {filteredCustomers.length})
          </span>
        </div>

        {totalPages > 1 && (
          <div className="flex items-center justify-center gap-2">
            <button
              disabled={currentPage === 1}
              onClick={() => setCurrentPage((prev: number) => prev - 1)}
              className="px-3 py-1.5 text-sm font-medium text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
            >
              السابق
            </button>
            <span className="text-sm text-slate-600 dark:text-slate-400 font-medium">
              صفحة {currentPage} من {totalPages}
            </span>
            <button
              disabled={currentPage === totalPages}
              onClick={() => setCurrentPage((prev: number) => prev + 1)}
              className="px-3 py-1.5 text-sm font-medium text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
            >
              التالي
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
