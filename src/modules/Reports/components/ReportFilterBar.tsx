import React from 'react';
import {
  Search,
  Calendar,
  Download,
  Printer,
  RefreshCw,
  ChevronDown,
  X,
  TrendingUp,
  Receipt,
  AlertOctagon,
  Activity,
  Sparkles,
} from 'lucide-react';

export interface ReportFilterBarProps {
  title?: string;
  description?: string;
  activeTab?: 'reports' | 'invoices' | 'lowStock' | 'audit' | 'ai';
  setActiveTab?: (tab: 'reports' | 'invoices' | 'lowStock' | 'audit' | 'ai') => void;
  canViewAudit?: boolean;
  lowStockCount?: number;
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
  children?: React.ReactNode;
}

export const ReportFilterBar = ({
  title,
  description,
  activeTab,
  setActiveTab,
  canViewAudit = true,
  lowStockCount = 0,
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
  isRefreshing = false,
  extraFilters,
  children,
}: ReportFilterBarProps) => {
  return (
    <header className="bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800 px-4 py-2 sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 shadow-2xs no-print">
      {/* Right side (RTL): Navigation Tabs or Title */}
      <div className="flex items-center gap-2">
        {activeTab && setActiveTab ? (
          <nav
            className="flex items-center gap-1 bg-slate-100/90 dark:bg-slate-800 p-1 rounded-2xl border border-slate-200/60 dark:border-slate-700 overflow-x-auto"
            aria-label="أقسام التقارير"
          >
            <button
              type="button"
              onClick={() => setActiveTab('reports')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap active:scale-95 ${
                activeTab === 'reports'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-white/60 dark:hover:bg-slate-700'
              }`}
            >
              <TrendingUp className="w-3.5 h-3.5" />
              <span>التقارير المالية</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('invoices')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap active:scale-95 ${
                activeTab === 'invoices'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-white/60 dark:hover:bg-slate-700'
              }`}
            >
              <Receipt className="w-3.5 h-3.5" />
              <span>سجل الفواتير والمبيعات</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('lowStock')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap active:scale-95 ${
                activeTab === 'lowStock'
                  ? 'bg-amber-600 text-white shadow-xs'
                  : 'text-amber-800 dark:text-amber-300 hover:bg-amber-100/60 dark:hover:bg-amber-950/50'
              }`}
            >
              <AlertOctagon
                className={`w-3.5 h-3.5 ${activeTab === 'lowStock' ? 'text-white' : 'text-amber-600 dark:text-amber-400'}`}
              />
              <span>نواقص المخزون</span>
              {lowStockCount > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
                    activeTab === 'lowStock' ? 'bg-white text-amber-700' : 'bg-amber-500 text-white'
                  }`}
                >
                  {lowStockCount}
                </span>
              )}
            </button>

            {canViewAudit && (
              <button
                type="button"
                onClick={() => setActiveTab('audit')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap active:scale-95 ${
                  activeTab === 'audit'
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-white/60 dark:hover:bg-slate-700'
                }`}
              >
                <Activity className="w-3.5 h-3.5" />
                <span>سجل النشاطات</span>
              </button>
            )}

            {/* AI tab hidden per REPORTS-FIX-1 (hide UI only; do not delete code) */}
            {import.meta.env.VITE_SHOW_AI_REPORTS === 'true' && (
              <button
                type="button"
                onClick={() => setActiveTab('ai')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap active:scale-95 ${
                  activeTab === 'ai'
                    ? 'bg-purple-600 text-white shadow-xs'
                    : 'text-purple-700 dark:text-purple-300 hover:bg-purple-100/60 dark:hover:bg-purple-950/50'
                }`}
              >
                <Sparkles
                  className={`w-3.5 h-3.5 ${activeTab === 'ai' ? 'text-white' : 'text-purple-400'}`}
                />
                <span>التحليلات الذكية (AI)</span>
              </button>
            )}
          </nav>
        ) : title ? (
          <div>
            <h2 className="text-base font-black text-slate-900 dark:text-white tracking-tight">
              {title}
            </h2>
            {description && (
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {description}
              </p>
            )}
          </div>
        ) : null}
      </div>

      {/* Left side (RTL): Date Filter & Action Tools */}
      <div className="flex flex-wrap items-center gap-2">
        {/* Date Filter Dropdown */}
        <div className="relative inline-flex items-center">
          <div className="absolute inset-y-0 right-0 flex items-center pr-2.5 pointer-events-none text-slate-400">
            <Calendar className="w-3.5 h-3.5" />
          </div>
          <select
            value={dateRange}
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setDateRange(e.target.value)}
            className="pl-7 pr-8 py-1.5 bg-slate-100/80 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200/80 dark:border-slate-700 rounded-xl text-xs font-bold text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-800 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none shadow-2xs appearance-none min-w-[145px] cursor-pointer transition-all"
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
          <div className="absolute inset-y-0 left-0 flex items-center pl-2 pointer-events-none text-slate-400">
            <ChevronDown className="w-3 h-3" />
          </div>
        </div>

        {/* Custom Date Pickers */}
        {dateRange === 'custom' && (
          <div className="flex items-center gap-1.5 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xs text-xs font-bold text-slate-700 dark:text-slate-200">
            <span className="text-slate-400 font-medium text-[11px]">من:</span>
            <input
              type="date"
              value={customStartDate || ''}
              onChange={e => setCustomStartDate?.(e.target.value)}
              className="outline-none bg-transparent text-slate-800 dark:text-white font-bold cursor-pointer text-xs focus:text-indigo-600 dark:focus:text-indigo-400"
              aria-label="تاريخ البداية"
            />
            <span className="text-slate-300 dark:text-slate-600">|</span>
            <span className="text-slate-400 font-medium text-[11px]">إلى:</span>
            <input
              type="date"
              value={customEndDate || ''}
              onChange={e => setCustomEndDate?.(e.target.value)}
              className="outline-none bg-transparent text-slate-800 dark:text-white font-bold cursor-pointer text-xs focus:text-indigo-600 dark:focus:text-indigo-400"
              aria-label="تاريخ النهاية"
            />
          </div>
        )}

        {/* Optional Search Query Input */}
        {setSearchQuery && (
          <div className="relative min-w-[150px] max-w-[200px]">
            <div className="absolute inset-y-0 right-0 flex items-center pr-2.5 pointer-events-none text-slate-400">
              <Search className="w-3.5 h-3.5" />
            </div>
            <input
              type="text"
              value={searchQuery || ''}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearchQuery(e.target.value)}
              placeholder="البحث في البيانات..."
              className="w-full pl-7 pr-8 py-1.5 bg-slate-100/80 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 rounded-xl text-xs font-medium text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:bg-white dark:focus:bg-slate-900 focus:ring-2 focus:ring-indigo-500 outline-none shadow-2xs transition-all"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute inset-y-0 left-0 flex items-center pl-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                title="مسح البحث"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        )}

        {/* Action Group: Refresh & Print */}
        <div className="flex items-center gap-1.5 border-r border-slate-200/80 dark:border-slate-700 pr-2 mr-0.5">
          {onRefresh && (
            <button
              onClick={onRefresh}
              disabled={isRefreshing}
              type="button"
              className="p-1.5 bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200/80 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 rounded-xl transition-all shadow-2xs disabled:opacity-50 flex items-center gap-1 text-xs font-bold active:scale-95"
              title="تحديث البيانات"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 ${isRefreshing ? 'animate-spin' : ''}`}
              />
              <span className="hidden xl:inline text-xs">تحديث</span>
            </button>
          )}

          {onPrint && (
            <button
              onClick={onPrint}
              type="button"
              className="p-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 hover:text-slate-900 dark:hover:text-white rounded-xl transition-all shadow-2xs flex items-center gap-1 text-xs font-bold active:scale-95"
              title="طباعة التقرير"
            >
              <Printer className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
              <span className="hidden xl:inline text-xs">طباعة</span>
            </button>
          )}
        </div>

        {/* Export Buttons */}
        {onExport && (
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => onExport('pdf')}
              type="button"
              className="px-2.5 py-1.5 bg-rose-50 dark:bg-rose-950/40 border border-rose-200/80 dark:border-rose-800 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/60 rounded-xl font-bold flex items-center gap-1 text-xs transition-all shadow-2xs active:scale-95"
              title="تصدير إلى ملف PDF"
            >
              <Download className="w-3 h-3" />
              <span>PDF</span>
            </button>
            <button
              onClick={() => onExport('excel')}
              type="button"
              className="px-2.5 py-1.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 rounded-xl font-bold flex items-center gap-1 text-xs transition-all shadow-2xs active:scale-95"
              title="تصدير إلى ملف Excel"
            >
              <Download className="w-3 h-3" />
              <span>Excel</span>
            </button>
          </div>
        )}

        {extraFilters}
        {children}
      </div>
    </header>
  );
};
