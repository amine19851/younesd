import React, { useState, useMemo } from 'react';
import { motion } from 'framer-motion';
import {
  Search,
  Plus,
  ArrowUpDown,
  MoreVertical,
  Edit2,
  Download,
  Filter,
  Archive,
} from 'lucide-react';
import type { Supplier } from '../../../data/procurementTypes';
import { formatDZD } from '../../../shared/utils/format';

interface SupplierGridProps {
  suppliers: Supplier[];
  searchQuery: string;
  onSearchChange: (query: string) => void;
  selectedRows: Set<string>;
  onRowSelect: (id: string) => void;
  onSelectAll: (isAllSelected: boolean) => void;
  onRowClick: (id: string) => void;
  onAddClick: () => void;
  onEditClick: (supplier: Supplier) => void;
  onDeleteClick: (id: string) => void;
}

const SupplierGrid = React.memo(function SupplierGrid({
  suppliers,
  searchQuery,
  onSearchChange,
  selectedRows,
  onRowSelect,
  onSelectAll,
  onRowClick,
  onAddClick,
  onEditClick,
  onDeleteClick,
}: SupplierGridProps) {
  const [sortConfig, setSortConfig] = useState<{
    key: keyof Supplier;
    direction: 'asc' | 'desc';
  } | null>(null);
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const [filterCategory, setFilterCategory] = useState('All');
  const [filterStatus, setFilterStatus] = useState('All');

  const sortedSuppliers = useMemo(() => {
    let sortable = suppliers.filter((s: Supplier) => !s.isArchived);

    if (filterCategory !== 'All') {
      sortable = sortable.filter((s: Supplier) => s.category === filterCategory);
    }
    if (filterStatus !== 'All') {
      sortable = sortable.filter((s: Supplier) => s.status === filterStatus);
    }

    const config = sortConfig;
    if (config) {
      sortable.sort((a: Supplier, b: Supplier) => {
        const key = config.key as keyof Supplier;
        const valA = a[key] as string | number | undefined;
        const valB = b[key] as string | number | undefined;
        if (valA === undefined || valB === undefined) return 0;
        if (valA < valB) return config.direction === 'asc' ? -1 : 1;
        if (valA > valB) return config.direction === 'asc' ? 1 : -1;
        return 0;
      });
    }
    return sortable;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suppliers, sortConfig]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, delay: 0.2 }}
      className="bg-white/60 dark:bg-slate-900/60 backdrop-blur-2xl rounded-3xl border border-white/50 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden relative z-10"
    >
      {selectedRows.size > 0 ? (
        <div className="p-4 border-b border-primary/20 bg-primary/5 dark:bg-primary/10 flex items-center justify-between gap-4 transition-all">
          <span className="text-primary font-bold px-2">{selectedRows.size} موردين محددين</span>
          <div className="flex gap-2">
            <button
              onClick={() => {
                const csvContent =
                  'data:text/csv;charset=utf-8,' +
                  'ID,Name,Phone,Category,Balance\n' +
                  suppliers
                    .filter((s: Supplier) => selectedRows.has(String(s.id)))
                    .map(
                      (e: Supplier) =>
                        `${e.id},${e.name},${e.phone},${e.category},${e.outstandingBalance}`
                    )
                    .join('\n');
                const encodedUri = encodeURI(csvContent);
                const link = document.createElement('a');
                link.setAttribute('href', encodedUri);
                link.setAttribute('download', 'suppliers_export.csv');
                document.body.appendChild(link);
                link.click();
              }}
              className="flex items-center gap-2 bg-white dark:bg-slate-800 text-primary px-4 py-2 rounded-lg text-sm font-bold border border-primary/20 hover:bg-primary/5 shadow-sm"
            >
              <Download className="w-4 h-4" /> تصدير CSV
            </button>
            <button
              onClick={() => {
                if (window.confirm('هل أنت متأكد من أرشفة الموردين المحددين؟')) {
                  Array.from(selectedRows).forEach(id => onDeleteClick(id));
                  onSelectAll(true); // trigger unselect all
                }
              }}
              className="flex items-center gap-2 bg-orange-100 text-orange-600 px-4 py-2 rounded-lg text-sm font-bold hover:bg-orange-200 border border-orange-200 shadow-sm"
            >
              <Archive className="w-4 h-4" /> أرشفة جماعية
            </button>
          </div>
        </div>
      ) : (
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col md:flex-row justify-between gap-4">
          <div className="flex gap-2 w-full md:max-w-md">
            <div className="relative w-full group">
              <Search className="w-5 h-5 text-slate-400 absolute top-3 right-3 transition-colors group-focus-within:text-primary" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                  onSearchChange(e.target.value)
                }
                className="bg-slate-100/50 dark:bg-slate-950/50 backdrop-blur-md border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white text-sm rounded-xl block w-full pr-10 p-2.5 outline-none focus:border-primary focus:ring-4 focus:ring-primary/10 transition-all shadow-sm"
                placeholder="البحث عن مورد..."
                dir="rtl"
              />
            </div>
            <button
              onClick={() => setShowFilters((prev: boolean) => !prev)}
              className={`flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-sm font-bold border shadow-sm transition-all ${showFilters ? 'bg-primary/10 border-primary/20 text-primary' : 'bg-slate-100/50 dark:bg-slate-800/50 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'}`}
            >
              <Filter className="w-4 h-4" /> تصفية
            </button>
          </div>
          <button
            onClick={onAddClick}
            className="flex items-center justify-center gap-2 bg-gradient-to-r from-primary to-emerald-500 hover:from-emerald-600 hover:to-primary text-white px-5 py-2.5 rounded-xl text-sm font-bold shadow-lg shadow-primary/20 transition-all hover:scale-105 active:scale-95"
          >
            <Plus className="w-5 h-5" /> إضافة مورد
          </button>
        </div>
      )}

      {/* Advanced Filters Panel */}
      {showFilters && selectedRows.size === 0 && (
        <div className="p-4 bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 flex gap-4 animate-in slide-in-from-top-2">
          <div>
            <label className="block text-xs font-bold text-slate-500 mb-1">الفئة</label>
            <select
              value={filterCategory}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                setFilterCategory(e.target.value)
              }
              className="p-2 border border-slate-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-900 outline-none"
            >
              <option value="All">الجميع</option>
              <option value="General Groceries">مواد غذائية عامة</option>
              <option value="Dairy & Cheese">ألبان وأجبان</option>
              <option value="Meat & Poultry">لحوم ودواجن</option>
              <option value="Beverages & Juices">مشروبات وعصائر</option>
              <option value="Cleaning & Personal Care">منظفات وعناية شخصية</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-500 mb-1">الحالة</label>
            <select
              value={filterStatus}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                setFilterStatus(e.target.value)
              }
              className="p-2 border border-slate-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-900 outline-none"
            >
              <option value="All">الجميع</option>
              <option value="Active">نشط</option>
              <option value="Inactive">غير نشط</option>
              <option value="On Hold">معلق</option>
            </select>
          </div>
        </div>
      )}

      <div className="overflow-x-auto min-h-[400px]">
        <table className="w-full text-sm text-right text-slate-600 dark:text-slate-300 border-collapse">
          <thead className="bg-slate-100/50 dark:bg-slate-900/50 border-b border-slate-200/50 dark:border-slate-800 text-slate-500 backdrop-blur-md">
            <tr>
              // eslint-disable-next-line unused-imports/no-unused-vars // eslint-disable-next-line
              unused-imports/no-unused-vars
              <th className="p-4 w-4 rounded-tr-2xl">
                <input
                  type="checkbox"
                  checked={suppliers.length > 0 && selectedRows.size === suppliers.length}
                  onChange={() => onSelectAll(selectedRows.size === suppliers.length)}
                  className="w-4 h-4 rounded text-primary focus:ring-primary"
                />
              </th>
              <th
                className="px-6 py-5 cursor-pointer hover:text-slate-800 transition-colors"
                onClick={() =>
                  setSortConfig({
                    key: 'name',
                    direction: sortConfig?.direction === 'asc' ? 'desc' : 'asc',
                  })
                }
              >
                المورد <ArrowUpDown className="w-3 h-3 inline" />
              </th>
              <th className="px-6 py-5">الفئة</th>
              <th className="px-6 py-5">الرصيد المستحق</th>
              <th className="px-6 py-5">الحالة</th>
              <th className="px-6 py-5 text-center rounded-tl-2xl">إجراءات</th>
            </tr>
          </thead>
          <tbody>
            {sortedSuppliers.map((sup: Supplier) => (
              <tr
                key={sup.id}
                className="group border-b border-slate-100 dark:border-slate-800/50 hover:bg-white dark:hover:bg-slate-800 transition-all duration-300 hover:shadow-[0_4px_20px_-4px_rgba(0,0,0,0.1)] relative"
              >
                <td className="p-4">
                  <input
                    type="checkbox"
                    checked={selectedRows.has(String(sup.id))}
                    onChange={() => onRowSelect(String(sup.id))}
                    className="w-4 h-4 rounded text-primary focus:ring-primary"
                  />
                </td>
                <td className="px-6 py-4 cursor-pointer" onClick={() => onRowClick(String(sup.id))}>
                  <div className="flex items-center gap-4">
                    <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-teal-100 to-emerald-100 dark:from-teal-950 dark:to-emerald-950 text-primary dark:text-teal-400 flex items-center justify-center font-black text-lg shadow-inner group-hover:scale-110 transition-transform duration-300">
                      {sup.name.charAt(0)}
                    </div>
                    <div>
                      <p className="font-bold text-slate-900 dark:text-white flex items-center gap-2 text-base">
                        {sup.name}
                        {sup.tags &&
                          sup.tags.length > 0 &&
                          sup.tags.slice(0, 2).map((t: string, idx: number) => (
                            <span
                              key={idx}
                              className="bg-teal-50 dark:bg-teal-950/30 border border-teal-150/55 dark:border-teal-900/50 text-teal-600 dark:text-teal-400 text-[10px] px-2 py-0.5 rounded-full font-bold"
                            >
                              {t}
                            </span>
                          ))}
                        {sup.tags && sup.tags.length > 2 && (
                          <span className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 text-[10px] px-2 py-0.5 rounded-full font-bold">
                            +{sup.tags.length - 2}
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">{sup.phone}</p>
                    </div>
                  </div>
                </td>
                <td className="px-6 py-4">{sup.category}</td>
                <td className="px-6 py-4 font-bold text-red-500">
                  {sup.outstandingBalance > 0 ? (
                    `${formatDZD(sup.outstandingBalance)}`
                  ) : (
                    <span className="text-slate-400">0 دج</span>
                  )}
                </td>
                <td className="px-6 py-4">
                  <span
                    className={`px-2 py-1 text-xs rounded-full ${sup.status === 'Active' ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-700'}`}
                  >
                    {sup.status === 'Active' ? 'نشط' : 'غير نشط'}
                  </span>
                </td>
                <td className="px-6 py-4 text-center relative">
                  <button
                    onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                      e.stopPropagation();
                      setActiveMenuId(activeMenuId === String(sup.id) ? null : String(sup.id));
                    }}
                    className="p-2 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-full"
                  >
                    <MoreVertical className="w-4 h-4" />
                  </button>
                  {/* القائمة المنسدلة للإجراءات */}
                  {activeMenuId === String(sup.id) && (
                    <motion.div
                      initial={{ opacity: 0, scale: 0.95 }}
                      animate={{ opacity: 1, scale: 1 }}
                      className="absolute left-6 top-10 w-36 bg-white/90 dark:bg-slate-800/90 backdrop-blur-xl shadow-2xl border border-slate-200/50 dark:border-slate-700/50 rounded-xl z-20 overflow-hidden"
                    >
                      <button
                        onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                          e.stopPropagation();
                          onEditClick(sup);
                          setActiveMenuId(null);
                        }}
                        className="w-full text-right px-4 py-3 text-sm hover:bg-slate-50 dark:hover:bg-slate-700/50 flex items-center gap-3 font-bold transition-colors"
                      >
                        <Edit2 className="w-4 h-4 text-primary" /> تعديل
                      </button>
                      <button
                        onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                          e.stopPropagation();
                          onDeleteClick(String(sup.id));
                          setActiveMenuId(null);
                        }}
                        className="w-full text-right px-4 py-3 text-sm hover:bg-orange-50 dark:hover:bg-orange-900/20 text-orange-600 flex items-center gap-3 font-bold transition-colors"
                      >
                        <Archive className="w-4 h-4" /> أرشفة
                      </button>
                    </motion.div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Pagination Footer */}
      <div className="p-4 border-t border-slate-200 dark:border-slate-800 flex justify-between items-center bg-slate-50 dark:bg-slate-900 rounded-b-xl">
        <span className="text-sm text-slate-500">
          عرض {sortedSuppliers.length} من {suppliers.length} مورد
        </span>
        <div className="flex gap-2">
          <button className="px-3 py-1 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-sm">
            السابق
          </button>
          <button className="px-3 py-1 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-sm">
            التالي
          </button>
        </div>
      </div>
    </motion.div>
  );
});

export default SupplierGrid;
