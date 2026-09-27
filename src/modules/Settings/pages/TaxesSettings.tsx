import React from 'react';
import { useStore } from '../../../store/useStore';
import { Percent, Coins, ReceiptText } from 'lucide-react';

export default function TaxesSettings() {
  const settings = useStore(state => state.settings);
  const updateSettings = useStore(state => state.updateSettings);

  const handleNumChange = (key: string, value: string) => {
    const val = parseFloat(value);
    updateSettings({ [key]: isNaN(val) ? 0 : val });
  };

  const handleTextChange = (key: string, value: string) => {
    updateSettings({ [key]: value });
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-6" dir="rtl">
      <div className="mb-6 border-b border-slate-100 pb-4">
        <h2 className="text-xl font-black text-slate-800 mb-2">الضرائب والرسوم</h2>
        <p className="text-slate-500 text-sm leading-relaxed">
          قم بضبط نسبة الضريبة المضافة (TVA)، العملة الأساسية، ورسالة تذييل الفاتورة.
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
              value={(settings.currency as string) || ''}
              onChange={e => handleTextChange('currency', e.target.value)}
              placeholder="مثال: د.ج أو SAR"
              className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition-colors"
            />
          </div>

          {/* Tax Percent */}
          <div>
            <label className="block text-sm font-bold text-slate-700 mb-2 flex items-center gap-2">
              <Percent className="w-4 h-4 text-slate-400" />
              نسبة الضريبة المضافة (%)
            </label>
            <input
              type="number"
              min="0"
              max="100"
              step="0.01"
              value={(settings.taxPercent as number) || 0}
              onChange={e => handleNumChange('taxPercent', e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition-colors"
              dir="ltr"
            />
          </div>
        </div>

        {/* Invoice Footer */}
        <div>
          <label className="block text-sm font-bold text-slate-700 mb-2 flex items-center gap-2">
            <ReceiptText className="w-4 h-4 text-slate-400" />
            تذييل الفاتورة (الرسالة الترحيبية)
          </label>
          <textarea
            rows={3}
            value={(settings.invoiceFooter as string) || ''}
            onChange={e => handleTextChange('invoiceFooter', e.target.value)}
            placeholder="مثال: شكراً لزيارتكم! البضاعة المباعة ترد وتستبدل خلال 14 يوماً."
            className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-4 py-3 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition-colors resize-none"
          />
        </div>

        {/* Live Invoice Footer Preview */}
        <div className="pt-4 border-t border-slate-100">
          <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-3">
            معاينة أسفل الفاتورة (Invoice Bottom Preview)
          </label>
          <div className="max-w-sm mx-auto bg-amber-50/40 border border-dashed border-amber-300 rounded-xl p-5 text-center font-mono shadow-sm">
            <p className="text-[10px] text-slate-400 mb-2">--- نهاية بنود الفاتورة ---</p>
            <div className="flex justify-between text-xs font-bold text-slate-800 mb-1">
              <span>المجموع الكلي:</span>
              <span dir="ltr">1,500.00 {(settings.currency as string) || 'د.ج'}</span>
            </div>
            {Number(settings.taxPercent) > 0 && (
              <div className="flex justify-between text-[11px] text-slate-500 mb-1">
                <span>الضريبة المضافة ({Number(settings.taxPercent)}%):</span>
                <span dir="ltr">285.00 {(settings.currency as string) || 'د.ج'}</span>
              </div>
            )}
            <div className="border-b border-dashed border-slate-300 my-2" />
            <p className="text-xs font-medium text-slate-700 leading-relaxed">
              {(settings.invoiceFooter as string) || 'شكراً لزيارتكم! نتشرف بخدمتكم دائماً.'}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
