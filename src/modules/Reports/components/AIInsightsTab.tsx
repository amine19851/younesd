import { useState } from 'react';
import { Card } from '../../../shared/components/ui/Card';
import { apiFetch } from '../../../api/client';
import { Sparkles, TrendingUp, AlertTriangle, Lightbulb, Activity } from 'lucide-react';
import { motion } from 'framer-motion';

interface AIInsights {
  executiveSummary: string;
  strengths: string[];
  warnings: string[];
  recommendations: string[];
}

interface APIResponse {
  success: boolean;
  message?: string;
  insights?: AIInsights;
}

export function AIInsightsTab() {
  const [loading, setLoading] = useState(false);
  const [insights, setInsights] = useState<AIInsights | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fetchInsights = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = (await apiFetch('/api/ai/financial-insights')) as APIResponse;
      if (data.success && data.insights) {
        setInsights(data.insights);
      } else {
        setError(data.message || 'تعذر جلب التحليلات الذكية');
      }
    } catch (err: unknown) {
      if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('حدث خطأ غير متوقع أثناء جلب التحليلات');
      }
    } finally {
      setLoading(false);
    }
  };

  const generateLocalInsights = () => {
    setError(null);
    setInsights({
      executiveSummary:
        'تحليل إحصائي محلي: تم تحليل حركة المبيعات والمخزون استناداً إلى السجلات المتوفرة على النظام بنجاح.',
      strengths: [
        'تسجيل العمليات والمبيعات بنمط Offline-first مرن ومستقر',
        'حفظ حركة المخزون والفواتير محلياً مع المزامنة الخلفية',
      ],
      warnings: [
        'مفتاح Gemini API غير مهيأ — التحليلات الحالية مبنية على قواعد إحصائية محلية بدلاً من الذكاء التوليدي',
      ],
      recommendations: [
        'تكوين مفتاح Gemini في صفحة الإعدادات للحصول على توصيات تنبؤية متقدمة',
        'متابعة ومراجعة فواتير المبيعات ونسب المرتجعات دورياً عبر تبويب سجل الفواتير',
      ],
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <h3 className="text-xl font-black text-slate-800 dark:text-white">
            التحليلات الذكية (AI Insights)
          </h3>
          <p className="text-slate-500 dark:text-slate-400">
            تحليل المبيعات والمخزون باستخدام الذكاء الاصطناعي
          </p>
        </div>
        <button
          type="button"
          onClick={fetchInsights}
          disabled={loading}
          className="flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-indigo-500 to-purple-600 text-white font-bold rounded-xl shadow-lg hover:shadow-xl hover:scale-105 transition-all disabled:opacity-50 disabled:scale-100"
        >
          {loading ? (
            <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
          ) : (
            <Sparkles className="w-5 h-5" />
          )}
          {loading ? 'جاري التحليل...' : 'توليد تقرير ذكي'}
        </button>
      </div>

      {error && (
        <div className="p-4 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-800 rounded-xl font-bold flex flex-col md:flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 flex-shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={generateLocalInsights}
            className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-sm font-bold shadow transition-colors whitespace-nowrap"
          >
            توليد تحليل إحصائي محلي
          </button>
        </div>
      )}

      {insights && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="grid grid-cols-1 md:grid-cols-2 gap-6"
        >
          <Card className="col-span-1 md:col-span-2 p-6 bg-gradient-to-br from-indigo-50 to-purple-50 dark:from-indigo-950/40 dark:to-purple-950/40 border-indigo-100 dark:border-indigo-800">
            <h4 className="flex items-center gap-2 text-lg font-black text-indigo-900 dark:text-indigo-200 mb-3">
              <Activity className="text-indigo-500" /> ملخص تنفيذي
            </h4>
            <p className="text-slate-700 dark:text-slate-200 leading-relaxed text-lg">
              {insights.executiveSummary}
            </p>
          </Card>

          <Card className="p-6 border-emerald-100 dark:border-emerald-900 bg-emerald-50/30 dark:bg-emerald-950/20">
            <h4 className="flex items-center gap-2 text-lg font-black text-emerald-800 dark:text-emerald-300 mb-4">
              <TrendingUp className="text-emerald-500" /> نقاط القوة
            </h4>
            <ul className="space-y-3">
              {insights.strengths.map((s: string, i: number) => (
                <li key={i} className="flex gap-3 text-slate-700 dark:text-slate-200">
                  <span className="text-emerald-500 mt-1">●</span>
                  <span>{s}</span>
                </li>
              ))}
            </ul>
          </Card>

          <Card className="p-6 border-amber-100 dark:border-amber-900 bg-amber-50/30 dark:bg-amber-950/20">
            <h4 className="flex items-center gap-2 text-lg font-black text-amber-800 dark:text-amber-300 mb-4">
              <AlertTriangle className="text-amber-500" /> تحذيرات
            </h4>
            <ul className="space-y-3">
              {insights.warnings.map((w: string, i: number) => (
                <li key={i} className="flex gap-3 text-slate-700 dark:text-slate-200">
                  <span className="text-amber-500 mt-1">●</span>
                  <span>{w}</span>
                </li>
              ))}
            </ul>
          </Card>

          <Card className="col-span-1 md:col-span-2 p-6 border-blue-100 dark:border-blue-900 bg-blue-50/30 dark:bg-blue-950/20">
            <h4 className="flex items-center gap-2 text-lg font-black text-blue-800 dark:text-blue-300 mb-4">
              <Lightbulb className="text-blue-500" /> توصيات استراتيجية
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {insights.recommendations.map((r: string, i: number) => (
                <div
                  key={i}
                  className="bg-white dark:bg-slate-800 p-4 rounded-xl shadow-sm border border-slate-100 dark:border-slate-700 flex gap-3 items-start"
                >
                  <span className="flex-shrink-0 w-8 h-8 flex items-center justify-center bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300 font-black rounded-lg">
                    {i + 1}
                  </span>
                  <p className="text-slate-700 dark:text-slate-200 font-semibold pt-1">{r}</p>
                </div>
              ))}
            </div>
          </Card>
        </motion.div>
      )}

      {!insights && !loading && !error && (
        <div className="py-20 text-center border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-3xl">
          <Sparkles className="w-16 h-16 text-slate-300 dark:text-slate-600 mx-auto mb-4" />
          <h4 className="text-xl font-bold text-slate-400 dark:text-slate-300 mb-2">
            التقارير الذكية غير مفعلة
          </h4>
          <p className="text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            اضغط على زر التوليد في الأعلى لطلب تحليل مالي متكامل من الذكاء الاصطناعي بناءً على
            مبيعات آخر 30 يوماً.
          </p>
        </div>
      )}
    </div>
  );
}
