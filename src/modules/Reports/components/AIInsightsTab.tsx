import { useState } from 'react';
import { Card } from '../../../shared/components/ui/Card';
import { apiFetch } from '../../../api/client';
import { Sparkles, TrendingUp, AlertTriangle, Lightbulb, Activity, RefreshCw } from 'lucide-react';
import { motion } from 'framer-motion';

interface AIInsights {
  executiveSummary: string;
  strengths: string[];
  warnings: string[];
  recommendations: string[];
}

interface APIResponse {
  success: boolean;
  source?: 'ai' | 'local';
  cached?: boolean;
  error?: string;
  message?: string;
  insights?: AIInsights;
  localInsights?: AIInsights;
}

export function AIInsightsTab() {
  const [loading, setLoading] = useState(false);
  const [insights, setInsights] = useState<AIInsights | null>(null);
  const [source, setSource] = useState<'ai' | 'local' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fetchInsights = async (mode: 'auto' | 'local' = 'auto', refresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const data = (
        mode === 'local'
          ? await apiFetch('/api/ai/financial-insights?mode=local', {
              timeoutMs: 25000,
              retries: 0,
            })
          : await apiFetch(
              refresh ? '/api/ai/financial-insights?refresh=1' : '/api/ai/financial-insights',
              { timeoutMs: 70000, retries: 0 }
            )
      ) as APIResponse;
      if (data.success && data.insights) {
        setInsights(data.insights);
        setSource(data.source || (mode === 'local' ? 'local' : 'ai'));
      } else {
        if (data?.localInsights) {
          setInsights(data.localInsights);
          setSource('local');
        }
        setError(data.error || data.message || 'تعذر جلب التحليلات الذكية');
      }
    } catch (err: unknown) {
      let hasFallbackInsights = false;
      const maybePayload =
        err && typeof err === 'object' && 'payload' in err
          ? (err as { payload?: unknown }).payload
          : null;
      if (maybePayload && typeof maybePayload === 'object') {
        const payload = maybePayload as APIResponse;
        if (payload.localInsights) {
          setInsights(payload.localInsights);
          setSource('local');
          hasFallbackInsights = true;
        }
      }
      const errRec = err && typeof err === 'object' ? (err as Record<string, unknown>) : null;
      const isTimeoutErr =
        errRec?.code === 'REQUEST_TIMEOUT' ||
        errRec?.status === 504 ||
        (err instanceof Error && /timed out|انتهت مهلة/i.test(err.message));

      if (mode !== 'local' && !hasFallbackInsights && isTimeoutErr && !insights) {
        try {
          const localData = (await apiFetch('/api/ai/financial-insights?mode=local', {
            timeoutMs: 25000,
            retries: 0,
          })) as APIResponse;
          if (localData?.success && localData.insights) {
            setInsights(localData.insights);
            setSource('local');
            setError(
              'استغرق التحليل عبر Gemini وقتاً أطول من المعتاد؛ تم عرض التحليل الإحصائي المحلي الدقيق تلقائياً.'
            );
            return;
          }
        } catch {
          // Keep original timeout error below
        }
      }
      if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('حدث خطأ غير متوقع أثناء جلب التحليلات');
      }
    } finally {
      setLoading(false);
    }
  };

  const generateLocalInsights = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = (await apiFetch('/api/ai/financial-insights?mode=local', {
        timeoutMs: 25000,
        retries: 0,
      })) as APIResponse;
      if (data?.success && data.insights) {
        setInsights(data.insights);
        setSource('local');
        return;
      }
    } catch {
      // Offline fallback if local server is unreachable
    } finally {
      setLoading(false);
    }
    setSource('local');
    setInsights({
      executiveSummary:
        'تحليل إحصائي محلي (وضع عدم الاتصال): تعذّر الاتصال بالخادم لاستخراج أرقام آخر 30 يوماً حالياً.',
      strengths: ['النظام يعمل بنمط Offline-first مع حفظ المبيعات محلياً لحين عودة الاتصال'],
      warnings: ['تعذر قراءة إحصائيات دفتر الأستاذ من الخادم في هذه اللحظة'],
      recommendations: [
        'تحقق من تشغيل الخادم المحلي ثم اضغط مجدداً على زر التوليد لعرض الأرقام الدقيقة',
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
        <div className="flex items-center gap-2">
          {insights && (
            <button
              type="button"
              data-testid="refresh-ai-insights-btn"
              onClick={() => void fetchInsights('auto', true)}
              disabled={loading}
              className="flex items-center gap-1.5 px-3 py-2 bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 font-bold text-sm rounded-xl border border-slate-200 dark:border-slate-700 transition-colors disabled:opacity-50"
              title="تحديث التقرير وتجاوز الكاش"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              تحديث
            </button>
          )}
          <button
            type="button"
            onClick={() => void fetchInsights('local')}
            disabled={loading}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-sm rounded-xl border border-slate-200 dark:border-slate-700 transition-colors disabled:opacity-50"
          >
            <Activity className="w-4 h-4 text-indigo-500" />
            تحليل إحصائي فوري
          </button>
          <button
            type="button"
            onClick={() => void fetchInsights('auto')}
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
      </div>

      {error && (
        <div className="p-4 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-800 rounded-xl font-bold flex flex-col md:flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 flex-shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void generateLocalInsights()}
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
            <div className="flex items-center justify-between gap-2 mb-3">
              <h4 className="flex items-center gap-2 text-lg font-black text-indigo-900 dark:text-indigo-200">
                <Activity className="text-indigo-500" /> ملخص تنفيذي
              </h4>
              {source && (
                <span
                  data-testid="insights-source-badge"
                  className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                    source === 'ai'
                      ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-200'
                      : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-200'
                  }`}
                >
                  {source === 'ai' ? 'مدعوم بـ Gemini AI' : 'تحليل إحصائي محلي دقيق'}
                </span>
              )}
            </div>
            <p className="text-slate-700 dark:text-slate-200 leading-relaxed text-lg">
              {insights.executiveSummary}
            </p>
          </Card>

          <Card className="p-6 border-emerald-100 dark:border-emerald-900 bg-emerald-50/30 dark:bg-emerald-950/20">
            <h4 className="flex items-center gap-2 text-lg font-black text-emerald-800 dark:text-emerald-300 mb-4">
              <TrendingUp className="text-emerald-500" /> نقاط القوة
            </h4>
            <ul className="space-y-3">
              {(Array.isArray(insights.strengths) ? insights.strengths : []).map(
                (s: string, i: number) => (
                  <li key={i} className="flex gap-3 text-slate-700 dark:text-slate-200">
                    <span className="text-emerald-500 mt-1">●</span>
                    <span>{s}</span>
                  </li>
                )
              )}
            </ul>
          </Card>

          <Card className="p-6 border-amber-100 dark:border-amber-900 bg-amber-50/30 dark:bg-amber-950/20">
            <h4 className="flex items-center gap-2 text-lg font-black text-amber-800 dark:text-amber-300 mb-4">
              <AlertTriangle className="text-amber-500" /> تحذيرات
            </h4>
            <ul className="space-y-3">
              {(Array.isArray(insights.warnings) ? insights.warnings : []).map(
                (w: string, i: number) => (
                  <li key={i} className="flex gap-3 text-slate-700 dark:text-slate-200">
                    <span className="text-amber-500 mt-1">●</span>
                    <span>{w}</span>
                  </li>
                )
              )}
            </ul>
          </Card>

          <Card className="col-span-1 md:col-span-2 p-6 border-blue-100 dark:border-blue-900 bg-blue-50/30 dark:bg-blue-950/20">
            <h4 className="flex items-center gap-2 text-lg font-black text-blue-800 dark:text-blue-300 mb-4">
              <Lightbulb className="text-blue-500" /> توصيات استراتيجية
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {(Array.isArray(insights.recommendations) ? insights.recommendations : []).map(
                (r: string, i: number) => (
                  <div
                    key={i}
                    className="bg-white dark:bg-slate-800 p-4 rounded-xl shadow-sm border border-slate-100 dark:border-slate-700 flex gap-3 items-start"
                  >
                    <span className="flex-shrink-0 w-8 h-8 flex items-center justify-center bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300 font-black rounded-lg">
                      {i + 1}
                    </span>
                    <p className="text-slate-700 dark:text-slate-200 font-semibold pt-1">{r}</p>
                  </div>
                )
              )}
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
