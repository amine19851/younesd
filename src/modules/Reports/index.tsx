import React, { useState, useMemo } from 'react';
import {
  Activity,
  DollarSign,
  TrendingUp,
  ShoppingCart,
  PackageMinus,
  AlertCircle,
  AlertTriangle,
  AlertOctagon,
  RefreshCw,
  Package,
  Receipt,
  Sparkles,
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
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/database';
import { OutboxManagerModal } from '../../components/OutboxManagerModal';
import { LowStockRadar } from './components/LowStockRadar';
import { PaymentMethodsChart } from './components/PaymentMethodsChart';
import { DailySalesTrendChart } from './components/DailySalesTrendChart';
import { CashierPerformanceCard } from './components/CashierPerformanceCard';

// --- SHARED UI PRIMITIVES ---

const SkeletonCard = ({ className = '' }: { className?: string }) => (
  <Card className={`p-5 !rounded-3xl animate-pulse bg-slate-100 ${className}`}>
    <div className="h-4 bg-slate-200 rounded w-1/3 mb-4"></div>
    <div className="h-8 bg-slate-200 rounded w-1/2 mb-2"></div>
    <div className="h-3 bg-slate-200 rounded w-1/4"></div>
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
  <div className="flex flex-col items-center justify-center p-8 text-center bg-slate-50/50 rounded-2xl border border-dashed border-slate-200">
    <Icon className="w-12 h-12 text-slate-300 mb-3" />
    <h3 className="text-slate-700 font-bold mb-1">{title}</h3>
    <p className="text-slate-500 text-sm">{subtitle}</p>
  </div>
);

const ErrorState = ({ message, onRetry }: { message: string; onRetry: () => void }) => (
  <div className="flex flex-col items-center justify-center p-6 bg-rose-50 rounded-2xl border border-rose-100">
    <AlertCircle className="w-10 h-10 text-rose-500 mb-3" />
    <p className="text-rose-700 font-medium text-sm mb-4">{message}</p>
    <button
      type="button"
      onClick={onRetry}
      className="flex items-center justify-center gap-2 px-4 py-2.5 font-bold rounded-xl transition-all active:scale-95 bg-white text-rose-600 border border-rose-200 hover:bg-rose-50"
    >
      <RefreshCw className="w-4 h-4" /> إعادة المحاولة
    </button>
  </div>
);

import { AuditLogsTab } from './components/AuditLogsTab';
import { AIInsightsTab } from './components/AIInsightsTab';
import { InvoicesTab } from './components/InvoicesTab';

// --- MAIN PAGE ---

export default function ReportsPage({
  lang = 'ar',
  initialSubTab,
}: {
  lang?: 'ar' | 'fr';
  initialSubTab?: string;
}) {
  const [datePreset, setDatePreset] = useState('today');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<'reports' | 'invoices' | 'lowStock' | 'audit' | 'ai'>(
    () => {
      if (initialSubTab === 'invoices') return 'invoices';
      if (initialSubTab === 'lowStock') return 'lowStock';
      if (initialSubTab === 'audit') return 'audit';
      if (initialSubTab === 'ai') return 'ai';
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
      initialSubTab === 'audit' ||
      initialSubTab === 'ai' ||
      initialSubTab === 'reports'
    ) {
      setActiveTab(initialSubTab);
    }
  }

  // Convert preset to absolute YYYY-MM-DD
  const filters = useMemo(() => {
    const fmt = (d: Date) => {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    };

    if (datePreset === 'custom') {
      return {
        from: customStart || '2000-01-01',
        to: customEnd || fmt(new Date()),
      };
    }

    const today = new Date();
    const toDate = new Date();
    let fromDate = new Date();

    if (datePreset === 'yesterday') {
      fromDate.setDate(today.getDate() - 1);
      toDate.setDate(today.getDate() - 1);
    } else if (datePreset === 'week') {
      fromDate.setDate(today.getDate() - 7);
    } else if (datePreset === 'month') {
      // Current calendar month (from the 1st of this month)
      fromDate = new Date(today.getFullYear(), today.getMonth(), 1);
    } else if (datePreset === 'lastMonth') {
      // Previous calendar month
      fromDate = new Date(today.getFullYear(), today.getMonth() - 1, 1);
      toDate.setDate(0); // Last day of previous month
    } else if (datePreset === 'year') {
      fromDate = new Date(today.getFullYear(), 0, 1);
    } else if (datePreset === 'all') {
      fromDate = new Date(2000, 0, 1);
    }

    return { from: fmt(fromDate), to: fmt(toDate) };
  }, [datePreset, customStart, customEnd]);

  // Data fetching hooks
  const sum = useReport(fetchSummary, filters);
  const val = useReport(fetchValuation, filters);
  const mov = useReport(fetchMovements, filters);
  const top = useReport(fetchTopProducts, filters);
  const lowStock = useReport(fetchLowStock, filters);
  const docsReport = useReport(fetchErpDocuments, filters);

  const documents = useMemo(
    () => (Array.isArray(docsReport.data) ? docsReport.data : []),
    [docsReport.data]
  );
  const loadingDocs = docsReport.isLoading;

  const filteredDocs = useMemo(() => {
    if (!Array.isArray(documents)) return [];
    if (!filters?.from || !filters?.to) return documents;
    return documents.filter(d => {
      const day = (d.date || '').slice(0, 10);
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

  return (
    <div className="flex flex-col h-full bg-slate-50" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      {pendingOps > 0 && (
        <div className="bg-amber-50 border-b border-amber-200 px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-amber-800">
          <div className="flex items-center gap-3">
            <AlertCircle className="w-5 h-5 flex-shrink-0 text-amber-600" />
            <p className="text-sm font-medium">
              تنبيه: توجد {pendingOps} حركات غير متزامنة (Offline). الأرقام المعروضة حالياً قد لا
              تشمل العمليات قيد الانتظار.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowOutboxModal(true)}
            className="px-3.5 py-1.5 bg-amber-200 hover:bg-amber-300 text-amber-900 rounded-xl text-xs font-bold transition-all shadow-sm flex items-center gap-1.5"
          >
            <span>عرض وإدارة الحركات</span>
          </button>
        </div>
      )}

      <div className="px-6 py-3 flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white no-print">
        <button
          onClick={() => setActiveTab('reports')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all shadow-xs ${
            activeTab === 'reports'
              ? 'bg-indigo-600 text-white shadow-indigo-200'
              : 'bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900 border border-slate-200'
          }`}
        >
          <TrendingUp className="w-4 h-4" />
          <span>التقارير المالية</span>
        </button>
        <button
          onClick={() => setActiveTab('invoices')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all shadow-xs ${
            activeTab === 'invoices'
              ? 'bg-indigo-600 text-white shadow-indigo-200'
              : 'bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900 border border-slate-200'
          }`}
        >
          <Receipt className="w-4 h-4" />
          <span>سجل الفواتير والمبيعات</span>
        </button>
        <button
          onClick={() => setActiveTab('lowStock')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all shadow-xs ${
            activeTab === 'lowStock'
              ? 'bg-amber-600 text-white shadow-amber-200'
              : 'bg-amber-50 text-amber-800 hover:bg-amber-100 border border-amber-200'
          }`}
        >
          <AlertOctagon className="w-4 h-4 text-amber-600" />
          <span>نواقص المخزون</span>
          {lowStock.data && lowStock.data.items.length > 0 && (
            <span className="px-1.5 py-0.5 bg-amber-500 text-white rounded-full text-[10px] font-black">
              {lowStock.data.items.length}
            </span>
          )}
        </button>
        <button
          onClick={() => setActiveTab('audit')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all shadow-xs ${
            activeTab === 'audit'
              ? 'bg-indigo-600 text-white shadow-indigo-200'
              : 'bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900 border border-slate-200'
          }`}
        >
          <Activity className="w-4 h-4" />
          <span>سجل النشاطات (Audit)</span>
        </button>
        <button
          onClick={() => setActiveTab('ai')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all shadow-xs ${
            activeTab === 'ai'
              ? 'bg-purple-600 text-white shadow-purple-200'
              : 'bg-purple-50 text-purple-700 hover:bg-purple-100 border border-purple-200'
          }`}
        >
          <Sparkles className="w-4 h-4 text-purple-400" />
          <span>التحليلات الذكية (AI)</span>
        </button>
      </div>

      {activeTab === 'invoices' ? (
        <div className="flex flex-col flex-1 overflow-hidden">
          <ReportFilterBar
            title="سجل الفواتير والمبيعات"
            description="مراجعة وتفاصيل الفواتير، طرق الدفع، الأرباح، وإلغاء/إرجاع العمليات"
            dateRange={datePreset}
            setDateRange={setDatePreset}
            customStartDate={customStart}
            setCustomStartDate={setCustomStart}
            customEndDate={customEnd}
            setCustomEndDate={setCustomEnd}
            onPrint={() => window.print()}
          />
          <div className="p-6 flex-1 overflow-auto">
            <InvoicesTab filters={filters} searchQuery={searchQuery} />
          </div>
        </div>
      ) : activeTab === 'lowStock' ? (
        <div className="p-6 flex-1 overflow-auto">
          <LowStockRadar
            items={lowStock.data?.items || []}
            isLoading={lowStock.isLoading}
            error={lowStock.error}
            onRefresh={lowStock.refetch}
          />
        </div>
      ) : activeTab === 'audit' ? (
        <div className="p-6 flex-1 overflow-auto">
          <AuditLogsTab />
        </div>
      ) : activeTab === 'ai' ? (
        <div className="p-6 flex-1 overflow-auto">
          <AIInsightsTab />
        </div>
      ) : (
        <>
          <ReportFilterBar
            title="التقارير التحليلية"
            description="نظرة عامة ومفصلة من الخادم"
            dateRange={datePreset}
            setDateRange={setDatePreset}
            customStartDate={customStart}
            setCustomStartDate={setCustomStart}
            customEndDate={customEnd}
            setCustomEndDate={setCustomEnd}
            searchQuery={searchQuery}
            setSearchQuery={setSearchQuery}
            onRefresh={handleRefresh}
            isRefreshing={isRefreshing}
            onPrint={() => window.print()}
            onExport={(type: 'excel' | 'pdf') => {
              const data = {
                summary: sum.data
                  ? { revenue: sum.data.revenue, transactions: sum.data.salesCount }
                  : undefined,
                topProducts: top.data?.items,
                movements: mov.data?.movements,
                valuation: val.data || undefined,
                lowStock: lowStock.data?.items,
              };

              if (type === 'excel') {
                exportToExcel(data, datePreset);
              } else {
                exportToPDF(data, datePreset);
              }
            }}
          />

          <div className="p-6 flex-1 overflow-auto space-y-6">
            {sum.data && (sum.data.linesWithoutCost ?? 0) > 0 && (
              <div className="bg-amber-50 border border-amber-200 px-5 py-3 rounded-2xl flex items-center gap-3 text-amber-900 font-bold text-sm">
                <AlertTriangle className="w-5 h-5 text-amber-600 flex-shrink-0" />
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
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <Card className="p-5 !rounded-3xl relative overflow-hidden group">
                  <div className="flex justify-between items-start mb-2">
                    <p className="text-sm font-bold text-slate-500">المبيعات</p>
                    <div className="p-2 bg-indigo-50 text-indigo-600 rounded-xl">
                      <DollarSign className="w-5 h-5" />
                    </div>
                  </div>
                  <h3 className="text-3xl font-black text-slate-800">
                    {formatDZDPlain(sum.data.revenue)}
                  </h3>
                  <p className="text-xs text-slate-400 mt-1">إجمالي الإيرادات الصافية</p>
                </Card>

                <Card className="p-5 !rounded-3xl relative overflow-hidden group">
                  <div className="flex justify-between items-start mb-2">
                    <p className="text-sm font-bold text-slate-500">عدد المعاملات</p>
                    <div className="p-2 bg-blue-50 text-blue-600 rounded-xl">
                      <ShoppingCart className="w-5 h-5" />
                    </div>
                  </div>
                  <h3 className="text-3xl font-black text-slate-800">{num(sum.data.salesCount)}</h3>
                  <p className="text-xs text-slate-400 mt-1">عملية بيع مسجلة</p>
                </Card>

                <Card className="p-5 !rounded-3xl relative overflow-hidden group">
                  <div className="flex justify-between items-start mb-2">
                    <p className="text-sm font-bold text-slate-500">الأرباح</p>
                    <div className="p-2 bg-emerald-50 text-emerald-600 rounded-xl">
                      <TrendingUp className="w-5 h-5" />
                    </div>
                  </div>
                  <h3 className="text-3xl font-black text-slate-800">
                    {formatDZDPlain(sum.data.grossProfit ?? sum.data.profit)}
                  </h3>
                  <p className="text-xs text-emerald-600 font-bold mt-1">
                    مجمل الربح (الهامش: {sum.data.marginPercent ?? 0}%)
                  </p>
                  {sum.data.expenses && sum.data.expenses > 0 ? (
                    <p className="text-[11px] text-slate-500 font-bold mt-0.5">
                      صافي بعد المصاريف: {formatDZDPlain(sum.data.netProfit ?? 0)}
                    </p>
                  ) : null}
                </Card>

                <Card className="p-5 !rounded-3xl relative overflow-hidden group">
                  <div className="flex justify-between items-start mb-2">
                    <p className="text-sm font-bold text-slate-500">المرتجعات</p>
                    <div className="p-2 bg-rose-50 text-rose-600 rounded-xl">
                      <PackageMinus className="w-5 h-5" />
                    </div>
                  </div>
                  <h3 className="text-3xl font-black text-rose-600">
                    {formatDZDPlain(sum.data.returnsTotal)}
                  </h3>
                  <p className="text-xs text-slate-400 mt-1">قيمة المرتجعات</p>
                </Card>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Daily Sales Trend Chart */}
              <DailySalesTrendChart documents={filteredDocs} isLoading={loadingDocs} />

              {/* Payment Methods Mix Chart */}
              <PaymentMethodsChart documents={filteredDocs} isLoading={loadingDocs} />

              {/* Cashier & Shifts Productivity */}
              <CashierPerformanceCard documents={filteredDocs} isLoading={loadingDocs} />

              {/* Inventory Valuation */}
              <Card className="p-6 !rounded-3xl flex flex-col min-h-[350px]">
                <h3 className="font-bold text-slate-800 text-lg mb-4">تقييم المخزون</h3>
                {val.error ? (
                  <ErrorState message={val.error} onRetry={val.refetch} />
                ) : val.isLoading || !val.data ? (
                  <div className="space-y-3 flex-1">
                    <SkeletonCard className="!shadow-none border border-slate-100" />
                  </div>
                ) : !val.data.byCategory || Object.keys(val.data.byCategory).length === 0 ? (
                  <EmptyState
                    icon={Package}
                    title="لا توجد بيانات"
                    subtitle="لم يتم العثور على تقييم للفترة المحددة"
                  />
                ) : (
                  <div className="flex-1 flex flex-col">
                    <div className="overflow-x-auto max-h-[320px] overflow-y-auto border border-slate-200 rounded-2xl relative shadow-2xs">
                      <table className="w-full text-sm text-right">
                        <thead className="bg-slate-100 text-slate-700 sticky top-0 z-10 shadow-xs border-b border-slate-200 text-xs">
                          <tr>
                            <th className="px-4 py-3 font-bold">الفئة</th>
                            <th className="px-4 py-3 font-bold text-center">الكمية</th>
                            <th className="px-4 py-3 font-bold">القيمة</th>
                            <th className="px-4 py-3 font-bold text-center">النسبة</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {Object.entries(val.data.byCategory || {}).map(
                            ([cat, stat]: [string, Valuation['byCategory'][string]]) => {
                              const pct =
                                val.data && val.data.totalValue > 0
                                  ? Math.round((stat.value / val.data.totalValue) * 100)
                                  : 0;
                              return (
                                <tr
                                  key={cat}
                                  className="border-t border-slate-100 hover:bg-slate-50/70 transition-colors"
                                >
                                  <td className="px-4 py-3 font-bold text-slate-800">{cat}</td>
                                  <td className="px-4 py-3 text-center text-slate-600 font-mono">
                                    {num(stat.qty)}
                                  </td>
                                  <td className="px-4 py-3 font-medium text-slate-700">
                                    {formatDZD(stat.value)}
                                  </td>
                                  <td className="px-4 py-3 text-center">
                                    <span className="px-2 py-0.5 rounded-md text-xs font-bold bg-indigo-50 text-indigo-700">
                                      {pct}%
                                    </span>
                                  </td>
                                </tr>
                              );
                            }
                          )}
                        </tbody>
                        <tfoot className="bg-slate-100 font-bold sticky bottom-0 z-10 border-t-2 border-slate-200 text-slate-900 text-xs">
                          <tr>
                            <td className="px-4 py-3">الإجمالي</td>
                            <td className="px-4 py-3 text-center">{num(val.data.totalQty)}</td>
                            <td className="px-4 py-3 text-indigo-700 font-black">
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
                <h3 className="font-bold text-slate-800 text-lg mb-4">حركات المخزون</h3>
                {mov.error ? (
                  <ErrorState message={mov.error} onRetry={mov.refetch} />
                ) : mov.isLoading || !mov.data ? (
                  <div className="space-y-3 flex-1">
                    <SkeletonCard className="!shadow-none border border-slate-100" />
                  </div>
                ) : !mov.data.movements || mov.data.movements.length === 0 ? (
                  <EmptyState
                    icon={Activity}
                    title="لا توجد حركات"
                    subtitle="لم يتم تسجيل حركات مخزون بهذه الفترة"
                  />
                ) : (
                  <div className="flex-1 h-64 w-full dir-ltr">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={(mov.data.movements || []).slice(0, 10)}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                        <XAxis
                          dataKey="productName"
                          tick={{ fontSize: 11 }}
                          tickFormatter={(val: string) =>
                            val.length > 10 ? val.substring(0, 9) + '…' : val
                          }
                        />
                        <YAxis tick={{ fontSize: 12 }} />
                        <Tooltip
                          contentStyle={{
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
                <h3 className="font-bold text-slate-800 text-lg mb-4">أفضل المنتجات مبيعاً</h3>
                {top.error ? (
                  <ErrorState message={top.error} onRetry={top.refetch} />
                ) : top.isLoading || !top.data ? (
                  <div className="space-y-3">
                    <SkeletonCard className="!shadow-none border border-slate-100" />
                  </div>
                ) : !top.data.items || top.data.items.length === 0 ? (
                  <EmptyState
                    icon={Package}
                    title="لا توجد مبيعات"
                    subtitle="لا توجد منتجات مباعة في هذه الفترة"
                  />
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {(top.data.items || []).map((p: TopProducts['items'][number], i: number) => {
                      const maxRevenue = top.data?.items[0]?.revenue || 1;
                      const revenuePct = Math.min(100, Math.round((p.revenue / maxRevenue) * 100));

                      return (
                        <div
                          key={p.id || i}
                          className="flex flex-col justify-between p-4 bg-white border border-slate-200/90 rounded-2xl hover:shadow-md transition-shadow relative overflow-hidden"
                        >
                          <div className="flex items-center justify-between mb-3">
                            <div className="flex items-center gap-3">
                              <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center font-black text-xs">
                                #{i + 1}
                              </div>
                              <div className="min-w-0">
                                <p
                                  className="font-bold text-sm text-slate-800 line-clamp-1"
                                  title={p.name}
                                >
                                  {p.name}
                                </p>
                                <p className="text-xs text-slate-500 font-medium">
                                  {num(p.qty)} مباعة
                                </p>
                              </div>
                            </div>
                            <div className="text-left">
                              <p className="font-black text-sm text-indigo-700">
                                {formatDZD(p.revenue)}
                              </p>
                              <p className="text-xs text-emerald-600 font-bold">
                                +{formatDZD(p.profit)} ربح
                              </p>
                            </div>
                          </div>
                          {/* Mini Progress Bar */}
                          <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
                            <div
                              className="bg-indigo-500 h-full rounded-full transition-all"
                              style={{ width: `${revenuePct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>
            </div>
          </div>
        </>
      )}

      {/* Outbox Manager Modal */}
      <OutboxManagerModal
        isOpen={showOutboxModal}
        onClose={() => setShowOutboxModal(false)}
        lang={lang}
      />
    </div>
  );
}
