import React, { useState } from 'react';
import { useStore } from '../../../store/useStore';
import { Store, MapPin, Phone, FileText, Save, Loader2 } from 'lucide-react';

export default function StoreProfileSettings() {
  const settings = useStore(state => state.settings);
  const saveSettings = useStore(state => state.saveSettings);

  const [isSaving, setIsSaving] = useState(false);
  const [form, setForm] = useState({
    storeName: (settings.storeName as string) || '',
    storeAddress: (settings.storeAddress as string) || '',
    storePhone: (settings.storePhone as string) || '',
    taxId: (settings.taxId as string) || '',
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setIsSaving(true);

    const res = await saveSettings(form);
    if (!res.success) {
      // Revert to store values on failure
      setForm({
        storeName: (settings.storeName as string) || '',
        storeAddress: (settings.storeAddress as string) || '',
        storePhone: (settings.storePhone as string) || '',
        taxId: (settings.taxId as string) || '',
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
      <div className="mb-6 border-b border-slate-100 pb-4 flex justify-between items-start">
        <div>
          <h2 className="text-xl font-black text-slate-800 mb-2">إعدادات المتجر</h2>
          <p className="text-slate-500 text-sm leading-relaxed">
            قم بإدارة معلومات المتجر الأساسية مثل الاسم والعنوان ورقم الهاتف الذي يظهر على الفواتير.
          </p>
        </div>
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
            value={form.storeName}
            onChange={e => setForm(prev => ({ ...prev, storeName: e.target.value }))}
            placeholder="مثال: سوبر ماركت يونس"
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
            value={form.storeAddress}
            onChange={e => setForm(prev => ({ ...prev, storeAddress: e.target.value }))}
            placeholder="مثال: حي 5 جويلية، باب الزوار، الجزائر"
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
              value={form.storePhone}
              onChange={e => setForm(prev => ({ ...prev, storePhone: e.target.value }))}
              placeholder="مثال: 0550112233"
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
              value={form.taxId}
              onChange={e => setForm(prev => ({ ...prev, taxId: e.target.value }))}
              placeholder="الرقم الضريبي أو السجل التجاري"
              className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition-colors"
            />
          </div>
        </div>

        <div className="pt-4 border-t border-slate-100 flex justify-end">
          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex items-center gap-2 px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl shadow-sm transition-colors disabled:opacity-50"
          >
            {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            {isSaving ? 'جاري الحفظ في الخادم...' : 'حفظ بيانات المتجر'}
          </button>
        </div>
      </div>
    </form>
  );
}
