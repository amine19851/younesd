import React, { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Sparkles,
  Package,
  AlertTriangle,
  ShieldCheck,
  Coins,
  CreditCard,
  Ban,
  BarChart3,
  PieChart as PieChartIcon,
} from 'lucide-react';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Legend,
} from 'recharts';
import { useStore } from '../store/useStore';
import type { AppState } from '../store/useStore';
import type { LedgerEntry, Product } from '../shared/types';
import { formatDZD } from '../shared/utils/format';
import { useReport } from '../hooks/useReport';
import { fetchSummary } from '../api/reports';
import { getAlgiersDateKey, getAlgiersYMD } from '../modules/Reports/utils/algiersDateRanges';
import { fromCents, toCents } from '../core/financial/money';
import { toProductMetadata } from '../shared/utils/scaleBarcode';

type DashboardCustomer = {
  id: string | number;
  name: string;
  debt: number;
  currentDebtCents?: number;
  creditLimit: number | null;
  blacklist?: boolean;
  category?: string | null;
};

type SalesDocument = {
  id: string;
  type: string;
  date: string;
  status?: string;
  total?: number;
  customerId?: string | number;
  isVoided?: boolean;
  items?: Array<{ name: string; qty: number; price: number }>;
};

export default function Dashboard({
  lang = 'ar',
  setActiveTab,
}: {
  lang: 'ar' | 'fr';
  setActiveTab?: (tab: string, subTab?: string) => void;
}) {
  const products = useStore((state: AppState) => state.products);
  const ledger = useStore((state: AppState) => state.ledger);
  const customers = useStore((state: AppState) => state.customers);
  const documents = useStore((state: AppState) => state.documents as SalesDocument[]);

  const todayStr = getAlgiersYMD(new Date());

  const cancelledDocIds = useMemo(
    () =>
      new Set(
        documents
          .filter(
            (d: SalesDocument) =>
              d.status === 'cancelled' || d.status === 'ملغاة' || Boolean(d.isVoided)
          )
          .map((d: SalesDocument) => d.id)
      ),
    [documents]
  );

  // 🚀 تحسين الأداء 1: عزل الفلترة اليومية بتوقيت الجزائر
  const todayEntries = useMemo(() => {
    return ledger.filter(
      (e: LedgerEntry) =>
        e.date &&
        getAlgiersDateKey(e.date) === todayStr &&
        !cancelledDocIds.has(e.documentRef || '')
    );
  }, [ledger, todayStr, cancelledDocIds]);

  // 🚀 تحسين الأداء 2: حساب المؤشرات المالية بالسنتيم بدقة (SalesRevenue + CreditMarkup - COGS)
  const { todaySales, todayProfit, todayInvoices } = useMemo(() => {
    let salesCents = 0;
    let cogsCents = 0;
    let scrapCents = 0;
    const invoices = new Set<string>();

    todayEntries.forEach((e: LedgerEntry) => {
      const acc = (e.account || '').toLowerCase();
      const debitCents =
        typeof e.debitCents === 'number' ? e.debitCents : toCents(Number(e.debit || 0));
      const creditCents =
        typeof e.creditCents === 'number' ? e.creditCents : toCents(Number(e.credit || 0));

      if (acc === 'salesrevenue' || acc === 'creditmarkup' || acc === 'revenue') {
        salesCents += creditCents - debitCents;
        if (e.documentRef) invoices.add(e.documentRef);
      } else if (acc === 'cogs') {
        cogsCents += debitCents - creditCents;
      } else if (acc === 'scrap_expense' || acc === 'depreciation_expense') {
        scrapCents += debitCents - creditCents;
      }
    });

    return {
      todaySales: fromCents(salesCents),
      todayCogs: fromCents(cogsCents),
      todayScrap: fromCents(scrapCents),
      todayProfit: fromCents(salesCents - cogsCents - scrapCents),
      todayInvoices: invoices.size,
    };
  }, [todayEntries]);

  // 🚀 الفترة المحددة لجلب بيانات الأرباح الحقيقية من الخادم
  const [periodPreset, setPeriodPreset] = useState<'today' | 'yesterday' | 'week' | 'month'>(
    'today'
  );

  const reportFilters = useMemo(() => {
    const now = new Date();
    const todayYmd = getAlgiersYMD(now);
    const [y, m, d] = todayYmd.split('-').map(Number);
    const utcMid = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, d ?? 1, 12, 0, 0));
    if (periodPreset === 'yesterday') {
      utcMid.setUTCDate(utcMid.getUTCDate() - 1);
      const yStr = getAlgiersYMD(utcMid);
      return { from: yStr, to: yStr };
    }
    if (periodPreset === 'week') {
      utcMid.setUTCDate(utcMid.getUTCDate() - 6);
      return { from: getAlgiersYMD(utcMid), to: todayYmd };
    }
    if (periodPreset === 'month') {
      return { from: `${y}-${String(m).padStart(2, '0')}-01`, to: todayYmd };
    }
    return { from: todayYmd, to: todayYmd };
  }, [periodPreset]);

  const summaryReport = useReport(fetchSummary, reportFilters);

  const displaySales = summaryReport.data ? summaryReport.data.revenue : todaySales;
  const displayGrossProfit = summaryReport.data
    ? (summaryReport.data.grossProfit ?? summaryReport.data.profit)
    : todayProfit;
  const displayExpenses = summaryReport.data ? (summaryReport.data.expenses ?? 0) : 0;
  const displayNetProfit = summaryReport.data
    ? (summaryReport.data.netProfit ?? displayGrossProfit - displayExpenses)
    : todayProfit;
  const displayMarginPercent = summaryReport.data
    ? (summaryReport.data.marginPercent ??
      (displaySales > 0 ? Number(((displayGrossProfit / displaySales) * 100).toFixed(1)) : 0))
    : displaySales > 0
      ? Number(((displayGrossProfit / displaySales) * 100).toFixed(1))
      : 0;
  const displayInvoices = summaryReport.data ? summaryReport.data.salesCount : todayInvoices;
  const linesWithoutCost = summaryReport.data?.linesWithoutCost ?? 0;
  const creditSalesAmount = summaryReport.data?.creditSalesAmount ?? 0;

  // 🚀 تحسين الأداء 3: حساب المنتجات الحرجة بتمريرة واحدة O(N) وبحد أقصى 6 عناصر للعرض
  const { criticalItems, totalCriticalCount } = useMemo(() => {
    type CriticalAlert = {
      id: string;
      name: string;
      messageAr: string;
      messageFr: string;
      isExpiry: boolean;
    };
    const DISPLAY_LIMIT = 6;
    const expiryAlerts: CriticalAlert[] = [];
    const lowStockAlerts: CriticalAlert[] = [];
    let totalCount = 0;

    const nowMs = new Date(`${todayStr}T00:00:00Z`).getTime();
    const thirtyDaysMs = nowMs + 30 * 86_400_000;

    for (const p of products) {
      let batches: Array<{ qty: number; expiryDate: string; batchNo: string }> = [];
      if (typeof p.expiryBatches === 'string') {
        try {
          batches = JSON.parse(p.expiryBatches);
        } catch {
          /* ignore */
        }
      } else if (Array.isArray(p.expiryBatches)) {
        batches = p.expiryBatches;
      }

      if (Array.isArray(batches) && batches.length > 0) {
        for (const b of batches) {
          if (b && b.qty > 0) {
            const expMs = new Date(b.expiryDate).getTime();
            if (Number.isFinite(expMs) && expMs <= thirtyDaysMs) {
              totalCount += 1;
              if (expiryAlerts.length < DISPLAY_LIMIT) {
                const days = Math.ceil((expMs - nowMs) / 86_400_000);
                expiryAlerts.push({
                  id: `${p.id}-exp-${b.batchNo}`,
                  name: p.name,
                  messageAr:
                    days < 0
                      ? `منتهية الصلاحية منذ ${Math.abs(days)} يوم`
                      : `تنتهي في ${days} يوم (${b.qty} وحدة)`,
                  messageFr:
                    days < 0
                      ? `Expiré il y a ${Math.abs(days)}j`
                      : `Expire dans ${days}j (${b.qty} u)`,
                  isExpiry: true,
                });
              }
            }
          }
        }
      }

      const pStatus = (p as Product & { status?: string }).status;
      if (pStatus === 'deleted' || pStatus === 'archived') continue;
      const meta = toProductMetadata(p.metadata) as { isComposite?: unknown };
      const isComposite =
        meta.isComposite === true || meta.isComposite === 'true' || meta.isComposite === 1;
      if (isComposite) continue;

      const totalStock = Number(p.shopStock || 0) + Number(p.warehouseStock || 0);
      const minStock = Number(p.minStock || 0);
      if (totalStock <= minStock) {
        totalCount += 1;
        if (lowStockAlerts.length < DISPLAY_LIMIT) {
          lowStockAlerts.push({
            id: p.id.toString(),
            name: p.name,
            messageAr: `المخزون: ${totalStock} (الحد: ${p.minStock})`,
            messageFr: `Stock: ${totalStock} (Alerte: ${p.minStock})`,
            isExpiry: false,
          });
        }
      }
    }

    return {
      criticalItems: [...expiryAlerts, ...lowStockAlerts].slice(0, DISPLAY_LIMIT),
      totalCriticalCount: totalCount,
    };
  }, [products, todayStr]);

  // 🚀 تحسين الأداء 4: حساب ديون الزبائن بالسنتيم الصحيح
  const { totalDebt, blacklisted, topDebtors } = useMemo(() => {
    let debtCents = 0,
      blocked = 0;
    const debtors: Array<DashboardCustomer & { effectiveDebt: number }> = [];

    customers.forEach((c: DashboardCustomer) => {
      const cDebtCents =
        typeof c.currentDebtCents === 'number' && Number.isFinite(c.currentDebtCents)
          ? c.currentDebtCents
          : toCents(Number(c.debt || 0));
      const cDebt = fromCents(cDebtCents);
      debtCents += cDebtCents;
      if (c.blacklist) blocked++;

      if (cDebtCents > 0) debtors.push({ ...c, effectiveDebt: cDebt });
    });

    return {
      totalDebt: fromCents(debtCents),
      blacklisted: blocked,
      topDebtors: debtors.sort((a, b) => b.effectiveDebt - a.effectiveDebt).slice(0, 4),
    };
  }, [customers]);

  // 🚀 تحسين الأداء 5: بيانات الرسوم البيانية (مبيعات آخر 7 أيام بتمريرة واحدة O(N) وبتوقيت الجزائر)
  const last7DaysSalesData = useMemo(() => {
    const byDate = new Map<string, { salesCents: number; cogsCents: number }>();

    for (const e of ledger) {
      if (!e.date || cancelledDocIds.has(e.documentRef || '')) continue;
      const dateKey = getAlgiersDateKey(e.date);
      if (!dateKey) continue;

      const acc = (e.account || '').toLowerCase();
      const isRev = acc === 'salesrevenue' || acc === 'creditmarkup' || acc === 'revenue';
      const isCogs = acc === 'cogs';
      if (!isRev && !isCogs) continue;

      const debitCents =
        typeof e.debitCents === 'number' ? e.debitCents : toCents(Number(e.debit || 0));
      const creditCents =
        typeof e.creditCents === 'number' ? e.creditCents : toCents(Number(e.credit || 0));

      const bucket = byDate.get(dateKey) || { salesCents: 0, cogsCents: 0 };
      if (isRev) bucket.salesCents += creditCents - debitCents;
      if (isCogs) bucket.cogsCents += debitCents - creditCents;
      byDate.set(dateKey, bucket);
    }

    const todayYmd = getAlgiersYMD(new Date());
    const [y, m, dayNum] = todayYmd.split('-').map(Number);

    const data = [];
    for (let i = 6; i >= 0; i--) {
      const utcMid = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, (dayNum ?? 1) - i, 12, 0, 0));
      const dateStr = getAlgiersYMD(utcMid);
      const bucket = byDate.get(dateStr) || { salesCents: 0, cogsCents: 0 };
      const dayName = new Intl.DateTimeFormat('ar-DZ', {
        timeZone: 'Africa/Algiers',
        weekday: 'short',
      }).format(utcMid);
      data.push({
        name: dayName,
        sales: fromCents(bucket.salesCents),
        profit: fromCents(bucket.salesCents - bucket.cogsCents),
      });
    }
    return data;
  }, [ledger, cancelledDocIds]);

  const productsByCategory = useMemo(() => {
    const counts: Record<string, number> = {};
    products.forEach((p: Product) => {
      counts[p.category] = (counts[p.category] || 0) + 1;
    });
    return Object.entries(counts)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 5);
  }, [products]);

  const COLORS = ['#6366f1', '#10b981', '#f43f5e', '#f59e0b', '#8b5cf6'];

  return (
    <div className="space-y-8 max-w-7xl mx-auto pb-10" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      {/* Title Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h2 className="text-3xl font-black text-slate-800 dark:text-white tracking-tight flex items-center gap-3">
            <span className="p-2.5 bg-gradient-to-tr from-indigo-500 to-purple-500 text-white rounded-2xl shadow-lg shadow-indigo-500/20">
              <Sparkles className="w-6 h-6 animate-pulse" />
            </span>
            {lang === 'ar' ? 'لوحة تحكم المدير (ERP Dashboard)' : 'Tableau de Bord Manager'}
          </h2>
          <p className="text-slate-500 dark:text-slate-400 font-semibold mt-1">
            {lang === 'ar'
              ? 'مركز المراقبة الذكي للعمليات المالية والمخزن الجاري'
              : 'Centre de contrôle des finances et de la logistique du magasin'}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-5 py-2.5 rounded-2xl shadow-sm text-slate-700 dark:text-slate-200 font-bold text-sm font-mono flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
          {lang === 'ar' ? `تاريخ اليوم: ${todayStr}` : `Date: ${todayStr}`}
        </div>
      </div>

      {/* Main KPI Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* WIDGET 1: FINANCIAL HEALTH */}
        <motion.div
          whileHover={{ y: -4, scale: 1.01 }}
          transition={{ type: 'spring', stiffness: 400, damping: 25 }}
          onClick={() => setActiveTab && setActiveTab('reports', 'invoices')}
          className="bg-white dark:bg-slate-800 border border-slate-100 dark:border-slate-700 shadow-[0_8px_30px_rgb(0,0,0,0.04)] rounded-3xl p-7 flex flex-col justify-between hover:shadow-[0_8px_30px_rgb(99,102,241,0.08)] hover:border-indigo-100 dark:hover:border-indigo-800 cursor-pointer transition-colors duration-300"
        >
          <div className="space-y-5">
            <div className="flex flex-wrap justify-between items-center pb-4 border-b border-slate-50 dark:border-slate-700 gap-2">
              <span className="text-xs font-black text-slate-500 dark:text-slate-300 uppercase flex items-center gap-2 tracking-wider">
                <Coins className="w-4 h-4 text-indigo-500" />
                {lang === 'ar'
                  ? 'الأداء المالي والأرباح الحقيقية'
                  : 'Performance Financière & Bénéfices'}
              </span>
              <div
                className="flex items-center gap-1 bg-slate-100 dark:bg-slate-900 p-1 rounded-xl"
                onClick={e => e.stopPropagation()}
              >
                {(
                  [
                    { key: 'today', ar: 'اليوم', fr: "Aujourd'hui" },
                    { key: 'yesterday', ar: 'الأمس', fr: 'Hier' },
                    { key: 'week', ar: '7 أيام', fr: '7 Jours' },
                    { key: 'month', ar: 'هذا الشهر', fr: 'Ce Mois' },
                  ] as const
                ).map(p => (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => setPeriodPreset(p.key)}
                    className={`px-2.5 py-1 text-[11px] font-bold rounded-lg transition-all ${
                      periodPreset === p.key
                        ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-sm'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white'
                    }`}
                  >
                    {lang === 'ar' ? p.ar : p.fr}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <p className="text-[11px] font-bold text-slate-400 dark:text-slate-400">
                {lang === 'ar' ? 'إجمالي المبيعات الصافية' : 'Total Ventes Nettes'}
              </p>
              <h3 className="text-4xl font-black text-slate-800 dark:text-white tracking-tight font-mono tabular-nums">
                {formatDZD(displaySales)}
              </h3>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-4 border-t border-slate-50 dark:border-slate-700">
              <div className="bg-emerald-50/60 dark:bg-emerald-950/30 p-3 rounded-2xl border border-emerald-100/60 dark:border-emerald-900">
                <p className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 mb-0.5">
                  {lang === 'ar' ? 'مجمل الربح (Gross)' : 'Marge Brute'}
                </p>
                <p className="text-lg font-black text-emerald-600 dark:text-emerald-400 font-mono tabular-nums">
                  {formatDZD(displayGrossProfit)}
                </p>
                <p className="text-[10px] font-bold text-emerald-600/80 dark:text-emerald-400/80 mt-0.5 font-mono">
                  {lang === 'ar'
                    ? `الهامش: ${displayMarginPercent}%`
                    : `Marge: ${displayMarginPercent}%`}
                </p>
              </div>

              {displayExpenses > 0 ? (
                <div className="bg-slate-50 dark:bg-slate-900/60 p-3 rounded-2xl border border-slate-100 dark:border-slate-700">
                  <p className="text-[10px] font-bold text-slate-500 dark:text-slate-400 mb-0.5">
                    {lang === 'ar' ? 'صافي الربح (Net)' : 'Bénéfice Net'}
                  </p>
                  <p className="text-lg font-black text-slate-800 dark:text-white font-mono">
                    {formatDZD(displayNetProfit)}
                  </p>
                  <p className="text-[10px] font-semibold text-rose-500 dark:text-rose-400 mt-0.5 font-mono truncate">
                    {lang === 'ar'
                      ? `مصاريف: -${formatDZD(displayExpenses)}`
                      : `Dépenses: -${formatDZD(displayExpenses)}`}
                  </p>
                </div>
              ) : (
                <div className="bg-slate-50 dark:bg-slate-900/60 p-3 rounded-2xl border border-slate-100 dark:border-slate-700">
                  <p className="text-[10px] font-bold text-slate-400 dark:text-slate-400 mb-0.5">
                    {lang === 'ar' ? 'هامش الربح' : 'Marge %'}
                  </p>
                  <p className="text-lg font-black text-indigo-600 dark:text-indigo-400 font-mono">
                    {displayMarginPercent}%
                  </p>
                  <p className="text-[10px] font-bold text-slate-400 dark:text-slate-500 mt-0.5">
                    {lang === 'ar' ? 'من إجمالي الإيراد' : 'du C.A.'}
                  </p>
                </div>
              )}

              <div className="bg-slate-50 dark:bg-slate-900/60 p-3 rounded-2xl border border-slate-100 dark:border-slate-700">
                <p className="text-[10px] font-bold text-slate-400 dark:text-slate-400 mb-0.5">
                  {lang === 'ar' ? 'عدد الفواتير' : 'Factures'}
                </p>
                <p className="text-lg font-black text-slate-700 dark:text-white font-mono">
                  {displayInvoices}{' '}
                  <span className="text-[10px] font-bold text-slate-400 dark:text-slate-400">
                    {lang === 'ar' ? 'فاتورة' : 'doc'}
                  </span>
                </p>
                <p className="text-[10px] font-bold text-slate-400 dark:text-slate-500 mt-0.5">
                  {lang === 'ar' ? 'عملية مكتملة' : 'finalisées'}
                </p>
              </div>
            </div>

            {linesWithoutCost > 0 && (
              <div className="flex items-center gap-2 p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800 rounded-2xl text-amber-900 dark:text-amber-200 text-xs font-bold shadow-sm">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 flex-shrink-0" />
                <span>
                  {lang === 'ar'
                    ? `⚠️ تنبيه: يوجد ${linesWithoutCost} بند بيع بدون تكلفة شراء مسجلة — قد يؤدي لتضخيم هامش الربح المحسوب`
                    : `⚠️ Attention: ${linesWithoutCost} article(s) sans coût d'achat enregistré`}
                </span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between text-[11px] font-medium text-slate-400 dark:text-slate-400 pt-3 border-t border-slate-50 dark:border-slate-700 gap-2">
              <span>
                {lang === 'ar'
                  ? '• الأرباح مسجلة على أساس الاستحقاق (تشمل مبيعات الكريدي فور إصدارها)'
                  : "• Bénéfices comptabilisés à l'engagement (crédit inclus)"}
              </span>
              {creditSalesAmount > 0 && (
                <span className="text-indigo-600 dark:text-indigo-400 font-bold font-mono">
                  {lang === 'ar'
                    ? `مبيعات الكريدي: ${formatDZD(creditSalesAmount)}`
                    : `Crédit: ${formatDZD(creditSalesAmount)}`}
                </span>
              )}
            </div>
          </div>
        </motion.div>

        {/* WIDGET 2: INVENTORY ALERTS */}
        <motion.div
          whileHover={{ y: -4, scale: 1.01 }}
          transition={{ type: 'spring', stiffness: 400, damping: 25 }}
          onClick={() => setActiveTab && setActiveTab('inventory')}
          className="bg-white dark:bg-slate-800 border border-slate-100 dark:border-slate-700 shadow-[0_8px_30px_rgb(0,0,0,0.04)] rounded-3xl p-7 flex flex-col justify-between hover:shadow-[0_8px_30px_rgb(245,158,11,0.08)] hover:border-amber-200 dark:hover:border-amber-800 cursor-pointer transition-colors duration-300"
        >
          <div className="space-y-5">
            <div className="flex justify-between items-center pb-4 border-b border-slate-50 dark:border-slate-700">
              <span className="text-xs font-black text-slate-500 dark:text-slate-300 uppercase flex items-center gap-2 tracking-wider">
                <Package className="w-4 h-4 text-rose-500" />
                {lang === 'ar' ? 'تنبيهات المخزون الحرجة' : 'Alertes Logistiques'}
              </span>
              <span className="text-[10px] font-black text-rose-600 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-100 dark:border-rose-800 px-2 py-1 rounded-lg flex items-center gap-1">
                <AlertTriangle className="w-3 h-3" />
                {totalCriticalCount} {lang === 'ar' ? 'تنبيه' : 'alertes'}
              </span>
            </div>

            <div className="space-y-3 overflow-y-auto max-h-[160px] custom-scrollbar pr-2">
              {criticalItems.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-6 text-slate-400 dark:text-slate-500 opacity-70">
                  <ShieldCheck className="w-10 h-10 mb-2 text-emerald-500" />
                  <span className="text-xs font-bold">
                    {lang === 'ar' ? 'المخزون مثالي لا يوجد نواقص.' : 'Stock optimal.'}
                  </span>
                </div>
              ) : (
                criticalItems.map(item => (
                  <div
                    key={item.id}
                    className="flex justify-between items-center p-3 bg-slate-50/80 dark:bg-slate-900/60 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-xl transition-all border border-slate-100 dark:border-slate-700"
                  >
                    <div>
                      <p className="text-xs font-bold text-slate-800 dark:text-white">
                        {item.name}
                      </p>
                      <p
                        className={`text-[10px] font-bold mt-0.5 ${item.isExpiry ? 'text-amber-500' : 'text-rose-500 dark:text-rose-400'}`}
                      >
                        {lang === 'ar' ? item.messageAr : item.messageFr}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation();
                        if (setActiveTab) setActiveTab('suppliers');
                      }}
                      className="px-3 py-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-600 text-slate-600 dark:text-slate-200 hover:text-indigo-600 dark:hover:text-indigo-400 text-[10px] font-black rounded-lg shadow-sm transition-all"
                    >
                      {lang === 'ar' ? 'طلب' : 'Commander'}
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </motion.div>
      </div>

      {/* CHARTS ROW: Interactive Area & Pie Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Weekly Sales Area Chart */}
        <div className="bg-white dark:bg-slate-800 border border-slate-100 dark:border-slate-700 shadow-[0_8px_30px_rgb(0,0,0,0.04)] rounded-3xl p-7 lg:col-span-2">
          <div className="flex justify-between items-center pb-5 mb-5 border-b border-slate-50 dark:border-slate-700">
            <span className="text-sm font-black text-slate-800 dark:text-white flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-indigo-500" />
              {lang === 'ar'
                ? 'مؤشر الأداء المالي (آخر 7 أيام)'
                : 'Performance Financière (7 Jours)'}
            </span>
          </div>
          <div className="h-[250px] w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%" minWidth={1} minHeight={1}>
              <AreaChart
                data={last7DaysSalesData}
                margin={{ top: 10, right: 10, left: 0, bottom: 0 }}
              >
                <defs>
                  <linearGradient id="colorSales" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#6366f1" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#6366f1" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="colorProfit" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  stroke="#94a3b8"
                  strokeOpacity={0.22}
                />
                <XAxis
                  dataKey="name"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 12, fill: '#64748b', fontWeight: 'bold' }}
                  dy={10}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 12, fill: '#64748b' }}
                  tickFormatter={(val: number) => `${val / 1000}k`}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#ffffff',
                    color: '#0f172a',
                    borderRadius: '16px',
                    border: 'none',
                    boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.1)',
                    fontWeight: 'bold',
                    fontSize: '12px',
                  }}
                  labelStyle={{ color: '#64748b', marginBottom: '4px' }}
                  formatter={(value: unknown) => [formatDZD(Number(value)), '']}
                />
                <Area
                  type="monotone"
                  dataKey="sales"
                  name={lang === 'ar' ? 'المبيعات' : 'Ventes'}
                  stroke="#6366f1"
                  strokeWidth={3}
                  fillOpacity={1}
                  fill="url(#colorSales)"
                />
                <Area
                  type="monotone"
                  dataKey="profit"
                  name={lang === 'ar' ? 'الربح' : 'Bénéfice'}
                  stroke="#10b981"
                  strokeWidth={3}
                  fillOpacity={1}
                  fill="url(#colorProfit)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Categories Pie Chart */}
        <div className="bg-white dark:bg-slate-800 border border-slate-100 dark:border-slate-700 shadow-[0_8px_30px_rgb(0,0,0,0.04)] rounded-3xl p-7">
          <div className="flex justify-between items-center pb-5 mb-2 border-b border-slate-50 dark:border-slate-700">
            <span className="text-sm font-black text-slate-800 dark:text-white flex items-center gap-2">
              <PieChartIcon className="w-5 h-5 text-fuchsia-500" />
              {lang === 'ar' ? 'توزيع المخزون' : 'Distribution du Stock'}
            </span>
          </div>
          <div className="h-[250px] w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%" minWidth={1} minHeight={1}>
              <PieChart>
                <Pie
                  data={productsByCategory}
                  innerRadius={60}
                  outerRadius={80}
                  paddingAngle={5}
                  dataKey="value"
                  stroke="none"
                >
                  {productsByCategory.map(
                    (entry: { name: string; value: number }, index: number) => (
                      <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                    )
                  )}
                </Pie>
                <Tooltip
                  contentStyle={{
                    borderRadius: '12px',
                    border: 'none',
                    boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1)',
                    fontSize: '12px',
                    fontWeight: 'bold',
                  }}
                  formatter={(value: unknown) => [
                    `${value} ${lang === 'ar' ? 'صنف' : 'article'}`,
                    '',
                  ]}
                />
                <Legend
                  iconType="circle"
                  wrapperStyle={{ fontSize: '11px', fontWeight: 'bold', paddingTop: '10px' }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* SECOND ROW: Debt Overview Widget */}
      {customers.length > 0 && (
        <div className="bg-white dark:bg-slate-800 border border-slate-100 dark:border-slate-700 shadow-[0_8px_30px_rgb(0,0,0,0.04)] rounded-3xl p-7 transition-all duration-300">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-50 dark:border-slate-700 mb-5">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-rose-50 dark:bg-rose-950/40 rounded-xl">
                <CreditCard className="w-5 h-5 text-rose-500" />
              </div>
              <span className="text-sm font-black text-slate-800 dark:text-white">
                {lang === 'ar'
                  ? 'مركز الديون والحسابات المفتوحة (الكريدي)'
                  : 'Centre des Créances Clients'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs font-black text-rose-600 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-100 dark:border-rose-800 px-3 py-2 rounded-xl tabular-nums shadow-sm">
                {lang === 'ar' ? 'إجمالي المستحقات:' : 'Total:'} {formatDZD(totalDebt)}
              </span>
              {blacklisted > 0 && (
                <span className="text-xs font-bold text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-3 py-2 rounded-xl flex items-center gap-1.5 shadow-sm">
                  <Ban className="w-3.5 h-3.5 text-slate-400" />
                  {blacklisted} {lang === 'ar' ? 'محظور' : 'bloqué(s)'}
                </span>
              )}
            </div>
          </div>

          {topDebtors.length === 0 ? (
            <div className="text-center py-6 text-slate-400 dark:text-slate-500 text-xs font-bold flex flex-col items-center justify-center gap-2">
              <ShieldCheck className="w-8 h-8 text-emerald-400 mb-1" />
              {lang === 'ar'
                ? 'لا يوجد أي كريدي مستحق على الزبائن! وضع مالي ممتاز.'
                : 'Aucune créance en cours !'}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {topDebtors.map(c => {
                const cDebt = c.effectiveDebt;
                const pct =
                  c.creditLimit === null
                    ? 0
                    : c.creditLimit === 0
                      ? cDebt > 0
                        ? 100
                        : 0
                      : Math.min(100, Math.round((cDebt / c.creditLimit) * 100));
                const isNear = pct >= 85;
                return (
                  <div
                    key={c.id}
                    className={`p-4 rounded-2xl border text-right space-y-3 transition-colors hover:shadow-md ${
                      c.blacklist
                        ? 'bg-slate-50 dark:bg-slate-900/60 border-slate-200 dark:border-slate-700'
                        : isNear
                          ? 'bg-amber-50/50 dark:bg-amber-950/30 border-amber-100 dark:border-amber-800'
                          : 'bg-white dark:bg-slate-800/80 border-slate-100 dark:border-slate-700 shadow-sm'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-[10px] font-black px-2 py-0.5 rounded-lg ${
                          c.blacklist
                            ? 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                            : isNear
                              ? 'bg-amber-100 dark:bg-amber-900/60 text-amber-700 dark:text-amber-300'
                              : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {c.blacklist
                          ? lang === 'ar'
                            ? 'محظور'
                            : 'Bloqué'
                          : isNear
                            ? lang === 'ar'
                              ? 'قارب الحد'
                              : 'Limite'
                            : c.category}
                      </span>
                      <p className="font-black text-slate-800 dark:text-white text-xs truncate">
                        {c.name}
                      </p>
                    </div>
                    <p className="text-lg font-black text-rose-600 dark:text-rose-400 tabular-nums">
                      {formatDZD(cDebt)}
                    </p>
                    <div className="w-full bg-slate-100 dark:bg-slate-700 h-2 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${c.blacklist || pct >= 100 ? 'bg-slate-400' : isNear ? 'bg-amber-500' : 'bg-emerald-500'}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <p className="text-[10px] text-slate-400 dark:text-slate-400 font-bold">
                      {pct}% {lang === 'ar' ? 'من سقف الائتمان المسموح' : 'du plafond autorisé'}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
