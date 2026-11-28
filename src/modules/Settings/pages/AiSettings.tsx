import React, { useState, useEffect, useCallback } from 'react';
import { useStore } from '../../../store/useStore';
import { apiFetch } from '../../../api/client';
import toast from 'react-hot-toast';
import {
  Brain,
  Key,
  Sparkles,
  Cpu,
  Activity,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Trash2,
  Eye,
  EyeOff,
  Save,
  Loader2,
  RefreshCw,
} from 'lucide-react';

interface AiUsageResponse {
  success: boolean;
  count: number;
  limit: number;
}

interface TestGeminiResponse {
  success: boolean;
  message: string;
}

const AVAILABLE_MODELS = [
  {
    id: 'gemini-3.8-flash',
    name: 'Gemini 3.8 Flash (موصى به)',
    badge: 'الجيل الأحدث',
    desc: 'النموذج الأسرع والأعلى دقة للتعرف على فواتير الموردين (OCR) والأوامر الصوتية باللغتين العربية والفرنسية.',
  },
  {
    id: 'gemini-3.5-flash-lite',
    name: 'Gemini 3.5 Flash-Lite',
    badge: 'فائق السرعة',
    desc: 'نموذج مخفف واقتصادي، مثالي للاتصال المحدود والاستجابة الفورية.',
  },
  {
    id: 'gemini-2.5-flash',
    name: 'Gemini 2.5 Flash',
    badge: 'مستقر',
    desc: 'نموذج مستقر ذو دقة عالية واستهلاك متوازن.',
  },
  {
    id: 'gemini-2.5-flash-lite',
    name: 'Gemini 2.5 Flash-Lite',
    badge: 'اقتصادي موثوق',
    desc: 'نموذج نشط وسريع من الجيل 2.5 كبديل احتياطي عالي الاعتمادية.',
  },
];

export default function AiSettings() {
  const settings = useStore(state => state.settings);
  const saveSettings = useStore(state => state.saveSettings);
  const currentUser = useStore(state => state.currentUser);
  const canEdit = !currentUser?.role?.name || currentUser.role.name === 'admin';

  const secrets = (settings._secrets as Record<string, boolean> | undefined) || {};
  const isKeyConfigured = Boolean(secrets.geminiApiKey_set || secrets.geminiApiKey_env_set);

  const [form, setForm] = useState({
    geminiApiKey: '',
    geminiModel: (settings.geminiModel as string) || 'gemini-3.8-flash',
  });

  const [showKey, setShowKey] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);

  // Usage state
  const [usage, setUsage] = useState<{ count: number; limit: number } | null>(null);
  const [isLoadingUsage, setIsLoadingUsage] = useState(false);

  const fetchUsage = useCallback(async () => {
    try {
      const res = await apiFetch<AiUsageResponse>('/api/settings/ai-usage');
      if (res && res.success) {
        setUsage({ count: res.count, limit: res.limit || 1500 });
      }
    } catch {
      // ignore
    } finally {
      setIsLoadingUsage(false);
    }
  }, []);

  const handleRefreshUsage = () => {
    setIsLoadingUsage(true);
    void fetchUsage();
  };

  useEffect(() => {
    let active = true;
    void apiFetch<AiUsageResponse>('/api/settings/ai-usage')
      .then(res => {
        if (active && res?.success) {
          setUsage({ count: res.count, limit: res.limit || 1500 });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleTestConnection = async () => {
    if (!canEdit) return;
    setIsTesting(true);
    setTestResult(null);
    try {
      const res = await apiFetch<TestGeminiResponse>('/api/settings/test-gemini', {
        method: 'POST',
        body: JSON.stringify({
          modelName: form.geminiModel,
          apiKey: form.geminiApiKey || undefined,
        }),
      });

      if (res?.success) {
        setTestResult({ success: true, message: res.message });
        toast.success(res.message);
      } else {
        setTestResult({ success: false, message: res?.message || 'فشل الاتصال بخدمة Gemini' });
        toast.error(res?.message || 'فشل الاتصال');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'خطأ غير معروف أثناء فحص الاتصال';
      setTestResult({ success: false, message: msg });
      toast.error(msg);
    } finally {
      setIsTesting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || isSaving) return;
    setIsSaving(true);

    const payload: Record<string, unknown> = {
      geminiModel: form.geminiModel,
    };

    if (form.geminiApiKey.trim()) {
      payload.geminiApiKey = form.geminiApiKey.trim();
    }

    const res = await saveSettings(payload);
    if (res.success) {
      toast.success('تم حفظ إعدادات الذكاء الاصطناعي بنجاح');
      setForm(prev => ({ ...prev, geminiApiKey: '' }));
      void fetchUsage();
    } else {
      toast.error(res.error || 'فشل حفظ الإعدادات');
    }
    setIsSaving(false);
  };

  const handleClearApiKey = () => {
    if (!canEdit || isDeleting) return;
    setShowClearConfirm(true);
  };

  const confirmClearApiKey = async () => {
    if (!canEdit || isDeleting) return;
    setShowClearConfirm(false);
    setIsDeleting(true);
    try {
      const res = await apiFetch<{ success: boolean; message?: string; error?: string }>(
        '/api/settings/secret/geminiApiKey',
        { method: 'DELETE' }
      );
      if (res?.success) {
        toast.success('تم حذف مفتاح الذكاء الاصطناعي بنجاح');
        setForm(prev => ({ ...prev, geminiApiKey: '' }));
        setTestResult(null);
        useStore.setState(state => ({
          settings: {
            ...state.settings,
            geminiApiKey: '',
            _secrets: {
              ...((state.settings._secrets as Record<string, boolean>) || {}),
              geminiApiKey_set: false,
            },
          },
        }));
      } else {
        toast.error(res?.error || 'فشل حذف المفتاح');
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'فشل حذف المفتاح');
    } finally {
      setIsDeleting(false);
    }
  };

  const usagePercent = usage ? Math.min(100, Math.round((usage.count / usage.limit) * 100)) : 0;

  return (
    <div className="space-y-6" dir="rtl">
      {/* Header Info Banner */}
      <div className="bg-gradient-to-br from-indigo-500/10 via-purple-500/5 to-transparent border border-indigo-200/60 dark:border-indigo-900/40 rounded-2xl p-6">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-md shadow-indigo-500/20">
            <Brain className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-xl font-black text-slate-800 dark:text-slate-100 flex items-center gap-2">
              محرك الذكاء الاصطناعي والمسح الضوئي (Gemini AI & OCR)
              <span className="text-xs bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-300 font-bold px-2.5 py-0.5 rounded-full">
                Gen 3.8
              </span>
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
              يدير هذا القسم ربط نماذج Google Gemini الرسمية لمعالجة فواتير الموردين الورقية
              تلقائياً، واستخراج تواريخ الصلاحية، ودعم الكاشير الصوتي بالدارجة الجزائرية والفرنسية.
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Main Settings Form */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-8 space-y-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm"
        >
          {/* API Key Section */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-sm font-bold text-slate-700 dark:text-slate-200 flex items-center gap-2">
                <Key className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                مفتاح API الخاص بـ Google Gemini
              </label>
              {isKeyConfigured && (
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 dark:text-emerald-400 px-2.5 py-1 rounded-full border border-emerald-200 dark:border-emerald-800">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  المفتاح مثبت ونشط في الخادم
                </span>
              )}
            </div>

            <div className="relative">
              <input
                type={showKey ? 'text' : 'password'}
                data-testid="gemini-api-key-input"
                value={form.geminiApiKey}
                disabled={!canEdit}
                onChange={e => setForm(prev => ({ ...prev, geminiApiKey: e.target.value }))}
                placeholder={
                  isKeyConfigured
                    ? '•••••••••••••••••••••••••••••••••••••••• (اتركه فارغاً للإبقاء على الحالي)'
                    : 'ألصق مفتاح AIzaSy... هنا'
                }
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-xl px-4 py-2.5 pl-20 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 font-mono text-sm transition-colors disabled:opacity-50"
                dir="ltr"
              />
              <button
                type="button"
                onClick={() => setShowKey(!showKey)}
                aria-label={showKey ? 'إخفاء المفتاح' : 'إظهار المفتاح'}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 p-1"
              >
                {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <p className="text-xs text-slate-500 leading-relaxed">
              يمكنك استخراج مفتاح مجاني من منصة{' '}
              <a
                href="https://aistudio.google.com/app/apikey"
                target="_blank"
                rel="noreferrer"
                className="text-indigo-600 dark:text-indigo-400 font-bold underline"
              >
                Google AI Studio
              </a>
              . يتم تشفير المفتاح وتخزينه بأمان ولا يظهر أبداً في المتصفح.
            </p>
          </div>

          {/* Model Selection */}
          <div className="space-y-3 pt-4 border-t border-slate-100 dark:border-slate-800">
            <label className="text-sm font-bold text-slate-700 dark:text-slate-200 flex items-center gap-2">
              <Cpu className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              النموذج النشط لمعالجة الفواتير والأوامر
            </label>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {AVAILABLE_MODELS.map(m => {
                const isSelected = form.geminiModel === m.id;
                return (
                  <div
                    key={m.id}
                    onClick={() => canEdit && setForm(prev => ({ ...prev, geminiModel: m.id }))}
                    aria-disabled={!canEdit}
                    className={`${canEdit ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'} border rounded-xl p-3.5 transition-all flex flex-col justify-between ${
                      isSelected
                        ? 'border-indigo-600 bg-indigo-50/60 dark:bg-indigo-950/40 dark:border-indigo-500 shadow-sm ring-1 ring-indigo-500'
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-slate-50/50 dark:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-bold text-sm text-slate-800 dark:text-slate-200">
                        {m.name}
                      </span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                          isSelected
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {m.badge}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-normal">
                      {m.desc}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Test Connection Banner */}
          {testResult && (
            <div
              className={`p-4 rounded-xl border flex items-start gap-3 ${
                testResult.success
                  ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                  : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-300'
              }`}
            >
              {testResult.success ? (
                <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-600" />
              ) : (
                <XCircle className="w-5 h-5 shrink-0 text-rose-600" />
              )}
              <div className="text-xs leading-relaxed font-semibold">{testResult.message}</div>
            </div>
          )}

          {/* Action Buttons */}
          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="test-gemini-btn"
                onClick={handleTestConnection}
                disabled={!canEdit || isTesting || (!isKeyConfigured && !form.geminiApiKey)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-sm font-bold transition-colors disabled:opacity-40"
              >
                {isTesting ? (
                  <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
                ) : (
                  <Sparkles className="w-4 h-4 text-amber-500" />
                )}
                اختبار الاتصال
              </button>

              {isKeyConfigured && canEdit && (
                <button
                  type="button"
                  data-testid="clear-gemini-key-btn"
                  onClick={handleClearApiKey}
                  disabled={isDeleting}
                  className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-xs font-bold transition-colors disabled:opacity-40"
                >
                  <Trash2 className="w-4 h-4" />
                  حذف المفتاح
                </button>
              )}
            </div>

            {showClearConfirm && canEdit && (
              <div
                data-testid="clear-gemini-confirm-box"
                className="w-full p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 flex flex-wrap items-center justify-between gap-3"
              >
                <span className="text-xs font-bold text-rose-800 dark:text-rose-200">
                  تأكيد حذف مفتاح Gemini API؟ سيتوقف مسح الفواتير بالـ OCR والأوامر الصوتية.
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="confirm-clear-gemini-key-btn"
                    onClick={() => void confirmClearApiKey()}
                    disabled={isDeleting}
                    className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold"
                  >
                    نعم، احذف المفتاح
                  </button>
                  <button
                    type="button"
                    data-testid="cancel-clear-gemini-key-btn"
                    onClick={() => setShowClearConfirm(false)}
                    className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold"
                  >
                    إلغاء
                  </button>
                </div>
              </div>
            )}

            <button
              type="submit"
              data-testid="save-ai-settings-btn"
              disabled={!canEdit || isSaving}
              className="inline-flex items-center gap-2 px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm rounded-xl shadow-sm transition-colors disabled:opacity-50"
            >
              {isSaving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Save className="w-4 h-4" />
              )}
              حفظ التغييرات
            </button>
          </div>
        </form>

        {/* Sidebar: AI Quota & Capabilities */}
        <div className="lg:col-span-4 space-y-6">
          {/* Daily Quota Card */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm text-slate-800 dark:text-slate-200 flex items-center gap-2">
                <Activity className="w-4 h-4 text-indigo-600" />
                استهلاك الحصة اليومية
              </h3>
              <button
                type="button"
                onClick={handleRefreshUsage}
                disabled={isLoadingUsage}
                aria-label="تحديث الحصة"
                className="text-slate-400 hover:text-slate-600 p-1"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingUsage ? 'animate-spin' : ''}`} />
              </button>
            </div>

            {usage ? (
              <div className="space-y-2">
                <div className="flex justify-between text-xs font-bold">
                  <span className="text-slate-600 dark:text-slate-400">
                    {usage.count} / {usage.limit} طلب اليوم
                  </span>
                  <span className={usagePercent > 85 ? 'text-rose-600' : 'text-indigo-600'}>
                    {usagePercent}%
                  </span>
                </div>
                <div className="w-full h-2.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      usagePercent > 85
                        ? 'bg-rose-500'
                        : 'bg-gradient-to-r from-indigo-500 to-emerald-400'
                    }`}
                    style={{ width: `${usagePercent}%` }}
                  />
                </div>
                <p className="text-[11px] text-slate-400 leading-tight">
                  تتجدد الحصة المجانية تلقائياً كل 24 ساعة وفقاً لسياسة Google Cloud.
                </p>
              </div>
            ) : (
              <div className="text-xs text-slate-400">جاري فحص الحصة...</div>
            )}
          </div>

          {/* Capabilities Guide */}
          <div className="bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-5 space-y-3">
            <h4 className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5" />
              الميزات المفعلة عبر الذكاء الاصطناعي
            </h4>
            <ul className="text-xs text-slate-600 dark:text-slate-400 space-y-2 leading-relaxed">
              <li className="flex items-start gap-2">
                <span className="text-emerald-500 font-bold">✓</span>
                مسح واستخراج فواتير المشتريات من الصور و PDF وربطها بالمخزون.
              </li>
              <li className="flex items-start gap-2">
                <span className="text-emerald-500 font-bold">✓</span>
                رصد تواريخ نهاية الصلاحية على عبوات المنتجات للحد من التالف.
              </li>
              <li className="flex items-start gap-2">
                <span className="text-emerald-500 font-bold">✓</span>
                التعرف الصوتي على طلبات البيع للكاشير بالدارجة والعربية.
              </li>
              <li className="flex items-start gap-2">
                <span className="text-emerald-500 font-bold">✓</span>
                المساعد المالي الذكي والإجابة عن مؤشرات الأداء عبر تطبيق الهاتف.
              </li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
