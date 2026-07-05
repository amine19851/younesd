

===== FILE: src/modules/Purchases/Suppliers/SupplierKPIs.tsx (151 lines) =====
```typescript
import React, { useMemo } from 'react';
import { motion } from 'framer-motion';
import { DollarSign, AlertCircle, Users, TrendingUp } from 'lucide-react';
import type { Supplier } from '../../../data/procurementTypes';
import { formatDZD } from '../../../shared/utils/format';

interface SupplierKPIsProps {
  suppliers: Supplier[];
}

const SupplierKPIs = React.memo(function SupplierKPIs({ suppliers }: SupplierKPIsProps) {
  const metrics = useMemo(() => {
    let totalDebt = 0;
    let overdue = 0;
    let active = 0;
    const monthlySpend = 154000;
    suppliers.forEach(sup => {
      totalDebt += sup.outstandingBalance;
      if (sup.status === 'Active') active += 1;
      if (sup.recentInvoices) {
        sup.recentInvoices.forEach((inv: { status: string; amount: number }) => {
          if (inv.status === 'Overdue') overdue += inv.amount;
        });
      }
    });
    return { totalDebt, overdue, active, monthlySpend };
  }, [suppliers]);

  const cards = [
    {
      title: 'إجمالي الديون المستحقة',
      value: `${formatDZD(metrics.totalDebt)}`,
      icon: DollarSign,
      containerClass:
        'bg-gradient-to-br from-primary to-emerald-600 backdrop-blur-2xl text-white shadow-2xl shadow-primary/20 border border-white/10 relative overflow-hidden group',
      iconClass: 'bg-white/10 text-white backdrop-blur-md shadow-inner',
      textClass: 'text-teal-50 font-medium',
      valueClass: 'text-white text-3xl tracking-tight',
      chart: (
        <div className="mt-4">
          <div className="flex justify-between text-xs text-teal-150 mb-1">
            <span>الحد الائتماني المسموح</span>
            <span>75% مستخدم</span>
          </div>
          <div className="h-1.5 w-full bg-teal-900/50 rounded-full overflow-hidden">
            <div className="h-full bg-white rounded-full" style={{ width: '75%' }}></div>
          </div>
        </div>
      ),
    },
    {
      title: 'المدفوعات المتأخرة',
      value: `${formatDZD(metrics.overdue)}`,
      icon: AlertCircle,
      containerClass:
        'bg-white/40 dark:bg-slate-900/40 backdrop-blur-2xl border border-white/60 dark:border-slate-700/50 shadow-xl shadow-slate-200/20 dark:shadow-none group relative overflow-hidden',
      iconClass: 'bg-gradient-to-br from-red-400 to-red-600 text-white shadow-md shadow-red-500/20',
      textClass: 'text-slate-500 dark:text-slate-400 font-medium',
      valueClass: 'text-slate-900 dark:text-white text-3xl tracking-tight',
      chart: (
        <div className="mt-4 flex items-center gap-2">
          <span className="flex h-2 w-2 rounded-full bg-red-500 animate-pulse"></span>
          <span className="text-xs font-bold text-red-500">يتطلب سداد فوري</span>
        </div>
      ),
    },
    {
      title: 'الموردين النشطين',
      value: metrics.active.toString(),
      icon: Users,
      containerClass:
        'bg-white/40 dark:bg-slate-900/40 backdrop-blur-2xl border border-white/60 dark:border-slate-700/50 shadow-xl shadow-slate-200/20 dark:shadow-none group relative overflow-hidden',
      iconClass:
        'bg-gradient-to-br from-emerald-400 to-emerald-600 text-white shadow-md shadow-emerald-500/20',
      textClass: 'text-slate-500 dark:text-slate-400 font-medium',
      valueClass: 'text-slate-900 dark:text-white text-3xl tracking-tight',
      chart: (
        <div className="mt-4 flex gap-1 h-4 items-end">
          {[40, 70, 45, 90, 65, 85, 100].map((h, i) => (
            <div
              key={i}
              className="flex-1 bg-emerald-100 dark:bg-emerald-900/50 rounded-t-sm"
              style={{ height: `${h}%` }}
            >
              {i === 6 && <div className="w-full h-full bg-emerald-500 rounded-t-sm"></div>}
            </div>
          ))}
        </div>
      ),
    },
    {
      title: 'الإنفاق الشهري',
      value: `${formatDZD(metrics.monthlySpend)}`,
      icon: TrendingUp,
      containerClass:
        'bg-white/40 dark:bg-slate-900/40 backdrop-blur-2xl border border-white/60 dark:border-slate-700/50 shadow-xl shadow-slate-200/20 dark:shadow-none group relative overflow-hidden',
      iconClass: 'bg-gradient-to-br from-accent to-amber-600 text-white shadow-md shadow-accent/20',
      textClass: 'text-slate-500 dark:text-slate-400 font-medium',
      valueClass: 'text-slate-900 dark:text-white text-3xl tracking-tight',
      chart: (
        <div className="mt-4 flex gap-1 h-4 items-end">
          {[30, 50, 40, 60, 80, 50, 90].map((h, i) => (
            <div
              key={i}
              className="flex-1 bg-amber-100 dark:bg-amber-900/50 rounded-t-sm"
              style={{ height: `${h}%` }}
            >
              {i === 6 && <div className="w-full h-full bg-accent rounded-t-sm"></div>}
            </div>
          ))}
        </div>
      ),
    },
  ];

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 relative z-10">
      {cards.map((card, idx) => {
        const Icon = card.icon;
        return (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: idx * 0.1, ease: 'easeOut' }}
            key={idx}
            className={`flex flex-col p-6 rounded-3xl transition-all duration-500 hover:-translate-y-2 hover:shadow-2xl ${card.containerClass}`}
          >
            {/* Animated Glow on Hover */}
            <div className="absolute inset-0 bg-white/40 opacity-0 group-hover:opacity-20 transition-opacity duration-500 mix-blend-overlay"></div>

            <div className="flex items-center gap-4 relative z-10">
              <div
                className={`p-4 rounded-2xl flex items-center justify-center transition-transform duration-500 group-hover:scale-110 group-hover:rotate-3 ${card.iconClass}`}
              >
                <Icon className="w-6 h-6" strokeWidth={2.5} />
              </div>
              <div className="flex-1">
                <p className={`text-sm ${card.textClass}`}>{card.title}</p>
                <h3 className={`font-black mt-1 ${card.valueClass}`}>{card.value}</h3>
              </div>
            </div>
            <div className="mt-2 relative z-10">{card.chart}</div>
          </motion.div>
        );
      })}
    </div>
  );
});

export default SupplierKPIs;

```


===== FILE: src/modules/Purchases/Suppliers/SupplierSmartTable.tsx (559 lines) =====
```typescript
import React, { useState, useMemo, useCallback } from 'react';
import {
  Search,
  Plus,
  SlidersHorizontal,
  Download,
  Archive,
  ChevronUp,
  ChevronDown,
  MoreVertical,
  Pencil,
  ArchiveX,
  Phone,
  Mail,
  Star,
  Package,
  RotateCcw,
  X,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import type { Supplier } from '../../../data/procurementTypes';
import { getSupplierStatusLabel } from '../../../utils/supplierUtils';
import { formatDZD } from '../../../shared/utils/format';

const CATEGORIES = [
  'الكل',
  'مواد غذائية عامة',
  'ألبان وأجبان',
  'لحوم ودواجن',
  'مشروبات وعصائر',
  'منظفات وعناية شخصية',
  'منتجات تجميد',
  'حبوب وبقوليات',
];
const PAGE_SIZE = 20;

type SortField = 'name' | 'outstandingBalance' | 'category' | 'status';
type SortDir = 'asc' | 'desc';

interface Props {
  suppliers: Supplier[];
  allSuppliers: Supplier[]; // includes archived
  searchQuery: string;
  onSearchChange: (q: string) => void;
  selectedRows: Set<string>;
  onRowSelect: (id: string) => void;
  onSelectAll: (isAll: boolean) => void;
  onRowClick: (id: string) => void;
  onAddClick: () => void;
  onEditClick: (s: Supplier) => void;
  onDeleteClick: (id: string) => void;
  onRestoreClick: (id: string) => void;
}

const SupplierSmartTable = React.memo(function SupplierSmartTable({
  suppliers,
  allSuppliers,
  searchQuery,
  onSearchChange,
  selectedRows,
  onRowSelect,
  onSelectAll,
  onRowClick,
  onAddClick,
  onEditClick,
  onDeleteClick,
  onRestoreClick,
}: Props) {
  const [showFilters, setShowFilters] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState('الكل');
  const [statusFilter, setStatusFilter] = useState('الكل');
  const [showArchived, setShowArchived] = useState(false);
  const [sortField, setSortField] = useState<SortField>('name');
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  const [page, setPage] = useState(1);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

  const handleSort = useCallback(
    (field: SortField) => {
      if (field === sortField) setSortDir(d => (d === 'asc' ? 'desc' : 'asc'));
      else {
        setSortField(field);
        setSortDir('asc');
      }
      setPage(1);
    },
    [sortField]
  );

  const displayList = useMemo(() => {
    let list = showArchived
      ? allSuppliers.filter(s => s.isArchived)
      : suppliers.filter(s => !s.isArchived);

    if (categoryFilter !== 'الكل') list = list.filter(s => s.category === categoryFilter);
    if (statusFilter !== 'الكل') list = list.filter(s => s.status === statusFilter);

    list = [...list].sort((a, b) => {
      let va: unknown = a[sortField as keyof Supplier] ?? '';
      let vb: unknown = b[sortField as keyof Supplier] ?? '';
      if (sortField === 'outstandingBalance') {
        va = Number(va);
        vb = Number(vb);
      }
      if (va < vb) return sortDir === 'asc' ? -1 : 1;
      if (va > vb) return sortDir === 'asc' ? 1 : -1;
      return 0;
    });

    return list;
  }, [suppliers, allSuppliers, showArchived, categoryFilter, statusFilter, sortField, sortDir]);

  const totalPages = Math.max(1, Math.ceil(displayList.length / PAGE_SIZE));
  const paginated = displayList.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const allSelected = paginated.length > 0 && paginated.every(s => selectedRows.has(String(s.id)));

  const handleExportCSV = useCallback(() => {
    const selected = displayList.filter(s => selectedRows.has(String(s.id)));
    const rows = [
      ['المعرف', 'الاسم', 'الهاتف', 'الفئة', 'الرصيد', 'الحالة'],
      ...selected.map(s => [s.id, s.name, s.phone, s.category, s.outstandingBalance, s.status]),
    ];
    const csv = rows.map(r => r.join(',')).join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'suppliers.csv';
    a.click();
    URL.revokeObjectURL(url);
  }, [displayList, selectedRows]);

  const SortIcon = ({ field }: { field: SortField }) =>
    sortField === field ? (
      sortDir === 'asc' ? (
        <ChevronUp className="w-3 h-3 inline-block ml-1 text-primary" />
      ) : (
        <ChevronDown className="w-3 h-3 inline-block ml-1 text-primary" />
      )
    ) : (
      <ChevronDown className="w-3 h-3 inline-block ml-1 text-slate-300" />
    );

  return (
    <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-sm overflow-hidden flex flex-col">
      {/* Toolbar */}
      <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-700 flex flex-col gap-3">
        {/* Top row */}
        <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
          {/* Search */}
          <div className="relative flex-1">
            <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => {
                onSearchChange(e.target.value);
                setPage(1);
              }}
              placeholder="بحث باسم المورد أو الفئة أو NIF..."
              className="w-full pr-10 pl-4 py-2.5 text-sm bg-slate-50 dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition-all font-medium text-slate-700 dark:text-slate-200 placeholder:text-slate-400"
              dir="rtl"
            />
          </div>

          {/* Action buttons */}
          <div className="flex gap-2 items-center">
            <button
              onClick={() => setShowFilters(f => !f)}
              className={`flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-bold transition-all ${showFilters ? 'bg-primary/10 text-primary border border-primary/30' : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600'}`}
            >
              <SlidersHorizontal className="w-4 h-4" />
              فلتر
            </button>

            <button
              onClick={() => {
                setShowArchived(a => !a);
                setPage(1);
              }}
              className={`flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-bold transition-all ${showArchived ? 'bg-amber-100 text-amber-700 border border-amber-200' : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600'}`}
            >
              <ArchiveX className="w-4 h-4" />
              {showArchived ? 'إخفاء الأرشيف' : 'الأرشيف'}
            </button>

            <button
              onClick={onAddClick}
              className="flex items-center gap-1.5 px-5 py-2.5 bg-gradient-to-r from-primary to-emerald-500 hover:from-emerald-600 hover:to-primary text-white rounded-xl text-sm font-bold shadow-sm shadow-primary/20 transition-all"
            >
              <Plus className="w-4 h-4" />
              إضافة مورد
            </button>
          </div>
        </div>

        {/* Filters row */}
        {showFilters && (
          <div className="flex flex-wrap gap-3 pt-2 border-t border-slate-100 dark:border-slate-700 animate-slide-up">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-500 dark:text-slate-400">الفئة:</span>
              <div className="flex gap-1 flex-wrap">
                {CATEGORIES.map(cat => (
                  <button
                    key={cat}
                    onClick={() => {
                      setCategoryFilter(cat);
                      setPage(1);
                    }}
                    className={`px-3 py-1 rounded-lg text-xs font-bold transition-all ${categoryFilter === cat ? 'bg-primary text-white' : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200'}`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-500 dark:text-slate-400">الحالة:</span>
              {(['الكل', 'Active', 'On Hold', 'Inactive'] as const).map(st => {
                const labels: Record<string, string> = {
                  الكل: 'الكل',
                  Active: 'نشط',
                  'On Hold': 'معلق',
                  Inactive: 'غير نشط',
                };
                return (
                  <button
                    key={st}
                    onClick={() => {
                      setStatusFilter(st);
                      setPage(1);
                    }}
                    className={`px-3 py-1 rounded-lg text-xs font-bold transition-all ${statusFilter === st ? 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-800' : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200'}`}
                  >
                    {labels[st]}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Bulk action bar */}
        {selectedRows.size > 0 && (
          <div className="flex items-center gap-3 py-2 px-3 bg-primary/5 border border-primary/20 rounded-xl animate-fade-in">
            <span className="text-xs font-black text-primary">{selectedRows.size} مورد محدد</span>
            <button
              onClick={handleExportCSV}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-lg text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 transition-all"
            >
              <Download className="w-3.5 h-3.5" /> تصدير CSV
            </button>
            <button
              onClick={() => {
                if (window.confirm(`أرشفة ${selectedRows.size} موردين؟`))
                  selectedRows.forEach(id => onDeleteClick(id));
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-rose-50 border border-rose-100 rounded-lg text-xs font-bold text-rose-600 hover:bg-rose-100 transition-all"
            >
              <Archive className="w-3.5 h-3.5" /> أرشفة المحددين
            </button>
            <button
              onClick={() => onSelectAll(true)}
              className="mr-auto text-xs text-slate-400 hover:text-slate-600 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      {/* Table */}
      <div className="overflow-x-auto flex-1">
        <table className="w-full text-right border-collapse">
          <thead>
            <tr className="bg-slate-50/80 dark:bg-slate-700/50 text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-700 text-xs">
              <th className="p-3 w-10 text-center">
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={() => onSelectAll(allSelected)}
                  className="w-4 h-4 text-primary rounded border-slate-300 focus:ring-primary"
                />
              </th>
              <th
                className="p-3 font-bold cursor-pointer hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
                onClick={() => handleSort('name')}
              >
                المورد <SortIcon field="name" />
              </th>
              <th
                className="p-3 font-bold cursor-pointer hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
                onClick={() => handleSort('category')}
              >
                الفئة <SortIcon field="category" />
              </th>
              <th
                className="p-3 font-bold text-center cursor-pointer hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
                onClick={() => handleSort('outstandingBalance')}
              >
                الرصيد المستحق <SortIcon field="outstandingBalance" />
              </th>
              <th
                className="p-3 font-bold text-center cursor-pointer hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
                onClick={() => handleSort('status')}
              >
                الحالة <SortIcon field="status" />
              </th>
              <th className="p-3 font-bold text-center">التقييم</th>
              <th className="p-3 font-bold text-center w-16">إجراءات</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-50 dark:divide-slate-700/50 text-slate-700 dark:text-slate-200 font-medium">
            {paginated.length === 0 ? (
              <tr>
                <td colSpan={7} className="text-center py-16 text-slate-400 dark:text-slate-500">
                  <Package className="w-10 h-10 mx-auto mb-3 opacity-30" />
                  <p className="font-bold text-sm">
                    {showArchived ? 'لا يوجد موردون في الأرشيف' : 'لا يوجد موردون'}
                  </p>
                </td>
              </tr>
            ) : (
              paginated.map(supplier => {
                const { label: statusLabel, color: statusColor } = getSupplierStatusLabel(
                  supplier.status
                );
                const isSelected = selectedRows.has(String(supplier.id));
                const balance = supplier.outstandingBalance || supplier.debt || 0;
                const deliveryScore = supplier.kpiDeliveryScore ?? null;
                const qualityScore = supplier.kpiQualityScore ?? null;
                const avgScore =
                  deliveryScore !== null && qualityScore !== null
                    ? Math.round((deliveryScore + qualityScore) / 2)
                    : null;

                return (
                  <tr
                    key={supplier.id}
                    className={`group transition-all duration-150 cursor-pointer ${isSelected ? 'bg-teal-50/50 dark:bg-teal-900/10' : 'hover:bg-slate-50/80 dark:hover:bg-slate-700/30'} ${supplier.isArchived ? 'opacity-60 grayscale' : ''}`}
                    onClick={() => !supplier.isArchived && onRowClick(String(supplier.id))}
                  >
                    {/* Checkbox */}
                    <td className="p-3 text-center" onClick={e => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => onRowSelect(String(supplier.id))}
                        className="w-4 h-4 text-primary rounded border-slate-300 focus:ring-primary"
                      />
                    </td>

                    {/* Supplier name + tags */}
                    <td className="p-3">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-teal-100 to-emerald-100 dark:from-teal-900/50 dark:to-emerald-900/50 flex items-center justify-center text-primary font-black text-sm flex-shrink-0 shadow-sm">
                          {supplier.name.charAt(0)}
                        </div>
                        <div className="min-w-0">
                          <p className="font-black text-sm text-slate-800 dark:text-white truncate leading-tight">
                            {supplier.name}
                          </p>
                          <div className="flex items-center gap-1 mt-1 flex-wrap">
                            <span className="text-[10px] text-slate-400 dark:text-slate-500 font-medium flex items-center gap-1">
                              <Phone className="w-2.5 h-2.5" /> {supplier.phone}
                            </span>
                            {supplier.tags?.slice(0, 2).map((tag: string) => (
                              <span
                                key={tag}
                                className="text-[9px] px-1.5 py-0.5 bg-teal-50 dark:bg-teal-900/30 text-teal-600 dark:text-teal-400 border border-teal-100 dark:border-teal-900/50 rounded font-bold"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>
                    </td>

                    {/* Category */}
                    <td className="p-3">
                      <span className="text-xs font-bold text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-700 px-2.5 py-1 rounded-lg">
                        {supplier.category}
                      </span>
                    </td>

                    {/* Balance */}
                    <td className="p-3 text-center">
                      <div className="flex flex-col items-center gap-1">
                        <span
                          className={`text-sm font-black font-mono ${balance > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-400 dark:text-slate-500'}`}
                        >
                          {balance > 0 ? formatDZD(balance) : '—'}
                        </span>
                        {balance > 0 && supplier.creditLimit && (
                          <div className="w-20 h-1.5 bg-slate-100 dark:bg-slate-600 rounded-full overflow-hidden">
                            <div
                              className="h-full rounded-full bg-rose-400"
                              style={{
                                width: `${Math.min(100, (balance / supplier.creditLimit) * 100)}%`,
                              }}
                            />
                          </div>
                        )}
                      </div>
                    </td>

                    {/* Status */}
                    <td className="p-3 text-center">
                      <span
                        className={`text-[10px] px-2.5 py-1 rounded-full font-black ${
                          statusColor === 'emerald'
                            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400'
                            : statusColor === 'amber'
                              ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400'
                              : 'bg-slate-100 text-slate-500 dark:bg-slate-700 dark:text-slate-400'
                        }`}
                      >
                        {statusLabel}
                      </span>
                    </td>

                    {/* Stars Rating */}
                    <td className="p-3 text-center">
                      {avgScore !== null ? (
                        <div className="flex items-center justify-center gap-0.5">
                          {[1, 2, 3, 4, 5].map(star => (
                            <Star
                              key={star}
                              className={`w-3 h-3 ${star <= Math.round(avgScore / 20) ? 'text-amber-400 fill-amber-400' : 'text-slate-200 dark:text-slate-600'}`}
                            />
                          ))}
                        </div>
                      ) : (
                        <span className="text-[10px] text-slate-300 dark:text-slate-600">—</span>
                      )}
                    </td>

                    {/* Actions menu */}
                    <td className="p-3 text-center" onClick={e => e.stopPropagation()}>
                      <div className="relative">
                        <button
                          onClick={() =>
                            setOpenMenuId(
                              openMenuId === String(supplier.id) ? null : String(supplier.id)
                            )
                          }
                          className="w-8 h-8 rounded-lg bg-slate-50 dark:bg-slate-700 hover:bg-slate-100 dark:hover:bg-slate-600 flex items-center justify-center text-slate-400 hover:text-slate-600 transition-all opacity-0 group-hover:opacity-100"
                        >
                          <MoreVertical className="w-4 h-4" />
                        </button>

                        {openMenuId === String(supplier.id) && (
                          <div className="absolute left-0 top-10 z-50 w-44 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl overflow-hidden animate-bounce-in">
                            {!supplier.isArchived ? (
                              <>
                                <button
                                  onClick={() => {
                                    onEditClick(supplier);
                                    setOpenMenuId(null);
                                  }}
                                  className="w-full flex items-center gap-2 px-4 py-2.5 text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors font-bold"
                                >
                                  <Pencil className="w-4 h-4 text-primary" /> تعديل
                                </button>
                                {supplier.email && (
                                  <a
                                    href={`mailto:${supplier.email}`}
                                    onClick={() => setOpenMenuId(null)}
                                    className="w-full flex items-center gap-2 px-4 py-2.5 text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors font-bold"
                                  >
                                    <Mail className="w-4 h-4 text-indigo-500" /> مراسلة
                                  </a>
                                )}
                                <a
                                  href={`tel:${supplier.phone}`}
                                  onClick={() => setOpenMenuId(null)}
                                  className="w-full flex items-center gap-2 px-4 py-2.5 text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors font-bold"
                                >
                                  <Phone className="w-4 h-4 text-emerald-500" /> اتصال
                                </a>
                                <div className="border-t border-slate-100 dark:border-slate-700 my-1" />
                                <button
                                  onClick={() => {
                                    onDeleteClick(String(supplier.id));
                                    setOpenMenuId(null);
                                  }}
                                  className="w-full flex items-center gap-2 px-4 py-2.5 text-sm text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-900/20 transition-colors font-bold"
                                >
                                  <Archive className="w-4 h-4" /> أرشفة
                                </button>
                              </>
                            ) : (
                              <button
                                onClick={() => {
                                  onRestoreClick(String(supplier.id));
                                  setOpenMenuId(null);
                                }}
                                className="w-full flex items-center gap-2 px-4 py-2.5 text-sm text-emerald-600 hover:bg-emerald-50 transition-colors font-bold"
                              >
                                <RotateCcw className="w-4 h-4" /> استعادة
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      <div className="px-5 py-3 border-t border-slate-100 dark:border-slate-700 flex items-center justify-between bg-slate-50/50 dark:bg-slate-700/30">
        <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
          عرض {Math.min((page - 1) * PAGE_SIZE + 1, displayList.length)}–
          {Math.min(page * PAGE_SIZE, displayList.length)} من {displayList.length} مورد
        </span>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setPage(p => Math.max(1, p - 1))}
            disabled={page === 1}
            className="w-8 h-8 rounded-lg bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-50 disabled:opacity-30 disabled:cursor-not-allowed transition-all shadow-sm"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
            const startPage = Math.max(1, Math.min(page - 2, totalPages - 4));
            const pageNum = startPage + i;
            if (pageNum > totalPages) return null;
            return (
              <button
                key={pageNum}
                onClick={() => setPage(pageNum)}
                className={`w-8 h-8 rounded-lg text-xs font-black transition-all ${pageNum === page ? 'bg-primary text-white shadow-sm shadow-primary/20' : 'bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:bg-slate-50'}`}
              >
                {pageNum}
              </button>
            );
          })}
          <button
            onClick={() => setPage(p => Math.min(totalPages, p + 1))}
            disabled={page === totalPages}
            className="w-8 h-8 rounded-lg bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-50 disabled:opacity-30 disabled:cursor-not-allowed transition-all shadow-sm"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
});

export default SupplierSmartTable;

```


===== FILE: src/modules/Purchases/Suppliers/__tests__/migration.test.ts (62 lines) =====
```typescript
import { describe, it, expect } from 'vitest';
import {
  buildSupplierDocIndex,
  computeBalanceFromDocs,
  type LedgerDocument,
} from '../utils/supplierLedger';
import { migrateDocumentSupplierIds } from '../utils/supplierMigration';

describe('index + migration regressions', () => {
  it('BUG-1: الفهرسة تطابق رغم اختلاف number/string', () => {
    const docs = [
      {
        id: 'd1',
        type: 'invoice',
        supplierId: 5 as unknown,
        amount: 100,
        date: '2026-06-01T00:00:00Z',
      },
    ] as LedgerDocument[];
    const idx = buildSupplierDocIndex(docs);
    expect(computeBalanceFromDocs(idx.get(String(5)) ?? [])).toBe(100);
  });

  it('BUG-3: المرتجع كمستند يُنقص الدين', () => {
    const docs: LedgerDocument[] = [
      { id: 'i1', type: 'invoice', supplierId: 's1', amount: 1000, date: '2026-06-01T00:00:00Z' },
      { id: 'r1', type: 'return', supplierId: 's1', amount: 300, date: '2026-06-05T00:00:00Z' },
    ];
    expect(computeBalanceFromDocs(docs)).toBe(700);
  });

  it('migration: تطبيع الاسم يملأ supplierId، ولا يمسّ الموجود (idempotent)', () => {
    const suppliers = [{ id: 7, name: '  Sarl Alpha ' } as unknown];
    const docs = [
      { id: 'd1', supplierName: 'sarl alpha' },
      { id: 'd2', supplierId: '9', supplierName: 'x' },
    ] as unknown[];
    const res = migrateDocumentSupplierIds(docs, suppliers);
    expect(res.migrated[0].supplierId).toBe('7');
    expect(res.migrated[1].supplierId).toBe('9');
    expect(res.changed).toBe(1);
  });

  it('migration: الاسم المكرّر لا يُربط (غامض)', () => {
    const suppliers = [
      { id: 1, name: 'Beta' },
      { id: 2, name: 'Beta' },
    ] as unknown;
    const docs = [{ id: 'd1', supplierName: 'beta' }] as unknown[];
    const res = migrateDocumentSupplierIds(docs, suppliers);
    expect(res.migrated[0].supplierId).toBeUndefined();
    expect(res.ambiguousNames).toContain('beta');
  });

  it('migration: بلا مطابقة يبقى معلّقًا', () => {
    const docs = [{ id: 'd1', supplierName: 'ghost' }] as unknown[];
    const res = migrateDocumentSupplierIds(docs, [{ id: 1, name: 'Real' }] as unknown);
    expect(res.migrated[0].supplierId).toBeUndefined();
    expect(res.unmatchedNames).toContain('ghost');
  });
});

```


===== FILE: src/modules/Purchases/Suppliers/__tests__/supplierAging.test.ts (76 lines) =====
```typescript
import { describe, it, expect } from 'vitest';
import {
  computeSupplierBalance,
  computeAging,
  buildSupplierStatement,
  ageInDays,
} from '../utils/supplierLedger';

const asOf = '2026-07-01T09:00:00.000Z';
const daysAgo = (n: number) => new Date(Date.parse(asOf) - n * 86_400_000).toISOString();
const inv = (id: string, amount: number, ageDays: number) => ({
  id,
  amount,
  issueDate: daysAgo(ageDays),
  dueDate: daysAgo(ageDays),
});
const cr = (id: string, amount: number, ageDays = 0) => ({ id, amount, date: daysAgo(ageDays) });

describe('supplier ledger & aging', () => {
  it('الدين مشتق = فواتير − دفعات − مرتجعات', () => {
    expect(computeSupplierBalance([inv('i1', 1000, 10)], [cr('p1', 300)], [cr('r1', 200)])).toBe(
      500
    );
  });

  it('دفعة جزئية توزَّع FIFO على الأقدم', () => {
    const a = computeAging([inv('i1', 1000, 75), inv('i2', 1000, 10)], [cr('p1', 1000)], []);
    expect(a.d90_plus).toBe(0);
    expect(a.d61_90).toBe(0);
    expect(a.d0_30).toBe(1000);
  });

  it('مرتجع يخصم قبل التقادم', () => {
    expect(computeAging([inv('i1', 500, 95)], [], [cr('r1', 200)]).d90_plus).toBe(300);
  });

  it('فواتير عبر buckets مختلفة', () => {
    const a = computeAging(
      [inv('i1', 100, 5), inv('i2', 100, 45), inv('i3', 100, 75), inv('i4', 100, 120)],
      [],
      []
    );
    expect(a).toEqual({ d0_30: 100, d31_60: 100, d61_90: 100, d90_plus: 100 });
  });

  it('حدود التاريخ بتوقيت الجزائر', () => {
    expect(ageInDays(daysAgo(30), asOf)).toBe(30);
    expect(ageInDays(daysAgo(31), asOf)).toBe(31);
    expect(ageInDays(daysAgo(61), asOf)).toBe(61);
    expect(ageInDays(daysAgo(91), asOf)).toBe(91);
  });

  it('تسوية: Σ buckets === إجمالي المفتوح', () => {
    const invs = [inv('i1', 333.33, 10), inv('i2', 666.67, 70)];
    const a = computeAging(invs, [cr('p1', 100)], []);
    const total = computeSupplierBalance(invs, [cr('p1', 100)], []);
    expect(+(a.d0_30 + a.d31_60 + a.d61_90 + a.d90_plus).toFixed(2)).toBe(total);
  });

  it('حالات الحافة: overpayment ودين صفر', () => {
    expect(computeAging([inv('i1', 100, 40)], [cr('p1', 500)], [])).toEqual({
      d0_30: 0,
      d31_60: 0,
      d61_90: 0,
      d90_plus: 0,
    });
    expect(computeSupplierBalance([], [], [])).toBe(0);
  });

  it('الرصيد الجاري في الدفتر = الدين المشتق', () => {
    const st = buildSupplierStatement([inv('i1', 1000, 20)], [cr('p1', 400, 5)], [], asOf);
    expect(st.rows.at(-1)!.runningBalance).toBe(st.totalDebt);
    expect(st.totalDebt).toBe(600);
  });
});

```


===== FILE: src/modules/Purchases/Suppliers/components/OCR/OCRExtractionTable.tsx (441 lines) =====
```typescript
import React, { useState } from 'react';
import {
  Trash2,
  Edit2,
  CheckCircle2,
  Package,
  Check,
  RefreshCw,
  AlertTriangle,
  Plus,
  X,
} from 'lucide-react';
import type { OCRProduct } from '../../utils/ocrParser';

import { uuid } from '../../../../../lib/uuid';
import { getApiBase } from '../../../../../api/client';

interface OCRExtractionTableProps {
  products: unknown[];
  ocrExtractedProducts: OCRProduct[];
  setOcrExtractedProducts: React.Dispatch<React.SetStateAction<OCRProduct[]>>;
  filteredProducts: OCRProduct[];
}

export function OCRExtractionTable({
  products,
  ocrExtractedProducts,
  setOcrExtractedProducts,
  filteredProducts,
}: OCRExtractionTableProps) {
  const [editingCell, setEditingCell] = useState<{
    id: string | number;
    field: keyof OCRProduct;
  } | null>(null);
  const [editValue, setEditValue] = useState<string>('');
  const [showAddRow, setShowAddRow] = useState(false);

  const handleEditSave = (id: string | number, field: keyof OCRProduct) => {
    setOcrExtractedProducts(prev =>
      prev.map(p => {
        if (p.id === id) {
          return {
            ...p,
            [field]:
              field === 'name' || field === 'barcode' ? editValue : Number(editValue) || editValue,
            verified: true,
          };
        }
        return p;
      })
    );
    setEditingCell(null);
  };

  const handleDeleteRow = (id: string | number) => {
    setOcrExtractedProducts(prev => prev.filter(p => p.id !== id));
  };

  const handleAddManualRow = (name: string, qty: number, buyPrice: number, sellPrice: number) => {
    const newId = `tmp_${uuid()}`;
    setOcrExtractedProducts(prev => [
      ...prev,
      {
        id: newId,
        name,
        barcode: '',
        buyPrice,
        sellPrice,
        margin: (((sellPrice - buyPrice) / sellPrice) * 100).toFixed(1) + '%',
        qty,
        unit: 'حبة',
        status: 'إضافة يدوية',
        category: 'غير مصنف',
        isNew: true,
        confidence: 100,
        verified: true,
      },
    ]);
    setShowAddRow(false);
  };

  return (
    <div className="overflow-x-auto flex-1">
      <table className="w-full text-right border-collapse text-sm">
        <thead>
          <tr className="bg-slate-50/50 text-slate-500 border-b border-slate-200 text-xs">
            <th className="p-3 font-bold w-12 text-center">
              <input
                type="checkbox"
                className="w-4 h-4 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500"
                checked={
                  ocrExtractedProducts.length > 0 && ocrExtractedProducts.every(p => p.isSelected)
                }
                onChange={e =>
                  setOcrExtractedProducts(prev =>
                    prev.map(p => ({ ...p, isSelected: e.target.checked }))
                  )
                }
              />
            </th>
            <th className="p-3 font-bold">المنتج</th>
            <th className="p-3 font-bold text-center">الكمية</th>
            <th className="p-3 font-bold text-center">سعر الشراء</th>
            <th className="p-3 font-bold text-center text-emerald-600">سعر البيع</th>
            <th className="p-3 font-bold text-center">الثقة</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 text-slate-700 font-medium">
          {filteredProducts.map(p => {
            const hasPriceHike = p.priceIncreased;
            const storeMatch = products.find(sp => sp.barcode === p.barcode);
            const currentMargin = Math.round(((p.sellPrice - p.buyPrice) / p.sellPrice) * 100);
            const suggestedSellPrice = Math.ceil(p.buyPrice / 0.85 / 5) * 5;

            return (
              <tr
                key={p.id}
                className={`transition-colors group ${p.isSelected ? 'hover:bg-indigo-50/30' : 'bg-slate-50/50 opacity-60 grayscale'}`}
              >
                {/* Checkbox and Delete button */}
                <td className="p-2 text-center flex flex-col items-center gap-2">
                  <input
                    type="checkbox"
                    className="w-4 h-4 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500"
                    checked={p.isSelected}
                    onChange={e =>
                      setOcrExtractedProducts(prev =>
                        prev.map(x => (x.id === p.id ? { ...x, isSelected: e.target.checked } : x))
                      )
                    }
                  />
                  <button
                    onClick={() => handleDeleteRow(p.id)}
                    className="w-6 h-6 rounded-lg bg-slate-50 hover:bg-rose-100 text-slate-300 hover:text-rose-600 flex items-center justify-center transition-colors opacity-0 group-hover:opacity-100"
                    title="حذف هذا السطر"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </td>
                <td className="p-3">
                  <div>
                    {editingCell?.id === p.id && editingCell?.field === 'name' ? (
                      <input
                        autoFocus
                        className="border border-indigo-400 rounded px-2 py-1 text-sm w-full outline-none focus:ring-2 focus:ring-indigo-200"
                        value={editValue}
                        onChange={e => setEditValue(e.target.value)}
                        onBlur={() => handleEditSave(p.id, 'name')}
                        onKeyDown={e => e.key === 'Enter' && handleEditSave(p.id, 'name')}
                      />
                    ) : (
                      <span
                        className="font-bold text-slate-800 flex items-center gap-1.5 group-hover:text-indigo-700 cursor-pointer"
                        onClick={() => {
                          setEditingCell({ id: p.id, field: 'name' });
                          setEditValue(p.name);
                        }}
                      >
                        {p.name}
                        <Edit2 className="w-3 h-3 text-slate-300 opacity-0 group-hover:opacity-100" />
                        {p.isNew && (
                          <span className="px-1.5 py-0.5 bg-blue-100 text-blue-700 text-[9px] rounded font-black border border-blue-200">
                            جديد
                          </span>
                        )}
                      </span>
                    )}
                    <div className="flex items-center gap-2 mt-1">
                      <span className="text-[10px] bg-slate-100 text-slate-500 px-1.5 py-0.5 rounded font-mono border border-slate-200">
                        {p.barcode || '—'}
                      </span>
                      {storeMatch && (
                        <span className="text-[9px] text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-100 flex items-center gap-0.5">
                          <CheckCircle2 className="w-3 h-3" />
                          بالمخزن
                        </span>
                      )}
                    </div>
                  </div>
                </td>

                <td className="p-3 text-center">
                  <span className="inline-flex items-center gap-1 px-2 py-1 rounded bg-indigo-50 text-indigo-700 font-bold text-xs border border-indigo-100">
                    <Package className="w-3 h-3" /> {p.qty} {p.unit}
                  </span>
                  {p.isMathCorrected && (
                    <div className="text-[9px] text-amber-600 bg-amber-50 px-1 py-0.5 rounded border border-amber-200 mt-1 font-bold">
                      تم التصحيح الرياضي 🧮
                    </div>
                  )}
                  {p.convertedQty !== undefined && (
                    <div className="text-[9px] text-slate-500 font-bold mt-1">
                      ➔ {p.convertedQty} حبة
                    </div>
                  )}
                </td>

                <td className="p-3 text-center font-mono">
                  {editingCell?.id === p.id && editingCell?.field === 'buyPrice' ? (
                    <input
                      autoFocus
                      type="number"
                      className="border border-indigo-400 rounded px-2 py-1 text-sm w-16 text-center outline-none focus:ring-2 focus:ring-indigo-200"
                      value={editValue}
                      onChange={e => setEditValue(e.target.value)}
                      onBlur={() => handleEditSave(p.id, 'buyPrice')}
                      onKeyDown={e => e.key === 'Enter' && handleEditSave(p.id, 'buyPrice')}
                    />
                  ) : (
                    <div className="flex flex-col items-center">
                      <span
                        className={`text-sm cursor-pointer ${hasPriceHike ? 'text-rose-600 font-black' : 'text-slate-700'}`}
                        onClick={() => {
                          setEditingCell({ id: p.id, field: 'buyPrice' });
                          setEditValue(p.buyPrice.toString());
                        }}
                      >
                        {p.buyPrice} دج
                      </span>
                      {hasPriceHike && (
                        <span className="text-[9px] text-rose-500 mt-0.5">
                          ↑ من {p.oldBuyPrice}
                        </span>
                      )}
                    </div>
                  )}
                </td>

                <td className="p-3 text-center">
                  {editingCell?.id === p.id && editingCell?.field === 'sellPrice' ? (
                    <input
                      autoFocus
                      type="number"
                      className="border border-indigo-400 rounded px-2 py-1 text-sm w-16 text-center outline-none focus:ring-2 focus:ring-indigo-200"
                      value={editValue}
                      onChange={e => setEditValue(e.target.value)}
                      onBlur={() => handleEditSave(p.id, 'sellPrice')}
                      onKeyDown={e => e.key === 'Enter' && handleEditSave(p.id, 'sellPrice')}
                    />
                  ) : (
                    <div className="flex flex-col items-center">
                      <span
                        className={`font-mono font-black text-sm px-2 py-1 rounded-lg border cursor-pointer ${currentMargin < 15 && hasPriceHike ? 'bg-rose-100 text-rose-700 border-rose-300' : 'bg-emerald-50 text-emerald-600 border-emerald-100'}`}
                        onClick={() => {
                          setEditingCell({ id: p.id, field: 'sellPrice' });
                          setEditValue(p.sellPrice.toString());
                        }}
                      >
                        {p.sellPrice} دج
                      </span>
                      {hasPriceHike && currentMargin < 15 && (
                        <span
                          onClick={() =>
                            setOcrExtractedProducts(prev =>
                              prev.map(x =>
                                x.id === p.id
                                  ? { ...x, sellPrice: suggestedSellPrice, verified: true }
                                  : x
                              )
                            )
                          }
                          className="text-[10px] text-white bg-rose-600 hover:bg-rose-700 px-1.5 py-0.5 rounded cursor-pointer mt-1 font-bold flex items-center gap-1"
                        >
                          مقترح: {suggestedSellPrice} <Check className="w-3 h-3" />
                        </span>
                      )}
                    </div>
                  )}
                </td>

                <td className="p-3 text-center relative">
                  {p.matchType === 'exact' || p.matchType === 'alias' ? (
                    <span
                      className="text-[10px] px-2 py-1 rounded font-bold border flex items-center justify-center gap-1 mx-auto w-fit bg-emerald-50 text-emerald-700 border-emerald-200"
                      title={
                        p.matchType === 'alias'
                          ? 'تم التعرف عليه من خلال نظام الأسماء البديلة'
                          : 'تطابق تام مع قاعدة البيانات'
                      }
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      {p.matchType === 'alias' ? 'معروف مسبقاً' : 'تطابق تام'}
                    </span>
                  ) : p.matchType === 'fuzzy' ? (
                    <span
                      className="text-[10px] px-2 py-1 rounded font-bold border flex items-center justify-center gap-1 mx-auto w-fit bg-amber-50 text-amber-700 border-amber-300"
                      title="تطابق تقريبي، يرجى التأكد أو ربطه بمنتج موجود"
                    >
                      <AlertTriangle className="w-3 h-3" />
                      تقريبي
                    </span>
                  ) : (
                    <span
                      className="text-[10px] px-2 py-1 rounded font-bold border flex items-center justify-center gap-1 mx-auto w-fit bg-rose-50 text-rose-700 border-rose-300"
                      title="لم يتم التعرف عليه، سيتم إضافته كمنتج جديد"
                    >
                      <Plus className="w-3 h-3" />
                      منتج جديد
                    </span>
                  )}

                  {(p.matchType === 'new' || p.matchType === 'fuzzy') && (
                    <button
                      onClick={() => {
                        const linkedName = prompt(
                          'لربط هذا المنتج بمنتج موجود في المخزن حتى يتعرف عليه النظام مستقبلاً، أدخل اسم المنتج الموجود في المخزن:'
                        );
                        if (linkedName) {
                          const internalProd = products.find(prod =>
                            prod.name.toLowerCase().includes(linkedName.toLowerCase())
                          );
                          if (internalProd) {
                            fetch(`${getApiBase()}/ocr/save-alias`, {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({
                                supplierItemName: p.name,
                                internalProductId: internalProd.id,
                              }),
                            }).then(() =>
                              alert(
                                'تم حفظ الرابط بنجاح! سيتعرف عليه النظام تلقائياً في الفواتير القادمة.'
                              )
                            );
                            setOcrExtractedProducts(prev =>
                              prev.map(x =>
                                x.id === p.id
                                  ? {
                                      ...x,
                                      matchType: 'alias',
                                      internalId: internalProd.id,
                                      internalName: internalProd.name,
                                    }
                                  : x
                              )
                            );
                          } else {
                            alert('لم يتم العثور على المنتج في المخزن.');
                          }
                        }
                      }}
                      className="absolute top-1/2 -left-6 -translate-y-1/2 bg-indigo-600 hover:bg-indigo-700 text-white rounded p-1 opacity-0 group-hover:opacity-100 transition-opacity shadow-md text-[9px] flex items-center gap-1"
                      title="ربط بمنتج موجود (Alias Mapping)"
                    >
                      <RefreshCw className="w-3 h-3" /> ربط
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {/* Add Manual Row */}
      <div className="p-3 border-t border-slate-100">
        {showAddRow ? (
          <AddRowForm onAdd={handleAddManualRow} onCancel={() => setShowAddRow(false)} />
        ) : (
          <button
            onClick={() => setShowAddRow(true)}
            className="w-full py-2 border-2 border-dashed border-slate-200 rounded-xl text-xs font-bold text-slate-400 hover:text-indigo-600 hover:border-indigo-300 hover:bg-indigo-50/30 transition-all flex items-center justify-center gap-2"
          >
            <Plus className="w-4 h-4" /> إضافة منتج يدوياً
          </button>
        )}
      </div>
    </div>
  );
}

function AddRowForm({
  onAdd,
  onCancel,
}: {
  onAdd: (name: string, qty: number, buy: number, sell: number) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [qty, setQty] = useState('');
  const [buy, setBuy] = useState('');
  const [sell, setSell] = useState('');

  return (
    <div className="flex flex-col sm:flex-row items-end gap-2 bg-indigo-50/50 p-3 rounded-xl border border-indigo-200">
      <div className="flex-1 w-full">
        <label className="text-[10px] font-bold text-slate-500 block mb-0.5">اسم المنتج</label>
        <input
          value={name}
          onChange={e => setName(e.target.value)}
          className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-xs focus:ring-2 focus:ring-indigo-200 outline-none"
          placeholder="مثال: حليب 1 لتر"
        />
      </div>
      <div className="w-20">
        <label className="text-[10px] font-bold text-slate-500 block mb-0.5">الكمية</label>
        <input
          value={qty}
          onChange={e => setQty(e.target.value)}
          type="number"
          className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-center focus:ring-2 focus:ring-indigo-200 outline-none"
        />
      </div>
      <div className="w-24">
        <label className="text-[10px] font-bold text-slate-500 block mb-0.5">سعر الشراء</label>
        <input
          value={buy}
          onChange={e => setBuy(e.target.value)}
          type="number"
          className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-center focus:ring-2 focus:ring-indigo-200 outline-none"
        />
      </div>
      <div className="w-24">
        <label className="text-[10px] font-bold text-slate-500 block mb-0.5">سعر البيع</label>
        <input
          value={sell}
          onChange={e => setSell(e.target.value)}
          type="number"
          className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-center focus:ring-2 focus:ring-indigo-200 outline-none"
        />
      </div>
      <div className="flex gap-1.5">
        <button
          onClick={() => {
            if (name && qty && buy && sell) onAdd(name, Number(qty), Number(buy), Number(sell));
          }}
          className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold transition-colors shadow-sm"
        >
          <Check className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={onCancel}
          className="px-3 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-600 rounded-lg text-xs font-bold transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

```


===== FILE: src/modules/Purchases/Suppliers/components/OCR/OCRMetadataPanel.tsx (132 lines) =====
```typescript
import React, { useState } from 'react';
import {
  Hash,
  Calendar,
  Users,
  ChevronDown,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
} from 'lucide-react';
import type { InvoiceMeta } from '../../utils/ocrParser';

interface OCRMetadataPanelProps {
  invoiceMeta: InvoiceMeta;
  detectedSupplier: { name: string; isVerified: boolean } | null;
  suppliers: unknown[];
  handleSelectSupplier: (id: number) => void;
}

export function OCRMetadataPanel({
  invoiceMeta,
  detectedSupplier,
  suppliers,
  handleSelectSupplier,
}: OCRMetadataPanelProps) {
  const [showSupplierPicker, setShowSupplierPicker] = useState(false);

  return (
    <div className="space-y-4">
      {/* ── Invoice Meta Bar ── */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-center gap-4 shadow-sm">
        {invoiceMeta.invoiceNumber && (
          <div className="flex items-center gap-2 bg-slate-50 px-3 py-1.5 rounded-xl border border-slate-200">
            <Hash className="w-3.5 h-3.5 text-slate-400" />
            <span className="text-xs font-bold text-slate-700">
              رقم الفاتورة:{' '}
              <span className="font-mono text-indigo-700">{invoiceMeta.invoiceNumber}</span>
            </span>
          </div>
        )}
        {invoiceMeta.invoiceDate && (
          <div className="flex items-center gap-2 bg-slate-50 px-3 py-1.5 rounded-xl border border-slate-200">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <span className="text-xs font-bold text-slate-700">
              التاريخ: <span className="font-mono text-indigo-700">{invoiceMeta.invoiceDate}</span>
            </span>
          </div>
        )}
        {/* Supplier badge with manual picker */}
        <div className="flex items-center gap-2 relative">
          <div
            className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border cursor-pointer transition-colors ${detectedSupplier?.isVerified ? 'bg-emerald-50 border-emerald-200' : 'bg-amber-50 border-amber-200'}`}
            onClick={() => setShowSupplierPicker(!showSupplierPicker)}
          >
            <Users className="w-3.5 h-3.5 text-slate-500" />
            <span className="text-xs font-bold text-slate-700">
              {detectedSupplier ? detectedSupplier.name : 'اختر المورد'}
            </span>
            <ChevronDown className="w-3 h-3 text-slate-400" />
            {detectedSupplier?.isVerified && <CheckCircle2 className="w-3 h-3 text-emerald-500" />}
          </div>
          {/* Supplier Dropdown */}
          {showSupplierPicker && (
            <div className="absolute top-full right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-xl z-50 w-64 max-h-48 overflow-y-auto">
              {suppliers.map(s => (
                <button
                  key={s.id}
                  onClick={() => {
                    handleSelectSupplier(s.id);
                    setShowSupplierPicker(false);
                  }}
                  className="w-full text-right px-4 py-2.5 hover:bg-indigo-50 text-xs font-bold text-slate-700 border-b border-slate-50 transition-colors flex justify-between items-center"
                >
                  <span>{s.name}</span>
                  <span className="text-[10px] text-slate-400 font-mono">
                    {(s as unknown).company || ''}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
        {invoiceMeta.tva > 0 && (
          <div className="flex items-center gap-2 bg-slate-50 px-3 py-1.5 rounded-xl border border-slate-200">
            <span className="text-xs font-bold text-slate-700">
              TVA:{' '}
              <span className="font-mono text-amber-700">
                {invoiceMeta.tva.toLocaleString()} دج
              </span>
            </span>
          </div>
        )}
      </div>

      {/* ERPNext-style Math Validation Warnings */}
      {(invoiceMeta.itemsSumMismatch || invoiceMeta.totalMismatch) && (
        <div className="flex flex-col gap-2 animate-fadeIn mb-4">
          {invoiceMeta.itemsSumMismatch && (
            <div className="bg-amber-50 border border-amber-200 p-3 rounded-xl flex items-center gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
              <div>
                <h4 className="text-xs font-black text-amber-800">
                  تحذير رياضي: خلل في مجموع المنتجات
                </h4>
                <p className="text-[10px] font-bold text-amber-700 mt-0.5">
                  مجموع المنتجات المحسوب ({invoiceMeta.totalCalculatedItems} دج) لا يتطابق مع
                  المجموع الفرعي (Subtotal) المستخرج من الفاتورة ({invoiceMeta.subtotal} دج). يرجى
                  مراجعة الكميات والأسعار.
                </p>
              </div>
            </div>
          )}
          {invoiceMeta.totalMismatch && (
            <div className="bg-rose-50 border border-rose-200 p-3 rounded-xl flex items-center gap-3">
              <ShieldCheck className="w-5 h-5 text-rose-600 shrink-0" />
              <div>
                <h4 className="text-xs font-black text-rose-800">
                  تحذير مالي: خلل في الإجمالي النهائي
                </h4>
                <p className="text-[10px] font-bold text-rose-700 mt-0.5">
                  المجموع النهائي (TTC) المستخرج ({invoiceMeta.totalTTC} دج) لا يتطابق مع الحسابات
                  (المجموع + الضريبة - الخصم). راجع الخصومات والضرائب.
                </p>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

```
