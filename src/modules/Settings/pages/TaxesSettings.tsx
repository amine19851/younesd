import React, { useMemo, useState } from 'react';
import { useStore } from '../../../store/useStore';
import {
  Percent,
  Coins,
  ReceiptText,
  TrendingUp,
  Save,
  Loader2,
  Sparkles,
  Eye,
} from 'lucide-react';

function validatePercent(raw: string, emptyMsg: string, rangeMsg: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return emptyMsg;
  const num = Number(trimmed);
  if (Number.isNaN(num) || num < 0 || num > 100) return rangeMsg;
  return undefined;
}

const PRESET_FOOTERS = [
  'شكراً لزيارتكم! البضاعة المباعة لا ترد ولا تستبدل بعد 3 أيام.',
  'يسعدنا خدمتكم دائماً — الضمان ساري بوجود الفاتورة والعلبة الأصلية.',
  'المواد الغذائية المفتوحة والسلع الاستهلاكية لا تقبل الإرجاع.',
];

export default function TaxesSettings() {
  const settings = useStore(state => state.settings);
  const saveSettings = useStore(state => state.saveSettings);
  const currentUser = useStore(state => state.currentUser);
  const canEdit = !currentUser?.role?.name || currentUser.role.name === 'admin';

  const [isSaving, setIsSaving] = useState(false);
  const storeForm = useMemo(
    () => ({
      currency: (settings.currency as string) || 'د.ج',
      taxPercent: String(settings.taxPercent ?? 0),
      tvaEnabled: Boolean(settings.tvaEnabled),
      tvaMode: (settings.tvaMode === 'exclusive' ? 'exclusive' : 'inclusive') as
        'inclusive' | 'exclusive',
      creditMarkupPct: String(settings.creditMarkupPct ?? 5),
      invoiceFooter: (settings.invoiceFooter as string) || '',
    }),
    [
      settings.currency,
      settings.taxPercent,
      settings.tvaEnabled,
      settings.tvaMode,
      settings.creditMarkupPct,
      settings.invoiceFooter,
    ]
  );
  const [formDraft, setFormDraft] = useState<typeof storeForm | null>(null);
  const form = formDraft ?? storeForm;
  const setForm = (updater: React.SetStateAction<typeof storeForm>) => {
    setFormDraft(prev => {
      const current = prev ?? storeForm;
      return typeof updater === 'function' ? updater(current) : updater;
    });
  };

  const [errors, setErrors] = useState<{
    creditMarkupPct?: string;
    taxPercent?: string;
  }>({});

  const validate = (): boolean => {
    const nextErrors: { creditMarkupPct?: string; taxPercent?: string } = {};

    const markupErr = validatePercent(
      form.creditMarkupPct,
      'يرجى إدخال نسبة هامش البيع بالآجل',
      'يجب أن تكون النسبة بين 0 و 100%'
    );
    if (markupErr) nextErrors.creditMarkupPct = markupErr;

    const taxErr = validatePercent(
      form.taxPercent,
      'يرجى إدخال نسبة الضريبة',
      'يجب أن تكون نسبة الضريبة بين 0 و 100%'
    );
    if (taxErr) nextErrors.taxPercent = taxErr;

    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;

    if (!validate()) {
      return;
    }

    setIsSaving(true);

    const res = await saveSettings({
      currency: form.currency,
      taxPercent: Number(form.taxPercent),
      tvaEnabled: form.tvaEnabled,
      tvaMode: form.tvaMode,
      creditMarkupPct: Number(form.creditMarkupPct),
      invoiceFooter: form.invoiceFooter,
    });

    // Sync with hydrated store settings (reverts on failure or adopts persisted state on success)
    setFormDraft(null);
    if (!res.success) {
      setErrors({});
    }
    setIsSaving(false);
  };

  return (
    <div className="space-y-6" dir="rtl">
      <form
        onSubmit={handleSubmit}
        noValidate
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm p-6"
      >
        <div className="mb-6 border-b border-slate-100 dark:border-slate-800 pb-4">
          <h2 className="text-xl font-black text-slate-800 dark:text-slate-100 mb-2">
            الضرائب والرسوم
          </h2>
          <p className="text-slate-500 dark:text-slate-400 text-sm leading-relaxed">
            قم بضبط العملة الأساسية، نسبة هامش البيع بالآجل (الكريدي)، ونسبة الضريبة، ورسالة تذييل
            الفاتورة وسياسات الإرجاع.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* Form Fields */}
          <div className="lg:col-span-7 space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Currency */}
              <div>
                <label className="block text-sm font-bold text-slate-700 dark:text-slate-200 mb-2 flex items-center gap-2">
                  <Coins className="w-4 h-4 text-slate-400" />
                  العملة الأساسية
                </label>
                <input
                  type="text"
                  value={form.currency}
                  onChange={e => setForm(prev => ({ ...prev, currency: e.target.value }))}
                  placeholder="مثال: د.ج أو DZD"
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-xl px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition-colors"
                />
              </div>

              {/* Credit Markup Percent */}
              <div>
                <label className="block text-sm font-bold text-slate-700 dark:text-slate-200 mb-2 flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  نسبة هامش البيع بالآجل (الكريدي) %
                </label>
                <input
                  type="number"
                  data-testid="credit-markup-input"
                  min="0"
                  max="100"
                  step="0.1"
                  value={form.creditMarkupPct}
                  onChange={e => {
                    const val = e.target.value;
                    setForm(prev => ({ ...prev, creditMarkupPct: val }));
                    if (errors.creditMarkupPct) {
                      setErrors(prev => ({ ...prev, creditMarkupPct: undefined }));
                    }
                  }}
                  className={`w-full bg-slate-50 dark:bg-slate-800 border rounded-xl px-4 py-2.5 focus:outline-none focus:ring-2 transition-colors ${
                    errors.creditMarkupPct
                      ? 'border-red-400 focus:ring-red-500/50 focus:border-red-500'
                      : 'border-slate-200 dark:border-slate-700 focus:ring-indigo-500/50 focus:border-indigo-500'
                  } text-slate-800 dark:text-slate-100`}
                  dir="ltr"
                />
                {errors.creditMarkupPct ? (
                  <p className="text-xs text-red-600 dark:text-red-400 font-bold mt-1" role="alert">
                    {errors.creditMarkupPct}
                  </p>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    النسبة المضافة تلقائياً على المبلغ المتبقي غير المسدد عند وجود دين ناتج عن عملية
                    البيع.
                  </p>
                )}
              </div>
            </div>

            {/* Tax Percent & Optional TVA Engine */}
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl p-3.5">
                <div>
                  <span className="block text-sm font-bold text-slate-800 dark:text-slate-100">
                    تفعيل احتساب ضريبة القيمة المضافة (TVA)
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {form.tvaEnabled
                      ? 'مفعّل: يتم احتساب وتسجيل الضريبة في الدفتر المحاسبي وتفاصيل الفاتورة.'
                      : 'معطّل افتراضياً (نظام 0% TVA دون تأثير على التسعير الحالي).'}
                  </span>
                </div>
                <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-bold text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    data-testid="tva-enabled-toggle"
                    checked={form.tvaEnabled}
                    onChange={e => setForm(prev => ({ ...prev, tvaEnabled: e.target.checked }))}
                    className="w-4 h-4 accent-indigo-600 rounded"
                  />
                  <span>{form.tvaEnabled ? 'مفعّل' : 'غير مفعّل'}</span>
                </label>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-bold text-slate-700 dark:text-slate-200 mb-2 flex items-center gap-2">
                    <Percent className="w-4 h-4 text-slate-400" />
                    <span>نسبة الضريبة المضافة (%)</span>
                    <span className="text-xs text-slate-400 font-normal">
                      {form.tvaEnabled ? '(مطبقة على المبيعات)' : '(نظام 0% TVA افتراضياً)'}
                    </span>
                  </label>
                  <input
                    type="number"
                    data-testid="tax-percent-input"
                    min="0"
                    max="100"
                    step="0.01"
                    value={form.taxPercent}
                    onChange={e => {
                      const val = e.target.value;
                      setForm(prev => ({ ...prev, taxPercent: val }));
                      if (errors.taxPercent) {
                        setErrors(prev => ({ ...prev, taxPercent: undefined }));
                      }
                    }}
                    className={`w-full bg-slate-50 dark:bg-slate-800 border rounded-xl px-4 py-2.5 focus:outline-none focus:ring-2 transition-colors max-w-xs ${
                      errors.taxPercent
                        ? 'border-red-400 focus:ring-red-500/50 focus:border-red-500'
                        : 'border-slate-200 dark:border-slate-700 focus:ring-indigo-500/50 focus:border-indigo-500'
                    } text-slate-800 dark:text-slate-100`}
                    dir="ltr"
                  />
                  {errors.taxPercent && (
                    <p
                      className="text-xs text-red-600 dark:text-red-400 font-bold mt-1"
                      role="alert"
                    >
                      {errors.taxPercent}
                    </p>
                  )}
                </div>

                {form.tvaEnabled && (
                  <div>
                    <label className="block text-sm font-bold text-slate-700 dark:text-slate-200 mb-2">
                      طريقة احتساب الضريبة
                    </label>
                    <select
                      data-testid="tva-mode-select"
                      value={form.tvaMode}
                      onChange={e =>
                        setForm(prev => ({
                          ...prev,
                          tvaMode: e.target.value === 'exclusive' ? 'exclusive' : 'inclusive',
                        }))
                      }
                      className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-2.5 text-sm font-bold text-slate-800 dark:text-slate-100"
                    >
                      <option value="inclusive">مشمولة في سعر البيع (TTC)</option>
                      <option value="exclusive">مضافة فوق سعر البيع (HT + TVA)</option>
                    </select>
                  </div>
                )}
              </div>
            </div>

            {/* Invoice Footer */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="text-sm font-bold text-slate-700 dark:text-slate-200 flex items-center gap-2">
                  <ReceiptText className="w-4 h-4 text-slate-400" />
                  تذييل الفاتورة (الرسالة وسياسة الإرجاع)
                </label>
                <span className="text-xs text-slate-400">تظهر أسفل كل وصل مطبوع</span>
              </div>
              <textarea
                rows={3}
                data-testid="invoice-footer-input"
                value={form.invoiceFooter}
                onChange={e => setForm(prev => ({ ...prev, invoiceFooter: e.target.value }))}
                placeholder="مثال: شكراً لزيارتكم! البضاعة المباعة لا ترد ولا تستبدل بعد 3 أيام."
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-xl px-4 py-3 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition-colors resize-none"
              />

              {/* Preset quick buttons */}
              <div className="mt-2.5 space-y-1.5">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1">
                  <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                  اقتراحات سريعة لسياسات الإرجاع والضمان:
                </span>
                <div className="flex flex-wrap gap-2">
                  {PRESET_FOOTERS.map((preset, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setForm(prev => ({ ...prev, invoiceFooter: preset }))}
                      className="text-xs bg-slate-100 dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 hover:text-indigo-700 dark:hover:text-indigo-300 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:border-indigo-200 px-3 py-1.5 rounded-lg transition-colors text-right"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex justify-end">
              <button
                type="submit"
                disabled={isSaving || !canEdit}
                className="inline-flex items-center gap-2 px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl shadow-sm transition-colors disabled:opacity-50"
              >
                {isSaving ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Save className="w-4 h-4" />
                )}
                {isSaving ? 'جاري الحفظ في الخادم...' : 'حفظ إعدادات الأسعار والضرائب'}
              </button>
            </div>
          </div>

          {/* Live Receipt Footer Preview */}
          <div className="lg:col-span-5 flex flex-col items-center">
            <div className="w-full max-w-sm">
              <div className="flex items-center justify-between mb-3 px-1">
                <span className="text-xs font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                  <Eye className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  معاينة مباشرة لتذييل الفاتورة
                </span>
                <span className="text-[11px] font-semibold text-slate-400 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-md">
                  أسفل الوصل
                </span>
              </div>

              {/* Thermal paper mockup for footer */}
              <div
                data-testid="receipt-footer-preview"
                className="bg-amber-50/40 dark:bg-slate-800 border border-dashed border-amber-200/80 dark:border-slate-700 rounded-2xl p-5 shadow-sm text-center font-mono space-y-3 text-slate-800 dark:text-slate-100 select-none relative overflow-hidden"
              >
                <div className="space-y-1 text-xs text-slate-600 dark:text-slate-300 border-b border-dashed border-slate-300 dark:border-slate-600 pb-3">
                  {(() => {
                    const rate = form.tvaEnabled ? Math.max(0, Number(form.taxPercent) || 0) : 0;
                    const base = 1800;
                    const tvaAmt =
                      !form.tvaEnabled || rate <= 0
                        ? 0
                        : form.tvaMode === 'exclusive'
                          ? Math.round((base * rate) / 100)
                          : Math.round(base - base / (1 + rate / 100));
                    const netTotal =
                      form.tvaMode === 'exclusive' && form.tvaEnabled ? base + tvaAmt : base;
                    return (
                      <>
                        <div className="flex justify-between">
                          <span>المجموع الفرعي:</span>
                          <span>
                            {(form.tvaEnabled && form.tvaMode === 'inclusive'
                              ? base - tvaAmt
                              : base
                            ).toFixed(2)}{' '}
                            {form.currency}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span>الضريبة ({form.taxPercent}%):</span>
                          <span>
                            {tvaAmt.toFixed(2)} {form.currency}
                          </span>
                        </div>
                        <div className="flex justify-between font-bold text-sm text-slate-900 dark:text-slate-100 pt-1">
                          <span>الإجمالي للدفع:</span>
                          <span>
                            {netTotal.toFixed(2)} {form.currency}
                          </span>
                        </div>
                      </>
                    );
                  })()}
                </div>

                <div className="text-xs text-slate-700 dark:text-slate-200 font-medium py-1 px-2 leading-relaxed bg-white/70 dark:bg-slate-900/60 rounded-lg border border-amber-100 dark:border-slate-700">
                  {form.invoiceFooter || 'شكراً لزيارتكم!'}
                </div>

                {/* Simulated Barcode */}
                <div className="pt-2 flex flex-col items-center justify-center gap-1">
                  <div className="h-8 w-44 bg-slate-800 dark:bg-slate-950 flex items-center justify-center text-[10px] text-white tracking-widest font-mono">
                    ||||| | |||| || ||| ||||
                  </div>
                  <span className="text-[10px] text-slate-400 tracking-wider">SUPERPOS-POS-01</span>
                </div>

                {/* Zigzag bottom cut */}
                <div className="w-full h-1 bg-repeat-x bg-[linear-gradient(45deg,transparent_75%,#cbd5e1_75%),linear-gradient(-45deg,transparent_75%,#cbd5e1_75%)] bg-[length:8px_8px]" />
              </div>
            </div>
          </div>
        </div>
      </form>
    </div>
  );
}
