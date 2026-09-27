import React from 'react';
import { useStore } from '../../../store/useStore';
import { AlertTriangle, Volume2, TrendingUp, ShieldAlert } from 'lucide-react';
import toast from 'react-hot-toast';

export default function InventorySettings() {
  const settings = useStore(state => state.settings);
  const updateSettings = useStore(state => state.updateSettings);

  const handleToggle = (key: string, value: boolean) => {
    updateSettings({ [key]: value });
    if (key === 'allowNegativeStock') {
      if (value) {
        toast.success('تم تفعيل البيع بالسالب (Negative Stock)');
      } else {
        toast('تم تعطيل البيع بالسالب', { icon: 'ℹ️' });
      }
    }
  };

  const handleNumberChange = (key: string, value: string) => {
    const parsed = parseFloat(value);
    updateSettings({ [key]: isNaN(parsed) ? 0 : parsed });
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-6" dir="rtl">
      <div className="mb-6 border-b border-slate-100 pb-4">
        <h2 className="text-xl font-black text-slate-800 mb-2">المخزون وسياسات البيع</h2>
        <p className="text-slate-500 text-sm leading-relaxed">
          إدارة سلوك المخزون، سياسات البيع عند نفاد الكمية، هوامش الآجل، وتنبيهات النواقص.
        </p>
      </div>

      <div className="space-y-6 max-w-2xl">
        {/* Negative Stock Toggle */}
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-3">
          <label className="flex items-start justify-between gap-4 cursor-pointer">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-5 h-5 text-indigo-600" />
                <span className="font-bold text-slate-800 text-sm">
                  السماح بالبيع بالسالب (Negative Stock)
                </span>
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">
                يسمح بإضافة وبيع المنتجات حتى لو كان رصيدها المسجل صفر أو غير متوفر في المخزن (شائع
                جداً في السوبرماركت لتفادي تعطيل الزبائن).
              </p>
            </div>
            <input
              type="checkbox"
              checked={!!settings.allowNegativeStock}
              onChange={e => handleToggle('allowNegativeStock', e.target.checked)}
              className="w-5 h-5 mt-1 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500"
            />
          </label>
        </div>

        {/* Credit Markup Percentage */}
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-3">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-5 h-5 text-emerald-600" />
            <label className="font-bold text-slate-800 text-sm">
              نسبة الزيادة عند البيع بالدين / الكريدي (%)
            </label>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed">
            هامش إضافي يتم احتسابه تلقائياً على إجمالي الفاتورة عند اختيار طريقة الدفع بالآجل
            (الكريدي).
          </p>
          <div className="flex items-center gap-3">
            <input
              type="number"
              min="0"
              max="100"
              step="0.5"
              value={(settings.creditMarkupPct as number) ?? 5}
              onChange={e => handleNumberChange('creditMarkupPct', e.target.value)}
              className="w-36 bg-white border border-slate-200 text-slate-800 rounded-xl px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
              dir="ltr"
            />
            <span className="text-sm font-bold text-slate-600">%</span>
          </div>
        </div>

        {/* Minimum Stock Alert Level */}
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-amber-500" />
            <label className="font-bold text-slate-800 text-sm">
              حد التنبيه الافتراضي للمخزون (الكمية الدنيا)
            </label>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed">
            يُظهر إشعاراً أو شارة تحذيرية صفراء عند انخفاض كمية أي سلعة في المحل عن هذا الحد.
          </p>
          <div className="flex items-center gap-3">
            <input
              type="number"
              min="0"
              max="1000"
              value={(settings.defaultMinStock as number) ?? 5}
              onChange={e => handleNumberChange('defaultMinStock', e.target.value)}
              className="w-36 bg-white border border-slate-200 text-slate-800 rounded-xl px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
              dir="ltr"
            />
            <span className="text-sm text-slate-600">قطعة</span>
          </div>
        </div>

        {/* Barcode Sound Toggle */}
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-3">
          <label className="flex items-start justify-between gap-4 cursor-pointer">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Volume2 className="w-5 h-5 text-blue-600" />
                <span className="font-bold text-slate-800 text-sm">صوت تنبيه عند مسح الباركود</span>
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">
                تشغيل نغمة تأكيد صوتية خفيفة عند قراءة باركود المنتج بنجاح في شاشة البيع.
              </p>
            </div>
            <input
              type="checkbox"
              checked={settings.barcodeSound !== false}
              onChange={e => handleToggle('barcodeSound', e.target.checked)}
              className="w-5 h-5 mt-1 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500"
            />
          </label>
        </div>
      </div>
    </div>
  );
}
