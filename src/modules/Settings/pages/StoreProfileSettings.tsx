import React, { useState, useMemo } from 'react';
import { useStore } from '../../../store/useStore';
import {
  Store,
  MapPin,
  Phone,
  FileText,
  Save,
  Loader2,
  Image as ImageIcon,
  Eye,
} from 'lucide-react';

export default function StoreProfileSettings() {
  const settings = useStore(state => state.settings);
  const saveSettings = useStore(state => state.saveSettings);
  const currentUser = useStore(state => state.currentUser);
  const canEdit = !currentUser?.role?.name || currentUser.role.name === 'admin';

  const [isSaving, setIsSaving] = useState(false);
  const storeForm = useMemo(
    () => ({
      storeName: (settings.storeName as string) || '',
      storeAddress: (settings.storeAddress as string) || '',
      storePhone: (settings.storePhone as string) || '',
      taxId: (settings.taxId as string) || (settings.storeNif as string) || '',
      showLogoOnInvoice: Boolean(settings.showLogoOnInvoice),
    }),
    [
      settings.storeName,
      settings.storeAddress,
      settings.storePhone,
      settings.taxId,
      settings.storeNif,
      settings.showLogoOnInvoice,
    ]
  );
  const [draft, setDraft] = useState<typeof storeForm | null>(null);
  const form = draft ?? storeForm;
  const setForm = (updater: React.SetStateAction<typeof storeForm>) => {
    setDraft(prevDraft => {
      const current = prevDraft ?? storeForm;
      return typeof updater === 'function' ? updater(current) : updater;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setIsSaving(true);

    const res = await saveSettings({ ...form, storeNif: form.taxId });
    setDraft(null);
    if (!res.success) {
      // draft cleared above so view immediately reverts to store values
    }
    setIsSaving(false);
  };

  return (
    <div className="space-y-6" dir="rtl">
      <form
        onSubmit={handleSubmit}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm p-6"
      >
        <div className="mb-6 border-b border-slate-100 dark:border-slate-800 pb-4 flex justify-between items-start">
          <div>
            <h2 className="text-xl font-black text-slate-800 dark:text-slate-100 mb-2">
              إعدادات المتجر
            </h2>
            <p className="text-slate-500 dark:text-slate-400 text-sm leading-relaxed">
              قم بإدارة معلومات المتجر الأساسية مثل الاسم والعنوان ورقم الهاتف الذي يظهر على
              الفواتير.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* Form Fields */}
          <div className="lg:col-span-7 space-y-6">
            {/* Store Name */}
            <div>
              <label className="block text-sm font-bold text-slate-700 dark:text-slate-200 mb-2 flex items-center gap-2">
                <Store className="w-4 h-4 text-slate-400" />
                اسم المتجر
              </label>
              <input
                type="text"
                value={form.storeName}
                onChange={e => setForm(prev => ({ ...prev, storeName: e.target.value }))}
                placeholder="مثال: سوبر ماركت يونس"
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-xl px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition-colors"
              />
            </div>

            {/* Store Address */}
            <div>
              <label className="block text-sm font-bold text-slate-700 dark:text-slate-200 mb-2 flex items-center gap-2">
                <MapPin className="w-4 h-4 text-slate-400" />
                العنوان
              </label>
              <input
                type="text"
                value={form.storeAddress}
                onChange={e => setForm(prev => ({ ...prev, storeAddress: e.target.value }))}
                placeholder="مثال: حي 5 جويلية، باب الزوار، الجزائر"
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-xl px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition-colors"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Store Phone */}
              <div>
                <label className="block text-sm font-bold text-slate-700 dark:text-slate-200 mb-2 flex items-center gap-2">
                  <Phone className="w-4 h-4 text-slate-400" />
                  رقم الهاتف
                </label>
                <input
                  type="text"
                  value={form.storePhone}
                  onChange={e => setForm(prev => ({ ...prev, storePhone: e.target.value }))}
                  placeholder="مثال: 0550112233"
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-xl px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition-colors text-right"
                  dir="ltr"
                />
              </div>

              {/* Tax ID (NIF) */}
              <div>
                <label className="block text-sm font-bold text-slate-700 dark:text-slate-200 mb-2 flex items-center gap-2">
                  <FileText className="w-4 h-4 text-slate-400" />
                  الرقم الضريبي (NIF/RC)
                </label>
                <input
                  type="text"
                  value={form.taxId}
                  onChange={e => setForm(prev => ({ ...prev, taxId: e.target.value }))}
                  placeholder="الرقم الضريبي أو السجل التجاري"
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-xl px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition-colors"
                />
              </div>
            </div>

            {/* Show Logo Switch */}
            <div className="p-4 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl">
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  data-testid="show-logo-checkbox"
                  checked={form.showLogoOnInvoice}
                  onChange={e =>
                    setForm(prev => ({ ...prev, showLogoOnInvoice: e.target.checked }))
                  }
                  className="mt-1 w-5 h-5 text-indigo-600 rounded border-slate-300 dark:border-slate-600 focus:ring-indigo-500"
                />
                <div>
                  <span className="text-sm font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
                    <ImageIcon className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                    إظهار الشعار على الفاتورة (Print Logo)
                  </span>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    طباعة شعار المتجر في ترويسة إيصالات البيع الحرارية وفواتير A4 لتعزيز الهوية
                    البصرية.
                  </p>
                </div>
              </label>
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
                {isSaving ? 'جاري الحفظ في الخادم...' : 'حفظ بيانات المتجر'}
              </button>
            </div>
          </div>

          {/* Live Thermal Receipt Header Preview */}
          <div className="lg:col-span-5 flex flex-col items-center">
            <div className="w-full max-w-sm">
              <div className="flex items-center justify-between mb-3 px-1">
                <span className="text-xs font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                  <Eye className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  معاينة مباشرة لترويسة الفاتورة
                </span>
                <span className="text-[11px] font-semibold text-slate-400 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-md">
                  طابعة حرارية (80mm)
                </span>
              </div>

              {/* Thermal paper mockup */}
              <div
                data-testid="receipt-header-preview"
                className="bg-amber-50/40 dark:bg-slate-800 border border-dashed border-amber-200/80 dark:border-slate-700 rounded-2xl p-5 shadow-sm text-center font-mono space-y-2 text-slate-800 dark:text-slate-100 select-none relative overflow-hidden"
              >
                {/* Paper cut notch decoration */}
                <div className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-1.5 bg-slate-200/60 dark:bg-slate-700 rounded-b-md" />

                {form.showLogoOnInvoice && (
                  <div className="w-12 h-12 mx-auto bg-indigo-100/80 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 rounded-xl flex items-center justify-center text-indigo-600 dark:text-indigo-400 mb-2">
                    <Store className="w-6 h-6" />
                  </div>
                )}

                <div className="font-black text-base tracking-wide text-slate-900 dark:text-slate-100">
                  {form.storeName || 'اسم المتجر'}
                </div>

                {form.storeAddress && (
                  <div className="text-xs text-slate-600 dark:text-slate-300 leading-tight">
                    {form.storeAddress}
                  </div>
                )}

                {form.storePhone && (
                  <div className="text-xs text-slate-600 dark:text-slate-300" dir="ltr">
                    هاتف: {form.storePhone}
                  </div>
                )}

                {form.taxId && (
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    الرقم الجبائي / RC: {form.taxId}
                  </div>
                )}

                <div className="border-t border-dashed border-slate-300 dark:border-slate-600 my-2 pt-2 text-[11px] text-slate-500 dark:text-slate-400 flex justify-between px-1">
                  <span>وصل رقم: #0042</span>
                  <span>14:35 2026-11-15</span>
                </div>

                <div className="border-t border-dashed border-slate-300 dark:border-slate-600 pt-2 flex justify-between text-xs font-bold text-slate-700 dark:text-slate-200 px-1">
                  <span>المجموع الإجمالي:</span>
                  <span>2,450.00 د.ج</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </form>
    </div>
  );
}
