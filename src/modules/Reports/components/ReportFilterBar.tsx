import React from 'react';
import { Search, Calendar, Download, Printer, RefreshCw, ChevronDown, X } from 'lucide-react';

interface ReportFilterBarProps {
  title: string;
  description: string;
  dateRange: string;
  setDateRange: (range: string) => void;
  customStartDate?: string;
  setCustomStartDate?: (date: string) => void;
  customEndDate?: string;
  setCustomEndDate?: (date: string) => void;
  searchQuery?: string;
  setSearchQuery?: (q: string) => void;
  onExport?: (type: 'excel' | 'pdf') => void;
  onPrint?: () => void;
  onRefresh?: () => void;
  isRefreshing?: boolean;
  extraFilters?: React.ReactNode;
}

export const ReportFilterBar = ({
  title,
  description,
  dateRange,
  setDateRange,
  customStartDate,
  setCustomStartDate,
  customEndDate,
  setCustomEndDate,
  searchQuery,
  setSearchQuery,
  onExport,
  onPrint,
  onRefresh,
  isRefreshing,
  extraFilters,
}: ReportFilterBarProps) => {
  return (
    <div className="bg-white border-b border-slate-200/80 p-5 flex flex-col gap-4 shadow-xs no-print">
      {/* Header & Actions */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-black text-slate-900 tracking-tight">{title}</h2>
          <p className="text-xs md:text-sm font-medium text-slate-500 mt-0.5">{description}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onPrint && (
            <button
              onClick={onPrint}
              type="button"
              className="p-2.5 bg-slate-50 border border-slate-200 text-slate-700 hover:bg-slate-100 hover:text-slate-900 rounded-xl transition-all shadow-xs flex items-center gap-1.5 text-xs font-bold active:scale-95"
              title="طباعة التقرير"
            >
              <Printer className="w-4 h-4 text-slate-600" />
              <span className="hidden sm:inline">طباعة</span>
            </button>
          )}
          {onRefresh && (
            <button
              onClick={onRefresh}
              disabled={isRefreshing}
              type="button"
              className="p-2.5 bg-indigo-50 border border-indigo-200 text-indigo-700 hover:bg-indigo-100 rounded-xl transition-all shadow-xs disabled:opacity-50 flex items-center gap-1.5 text-xs font-bold active:scale-95"
              title="تحديث البيانات"
            >
              <RefreshCw
                className={`w-4 h-4 text-indigo-600 ${isRefreshing ? 'animate-spin' : ''}`}
              />
              <span className="hidden sm:inline">تحديث</span>
            </button>
          )}
          {onExport && (
            <div className="flex items-center gap-2">
              <button
                onClick={() => onExport('pdf')}
                type="button"
                className="px-3.5 py-2 bg-rose-50 border border-rose-200 text-rose-700 hover:bg-rose-100 rounded-xl font-bold flex items-center gap-1.5 text-xs transition-all shadow-xs active:scale-95"
                title="تصدير إلى ملف PDF"
              >
                <Download className="w-3.5 h-3.5" />
                <span>PDF</span>
              </button>
              <button
                onClick={() => onExport('excel')}
                type="button"
                className="px-3.5 py-2 bg-emerald-50 border border-emerald-200 text-emerald-700 hover:bg-emerald-100 rounded-xl font-bold flex items-center gap-1.5 text-xs transition-all shadow-xs active:scale-95"
                title="تصدير إلى ملف Excel"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Excel</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="flex flex-wrap items-center gap-3 pt-1">
        {/* Date Filter Dropdown */}
        <div className="relative inline-flex items-center">
          <div className="absolute inset-y-0 right-0 flex items-center pr-3 pointer-events-none text-slate-400">
            <Calendar className="w-4 h-4" />
          </div>
          <select
            value={dateRange}
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setDateRange(e.target.value)}
            className="pl-8 pr-9 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm font-bold text-slate-800 focus:bg-white focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none shadow-xs appearance-none min-w-[170px] cursor-pointer transition-all"
            aria-label="تصفية حسب التاريخ"
          >
            <option value="today">اليوم</option>
            <option value="yesterday">الأمس</option>
            <option value="week">آخر 7 أيام</option>
            <option value="month">هذا الشهر (التقويمي)</option>
            <option value="lastMonth">الشهر الماضي</option>
            <option value="year">هذا العام</option>
            <option value="all">كل الأوقات</option>
            <option value="custom">نطاق مخصص...</option>
          </select>
          <div className="absolute inset-y-0 left-0 flex items-center pl-2.5 pointer-events-none text-slate-400">
            <ChevronDown className="w-3.5 h-3.5" />
          </div>
        </div>

        {/* Custom Date Pickers */}
        {dateRange === 'custom' && (
          <div className="flex items-center gap-2 bg-slate-50 px-3 py-1.5 border border-slate-200 rounded-xl shadow-xs text-xs font-bold text-slate-700">
            <span className="text-slate-400 font-medium">من:</span>
            <input
              type="date"
              value={customStartDate || ''}
              onChange={e => setCustomStartDate?.(e.target.value)}
              className="outline-none bg-transparent text-slate-800 font-bold cursor-pointer text-xs focus:text-indigo-600"
              aria-label="تاريخ البداية"
            />
            <span className="text-slate-300">|</span>
            <span className="text-slate-400 font-medium">إلى:</span>
            <input
              type="date"
              value={customEndDate || ''}
              onChange={e => setCustomEndDate?.(e.target.value)}
              className="outline-none bg-transparent text-slate-800 font-bold cursor-pointer text-xs focus:text-indigo-600"
              aria-label="تاريخ النهاية"
            />
          </div>
        )}

        {/* Search Filter */}
        {setSearchQuery && (
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <div className="absolute inset-y-0 right-0 flex items-center pr-3 pointer-events-none text-slate-400">
              <Search className="w-4 h-4" />
            </div>
            <input
              type="text"
              value={searchQuery || ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearchQuery(e.target.value)}
              placeholder="البحث في البيانات..."
              className="w-full pl-8 pr-9 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm font-medium text-slate-800 placeholder:text-slate-400 focus:bg-white focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none shadow-xs transition-all"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute inset-y-0 left-0 flex items-center pl-2.5 text-slate-400 hover:text-slate-600"
                title="مسح البحث"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}

        {/* Extra Filters injected from parent */}
        {extraFilters}
      </div>
    </div>
  );
};
