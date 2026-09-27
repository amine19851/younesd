import React from 'react';
import { useStore } from '../../../store/useStore';
import { Store, MapPin, Phone, FileText } from 'lucide-react';

export default function StoreProfileSettings() {
  const settings = useStore(state => state.settings);
  const updateSettings = useStore(state => state.updateSettings);

  const handleChange = (key: string, value: string) => {
    updateSettings({ [key]: value });
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-6" dir="rtl">
      <div className="mb-6 border-b border-slate-100 pb-4">
        <h2 className="text-xl font-black text-slate-800 mb-2">إعدادات المتجر</h2>
        <p className="text-slate-500 text-sm leading-relaxed">
          قم بإدارة معلومات المتجر الأساسية مثل الاسم والعنوان ورقم الهاتف الذي يظهر على الفواتير.
        </p>
      </div>

      <div className="space-y-6 max-w-2xl">
        {/* Store Name */}
        <div>
          <label className="block text-sm font-bold text-slate-700 mb-2 flex items-center gap-2">
            <Store className="w-4 h-4 text-slate-400" />
            اسم المتجر
          </label>
          <input
            type="text"
            value={(settings.storeName as string) || ''}
            onChange={e => handleChange('storeName', e.target.value)}
            placeholder="مثال: سوبر ماركت الأمل"
            className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition-colors"
          />
        </div>

        {/* Store Address */}
        <div>
          <label className="block text-sm font-bold text-slate-700 mb-2 flex items-center gap-2">
            <MapPin className="w-4 h-4 text-slate-400" />
            العنوان
          </label>
          <input
            type="text"
            value={(settings.storeAddress as string) || ''}
            onChange={e => handleChange('storeAddress', e.target.value)}
            placeholder="مثال: شارع الاستقلال، رقم 15"
            className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition-colors"
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Store Phone */}
          <div>
            <label className="block text-sm font-bold text-slate-700 mb-2 flex items-center gap-2">
              <Phone className="w-4 h-4 text-slate-400" />
              رقم الهاتف
            </label>
            <input
              type="text"
              value={(settings.storePhone as string) || ''}
              onChange={e => handleChange('storePhone', e.target.value)}
              placeholder="مثال: 0555123456"
              className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition-colors text-right"
              dir="ltr"
            />
          </div>

          {/* Tax ID (NIF) */}
          <div>
            <label className="block text-sm font-bold text-slate-700 mb-2 flex items-center gap-2">
              <FileText className="w-4 h-4 text-slate-400" />
              الرقم الضريبي (NIF/RC)
            </label>
            <input
              type="text"
              value={(settings.taxId as string) || ''}
              onChange={e => handleChange('taxId', e.target.value)}
              placeholder="الرقم الضريبي أو السجل التجاري"
              className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition-colors"
            />
          </div>
        </div>

        {/* Live Receipt Header Preview */}
        <div className="pt-4 border-t border-slate-100">
          <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-3">
            معاينة ترويسة الفاتورة المطبوعة (Receipt Header Preview)
          </label>
          <div className="max-w-sm mx-auto bg-amber-50/40 border border-dashed border-amber-300 rounded-xl p-5 text-center font-mono shadow-sm">
            <h4 className="text-base font-black text-slate-900 mb-1">
              {(settings.storeName as string) || 'اسم متجرك هنا'}
            </h4>
            <p className="text-xs text-slate-600 mb-0.5">
              {(settings.storeAddress as string) || 'عنوان المحل والولاية'}
            </p>
            <p className="text-xs text-slate-600 mb-0.5" dir="ltr">
              {(settings.storePhone as string) || 'الهاتف: 0555-XX-XX-XX'}
            </p>
            {(settings.taxId as string) && (
              <p className="text-[11px] text-slate-500">NIF/RC: {settings.taxId as string}</p>
            )}
            <div className="border-b border-dashed border-slate-300 my-2" />
            <p className="text-[10px] text-slate-400">--- بداية بنود الفاتورة ---</p>
          </div>
        </div>
      </div>
    </div>
  );
}
