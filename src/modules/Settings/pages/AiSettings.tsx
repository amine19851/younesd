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
  Search,
  Tags,
  Truck,
} from 'lucide-react';

interface AiUsageResponse {
  success: boolean;
  count: number;
  limit: number;
  tokensUsed?: number;
}

interface ItemAliasRow {
  id: number;
  supplier_item_name: string;
  supplier_id: string;
  internal_product_id: number;
  product_name?: string | null;
  supplier_name?: string | null;
  created_at?: string;
}

interface SupplierAliasRow {
  id: number;
  raw_supplier_name: string;
  internal_supplier_id: string;
  supplier_name?: string | null;
  created_at?: string;
}

interface TestGeminiResponse {
  success: boolean;
  message: string;
}

const AVAILABLE_MODELS = [
  {
    id: 'gemini-helium',
    name: 'Gemini Helium (موصى به)',
    badge: 'افتراضي فائق السرعة',
    desc: 'النموذج الأحدث والأكثر كفاءة في السرعة والتوكنات للمهام اليومية وتصنيف الكتالوج وفواتير الموردين.',
  },
  {
    id: 'gemini-4-hydrogen',
    name: 'Gemini 4 Hydrogen',
    badge: 'الجيل الرابع السريع',
    desc: 'نموذج الجيل الرابع عالي الدقة متعددة الوسائط لقراءة فواتير الموردين باللغتين العربية والفرنسية والملفات الطويلة.',
  },
  {
    id: 'gemini-4-neon',
    name: 'Gemini 4 Neon',
    badge: 'سريع متطور',
    desc: 'نموذج الجيل الرابع السريع والمتوازن لمسح الفواتير الكثيفة والتقارير التحليلية بدقة واستجابة ممتازة.',
  },
  {
    id: 'gemini-4-carbon',
    name: 'Gemini 4 Carbon',
    badge: 'أقوى استدلال',
    desc: 'أقوى نماذج الجيل الرابع للفواتير الورقية الصعبة، الخط اليدوي، والجداول متعددة الصفحات المعقدة.',
  },
  {
    id: 'gemini-3.5-flash-lite',
    name: 'Gemini 3.5 Flash-Lite',
    badge: 'فائق السرعة',
    desc: 'نموذج مخفف واقتصادي فائق الاستجابة، مثالي للاتصالات المحدودة وعمليات المسح السريع.',
  },
  {
    id: 'gemini-3.1-flash-lite',
    name: 'Gemini 3.1 Flash-Lite',
    badge: 'اقتصادي خفيف',
    desc: 'نموذج خفيف احتياطي عالي الاعتمادية للطلبات المتكررة البسيطة.',
  },
];

const RETIRED_UI_MODELS = new Set([
  'gemini-4-argon',
  'gemini-3.8-flash',
  'gemini-3.7-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-3-flash-preview',
  'gemini-2.5-flash',
  'gemini-2.5-pro',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash',
  'gemini-2.0-flash-lite',
  'gemini-2.0-flash-exp',
  'gemini-1.5-flash',
  'gemini-1.5-pro',
]);

function normalizeUiModelId(rawModel: unknown): string {
  const clean = typeof rawModel === 'string' ? rawModel.trim() : '';
  const lower = clean.toLowerCase();
  if (lower === 'gemini-4-argon') return 'gemini-4-carbon';
  if (lower === 'gemini-2.5-flash-lite' || lower === 'gemini-2.0-flash-lite') {
    return 'gemini-3.5-flash-lite';
  }
  if (
    !clean ||
    RETIRED_UI_MODELS.has(lower) ||
    lower.includes('preview') ||
    lower.includes('latest') ||
    lower.startsWith('gemini-1.') ||
    lower.startsWith('gemini-2.')
  ) {
    return 'gemini-helium';
  }
  return clean;
}

const LEGACY_POISONED_GEMINI_PROMPT =
  'قم بقراءة هذه الفاتورة واستخراج المنتجات والأسعار في شكل مصفوفة JSON.';

function normalizeUiPrompt(rawPrompt: unknown): string {
  const clean = typeof rawPrompt === 'string' ? rawPrompt.trim() : '';
  if (!clean || clean === LEGACY_POISONED_GEMINI_PROMPT) return '';
  return clean;
}

function normalizeUiTemperature(rawTemp: unknown): number {
  const parsed = Number(rawTemp);
  if (!Number.isFinite(parsed)) return 0.2;
  return Number(Math.min(1, Math.max(0, parsed)).toFixed(1));
}

export default function AiSettings() {
  const settings = useStore(state => state.settings);
  const saveSettings = useStore(state => state.saveSettings);
  const currentUser = useStore(state => state.currentUser);
  const roleName =
    typeof currentUser?.role === 'string' ? currentUser.role : currentUser?.role?.name;
  const canEdit = !roleName || roleName === 'admin' || roleName === 'owner';

  const secrets = (settings._secrets as Record<string, boolean> | undefined) || {};
  const isDbKeySet = Boolean(secrets.geminiApiKey_set);
  const isEnvKeySet = Boolean(secrets.geminiApiKey_env_set);
  const isKeyConfigured = isDbKeySet || isEnvKeySet;

  const initialTemperature = normalizeUiTemperature(settings.geminiTemperature);
  const initialPrompt = normalizeUiPrompt(settings.geminiPrompt);
  const settingsSyncSignature = `${normalizeUiModelId(settings.geminiModel)}|${initialTemperature}|${initialPrompt}`;

  const [syncedSignature, setSyncedSignature] = useState(settingsSyncSignature);
  const [form, setForm] = useState({
    geminiApiKey: '',
    geminiModel: normalizeUiModelId(settings.geminiModel),
    geminiTemperature: initialTemperature,
    geminiPrompt: initialPrompt,
  });

  if (syncedSignature !== settingsSyncSignature) {
    setSyncedSignature(settingsSyncSignature);
    setForm(prev => ({
      ...prev,
      geminiModel: normalizeUiModelId(settings.geminiModel),
      geminiTemperature: initialTemperature,
      geminiPrompt: initialPrompt,
    }));
  }

  const [showKey, setShowKey] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);

  // Usage state
  const [usage, setUsage] = useState<{ count: number; limit: number; tokensUsed?: number } | null>(
    null
  );
  const [isLoadingUsage, setIsLoadingUsage] = useState(false);

  // OCR Aliases management state
  const [aliasTab, setAliasTab] = useState<'items' | 'suppliers'>('items');
  const [aliasSearch, setAliasSearch] = useState('');
  const [itemAliases, setItemAliases] = useState<ItemAliasRow[]>([]);
  const [supplierAliases, setSupplierAliases] = useState<SupplierAliasRow[]>([]);
  const [isLoadingAliases, setIsLoadingAliases] = useState(false);

  const canManageAliases =
    !currentUser?.role ||
    (typeof currentUser.role === 'string'
      ? currentUser.role === 'admin' || currentUser.role === 'manager'
      : currentUser.role.name === 'admin' || currentUser.role.name === 'manager');

  const fetchAliases = useCallback(
    async (searchTerm = aliasSearch) => {
      if (!canManageAliases) return;
      setIsLoadingAliases(true);
      try {
        const q = searchTerm.trim() ? `?search=${encodeURIComponent(searchTerm.trim())}` : '';
        const [itemsRes, supRes] = await Promise.all([
          apiFetch<{ success: boolean; aliases?: ItemAliasRow[] }>(`/api/ocr/aliases${q}`),
          apiFetch<{ success: boolean; aliases?: SupplierAliasRow[] }>(
            `/api/ocr/supplier-aliases${q}`
          ),
        ]);
        setItemAliases(Array.isArray(itemsRes?.aliases) ? itemsRes.aliases : []);
        setSupplierAliases(Array.isArray(supRes?.aliases) ? supRes.aliases : []);
      } catch {
        /* ignore */
      } finally {
        setIsLoadingAliases(false);
      }
    },
    [aliasSearch, canManageAliases]
  );

  const handleDeleteItemAlias = async (id: number) => {
    try {
      const res = await apiFetch<{ success: boolean }>(`/api/ocr/aliases/${id}`, {
        method: 'DELETE',
      });
      if (res?.success) {
        setItemAliases(prev => prev.filter(a => a.id !== id));
        toast.success('تم حذف الاسم البديل للمنتج');
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'تعذر حذف الاسم البديل');
    }
  };

  const handleDeleteSupplierAlias = async (id: number) => {
    try {
      const res = await apiFetch<{ success: boolean }>(`/api/ocr/supplier-aliases/${id}`, {
        method: 'DELETE',
      });
      if (res?.success) {
        setSupplierAliases(prev => prev.filter(a => a.id !== id));
        toast.success('تم حذف الاسم البديل للمورد');
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'تعذر حذف الاسم البديل');
    }
  };

  const fetchUsage = useCallback(async () => {
    try {
      const res = await apiFetch<AiUsageResponse>('/api/settings/ai-usage');
      if (res && res.success) {
        setUsage({
          count: res.count,
          limit: res.limit || 1500,
          tokensUsed: typeof res.tokensUsed === 'number' ? res.tokensUsed : undefined,
        });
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
          setUsage({
            count: res.count,
            limit: res.limit || 1500,
            tokensUsed: typeof res.tokensUsed === 'number' ? res.tokensUsed : undefined,
          });
        }
      })
      .catch(() => {});
    if (canManageAliases) {
      void Promise.all([
        apiFetch<{ success: boolean; aliases?: ItemAliasRow[] }>('/api/ocr/aliases'),
        apiFetch<{ success: boolean; aliases?: SupplierAliasRow[] }>('/api/ocr/supplier-aliases'),
      ])
        .then(([itemsRes, supRes]) => {
          if (!active) return;
          if (Array.isArray(itemsRes?.aliases)) setItemAliases(itemsRes.aliases);
          if (Array.isArray(supRes?.aliases)) setSupplierAliases(supRes.aliases);
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [canManageAliases]);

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
        timeoutMs: 20000,
        retries: 0,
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
    if (form.geminiTemperature !== initialTemperature) {
      payload.geminiTemperature = form.geminiTemperature;
    }
    if (form.geminiPrompt.trim() !== initialPrompt) {
      payload.geminiPrompt = form.geminiPrompt.trim();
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
                Gen 4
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
                  {isDbKeySet ? 'المفتاح مثبت ونشط في الخادم' : 'المفتاح نشط من بيئة الخادم (.env)'}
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

          {/* Advanced Tuning: Temperature & Custom Instructions */}
          <div className="space-y-4 pt-4 border-t border-slate-100 dark:border-slate-800">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="gemini-temperature-slider"
                  className="text-sm font-bold text-slate-700 dark:text-slate-200"
                >
                  درجة حرارة النموذج (Temperature)
                </label>
                <span
                  data-testid="gemini-temperature-value"
                  className="text-xs font-mono font-black px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800"
                >
                  {form.geminiTemperature.toFixed(1)}
                </span>
              </div>
              <input
                id="gemini-temperature-slider"
                data-testid="gemini-temperature-slider"
                type="range"
                min={0}
                max={1}
                step={0.1}
                disabled={!canEdit}
                value={form.geminiTemperature}
                onChange={e =>
                  setForm(prev => ({
                    ...prev,
                    geminiTemperature: Number(parseFloat(e.target.value).toFixed(1)),
                  }))
                }
                className="w-full h-2 bg-slate-200 dark:bg-slate-700 rounded-lg appearance-none cursor-pointer accent-indigo-600 disabled:opacity-50"
              />
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                قيمة منخفضة (0.1 – 0.3) موصى بها لدقة الأرقام والفواتير؛ قيمة أعلى (0.5 – 0.8)
                لصياغة تحليلية أكثر مرونة.
              </p>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="gemini-prompt-textarea"
                className="text-sm font-bold text-slate-700 dark:text-slate-200 block"
              >
                تعليمات مخصصة للمساعد المالي (اختياري)
              </label>
              <textarea
                id="gemini-prompt-textarea"
                data-testid="gemini-prompt-textarea"
                rows={2}
                maxLength={2000}
                disabled={!canEdit}
                value={form.geminiPrompt}
                onChange={e => setForm(prev => ({ ...prev, geminiPrompt: e.target.value }))}
                placeholder="مثال: ركّز في تقاريرك على هوامش ربح المشروبات والمواد الأساسية بالدارجة الجزائرية المختصرة..."
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-xl px-3.5 py-2.5 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-500/40 focus:border-indigo-500 disabled:opacity-50"
              />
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

              {isDbKeySet && canEdit && (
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
                {typeof usage.tokensUsed === 'number' && usage.tokensUsed > 0 && (
                  <div
                    data-testid="ai-usage-tokens"
                    className="flex justify-between text-[11px] font-bold text-slate-500 dark:text-slate-400 pt-1"
                  >
                    <span>التوكنات المستهلكة اليوم:</span>
                    <span className="font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
                      {usage.tokensUsed.toLocaleString('en-US')}
                    </span>
                  </div>
                )}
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
                مسح واستخراج فواتير المشتريات والمصاريف وملصقات المنتجات وسندات الدفع.
              </li>
              <li className="flex items-start gap-2">
                <span className="text-emerald-500 font-bold">✓</span>
                التصنيف التلقائي الجماعي للمنتجات غير المصنفة مع مزامنة فورية للهاتف.
              </li>
              <li className="flex items-start gap-2">
                <span className="text-emerald-500 font-bold">✓</span>
                التحليلات المالية الذكية ورادار إعادة التزويد التنبؤي من تبويب التقارير.
              </li>
              <li className="flex items-start gap-2">
                <span className="text-emerald-500 font-bold">✓</span>
                الأوامر الصوتية للكاشير بالدارجة والعربية ومساعد مؤشرات الهاتف.
              </li>
            </ul>
          </div>
        </div>
      </div>

      {/* OCR Auto-Learned Aliases Management Card */}
      {canManageAliases && (
        <div
          data-testid="ocr-aliases-card"
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-black text-slate-800 dark:text-slate-100 flex items-center gap-2">
                <Tags className="w-4 h-4 text-indigo-600" />
                قاموس الأسماء البديلة المكتسبة للـ OCR (Aliases)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                مراجعة وحذف أي ربط خاطئ بين مسميات فواتير الموردين وأصناف أو موردي المتجر.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setAliasTab('items')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors ${
                  aliasTab === 'items'
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                <Tags className="w-3.5 h-3.5" />
                الأصناف ({itemAliases.length})
              </button>
              <button
                type="button"
                onClick={() => setAliasTab('suppliers')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors ${
                  aliasTab === 'suppliers'
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                <Truck className="w-3.5 h-3.5" />
                الموردون ({supplierAliases.length})
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={aliasSearch}
                onChange={e => setAliasSearch(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void fetchAliases(aliasSearch);
                  }
                }}
                placeholder="ابحث بالاسم الوارد في الفاتورة أو اسم الصنف/المورد..."
                className="w-full pr-9 pl-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <button
              type="button"
              onClick={() => void fetchAliases(aliasSearch)}
              disabled={isLoadingAliases}
              aria-label="بحث وتحديث البدائل"
              className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingAliases ? 'animate-spin' : ''}`} />
              <span>تحديث</span>
            </button>
          </div>

          <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-100 dark:border-slate-800 rounded-xl">
            {aliasTab === 'items' ? (
              itemAliases.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-400">
                  لا توجد أسماء بديلة مسجلة للأصناف حالياً.
                </div>
              ) : (
                itemAliases.map(a => (
                  <div
                    key={a.id}
                    className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/50"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-slate-800 dark:text-slate-100 truncate">
                        {a.supplier_item_name} ←{' '}
                        <span className="text-indigo-600 dark:text-indigo-400">
                          {a.product_name || `#${a.internal_product_id}`}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {a.supplier_name ? `مقيد بالمورد: ${a.supplier_name}` : 'عام لكل الموردين'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteItemAlias(a.id)}
                      aria-label={`حذف البديل ${a.supplier_item_name}`}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))
              )
            ) : supplierAliases.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">
                لا توجد أسماء بديلة مسجلة للموردين حالياً.
              </div>
            ) : (
              supplierAliases.map(a => (
                <div
                  key={a.id}
                  className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/50"
                >
                  <div className="min-w-0 flex-1 font-bold text-slate-800 dark:text-slate-100 truncate">
                    {a.raw_supplier_name} ←{' '}
                    <span className="text-indigo-600 dark:text-indigo-400">
                      {a.supplier_name || `#${a.internal_supplier_id}`}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteSupplierAlias(a.id)}
                    aria-label={`حذف بديل المورد ${a.raw_supplier_name}`}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
