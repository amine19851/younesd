import React, { useState } from 'react';
import { useStore } from '../../../store/useStore';
import { Percent, Coins, ReceiptText, TrendingUp, Save, Loader2 } from 'lucide-react';

export default function TaxesSettings() {
  const settings = useStore(state => state.settings);
  const saveSettings = useStore(state => state.saveSettings);

  const [isSaving, setIsSaving] = useState(false);
  const [form, setForm] = useState({
    currency: (settings.currency as string) || 'د.ج',
    taxPercent: Number(settings.taxPercent ?? 0),
    creditMarkupPct: Number(settings.creditMarkupPct ?? 5),
    invoiceFooter: (settings.invoiceFooter as string) || '',
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setIsSaving(true);

    const res = await saveSettings(form);
    if (!res.success) {
      // Revert to store settings on failure
      setForm({
        currency: (settings.currency as string) || 'د.ج',
        taxPercent: Number(settings.taxPercent ?? 0),
        creditMarkupPct: Number(settings.creditMarkupPct ?? 5),
        invoiceFooter: (settings.invoiceFooter as string) || '',
      });
    }
    setIsSaving(false);
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="bg-white border border-slate-200 rounded-2xl shadow-sm p-6"
      dir="rtl"
    >
      <div className="mb-6 border-b border-slate-100 pb-4">
        <h2 className="text-xl font-black text-slate-800 mb-2">الضرائب والرسوم</h2>
        <p className="text-slate-500 text-sm leading-relaxed">
          قم بضبط العملة الأساسية، نسبة هامش البيع بالآجل (الكريدي)، ونسبة الضريبة، ورسالة تذييل
          الفاتورة.
        </p>
      </div>

      <div className="space-y-6 max-w-2xl">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Currency */}
          <div>
            <label className="block text-sm font-bold text-slate-700 mb-2 flex items-center gap-2">
              <Coins className="w-4 h-4 text-slate-400" />
              العملة الأساسية
            </label>
            <input
              type="text"
              value={form.currency}
              onChange={e => setForm(prev => ({ ...prev, currency: e.target.value }))}
              placeholder="مثال: د.ج أو DZD"
              className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition-colors"
            />
          </div>

          {/* Credit Markup Percent */}
          <div>
            <label className="block text-sm font-bold text-slate-700 mb-2 flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-emerald-600" />
              نسبة هامش البيع بالآجل (الكريدي) %
            </label>
            <input
              type="number"
              data-testid="credit-markup-input"
              min="0"
              max="100"
              step="0.1"
              value={form.creditMarkupPct}
              onChange={e =>
                setForm(prev => ({
                  ...prev,
                  creditMarkupPct: isNaN(parseFloat(e.target.value))
                    ? 0
                    : parseFloat(e.target.value),
                }))
              }
              className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition-colors"
              dir="ltr"
            />
            <p className="text-xs text-slate-500 mt-1">
              النسبة المضافة تلقائياً على إجمالي الفاتورة عند اختيار الدفع بالآجل (الكريدي).
            </p>
          </div>
        </div>

        {/* Tax Percent */}
        <div>
          <label className="block text-sm font-bold text-slate-700 mb-2 flex items-center gap-2">
            <Percent className="w-4 h-4 text-slate-400" />
            <span>نسبة الضريبة المضافة (%)</span>
            <span className="text-xs text-slate-400 font-normal">
              (غير مفعلة في احتساب المبيعات حالياً — نظام 0% TVA)
            </span>
          </label>
          <input
            type="number"
            min="0"
            max="100"
            step="0.01"
            value={form.taxPercent}
            onChange={e =>
              setForm(prev => ({
                ...prev,
                taxPercent: isNaN(parseFloat(e.target.value)) ? 0 : parseFloat(e.target.value),
              }))
            }
            className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition-colors max-w-xs"
            dir="ltr"
          />
        </div>

        {/* Invoice Footer */}
        <div>
          <label className="block text-sm font-bold text-slate-700 mb-2 flex items-center gap-2">
            <ReceiptText className="w-4 h-4 text-slate-400" />
            تذييل الفاتورة (الرسالة الترحيبية أسفل الوصل)
          </label>
          <textarea
            rows={3}
            value={form.invoiceFooter}
            onChange={e => setForm(prev => ({ ...prev, invoiceFooter: e.target.value }))}
            placeholder="مثال: شكراً لزيارتكم! البضاعة المباعة لا ترد ولا تستبدل بعد 3 أيام."
            className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-4 py-3 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition-colors resize-none"
          />
        </div>

        <div className="pt-4 border-t border-slate-100 flex justify-end">
          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex items-center gap-2 px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl shadow-sm transition-colors disabled:opacity-50"
          >
            {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            {isSaving ? 'جاري الحفظ في الخادم...' : 'حفظ إعدادات الأسعار والضرائب'}
          </button>
        </div>
      </div>
    </form>
  );
}
