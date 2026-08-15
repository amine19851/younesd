import { logger } from '../shared/utils/logger';
import React, { useState, useMemo } from 'react';
import DOMPurify from 'dompurify';
import { motion } from 'framer-motion';
import {
  Sparkles,
  Bot,
  Package,
  ArrowUpRight,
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
import { GeminiProvider } from '../ai/providers/GeminiProvider';
import { SalesAgent } from '../ai/agents/SalesAgent';
import toast from 'react-hot-toast';
import { formatDZD } from '../shared/utils/format';
import { escapeHtml } from '../shared/utils/escapeHtml';

type DashboardCustomer = {
  id: string | number;
  name: string;
  debt: number;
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

  const [isGeneratingAI, setIsGeneratingAI] = useState(false);
  const [aiReport, setAiReport] = useState<string | null>(null);

  const todayStr = new Date().toISOString().split('T')[0] ?? '';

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

  // 🚀 تحسين الأداء 1: عزل الفلترة اليومية لعدم إرهاق المعالج
  const todayEntries = useMemo(() => {
    return ledger.filter(
      (e: LedgerEntry) =>
        e.date && e.date.split(' ')[0] === todayStr && !cancelledDocIds.has(e.documentRef || '')
    );
  }, [ledger, todayStr, cancelledDocIds]);

  // 🚀 تحسين الأداء 2: حساب المؤشرات المالية مرة واحدة فقط عند تغير القيود
  const { todaySales, todayProfit, todayInvoices } = useMemo(() => {
    let sales = 0,
      cogs = 0,
      scrap = 0;
    const invoices = new Set<string>();

    todayEntries.forEach((e: LedgerEntry) => {
      if (e.account === 'revenue') {
        sales += e.credit - e.debit;
        invoices.add(e.documentRef || '');
      } else if (e.account === 'cogs') {
        cogs += e.debit - e.credit;
      } else if (e.account === 'scrap_expense') {
        scrap += e.debit - e.credit;
      }
    });

    return {
      todaySales: sales,
      todayCogs: cogs,
      todayScrap: scrap,
      todayProfit: sales - cogs - scrap,
      todayInvoices: invoices.size,
    };
  }, [todayEntries]);

  // 🚀 تحسين الأداء 3: حساب المنتجات الحرجة
  const criticalItems = useMemo(() => {
    const alerts: Array<{
      id: string;
      name: string;
      messageAr: string;
      messageFr: string;
      isExpiry: boolean;
    }> = [];

    const thirtyDays = new Date();
    thirtyDays.setDate(thirtyDays.getDate() + 30);

    products.forEach((p: Product) => {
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

      batches.forEach(b => {
        if (b.qty > 0 && new Date(b.expiryDate) <= thirtyDays) {
          const days = Math.ceil(
            (new Date(b.expiryDate).getTime() - new Date().getTime()) / 86400000
          );
          alerts.push({
            id: `${p.id}-exp-${b.batchNo}`,
            name: p.name,
            messageAr:
              days < 0
                ? `منتهية الصلاحية منذ ${Math.abs(days)} يوم`
                : `تنتهي في ${days} يوم (${b.qty} وحدة)`,
            messageFr:
              days < 0 ? `Expiré il y a ${Math.abs(days)}j` : `Expire dans ${days}j (${b.qty} u)`,
            isExpiry: true,
          });
        }
      });
    });

    products
      .filter((p: Product) => p.shopStock <= p.minStock)
      .forEach((p: Product) => {
        alerts.push({
          id: p.id.toString(),
          name: p.name,
          messageAr: `المخزون: ${p.shopStock} (الحد: ${p.minStock})`,
          messageFr: `Stock: ${p.shopStock} (Alerte: ${p.minStock})`,
          isExpiry: false,
        });
      });

    return alerts.sort((a, _b) => (a.isExpiry ? -1 : 1)).slice(0, 6);
  }, [products]);

  // 🚀 تحسين الأداء 4: حساب ديون الزبائن
  const { totalDebt, blacklisted, topDebtors } = useMemo(() => {
    let debt = 0,
      blocked = 0,
      near = 0;
    const debtors: DashboardCustomer[] = [];

    customers.forEach((c: DashboardCustomer) => {
      debt += c.debt;
      if (c.blacklist) blocked++;
      else if (c.creditLimit !== null && c.creditLimit > 0 && c.debt / c.creditLimit >= 0.85)
        near++;

      if (c.debt > 0) debtors.push(c);
    });

    return {
      totalDebt: debt,
      blacklisted: blocked,
      nearLimit: near,
      topDebtors: debtors.sort((a, b) => b.debt - a.debt).slice(0, 4),
    };
  }, [customers]);

  // 🚀 تحسين الأداء 5: بيانات الرسوم البيانية (مبيعات آخر 7 أيام)
  const last7DaysSalesData = useMemo(() => {
    const data = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const dateStr = d.toISOString().split('T')[0];
      const dayEntries = ledger.filter(
        (e: LedgerEntry) =>
          e.date && e.date.split(' ')[0] === dateStr && !cancelledDocIds.has(e.documentRef || '')
      );
      let sales = 0;
      let profit = 0;
      dayEntries.forEach((e: LedgerEntry) => {
        if (e.account === 'revenue') sales += e.credit - e.debit;
        if (e.account === 'cogs') profit -= e.debit - e.credit; // cogs debit reduces profit
      });
      profit += sales; // Profit = Sales - COGS

      const dayName = new Intl.DateTimeFormat('ar-DZ', { weekday: 'short' }).format(d);
      data.push({ name: dayName, sales, profit });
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

  const handleGenerateInsights = async () => {
    setIsGeneratingAI(true);
    try {
      const gemini = new GeminiProvider();
      const agent = new SalesAgent(gemini);

      // تجهيز الحركات المالية لليوم من الفواتير (documents)
      const transactions = documents
        .filter(
          (d: SalesDocument) =>
            (d.type === 'invoice' || d.type === 'فاتورة') &&
            d.date &&
            d.date.startsWith(todayStr) &&
            d.status !== 'cancelled' &&
            d.status !== 'ملغاة'
        )
        .map((d: SalesDocument) => ({
          id: d.id as unknown as number,
          date: d.date,
          items: d.items?.map(i => ({ name: i.name, qty: i.qty, price: i.price })) || [],
          total: d.total || 0,
          customerId: d.customerId as unknown as number,
        }));

      const insights = await agent.analyzeDaily(transactions);
      logger.debug('📊 التحليل (Gemini AI):', insights);

      const reportHtml =
        lang === 'ar'
          ? `📊 <b>التحليل الذكي (Gemini AI):</b><br/>
           • المبيعات: <b>${escapeHtml(formatDZD(insights.totalRevenue))}</b> (${escapeHtml(insights.transactionCount)} فاتورة).<br/>
           • المنتجات الأكثر مبيعاً: ${insights.topProducts.map(p => `<b>${escapeHtml(p.name)}</b> (${escapeHtml(p.soldQty)})`).join('، ') || 'لا يوجد'}.<br/>
           • أوقات الذروة: ${escapeHtml(insights.peakHours.join('، ')) || 'غير محدد'}.<br/>
           • <b>توصية الذكاء الاصطناعي:</b> ${escapeHtml(insights.recommendation)}`
          : `📊 <b>Analyse IA (Gemini):</b><br/>
           • Ventes: <b>${escapeHtml(formatDZD(insights.totalRevenue))}</b> (${escapeHtml(insights.transactionCount)} docs).<br/>
           • Top produits: ${insights.topProducts.map(p => `<b>${escapeHtml(p.name)}</b>`).join(', ') || 'N/A'}.<br/>
           • <b>Recommandation AI:</b> ${escapeHtml(insights.recommendation)}`;

      setAiReport(reportHtml);
      toast.success(
        lang === 'ar' ? 'تم تحليل المبيعات بواسطة الذكاء الاصطناعي بنجاح!' : 'Analyse IA réussie !'
      );
    } catch (error: unknown) {
      logger.error('AI Error:', error);
      toast.error(lang === 'ar' ? 'فشل التحليل الذكي' : "Échec de l'analyse");
    } finally {
      setIsGeneratingAI(false);
    }
  };

  return (
    <div className="space-y-8 max-w-7xl mx-auto pb-10" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      {/* Title Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h2 className="text-3xl font-black text-slate-800 tracking-tight flex items-center gap-3">
            <span className="p-2.5 bg-gradient-to-tr from-indigo-500 to-purple-500 text-white rounded-2xl shadow-lg shadow-indigo-500/20">
              <Sparkles className="w-6 h-6 animate-pulse" />
            </span>
            {lang === 'ar' ? 'لوحة تحكم المدير (ERP Dashboard)' : 'Tableau de Bord Manager'}
          </h2>
          <p className="text-slate-500 font-semibold mt-1">
            {lang === 'ar'
              ? 'مركز المراقبة الذكي للعمليات المالية والمخزن الجاري'
              : 'Centre de contrôle des finances et de la logistique du magasin'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 px-5 py-2.5 rounded-2xl shadow-sm text-slate-700 font-bold text-sm font-mono flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
          {lang === 'ar' ? `تاريخ اليوم: ${todayStr}` : `Date: ${todayStr}`}
        </div>
      </div>

      {/* Main KPI Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {/* WIDGET 1: FINANCIAL HEALTH */}
        <motion.div
          whileHover={{ y: -4, scale: 1.01 }}
          transition={{ type: 'spring', stiffness: 400, damping: 25 }}
          onClick={() => setActiveTab && setActiveTab('reports', 'invoices')}
          className="bg-white border border-slate-100 shadow-[0_8px_30px_rgb(0,0,0,0.04)] rounded-3xl p-7 flex flex-col justify-between hover:shadow-[0_8px_30px_rgb(99,102,241,0.08)] hover:border-indigo-100 cursor-pointer transition-colors duration-300"
        >
          <div className="space-y-5">
            <div className="flex justify-between items-center pb-4 border-b border-slate-50">
              <span className="text-xs font-black text-slate-500 uppercase flex items-center gap-2 tracking-wider">
                <Coins className="w-4 h-4 text-indigo-500" />
                {lang === 'ar' ? 'الأداء المالي اليومي' : 'Performance Financière'}
              </span>
              <span className="text-[10px] font-black text-emerald-600 bg-emerald-50 px-2 py-1 rounded-lg flex items-center gap-1">
                <ArrowUpRight className="w-3 h-3" /> مباشر
              </span>
            </div>

            <div className="space-y-1">
              <p className="text-[11px] font-bold text-slate-400">
                {lang === 'ar' ? 'إجمالي المبيعات اليومية' : 'Total Ventes Quotidiennes'}
              </p>
              <h3 className="text-4xl font-black text-slate-800 tracking-tight font-mono">
                {formatDZD(todaySales)}
              </h3>
            </div>

            <div className="grid grid-cols-2 gap-4 pt-5 border-t border-slate-50">
              <div>
                <p className="text-[10px] font-bold text-slate-400 mb-0.5">
                  {lang === 'ar' ? 'صافي الربح التقديري' : 'Bénéfice Net'}
                </p>
                <p className="text-lg font-black text-emerald-600 font-mono">
                  {formatDZD(todayProfit)}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold text-slate-400 mb-0.5">
                  {lang === 'ar' ? 'عدد الفواتير المصدرة' : 'Nombre de Factures'}
                </p>
                <p className="text-lg font-black text-slate-700 font-mono">
                  {todayInvoices}{' '}
                  <span className="text-[10px] font-bold text-slate-400">
                    {lang === 'ar' ? 'فاتورة' : 'doc'}
                  </span>
                </p>
              </div>
            </div>
          </div>
        </motion.div>

        {/* WIDGET 2: INVENTORY ALERT */}
        <motion.div
          whileHover={{ y: -4, scale: 1.01 }}
          transition={{ type: 'spring', stiffness: 400, damping: 25 }}
          onClick={() => setActiveTab && setActiveTab('inventory')}
          className="bg-white border border-slate-100 shadow-[0_8px_30px_rgb(0,0,0,0.04)] rounded-3xl p-7 flex flex-col justify-between hover:shadow-[0_8px_30px_rgb(245,158,11,0.08)] hover:border-amber-200 cursor-pointer transition-colors duration-300"
        >
          <div className="space-y-5">
            <div className="flex justify-between items-center pb-4 border-b border-slate-50">
              <span className="text-xs font-black text-slate-500 uppercase flex items-center gap-2 tracking-wider">
                <Package className="w-4 h-4 text-rose-500" />
                {lang === 'ar' ? 'تنبيهات المخزون الحرجة' : 'Alertes Logistiques'}
              </span>
              <span className="text-[10px] font-black text-rose-600 bg-rose-50 border border-rose-100 px-2 py-1 rounded-lg flex items-center gap-1">
                <AlertTriangle className="w-3 h-3" />
                {criticalItems.length} {lang === 'ar' ? 'تنبيه' : 'alertes'}
              </span>
            </div>

            <div className="space-y-3 overflow-y-auto max-h-[160px] custom-scrollbar pr-2">
              {criticalItems.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-6 text-slate-400 opacity-70">
                  <ShieldCheck className="w-10 h-10 mb-2 text-emerald-500" />
                  <span className="text-xs font-bold">
                    {lang === 'ar' ? 'المخزون مثالي لا يوجد نواقص.' : 'Stock optimal.'}
                  </span>
                </div>
              ) : (
                criticalItems.map(item => (
                  <div
                    key={item.id}
                    className="flex justify-between items-center p-3 bg-slate-50/80 hover:bg-slate-100 rounded-xl transition-all border border-slate-100"
                  >
                    <div>
                      <p className="text-xs font-bold text-slate-800">{item.name}</p>
                      <p
                        className={`text-[10px] font-bold mt-0.5 ${item.isExpiry ? 'text-amber-500' : 'text-rose-500'}`}
                      >
                        {lang === 'ar' ? item.messageAr : item.messageFr}
                      </p>
                    </div>
                    <button
                      onClick={() => setActiveTab && setActiveTab('suppliers')}
                      className="px-3 py-1.5 bg-white border border-slate-200 text-slate-600 hover:text-indigo-600 text-[10px] font-black rounded-lg shadow-sm transition-all"
                    >
                      {lang === 'ar' ? 'طلب' : 'Commander'}
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </motion.div>

        {/* WIDGET 3: AI INSIGHTS */}
        <motion.div
          whileHover={{ y: -4, scale: 1.01 }}
          transition={{ type: 'spring', stiffness: 400, damping: 25 }}
          className="bg-gradient-to-br from-indigo-900 via-slate-900 to-slate-900 text-white shadow-xl rounded-3xl p-7 flex flex-col justify-between relative overflow-hidden"
        >
          <div className="absolute top-0 right-0 w-32 h-32 bg-indigo-500/10 rounded-full blur-3xl"></div>

          <div className="space-y-5 relative z-10">
            <div className="flex justify-between items-center pb-4 border-b border-slate-700/50">
              <span className="text-xs font-black text-indigo-200 uppercase flex items-center gap-2 tracking-wider">
                <Bot className="w-4 h-4 text-indigo-400" />
                {lang === 'ar' ? 'مركز التحليلات الذكي' : 'Analyses IA'}
              </span>
              <span className="text-[10px] font-black text-indigo-300 bg-indigo-900/50 border border-indigo-700/50 px-2 py-1 rounded-lg flex items-center gap-1">
                AI Studio
              </span>
            </div>

            <div className="space-y-3 min-h-[140px] flex flex-col justify-center">
              {aiReport ? (
                <div
                  className="text-xs text-slate-300 leading-relaxed bg-slate-800/50 border border-slate-700/50 rounded-2xl p-4 animate-in fade-in duration-300"
                  dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(aiReport) }}
                />
              ) : (
                <div className="text-center py-4 space-y-4">
                  <p className="text-xs text-slate-400 font-semibold leading-relaxed px-4">
                    {lang === 'ar'
                      ? 'احصل على تقرير ذكي لحظي يحلل أداء مبيعات اليوم ويقترح إجراءات للمخزن.'
                      : 'Générez des recommandations intelligentes basées sur les données réelles.'}
                  </p>
                  <button
                    onClick={handleGenerateInsights}
                    disabled={isGeneratingAI}
                    className="w-full py-3 bg-indigo-500 hover:bg-indigo-600 text-white rounded-xl text-xs font-black disabled:opacity-50 transition-all flex items-center justify-center gap-2 shadow-lg shadow-indigo-500/20"
                  >
                    <Sparkles className="w-4 h-4" />
                    {isGeneratingAI
                      ? lang === 'ar'
                        ? 'جاري التحليل...'
                        : 'Analyse en cours...'
                      : lang === 'ar'
                        ? 'توليد التوصيات الذكية'
                        : 'Générer les analyses'}
                  </button>
                </div>
              )}
            </div>
          </div>

          {aiReport && (
            <button
              onClick={() => setAiReport(null)}
              className="w-full text-center text-[10px] font-bold text-slate-400 hover:text-white transition-colors pt-4 border-t border-slate-700/50 mt-4 relative z-10"
            >
              {lang === 'ar' ? 'إغلاق التقرير' : 'Fermer le rapport'}
            </button>
          )}
        </motion.div>
      </div>

      {/* CHARTS ROW: Interactive Area & Pie Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Weekly Sales Area Chart */}
        <div className="bg-white border border-slate-100 shadow-[0_8px_30px_rgb(0,0,0,0.04)] rounded-3xl p-7 lg:col-span-2">
          <div className="flex justify-between items-center pb-5 mb-5 border-b border-slate-50">
            <span className="text-sm font-black text-slate-800 flex items-center gap-2">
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
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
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
        <div className="bg-white border border-slate-100 shadow-[0_8px_30px_rgb(0,0,0,0.04)] rounded-3xl p-7">
          <div className="flex justify-between items-center pb-5 mb-2 border-b border-slate-50">
            <span className="text-sm font-black text-slate-800 flex items-center gap-2">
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
        <div className="bg-white border border-slate-100 shadow-[0_8px_30px_rgb(0,0,0,0.04)] rounded-3xl p-7 transition-all duration-300">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-50 mb-5">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-rose-50 rounded-xl">
                <CreditCard className="w-5 h-5 text-rose-500" />
              </div>
              <span className="text-sm font-black text-slate-800">
                {lang === 'ar'
                  ? 'مركز الديون والحسابات المفتوحة (الكريدي)'
                  : 'Centre des Créances Clients'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs font-black text-rose-600 bg-rose-50 border border-rose-100 px-3 py-2 rounded-xl tabular-nums shadow-sm">
                {lang === 'ar' ? 'إجمالي المستحقات:' : 'Total:'} {formatDZD(totalDebt)}
              </span>
              {blacklisted > 0 && (
                <span className="text-xs font-bold text-slate-600 bg-slate-50 border border-slate-200 px-3 py-2 rounded-xl flex items-center gap-1.5 shadow-sm">
                  <Ban className="w-3.5 h-3.5 text-slate-400" />
                  {blacklisted} {lang === 'ar' ? 'محظور' : 'bloqué(s)'}
                </span>
              )}
            </div>
          </div>

          {topDebtors.length === 0 ? (
            <div className="text-center py-6 text-slate-400 text-xs font-bold flex flex-col items-center justify-center gap-2">
              <ShieldCheck className="w-8 h-8 text-emerald-400 mb-1" />
              {lang === 'ar'
                ? 'لا يوجد أي كريدي مستحق على الزبائن! وضع مالي ممتاز.'
                : 'Aucune créance en cours !'}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {topDebtors.map((c: DashboardCustomer) => {
                const pct =
                  c.creditLimit === null
                    ? 0
                    : c.creditLimit === 0
                      ? c.debt > 0
                        ? 100
                        : 0
                      : Math.min(100, Math.round((c.debt / c.creditLimit) * 100));
                const isNear = pct >= 85;
                return (
                  <div
                    key={c.id}
                    className={`p-4 rounded-2xl border text-right space-y-3 transition-colors hover:shadow-md ${c.blacklist ? 'bg-slate-50 border-slate-200' : isNear ? 'bg-amber-50/50 border-amber-100' : 'bg-white border-slate-100 shadow-sm'}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-[10px] font-black px-2 py-0.5 rounded-lg ${c.blacklist ? 'bg-slate-200 text-slate-600' : isNear ? 'bg-amber-100 text-amber-700' : 'bg-slate-100 text-slate-600'}`}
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
                      <p className="font-black text-slate-800 text-xs truncate">{c.name}</p>
                    </div>
                    <p className="text-lg font-black text-rose-600 tabular-nums">
                      {formatDZD(c.debt)}
                    </p>
                    <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${c.blacklist || pct >= 100 ? 'bg-slate-400' : isNear ? 'bg-amber-500' : 'bg-emerald-500'}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <p className="text-[10px] text-slate-400 font-bold">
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
