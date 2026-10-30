import React from 'react';
import { Search, Calendar, Download, Printer, RefreshCw } from 'lucide-react';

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
    <div className="bg-slate-50 border-b border-slate-200 p-5 flex flex-col gap-4">
      {/* Header & Actions */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-black text-slate-800">{title}</h2>
          <p className="text-sm font-medium text-slate-500">{description}</p>
        </div>
        <div className="flex items-center gap-2">
          {onPrint && (
            <button
              onClick={onPrint}
              className="p-2.5 bg-white border border-slate-300 rounded-xl text-slate-600 hover:bg-slate-50 transition-colors shadow-sm"
              title="طباعة التقرير"
            >
              <Printer className="w-5 h-5" />
            </button>
          )}
          {onRefresh && (
            <button
              onClick={onRefresh}
              disabled={isRefreshing}
              className="p-2.5 bg-indigo-50 border border-indigo-200 rounded-xl text-indigo-600 hover:bg-indigo-100 transition-colors shadow-sm disabled:opacity-50"
              title="تحديث البيانات"
            >
              <RefreshCw className={`w-5 h-5 ${isRefreshing ? 'animate-spin' : ''}`} />
            </button>
          )}
          {onExport && (
            <div className="flex items-center gap-2">
              <button
                onClick={() => onExport('pdf')}
                className="px-4 py-2.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 font-bold flex items-center gap-2 hover:bg-rose-100 transition-colors shadow-sm"
              >
                <Download className="w-5 h-5" />
                PDF
              </button>
              <button
                onClick={() => onExport('excel')}
                className="px-4 py-2.5 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-700 font-bold flex items-center gap-2 hover:bg-emerald-100 transition-colors shadow-sm"
              >
                <Download className="w-5 h-5" />
                Excel
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        {/* Date Filter */}
        <div className="relative">
          <div className="absolute inset-y-0 right-0 flex items-center pr-3 pointer-events-none">
            <Calendar className="w-5 h-5 text-slate-400" />
          </div>
          <select
            value={dateRange}
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setDateRange(e.target.value)}
            className="pl-4 pr-10 py-2.5 bg-white border border-slate-300 rounded-xl text-sm font-bold text-slate-700 focus:ring-2 focus:ring-indigo-500 outline-none shadow-sm appearance-none min-w-[160px]"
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
        </div>

        {/* Custom Date Pickers */}
        {dateRange === 'custom' && (
          <div className="flex items-center gap-2 bg-white px-3 py-2 border border-slate-300 rounded-xl shadow-sm text-sm font-bold text-slate-700">
            <span className="text-slate-400 text-xs font-semibold">من:</span>
            <input
              type="date"
              value={customStartDate || ''}
              onChange={e => setCustomStartDate?.(e.target.value)}
              className="outline-none bg-transparent text-slate-700 text-xs font-bold cursor-pointer"
              aria-label="تاريخ البداية"
            />
            <span className="text-slate-400 text-xs font-semibold">إلى:</span>
            <input
              type="date"
              value={customEndDate || ''}
              onChange={e => setCustomEndDate?.(e.target.value)}
              className="outline-none bg-transparent text-slate-700 text-xs font-bold cursor-pointer"
              aria-label="تاريخ النهاية"
            />
          </div>
        )}

        {/* Search Filter */}
        {setSearchQuery && (
          <div className="relative flex-1 min-w-[200px] max-w-md">
            <div className="absolute inset-y-0 right-0 flex items-center pr-3 pointer-events-none">
              <Search className="w-5 h-5 text-slate-400" />
            </div>
            <input
              type="text"
              value={searchQuery || ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearchQuery(e.target.value)}
              placeholder="البحث في التقرير..."
              className="w-full pl-4 pr-10 py-2.5 bg-white border border-slate-300 rounded-xl text-sm font-bold text-slate-700 focus:ring-2 focus:ring-indigo-500 outline-none shadow-sm"
            />
          </div>
        )}

        {/* Extra Filters injected from parent */}
        {extraFilters}
      </div>
    </div>
  );
};
