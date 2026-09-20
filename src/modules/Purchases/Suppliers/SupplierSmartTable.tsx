import { notify } from '../../../shared/notify';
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
import { getSupplierStatusLabel } from '../../../shared/utils/supplierUtils';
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
      if (field === sortField) setSortDir((d: SortDir) => (d === 'asc' ? 'desc' : 'asc'));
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
      ? allSuppliers.filter((s: Supplier) => s.isArchived)
      : suppliers.filter((s: Supplier) => !s.isArchived);

    if (categoryFilter !== 'الكل')
      list = list.filter((s: Supplier) => s.category === categoryFilter);
    if (statusFilter !== 'الكل') list = list.filter((s: Supplier) => s.status === statusFilter);

    list = [...list].sort((a: Supplier, b: Supplier) => {
      let va: string | number =
        (a[sortField as keyof Supplier] as string | number | undefined) ?? '';
      let vb: string | number =
        (b[sortField as keyof Supplier] as string | number | undefined) ?? '';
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
  const allSelected =
    paginated.length > 0 && paginated.every((s: Supplier) => selectedRows.has(String(s.id)));

  const handleExportCSV = useCallback(() => {
    const selected = displayList.filter((s: Supplier) => selectedRows.has(String(s.id)));
    const rows = [
      ['المعرف', 'الاسم', 'الهاتف', 'الفئة', 'الرصيد', 'الحالة'],
      ...selected.map((s: Supplier) => [
        s.id,
        s.name,
        s.phone,
        s.category,
        s.outstandingBalance,
        s.status,
      ]),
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
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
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
              onClick={() => setShowFilters((f: boolean) => !f)}
              className={`flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-bold transition-all ${showFilters ? 'bg-primary/10 text-primary border border-primary/30' : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600'}`}
            >
              <SlidersHorizontal className="w-4 h-4" />
              فلتر
            </button>

            <button
              onClick={() => {
                setShowArchived((a: boolean) => !a);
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
              onClick={async () => {
                if (await notify.confirm(`أرشفة ${selectedRows.size} موردين؟`))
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
              paginated.map((supplier: Supplier) => {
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
                    <td
                      className="p-3 text-center"
                      onClick={(e: React.MouseEvent<HTMLTableCellElement>) => e.stopPropagation()}
                    >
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
                    <td
                      className="p-3 text-center"
                      onClick={(e: React.MouseEvent<HTMLTableCellElement>) => e.stopPropagation()}
                    >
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
            onClick={() => setPage((p: number) => Math.max(1, p - 1))}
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
            onClick={() => setPage((p: number) => Math.min(totalPages, p + 1))}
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
