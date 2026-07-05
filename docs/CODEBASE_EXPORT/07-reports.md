

===== FILE: src/modules/Reports/__tests__/ReportsPage.test.tsx (78 lines) =====
```typescript
import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import ReportsPage from '../index';
import * as useReportHook from '../../../hooks/useReport';

vi.mock('../../../hooks/useReport');

// Mock ResizeObserver for Recharts
global.ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};

describe('ReportsPage Smoke Test', () => {
  it('renders loading states initially', () => {
    vi.spyOn(useReportHook, 'useReport').mockReturnValue({
      data: null,
      isLoading: true,
      error: null,
      refetch: vi.fn(),
    });

    render(<ReportsPage />);
    expect(screen.getByText('التقارير التحليلية')).toBeDefined();
  });

  it('renders empty states when no data is returned', () => {
    vi.spyOn(useReportHook, 'useReport').mockImplementation(fetcher => {
      // Mock different responses based on fetcher to simulate empty
      if (fetcher.name === 'fetchSummary')
        return {
          data: { revenue: 0, cogs: 0, profit: 0, margin: 0, salesCount: 0, returnsTotal: 0 },
          isLoading: false,
          error: null,
          refetch: vi.fn(),
        };
      if (fetcher.name === 'fetchValuation')
        return {
          data: { totalValue: 0, totalQty: 0, categoryCount: 0, byCategory: {} },
          isLoading: false,
          error: null,
          refetch: vi.fn(),
        };
      if (fetcher.name === 'fetchMovements')
        return {
          data: { totalIn: 0, totalOut: 0, count: 0, movements: [] },
          isLoading: false,
          error: null,
          refetch: vi.fn(),
        };
      if (fetcher.name === 'fetchTopProducts')
        return { data: { items: [] }, isLoading: false, error: null, refetch: vi.fn() };
      return { data: null, isLoading: false, error: null, refetch: vi.fn() };
    });

    render(<ReportsPage />);
    expect(screen.getByText('لا توجد بيانات')).toBeDefined();
    expect(screen.getByText('لا توجد حركات')).toBeDefined();
    expect(screen.getByText('لا توجد مبيعات')).toBeDefined();
  });

  it('renders error states', () => {
    vi.spyOn(useReportHook, 'useReport').mockReturnValue({
      data: null,
      isLoading: false,
      error: 'Network Error',
      refetch: vi.fn(),
    });

    render(<ReportsPage />);
    // We expect multiple ErrorState instances
    const errorElements = screen.getAllByText('Network Error');
    expect(errorElements.length).toBeGreaterThan(0);
  });
});

```


===== FILE: src/modules/Reports/components/InvoiceDetailsModal.tsx (202 lines) =====
```typescript
import React from 'react';
import { formatDZD } from '../../../shared/utils/format';
import { X, Receipt, CornerDownLeft, CreditCard, Banknote, History } from 'lucide-react';
import type { ErpDocument } from '../../../shared/types';
import { useStore } from '../../../store/useStore';

interface InvoiceDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  document: ErpDocument | null;
  onRefund?: (doc: ErpDocument) => void;
}

export function InvoiceDetailsModal({
  isOpen,
  onClose,
  document,
  onRefund,
}: InvoiceDetailsModalProps) {
  const products = useStore(state => state.products);

  if (!isOpen || !document) return null;

  // Parse Metadata for extra info
  let meta: unknown = {};
  try {
    meta =
      typeof document.metadata === 'string'
        ? JSON.parse(document.metadata)
        : document.metadata || {};

    // eslint-disable-next-line no-empty
  } catch {}

  // Parse Details for cart items
  let details: unknown[] = [];
  try {
    details =
      typeof document.details === 'string' ? JSON.parse(document.details) : document.details || [];
    if (!Array.isArray(details)) details = [];

    // eslint-disable-next-line no-empty
  } catch {}

  const isReturn = document.type === 'return';
  const isCancelled = document.status === 'ملغاة' || document.status === 'cancelled';

  const paymentMethod = meta.paymentMethod || 'cash';

  const calculateItemProfit = (item: unknown) => {
    const product = products.find(p => p.id === item.id);
    const cost = product ? Number(product.buyPrice || 0) : 0;
    const price = Number(item.price || 0);
    const qty = Math.abs(Number(item.qty || 0));
    return (price - cost) * qty;
  };

  const getPaymentIcon = () => {
    if (paymentMethod === 'card') return <CreditCard className="w-5 h-5 text-blue-500" />;
    if (paymentMethod === 'credit') return <History className="w-5 h-5 text-amber-500" />;
    return <Banknote className="w-5 h-5 text-emerald-500" />;
  };

  const getPaymentLabel = () => {
    if (paymentMethod === 'card') return 'بطاقة بنكية';
    if (paymentMethod === 'credit') return 'بيع بالآجل (دين)';
    return 'نقدي';
  };

  return (
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-3xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div
          className={`p-6 text-white flex items-center justify-between ${isReturn ? 'bg-rose-600' : isCancelled ? 'bg-slate-600' : 'bg-indigo-600'}`}
        >
          <div className="flex items-center gap-3">
            <div className="p-2 bg-white/20 rounded-xl backdrop-blur-sm">
              <Receipt className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-xl font-bold">
                {isReturn ? 'إيصال استرجاع' : isCancelled ? 'فاتورة ملغاة' : 'تفاصيل فاتورة البيع'}
              </h2>
              <p className="text-indigo-100 text-sm opacity-90 font-mono mt-1">{document.id}</p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-white/20 rounded-xl transition-colors">
            <X className="w-6 h-6" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-auto p-6 bg-slate-50">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex items-center gap-3">
              <div className="p-3 bg-indigo-50 rounded-lg">{getPaymentIcon()}</div>
              <div>
                <p className="text-xs text-slate-500 font-bold mb-1">طريقة الدفع</p>
                <p className="font-medium text-slate-800">{getPaymentLabel()}</p>
              </div>
            </div>

            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex items-center gap-3">
              <div className="p-3 bg-emerald-50 rounded-lg text-emerald-600">
                <Receipt className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs text-slate-500 font-bold mb-1">المبلغ الإجمالي</p>
                <p className="font-black text-slate-800">{formatDZD(Number(document.amount))}</p>
              </div>
            </div>

            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex items-center gap-3">
              <div className="p-3 bg-blue-50 rounded-lg text-blue-600">
                <History className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs text-slate-500 font-bold mb-1">تاريخ ووقت المعاملة</p>
                <p className="font-medium text-slate-800 dir-ltr text-right">
                  {new Date(document.date).toLocaleString('ar-DZ')}
                </p>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 bg-slate-50">
              <h3 className="font-bold text-slate-800">العناصر المباعة ({details.length})</h3>
            </div>
            <table className="w-full text-sm text-right">
              <thead className="bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-5 py-3 font-bold border-b border-slate-200">المنتج</th>
                  <th className="px-5 py-3 font-bold border-b border-slate-200 text-center">
                    الكمية
                  </th>
                  <th className="px-5 py-3 font-bold border-b border-slate-200">سعر الوحدة</th>
                  <th className="px-5 py-3 font-bold border-b border-slate-200">الإجمالي</th>
                  <th className="px-5 py-3 font-bold border-b border-slate-200 text-emerald-600">
                    الربح الصافي
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {details.map((item, idx) => {
                  const qty = Math.abs(Number(item.qty || 0));
                  const price = Number(item.price || 0);
                  const total = qty * price;
                  const profit = calculateItemProfit(item);

                  return (
                    <tr key={idx} className="hover:bg-slate-50 transition-colors">
                      <td className="px-5 py-4 font-bold text-slate-800">{item.name}</td>
                      <td className="px-5 py-4 text-center">
                        <span className="bg-slate-100 text-slate-700 px-2 py-1 rounded-md font-bold">
                          {qty}
                        </span>
                      </td>
                      <td className="px-5 py-4 text-slate-600">{formatDZD(price)}</td>
                      <td className="px-5 py-4 font-black text-slate-800">{formatDZD(total)}</td>
                      <td className="px-5 py-4 font-bold text-emerald-600">{formatDZD(profit)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="p-4 border-t border-slate-100 bg-white flex justify-end gap-3">
          <button
            onClick={onClose}
            className="px-6 py-2.5 rounded-xl font-bold text-slate-600 hover:bg-slate-100 transition-colors"
          >
            إغلاق
          </button>

          {!isReturn && !isCancelled && onRefund && (
            <button
              onClick={() => {
                if (
                  window.confirm(
                    'هل أنت متأكد من رغبتك في إرجاع هذه الفاتورة بالكامل؟ سيتم إعادة المنتجات للمخزون.'
                  )
                ) {
                  onRefund(document);
                }
              }}
              className="px-6 py-2.5 rounded-xl font-bold text-white bg-rose-500 hover:bg-rose-600 transition-colors flex items-center gap-2 shadow-sm shadow-rose-500/20"
            >
              <CornerDownLeft className="w-5 h-5" />
              <span>إرجاع الفاتورة بالكامل</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

```


===== FILE: src/modules/Reports/components/ReportFilterBar.tsx (100 lines) =====
```typescript
import React from 'react';
import { Search, Calendar, Download, Printer } from 'lucide-react';

interface ReportFilterBarProps {
  title: string;
  description: string;
  dateRange: string;
  setDateRange: (range: string) => void;
  searchQuery?: string;
  setSearchQuery?: (q: string) => void;
  onExport?: () => void;
  onPrint?: () => void;
  extraFilters?: React.ReactNode;
}

export const ReportFilterBar: React.FC<ReportFilterBarProps> = ({
  title,
  description,
  dateRange,
  setDateRange,
  searchQuery,
  setSearchQuery,
  onExport,
  onPrint,
  extraFilters,
}) => {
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
          {onExport && (
            <button
              onClick={onExport}
              className="px-4 py-2.5 bg-white border border-slate-300 rounded-xl text-slate-700 font-bold flex items-center gap-2 hover:bg-slate-50 transition-colors shadow-sm"
            >
              <Download className="w-5 h-5" />
              تصدير
            </button>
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
            onChange={e => setDateRange(e.target.value)}
            className="pl-4 pr-10 py-2.5 bg-white border border-slate-300 rounded-xl text-sm font-bold text-slate-700 focus:ring-2 focus:ring-indigo-500 outline-none shadow-sm appearance-none min-w-[160px]"
          >
            <option value="today">اليوم</option>
            <option value="yesterday">الأمس</option>
            <option value="week">آخر 7 أيام</option>
            <option value="month">هذا الشهر</option>
            <option value="year">هذا العام</option>
            <option value="all">كل الأوقات</option>
          </select>
        </div>

        {/* Search Filter */}
        {setSearchQuery && (
          <div className="relative flex-1 min-w-[200px] max-w-md">
            <div className="absolute inset-y-0 right-0 flex items-center pr-3 pointer-events-none">
              <Search className="w-5 h-5 text-slate-400" />
            </div>
            <input
              type="text"
              value={searchQuery || ''}
              onChange={e => setSearchQuery(e.target.value)}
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

```


===== FILE: src/modules/Reports/index.tsx (322 lines) =====
```typescript
import React, { useState, useMemo } from 'react';
import {
  Activity,
  DollarSign,
  TrendingUp,
  ShoppingCart,
  PackageMinus,
  AlertCircle,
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
import { Button } from '../../shared/components/ui/Button';
import { ReportFilterBar } from './components/ReportFilterBar';

import { money, num } from '../../shared/utils/format';
import { useReport } from '../../hooks/useReport';
import { fetchSummary, fetchValuation, fetchMovements, fetchTopProducts } from '../../api/reports';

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
    <Button
      onClick={onRetry}
      variant="outline"
      className="gap-2 bg-white text-rose-600 border-rose-200 hover:bg-rose-50"
    >
      <RefreshCw className="w-4 h-4" /> إعادة المحاولة
    </Button>
  </div>
);

// --- MAIN PAGE ---

export default function ReportsPage({ lang = 'ar' }: { lang?: 'ar' | 'fr' }) {
  const [datePreset, setDatePreset] = useState('today');

  // Convert preset to absolute YYYY-MM-DD
  const filters = useMemo(() => {
    const today = new Date();
    const toDate = new Date();
    const fromDate = new Date();

    if (datePreset === 'yesterday') {
      fromDate.setDate(today.getDate() - 1);
      toDate.setDate(today.getDate() - 1);
    } else if (datePreset === 'week') {
      fromDate.setDate(today.getDate() - 7);
    } else if (datePreset === 'month') {
      fromDate.setMonth(today.getMonth() - 1);
    } else if (datePreset === 'year') {
      fromDate.setFullYear(today.getFullYear() - 1);
    } else if (datePreset === 'all') {
      fromDate.setFullYear(2000); // basically all
    }

    const fmt = (d: Date) => {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    };

    return { from: fmt(fromDate), to: fmt(toDate) };
  }, [datePreset]);

  // Data fetching hooks
  const sum = useReport(fetchSummary, filters);
  const val = useReport(fetchValuation, filters);
  const mov = useReport(fetchMovements, filters);
  const top = useReport(fetchTopProducts, filters);

  return (
    <div className="flex flex-col h-full bg-slate-50" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <ReportFilterBar
        title="التقارير التحليلية"
        description="نظرة عامة ومفصلة من الخادم"
        dateRange={datePreset}
        setDateRange={setDatePreset}
      />

      <div className="p-6 flex-1 overflow-auto space-y-6">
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
                {money(sum.data.revenue).replace('د.ج.‏', '').trim()}
              </h3>
              <p className="text-xs text-slate-400 mt-1">إجمالي الإيرادات</p>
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
                {money(sum.data.profit).replace('د.ج.‏', '').trim()}
              </h3>
              <p className="text-xs text-slate-400 mt-1">صافي الربح</p>
            </Card>

            <Card className="p-5 !rounded-3xl relative overflow-hidden group">
              <div className="flex justify-between items-start mb-2">
                <p className="text-sm font-bold text-slate-500">المرتجعات</p>
                <div className="p-2 bg-rose-50 text-rose-600 rounded-xl">
                  <PackageMinus className="w-5 h-5" />
                </div>
              </div>
              <h3 className="text-3xl font-black text-rose-600">
                {money(sum.data.returnsTotal).replace('د.ج.‏', '').trim()}
              </h3>
              <p className="text-xs text-slate-400 mt-1">قيمة المرتجعات</p>
            </Card>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* 2) Inventory Valuation */}
          <Card className="p-6 !rounded-3xl flex flex-col min-h-[350px]">
            <h3 className="font-bold text-slate-800 text-lg mb-4">تقييم المخزون</h3>
            {val.error ? (
              <ErrorState message={val.error} onRetry={val.refetch} />
            ) : val.isLoading || !val.data ? (
              <div className="space-y-3 flex-1">
                <SkeletonCard className="!shadow-none border border-slate-100" />
              </div>
            ) : Object.keys(val.data.byCategory).length === 0 ? (
              <EmptyState
                icon={Package}
                title="لا توجد بيانات"
                subtitle="لم يتم العثور على تقييم للفترة المحددة"
              />
            ) : (
              <div className="flex-1 flex flex-col">
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-sm text-right">
                    <thead className="bg-slate-50 text-slate-500">
                      <tr>
                        <th className="px-4 py-3 font-bold">الفئة</th>
                        <th className="px-4 py-3 font-bold">الكمية</th>
                        <th className="px-4 py-3 font-bold">القيمة</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(val.data.byCategory).map(([cat, stat]) => (
                        <tr key={cat} className="border-t border-slate-100 hover:bg-slate-50/50">
                          <td className="px-4 py-3 font-medium text-slate-800">{cat}</td>
                          <td className="px-4 py-3 text-slate-600">{num(stat.qty)}</td>
                          <td className="px-4 py-3 text-slate-600">{money(stat.value)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-slate-50 font-bold border-t border-slate-200 text-slate-800">
                      <tr>
                        <td className="px-4 py-3">الإجمالي</td>
                        <td className="px-4 py-3">{num(val.data.totalQty)}</td>
                        <td className="px-4 py-3 text-indigo-600">{money(val.data.totalValue)}</td>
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
            ) : mov.data.movements.length === 0 ? (
              <EmptyState
                icon={Activity}
                title="لا توجد حركات"
                subtitle="لم يتم تسجيل حركات مخزون بهذه الفترة"
              />
            ) : (
              <div className="flex-1 h-64 w-full dir-ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={mov.data.movements.slice(0, 10)}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                    <XAxis
                      dataKey="productName"
                      tick={{ fontSize: 11 }}
                      tickFormatter={val => val.substring(0, 8) + '..'}
                    />
                    <YAxis tick={{ fontSize: 12 }} />
                    <Tooltip
                      contentStyle={{
                        borderRadius: '12px',
                        border: 'none',
                        boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)',
                      }}
                    />
                    <Legend />
                    <Bar dataKey="qty_change" name="التغير" fill="#818cf8" radius={[4, 4, 0, 0]} />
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
            ) : top.data.items.length === 0 ? (
              <EmptyState
                icon={Package}
                title="لا توجد مبيعات"
                subtitle="لا توجد منتجات مباعة في هذه الفترة"
              />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {top.data.items.map((p, i) => (
                  <div
                    key={p.id || i}
                    className="flex items-center justify-between p-4 bg-white border border-slate-200 rounded-2xl hover:shadow-md transition-shadow"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center font-black text-sm">
                        {i + 1}
                      </div>
                      <div>
                        <p className="font-bold text-sm text-slate-800 line-clamp-1" title={p.name}>
                          {p.name}
                        </p>
                        <p className="text-xs text-slate-500">{num(p.qty)} مباعة</p>
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="font-black text-sm text-indigo-600">{money(p.revenue)}</p>
                      <p className="text-xs text-emerald-600 font-medium">+{money(p.profit)} ربح</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

```


===== FILE: src/modules/Reports/utils/reportUtils.ts (39 lines) =====
```typescript
export const exportToCSV = (
  data: unknown[],
  filename: string,
  headers: { key: string; label: string }[]
) => {
  if (!data || !data.length) return;

  // Header row
  let csvContent = headers.map(h => `"${h.label}"`).join(',') + '\n';

  // Data rows
  data.forEach(row => {
    const rowValues = headers.map(h => {
      let value = row[h.key];
      if (value === null || value === undefined) value = '';
      if (typeof value === 'string') {
        value = value.replace(/"/g, '""'); // Escape quotes
        return `"${value}"`;
      }
      return value;
    });
    csvContent += rowValues.join(',') + '\n';
  });

  const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `${filename}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
};

// eslint-disable-next-line unused-imports/no-unused-vars
export const printReport = (elementId: string = 'report-content') => {
  window.print();
};

```
