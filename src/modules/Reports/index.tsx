import React, { useState, useMemo } from 'react';
import {
  Activity,
  DollarSign,
  TrendingUp,
  ShoppingCart,
  PackageMinus,
  AlertCircle,
  AlertTriangle,
  RefreshCw,
  Package,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';

import { Card } from '../../shared/components/ui/Card';
import { ReportFilterBar } from './components/ReportFilterBar';

// /api/reports/* return DINARS (not cents) - use formatDZD, never money()
import { formatDZD, formatDZDPlain, num } from '../../shared/utils/format';
import { useReport } from '../../hooks/useReport';
import {
  fetchSummary,
  fetchValuation,
  fetchMovements,
  fetchTopProducts,
  fetchLowStock,
  fetchErpDocuments,
} from '../../api/reports';
import type { TopProducts, Valuation } from '../../schemas/reports';
import { exportToExcel, exportToPDF } from './utils/exportReports';
import { computeAlgiersQuickRange, getAlgiersDateKey } from './utils/algiersDateRanges';
import { useStore } from '../../store/useStore';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';
import { OutboxManagerModal } from '../../components/OutboxManagerModal';
import { LowStockRadar } from './components/LowStockRadar';
import { PaymentMethodsChart } from './components/PaymentMethodsChart';
import { DailySalesTrendChart } from './components/DailySalesTrendChart';
import { CashierPerformanceCard } from './components/CashierPerformanceCard';
import { AuditLogsTab } from './components/AuditLogsTab';
import { AIInsightsTab } from './components/AIInsightsTab';
import { InvoicesTab } from './components/InvoicesTab';
import { HourlySalesDistributionChart } from './components/HourlySalesDistributionChart';
import { ExpenseBreakdownCard } from './components/ExpenseBreakdownCard';
import { ReceivablesPayablesCard } from './components/ReceivablesPayablesCard';
import { DeadStockCard } from './components/DeadStockCard';

// --- SHARED UI PRIMITIVES ---

const SkeletonCard = ({ className = '' }: { className?: string }) => (
  <Card className={`p-5 !rounded-3xl animate-pulse bg-slate-100 dark:bg-slate-800 ${className}`}>
    <div className="h-4 bg-slate-200 dark:bg-slate-700 rounded w-1/3 mb-4"></div>
    <div className="h-8 bg-slate-200 dark:bg-slate-700 rounded w-1/2 mb-2"></div>
    <div className="h-3 bg-slate-200 dark:bg-slate-700 rounded w-1/4"></div>
  </Card>
);

const EmptyState = ({
  icon: Icon,
  title,
  subtitle,
}: {
  icon: React.ElementType;
  title: string;
  subtitle: string;
}) => (
  <div className="flex flex-col items-center justify-center p-8 text-center bg-slate-50/50 dark:bg-slate-900/50 rounded-2xl border border-dashed border-slate-200 dark:border-slate-700">
    <Icon className="w-12 h-12 text-slate-300 dark:text-slate-600 mb-3" />
    <h3 className="text-slate-700 dark:text-slate-200 font-bold mb-1">{title}</h3>
    <p className="text-slate-500 dark:text-slate-400 text-sm">{subtitle}</p>
  </div>
);

const ErrorState = ({ message, onRetry }: { message: string; onRetry: () => void }) => (
  <div className="flex flex-col items-center justify-center p-6 bg-rose-50 dark:bg-rose-950/30 rounded-2xl border border-rose-100 dark:border-rose-900">
    <AlertCircle className="w-10 h-10 text-rose-500 mb-3" />
    <p className="text-rose-700 dark:text-rose-300 font-medium text-sm mb-4">{message}</p>
    <button
      type="button"
      onClick={onRetry}
      className="flex items-center justify-center gap-2 px-4 py-2.5 font-bold rounded-xl transition-all active:scale-95 bg-white dark:bg-slate-800 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800 hover:bg-rose-50 dark:hover:bg-rose-950/50"
    >
      <RefreshCw className="w-4 h-4" /> إعادة المحاولة
    </button>
  </div>
);

// --- MAIN PAGE ---

export default function ReportsPage({
  lang = 'ar',
  initialSubTab,
}: {
  lang?: 'ar' | 'fr';
  initialSubTab?: string;
}) {
  const currentUser = useStore(state => state.currentUser);
  const roleName = currentUser?.role?.name;

  const [datePreset, setDatePreset] = useState('today');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [topSortBy, setTopSortBy] = useState<'profit' | 'revenue' | 'qty'>('profit');
  const [activeTab, setActiveTab] = useState<'reports' | 'invoices' | 'lowStock' | 'audit' | 'ai'>(
    () => {
      if (initialSubTab === 'invoices') return 'invoices';
      if (initialSubTab === 'lowStock') return 'lowStock';
      if (initialSubTab === 'ai') return 'ai';
      if (initialSubTab === 'audit' && (!roleName || roleName === 'admin')) return 'audit';
      return 'reports';
    }
  );
  const [showOutboxModal, setShowOutboxModal] = useState(false);
  const [prevInitialSubTab, setPrevInitialSubTab] = useState(initialSubTab);

  if (initialSubTab !== prevInitialSubTab) {
    setPrevInitialSubTab(initialSubTab);
    if (
      initialSubTab === 'invoices' ||
      initialSubTab === 'lowStock' ||
      initialSubTab === 'reports' ||
      initialSubTab === 'ai' ||
      (initialSubTab === 'audit' && (!roleName || roleName === 'admin'))
    ) {
      setActiveTab(initialSubTab);
    }
  }

  // Convert preset to absolute YYYY-MM-DD in Africa/Algiers timezone, avoiding premature
  // unbounded queries while the user is still filling a custom range.
  const isCustomRangeIncomplete =
    datePreset === 'custom' && (!customStart || !customEnd || customStart > customEnd);
  const [committedFilters, setCommittedFilters] = useState(() =>
    computeAlgiersQuickRange('today', new Date(), '', '')
  );
  const nextRangeKey = `${datePreset}|${customStart}|${customEnd}`;
  const [prevRangeKey, setPrevRangeKey] = useState(`today||`);

  if (nextRangeKey !== prevRangeKey) {
    setPrevRangeKey(nextRangeKey);
    if (!isCustomRangeIncomplete) {
      setCommittedFilters(computeAlgiersQuickRange(datePreset, new Date(), customStart, customEnd));
    }
  }
  const filters = committedFilters;

  // Data fetching hooks
  const sum = useReport(fetchSummary, filters);
  // Static valuation params so it does not change with date range (الرصيد الآن)
  const staticValFilters = useMemo(() => ({ from: '', to: '' }), []);
  const val = useReport(fetchValuation, staticValFilters);
  const mov = useReport(fetchMovements, filters);
  const topFilters = useMemo(() => ({ ...filters, sortBy: topSortBy }), [filters, topSortBy]);
  const top = useReport(fetchTopProducts, topFilters);
  const lowStock = useReport(fetchLowStock, filters);
  const docsReport = useReport(fetchErpDocuments, filters);

  const movementChartData = useMemo(() => {
    if (mov.data?.aggregatedProducts && mov.data.aggregatedProducts.length > 0) {
      return mov.data.aggregatedProducts;
    }
    const map = new Map<string, { productName: string; qty_change: number }>();
    for (const m of mov.data?.movements || []) {
      const key = m.product_id || m.productName;
      const existing = map.get(key) || { productName: m.productName, qty_change: 0 };
      existing.qty_change += m.qty_change;
      map.set(key, existing);
    }
    return Array.from(map.values())
      .sort((a, b) => Math.abs(b.qty_change) - Math.abs(a.qty_change))
      .slice(0, 10);
  }, [mov.data]);

  const documents = useMemo(
    () => (Array.isArray(docsReport.data) ? docsReport.data : []),
    [docsReport.data]
  );
  const loadingDocs = docsReport.isLoading;

  const filteredDocs = useMemo(() => {
    if (!Array.isArray(documents)) return [];
    if (!filters?.from || !filters?.to) return documents;
    return documents.filter(d => {
      const day = getAlgiersDateKey(d.date);
      return day >= filters.from && day <= filters.to;
    });
  }, [documents, filters]);

  const pendingOps = useLiveQuery(() => db.outbox.count(), [], 0);

  const handleRefresh = () => {
    sum.refetch();
    val.refetch();
    mov.refetch();
    top.refetch();
    lowStock.refetch();
    docsReport.refetch();
  };

  const isRefreshing =
    sum.isLoading ||
    val.isLoading ||
    mov.isLoading ||
    top.isLoading ||
    lowStock.isLoading ||
    loadingDocs;

  const handleExport = (type: 'excel' | 'pdf') => {
    const dateRangeText = `${filters.from} إلى ${filters.to}`;
    const data = {
      summary: sum.data
        ? {
            revenue: sum.data.revenue,
            transactions: sum.data.salesCount,
            grossProfit: sum.data.grossProfit ?? sum.data.profit,
            netProfit: sum.data.netProfit ?? 0,
            expenses: sum.data.expenses ?? 0,
            returnsTotal: sum.data.returnsTotal ?? 0,
          }
        : undefined,
      topProducts: top.data?.items,
      movements: mov.data?.movements,
      valuation: val.data || undefined,
      lowStock: lowStock.data?.items,
    };

    if (type === 'excel') {
      exportToExcel(data, dateRangeText);
    } else {
      exportToPDF(data, dateRangeText);
    }
  };

  if (roleName === 'cashier') {
    return (
      <div
        className="flex flex-col items-center justify-center h-full p-8 text-center bg-slate-50 dark:bg-slate-900"
        dir={lang === 'ar' ? 'rtl' : 'ltr'}
      >
        <div className="p-6 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 rounded-3xl max-w-md shadow-xs">
          <AlertTriangle className="w-12 h-12 text-rose-500 mx-auto mb-3" />
          <h2 className="text-lg font-black text-slate-800 dark:text-white mb-1">
            غير مصرح بالدخول
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            عذراً، الوصول إلى صفحة التقارير متاح للمشرف والمدير فقط.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      className="flex flex-col h-full bg-slate-50 dark:bg-slate-900 report-container"
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
    >
      {/* Offline Pending Ops Banner */}
      {pendingOps > 0 && (
        <div className="no-print bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800 px-5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-amber-800 dark:text-amber-200 flex-shrink-0">
          <div className="flex items-center gap-3">
            <AlertCircle className="w-5 h-5 flex-shrink-0 text-amber-600 dark:text-amber-400" />
            <p className="text-sm font-medium">
              تنبيه: توجد {pendingOps} حركات غير متزامنة (Offline). الأرقام المعروضة حالياً قد لا
              تشمل العمليات قيد الانتظار.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowOutboxModal(true)}
            className="px-3.5 py-1.5 bg-amber-200 dark:bg-amber-900/60 hover:bg-amber-300 dark:hover:bg-amber-800 text-amber-900 dark:text-amber-100 rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-1.5"
          >
            <span>عرض وإدارة الحركات</span>
          </button>
        </div>
      )}

      {/* Unified Compact Ribbon Header (Sticky 50px) */}
      <ReportFilterBar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        canViewAudit={roleName === 'admin'}
        lowStockCount={lowStock.data?.items?.length || 0}
        dateRange={datePreset}
        setDateRange={setDatePreset}
        customStartDate={customStart}
        setCustomStartDate={setCustomStart}
        customEndDate={customEnd}
        setCustomEndDate={setCustomEnd}
        onRefresh={handleRefresh}
        isRefreshing={isRefreshing}
        onPrint={() => window.print()}
        onExport={activeTab === 'reports' ? handleExport : undefined}
      />

      {/* Fluid Content Area */}
      <div className="flex-1">
        {activeTab === 'invoices' ? (
          <div className="p-4 md:p-6">
            <InvoicesTab filters={filters} />
          </div>
        ) : activeTab === 'lowStock' ? (
          <div className="p-4 md:p-6">
            <LowStockRadar
              items={lowStock.data?.items || []}
              isLoading={lowStock.isLoading}
              error={lowStock.error}
              onRefresh={lowStock.refetch}
            />
          </div>
        ) : activeTab === 'audit' ? (
          <div className="p-4 md:p-6">
            <AuditLogsTab />
          </div>
        ) : activeTab === 'ai' ? (
          <div className="p-4 md:p-6">
            <AIInsightsTab />
          </div>
        ) : (
          <div className="p-4 md:p-6 space-y-6">
            {/* Natural Scrolling Content Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-200/70 dark:border-slate-800">
              <div>
                <h2 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white tracking-tight flex items-center gap-2">
                  <TrendingUp className="w-6 h-6 text-indigo-600 dark:text-indigo-400" />
                  <span>التقارير التحليلية</span>
                </h2>
                <p className="text-xs sm:text-sm font-medium text-slate-500 dark:text-slate-400 mt-0.5">
                  نظرة عامة ومفصلة من الخادم
                </p>
              </div>
              <div className="flex items-center gap-2 text-xs font-bold text-slate-500 dark:text-slate-300 bg-slate-100/80 dark:bg-slate-800 px-3 py-1.5 rounded-xl border border-slate-200/60 dark:border-slate-700 w-fit">
                <span>الفترة:</span>
                <span className="text-indigo-700 dark:text-indigo-400 font-mono">
                  {filters.from}
                </span>
                <span>إلى</span>
                <span className="text-indigo-700 dark:text-indigo-400 font-mono">{filters.to}</span>
              </div>
            </div>

            {/* linesWithoutCost warning */}
            {sum.data && (sum.data.linesWithoutCost ?? 0) > 0 && (
              <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 px-5 py-3 rounded-2xl flex items-center gap-3 text-amber-900 dark:text-amber-200 font-bold text-sm">
                <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 flex-shrink-0" />
                <p>
                  تنبيه: يوجد {sum.data.linesWithoutCost} بند بيع بدون تكلفة شراء مسجلة في هذه
                  الفترة — قد يؤدي لتضخيم هامش الربح المحسوب.
                </p>
              </div>
            )}

            {/* 1) KPI Cards */}
            {sum.error ? (
              <ErrorState message={sum.error} onRetry={sum.refetch} />
            ) : sum.isLoading || !sum.data ? (
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <SkeletonCard />
                <SkeletonCard />
                <SkeletonCard />
                <SkeletonCard />
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <Card className="p-5 !rounded-3xl relative overflow-hidden group">
                  <div className="flex justify-between items-start mb-2">
                    <p className="text-sm font-bold text-slate-500 dark:text-slate-400">المبيعات</p>
                    <div className="p-2 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 rounded-xl">
                      <DollarSign className="w-5 h-5" />
                    </div>
                  </div>
                  <h3 className="text-3xl font-black text-slate-800 dark:text-white">
                    {formatDZDPlain(sum.data.revenue)}
                  </h3>
                  <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">
                    إجمالي الإيرادات الصافية
                  </p>
                </Card>

                <Card className="p-5 !rounded-3xl relative overflow-hidden group">
                  <div className="flex justify-between items-start mb-2">
                    <p className="text-sm font-bold text-slate-500 dark:text-slate-400">
                      عدد المعاملات
                    </p>
                    <div className="p-2 bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 rounded-xl">
                      <ShoppingCart className="w-5 h-5" />
                    </div>
                  </div>
                  <h3 className="text-3xl font-black text-slate-800 dark:text-white">
                    {num(sum.data.salesCount)}
                  </h3>
                  <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">عملية بيع مسجلة</p>
                </Card>

                <Card className="p-5 !rounded-3xl relative overflow-hidden group">
                  <div className="flex justify-between items-start mb-2">
                    <p className="text-sm font-bold text-slate-500 dark:text-slate-400">الأرباح</p>
                    <div className="p-2 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 rounded-xl">
                      <TrendingUp className="w-5 h-5" />
                    </div>
                  </div>
                  <h3 className="text-3xl font-black text-slate-800 dark:text-white">
                    {formatDZDPlain(sum.data.grossProfit ?? sum.data.profit)}
                  </h3>
                  <p className="text-xs text-emerald-600 dark:text-emerald-400 font-bold mt-1">
                    مجمل الربح (الهامش: {sum.data.marginPercent ?? 0}%)
                  </p>
                  {sum.data.expenses && sum.data.expenses > 0 ? (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 font-bold mt-0.5">
                      صافي بعد المصاريف: {formatDZDPlain(sum.data.netProfit ?? 0)}
                    </p>
                  ) : null}
                </Card>

                <Card className="p-5 !rounded-3xl relative overflow-hidden group">
                  <div className="flex justify-between items-start mb-2">
                    <p className="text-sm font-bold text-slate-500 dark:text-slate-400">
                      المرتجعات
                    </p>
                    <div className="p-2 bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 rounded-xl">
                      <PackageMinus className="w-5 h-5" />
                    </div>
                  </div>
                  <h3 className="text-3xl font-black text-rose-600 dark:text-rose-400">
                    {formatDZDPlain(sum.data.returnsTotal)}
                  </h3>
                  <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">قيمة المرتجعات</p>
                </Card>
              </div>
            )}

            {/* Custom range validation hint when incomplete */}
            {isCustomRangeIncomplete && (
              <div className="no-print bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-2xl px-4 py-3 text-xs font-bold text-amber-800 dark:text-amber-200 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>
                  {customStart && customEnd && customStart > customEnd
                    ? 'تاريخ البداية يجب أن يكون قبل أو مساوياً لتاريخ النهاية.'
                    : 'يرجى تحديد تاريخ البداية وتاريخ النهاية لعرض نتائج الفترة المخصصة.'}
                </span>
              </div>
            )}

            {/* 2) Charts & Detailed Analytics Grid */}
            {!loadingDocs && docsReport.error && (
              <ErrorState message={docsReport.error} onRetry={docsReport.refetch} />
            )}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Daily Sales Trend Chart */}
              <DailySalesTrendChart documents={filteredDocs} isLoading={loadingDocs} />

              {/* Hourly Sales & Peak Hours Distribution Chart */}
              <HourlySalesDistributionChart documents={filteredDocs} isLoading={loadingDocs} />

              {/* Payment Methods Mix Chart */}
              <PaymentMethodsChart documents={filteredDocs} isLoading={loadingDocs} />

              {/* Expense Breakdown & Net Profit Structure */}
              <ExpenseBreakdownCard
                grossProfit={sum.data?.grossProfit ?? sum.data?.profit ?? 0}
                totalExpenses={sum.data?.expenses}
                netProfit={sum.data?.netProfit}
                filters={filters}
              />

              {/* Receivables & Payables Financial Position */}
              <ReceivablesPayablesCard />

              {/* Cashier & Shifts Productivity */}
              <CashierPerformanceCard documents={filteredDocs} isLoading={loadingDocs} />

              {/* Dead Stock & Frozen Capital Analysis */}
              <DeadStockCard documents={filteredDocs} filters={filters} />

              {/* Inventory Valuation - الرصيد الآن */}
              <Card className="p-6 !rounded-3xl flex flex-col min-h-[350px]">
                <h3 className="font-bold text-slate-800 dark:text-white text-lg mb-4">
                  الرصيد الآن
                </h3>
                {val.error ? (
                  <ErrorState message={val.error} onRetry={val.refetch} />
                ) : val.isLoading || !val.data ? (
                  <div className="space-y-3 flex-1">
                    <SkeletonCard className="!shadow-none border border-slate-100 dark:border-slate-700" />
                  </div>
                ) : !val.data.byCategory || Object.keys(val.data.byCategory).length === 0 ? (
                  <EmptyState
                    icon={Package}
                    title="لا توجد بيانات"
                    subtitle="لا توجد بيانات للرصيد الآن"
                  />
                ) : (
                  <div className="flex-1 flex flex-col">
                    <div className="overflow-x-auto max-h-[320px] overflow-y-auto border border-slate-200 dark:border-slate-700 rounded-2xl relative shadow-2xs">
                      <table className="w-full text-sm text-right">
                        <thead className="bg-slate-100 dark:bg-slate-900/60 text-slate-700 dark:text-slate-300 sticky top-0 z-10 shadow-xs border-b border-slate-200 dark:border-slate-700 text-xs">
                          <tr>
                            <th className="px-4 py-3 font-bold">الفئة</th>
                            <th className="px-4 py-3 font-bold text-center">الكمية</th>
                            <th className="px-4 py-3 font-bold">القيمة</th>
                            <th className="px-4 py-3 font-bold text-center">النسبة</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                          {Object.entries(val.data.byCategory || {}).map(
                            ([cat, stat]: [string, Valuation['byCategory'][string]]) => {
                              const pct =
                                val.data && val.data.totalValue > 0
                                  ? Math.round((stat.value / val.data.totalValue) * 100)
                                  : 0;
                              return (
                                <tr
                                  key={cat}
                                  className="border-t border-slate-100 dark:border-slate-700 hover:bg-slate-50/70 dark:hover:bg-slate-700/50 transition-colors"
                                >
                                  <td className="px-4 py-3 font-bold text-slate-800 dark:text-white">
                                    {cat}
                                  </td>
                                  <td className="px-4 py-3 text-center text-slate-600 dark:text-slate-300 font-mono">
                                    {num(stat.qty)}
                                  </td>
                                  <td className="px-4 py-3 font-medium text-slate-700 dark:text-slate-200">
                                    {formatDZD(stat.value)}
                                  </td>
                                  <td className="px-4 py-3 text-center">
                                    <span className="px-2 py-0.5 rounded-md text-xs font-bold bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300">
                                      {pct}%
                                    </span>
                                  </td>
                                </tr>
                              );
                            }
                          )}
                        </tbody>
                        <tfoot className="bg-slate-100 dark:bg-slate-900/80 font-bold sticky bottom-0 z-10 border-t-2 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white text-xs">
                          <tr>
                            <td className="px-4 py-3">الإجمالي</td>
                            <td className="px-4 py-3 text-center">{num(val.data.totalQty)}</td>
                            <td className="px-4 py-3 text-indigo-700 dark:text-indigo-400 font-black">
                              {formatDZD(val.data.totalValue)}
                            </td>
                            <td className="px-4 py-3 text-center">100%</td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </div>
                )}
              </Card>

              {/* 3) Stock Movements Chart */}
              <Card className="p-6 !rounded-3xl flex flex-col min-h-[350px]">
                <h3 className="font-bold text-slate-800 dark:text-white text-lg mb-4">
                  حركات المخزون
                </h3>
                {mov.error ? (
                  <ErrorState message={mov.error} onRetry={mov.refetch} />
                ) : mov.isLoading || !mov.data ? (
                  <div className="space-y-3 flex-1">
                    <SkeletonCard className="!shadow-none border border-slate-100 dark:border-slate-700" />
                  </div>
                ) : !mov.data.movements || mov.data.movements.length === 0 ? (
                  <EmptyState
                    icon={Activity}
                    title="لا توجد حركات"
                    subtitle="لم يتم تسجيل حركات مخزون بهذه الفترة"
                  />
                ) : (
                  <div className="flex-1 h-64 w-full" dir="ltr">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={movementChartData}>
                        <CartesianGrid
                          strokeDasharray="3 3"
                          vertical={false}
                          stroke="#94a3b8"
                          strokeOpacity={0.22}
                        />
                        <XAxis
                          dataKey="productName"
                          tick={{ fontSize: 11, fill: '#64748b' }}
                          tickFormatter={(val: string) =>
                            val.length > 10 ? val.substring(0, 9) + '…' : val
                          }
                        />
                        <YAxis tick={{ fontSize: 12, fill: '#64748b' }} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#ffffff',
                            color: '#0f172a',
                            borderRadius: '12px',
                            border: 'none',
                            boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)',
                          }}
                          labelFormatter={(label: React.ReactNode) =>
                            `المنتج: ${String(label ?? '')}`
                          }
                        />
                        <Legend />
                        <Bar
                          dataKey="qty_change"
                          name="التغير"
                          fill="#818cf8"
                          radius={[4, 4, 0, 0]}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </Card>

              {/* 4) Top Products */}
              <Card className="p-6 !rounded-3xl lg:col-span-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                  <h3 className="font-bold text-slate-800 dark:text-white text-lg">
                    أفضل المنتجات مبيعاً
                  </h3>
                  <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-xs font-bold border border-slate-200/80 dark:border-slate-700">
                    <span className="text-slate-500 dark:text-slate-400 px-2 text-[11px]">
                      ترتيب حسب:
                    </span>
                    <button
                      type="button"
                      onClick={() => setTopSortBy('profit')}
                      className={`px-2.5 py-1 rounded-lg transition-all ${
                        topSortBy === 'profit'
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-white/60 dark:hover:bg-slate-700'
                      }`}
                    >
                      الربح
                    </button>
                    <button
                      type="button"
                      onClick={() => setTopSortBy('revenue')}
                      className={`px-2.5 py-1 rounded-lg transition-all ${
                        topSortBy === 'revenue'
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-white/60 dark:hover:bg-slate-700'
                      }`}
                    >
                      الإيرادات
                    </button>
                    <button
                      type="button"
                      onClick={() => setTopSortBy('qty')}
                      className={`px-2.5 py-1 rounded-lg transition-all ${
                        topSortBy === 'qty'
                          ? 'bg-blue-600 text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-white/60 dark:hover:bg-slate-700'
                      }`}
                    >
                      الكمية
                    </button>
                  </div>
                </div>
                {top.error ? (
                  <ErrorState message={top.error} onRetry={top.refetch} />
                ) : top.isLoading || !top.data ? (
                  <div className="space-y-3">
                    <SkeletonCard className="!shadow-none border border-slate-100 dark:border-slate-700" />
                  </div>
                ) : !top.data.items || top.data.items.length === 0 ? (
                  <EmptyState
                    icon={Package}
                    title="لا توجد مبيعات"
                    subtitle="لا توجد منتجات مباعة في هذه الفترة"
                  />
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {(() => {
                      const items = top.data.items || [];
                      const getMetric = (item: TopProducts['items'][number]) =>
                        topSortBy === 'profit'
                          ? Number(item.profit || 0)
                          : topSortBy === 'qty'
                            ? Number(item.qty || 0)
                            : Number(item.revenue || 0);
                      const maxMetric = Math.max(1, ...items.map(getMetric));

                      return items.map((p: TopProducts['items'][number], i: number) => {
                        const metricPct = Math.max(
                          0,
                          Math.min(100, Math.round((getMetric(p) / maxMetric) * 100))
                        );

                        return (
                          <div
                            key={p.id || i}
                            className="flex flex-col justify-between p-4 bg-white dark:bg-slate-800 border border-slate-200/90 dark:border-slate-700 rounded-2xl hover:shadow-md transition-shadow relative overflow-hidden"
                          >
                            <div className="flex items-center justify-between mb-3">
                              <div className="flex items-center gap-3">
                                <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center font-black text-xs">
                                  #{i + 1}
                                </div>
                                <div className="min-w-0">
                                  <p
                                    className="font-bold text-sm text-slate-800 dark:text-white line-clamp-1"
                                    title={p.name}
                                  >
                                    {p.name}
                                  </p>
                                  <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                                    {num(p.qty)} مباعة
                                  </p>
                                </div>
                              </div>
                              <div className="text-left">
                                <p className="font-black text-sm text-indigo-700 dark:text-indigo-400">
                                  {formatDZD(p.revenue)}
                                </p>
                                <p className="text-xs text-emerald-600 dark:text-emerald-400 font-bold">
                                  +{formatDZD(p.profit)} ربح
                                </p>
                              </div>
                            </div>
                            {/* Mini Progress Bar */}
                            <div className="w-full bg-slate-100 dark:bg-slate-700 rounded-full h-1.5 overflow-hidden">
                              <div
                                className="bg-indigo-500 h-full rounded-full transition-all"
                                style={{ width: `${metricPct}%` }}
                              />
                            </div>
                          </div>
                        );
                      });
                    })()}
                  </div>
                )}
              </Card>
            </div>
          </div>
        )}
      </div>

      {/* Outbox Manager Modal */}
      <OutboxManagerModal
        isOpen={showOutboxModal}
        onClose={() => setShowOutboxModal(false)}
        lang={lang}
      />
    </div>
  );
}
