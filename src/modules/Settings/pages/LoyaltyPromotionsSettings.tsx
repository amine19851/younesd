import React, { useEffect, useMemo, useState } from 'react';
import { Gift, Plus, Trash2, Save, Tag, CheckCircle2, XCircle } from 'lucide-react';
import { useStore } from '../../../store/useStore';
import { PromotionsAPI, type Promotion } from '../../../api/loyaltyPromoApi';
import { notify } from '../../../shared/notify';

export default function LoyaltyPromotionsSettings() {
  const settings = useStore(s => s.settings);
  const saveSettings = useStore(s => s.saveSettings);
  const currentUser = useStore(s => s.currentUser);
  const isAdmin = !currentUser || currentUser.role?.name === 'admin';
  const [isSaving, setIsSaving] = useState(false);

  const storePolicyForm = useMemo(
    () => ({
      loyaltyEnabled: settings.loyaltyEnabled !== false,
      loyaltyEarnDzdPerPoint: String(settings.loyaltyEarnDzdPerPoint ?? 100),
      loyaltyRedeemDzdPerPoint: String(settings.loyaltyRedeemDzdPerPoint ?? 1),
      loyaltyMinRedeemPoints: String(settings.loyaltyMinRedeemPoints ?? 10),
    }),
    [settings]
  );

  const [policyDraft, setPolicyDraft] = useState<typeof storePolicyForm | null>(null);
  const policyForm = policyDraft ?? storePolicyForm;

  const updatePolicy = (patch: Partial<typeof storePolicyForm>) => {
    setPolicyDraft(prev => ({ ...(prev ?? storePolicyForm), ...patch }));
  };

  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [loadingPromos, setLoadingPromos] = useState(true);
  const [creating, setCreating] = useState(false);

  const [promoForm, setPromoForm] = useState({
    name: '',
    type: 'percent' as 'percent' | 'fixed' | 'bundle_qty',
    percent: '10',
    valueDzd: '100',
    minQty: '1',
    bundleQty: '2',
    freeQty: '1',
    scope: 'all' as 'all' | 'category' | 'product',
    targetValue: '',
    startDate: '',
    endDate: '',
    stackable: false,
  });

  useEffect(() => {
    let active = true;
    PromotionsAPI?.getAll?.()
      ?.then(res => {
        if (active && Array.isArray(res?.promotions)) {
          setPromotions(res.promotions);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingPromos(false);
      });
    if (!PromotionsAPI?.getAll) {
      Promise.resolve().then(() => {
        if (active) setLoadingPromos(false);
      });
    }
    return () => {
      active = false;
    };
  }, []);

  const handleSaveLoyaltyPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    const earn = Math.max(1, Math.floor(Number(policyForm.loyaltyEarnDzdPerPoint) || 100));
    const redeem = Math.max(1, Math.floor(Number(policyForm.loyaltyRedeemDzdPerPoint) || 1));
    const minPts = Math.max(1, Math.floor(Number(policyForm.loyaltyMinRedeemPoints) || 10));

    setIsSaving(true);
    try {
      const res = await saveSettings({
        loyaltyEnabled: policyForm.loyaltyEnabled,
        loyaltyEarnDzdPerPoint: earn,
        loyaltyRedeemDzdPerPoint: redeem,
        loyaltyMinRedeemPoints: minPts,
      });
      if (res.success) {
        setPolicyDraft(null);
        notify.success('تم حفظ إعدادات نقاط الولاء');
      } else {
        notify.error(res.error || 'تعذر حفظ إعدادات الولاء');
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleCreatePromo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promoForm.name.trim()) {
      notify.error('يرجى إدخال اسم العرض الترويجي');
      return;
    }
    setCreating(true);
    try {
      const payload: Record<string, unknown> = {
        name: promoForm.name.trim(),
        type: promoForm.type,
        minQty: Math.max(1, Math.floor(Number(promoForm.minQty) || 1)),
        scope: promoForm.scope,
        targetValue: promoForm.scope === 'all' ? null : promoForm.targetValue.trim() || null,
        startDate: promoForm.startDate || null,
        endDate: promoForm.endDate || null,
        isActive: true,
        stackable: promoForm.stackable,
      };
      if (promoForm.type === 'percent') {
        payload.percent = Number(promoForm.percent) || 0;
      } else if (promoForm.type === 'fixed') {
        payload.valueDzd = Number(promoForm.valueDzd) || 0;
      } else {
        payload.bundleQty = Math.max(1, Math.floor(Number(promoForm.bundleQty) || 2));
        payload.freeQty = Math.max(1, Math.floor(Number(promoForm.freeQty) || 1));
      }

      const res = await PromotionsAPI.create(payload);
      if (res?.promotion) {
        setPromotions(prev => [res.promotion, ...prev]);
        setPromoForm(prev => ({ ...prev, name: '', targetValue: '' }));
        notify.success('تم إنشاء العرض الترويجي بنجاح');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'فشل إنشاء العرض';
      notify.error(msg);
    } finally {
      setCreating(false);
    }
  };

  const handleToggleActive = async (promo: Promotion) => {
    try {
      const res = await PromotionsAPI.update(promo.id, { isActive: !promo.isActive });
      if (res?.promotion) {
        setPromotions(prev => prev.map(p => (p.id === promo.id ? res.promotion : p)));
      }
    } catch (err: unknown) {
      notify.error(err instanceof Error ? err.message : 'فشل تحديث حالة العرض');
    }
  };

  const handleDeletePromo = async (id: string) => {
    try {
      await PromotionsAPI.remove(id);
      setPromotions(prev => prev.filter(p => p.id !== id));
      notify.success('تم حذف العرض الترويجي');
    } catch (err: unknown) {
      notify.error(err instanceof Error ? err.message : 'فشل حذف العرض');
    }
  };

  return (
    <div dir="rtl" className="space-y-6">
      <div>
        <h2 className="text-xl font-extrabold text-slate-800 dark:text-slate-100 flex items-center gap-2">
          <Gift className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
          نقاط الولاء والعروض الترويجية
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          ضبط اكتساب واستبدال نقاط الزبائن على الخادم، وإدارة التخفيضات التلقائية في نقطة البيع.
        </p>
      </div>

      {/* Loyalty Rules Card */}
      <form
        onSubmit={handleSaveLoyaltyPolicy}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-5"
      >
        <div className="flex items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
          <div>
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">
              قواعد برنامج نقاط الولاء
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              تُحتسب النقاط وتُستبدل داخل الخادم وتُعكس تلقائياً عند الإرجاع أو إلغاء الفاتورة.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-bold text-slate-700 dark:text-slate-200">
            <input
              type="checkbox"
              disabled={!isAdmin}
              checked={policyForm.loyaltyEnabled}
              onChange={e => updatePolicy({ loyaltyEnabled: e.target.checked })}
              className="w-4 h-4 accent-indigo-600 rounded"
            />
            <span>تفعيل نظام الولاء</span>
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              مبلغ الشراء لاكتساب نقطة واحدة (دج)
            </label>
            <input
              type="number"
              min="1"
              disabled={!isAdmin}
              value={policyForm.loyaltyEarnDzdPerPoint}
              onChange={e => updatePolicy({ loyaltyEarnDzdPerPoint: e.target.value })}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm font-mono text-slate-800 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              قيمة كل نقطة عند الاستبدال (دج)
            </label>
            <input
              type="number"
              min="1"
              disabled={!isAdmin}
              value={policyForm.loyaltyRedeemDzdPerPoint}
              onChange={e => updatePolicy({ loyaltyRedeemDzdPerPoint: e.target.value })}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm font-mono text-slate-800 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              الحد الأدنى من النقاط للاستبدال
            </label>
            <input
              type="number"
              min="1"
              disabled={!isAdmin}
              value={policyForm.loyaltyMinRedeemPoints}
              onChange={e => updatePolicy({ loyaltyMinRedeemPoints: e.target.value })}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm font-mono text-slate-800 dark:text-slate-100"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={!isAdmin || isSaving}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl shadow-sm disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            حفظ سياسة الولاء
          </button>
        </div>
      </form>

      {/* Promotions Manager */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-5">
        <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
          <Tag className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">
            محرك العروض والتخفيضات التلقائية
          </h3>
        </div>

        <form
          onSubmit={handleCreatePromo}
          className="grid grid-cols-1 md:grid-cols-4 gap-3 bg-slate-50 dark:bg-slate-800/50 p-4 rounded-xl border border-slate-200 dark:border-slate-700"
        >
          <input
            type="text"
            placeholder="اسم العرض (مثلاً: تخفيض المشروبات 10%)"
            value={promoForm.name}
            onChange={e => setPromoForm(prev => ({ ...prev, name: e.target.value }))}
            className="md:col-span-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 dark:text-slate-100"
          />
          <select
            value={promoForm.type}
            onChange={e =>
              setPromoForm(prev => ({
                ...prev,
                type: e.target.value as 'percent' | 'fixed' | 'bundle_qty',
              }))
            }
            className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 dark:text-slate-100"
          >
            <option value="percent">نسبة مئوية (%)</option>
            <option value="fixed">مبلغ ثابت (دج)</option>
            <option value="bundle_qty">اشتري X واحصل على Y مجاناً</option>
          </select>

          {promoForm.type === 'percent' && (
            <input
              type="number"
              min="1"
              max="100"
              placeholder="النسبة (%)"
              value={promoForm.percent}
              onChange={e => setPromoForm(prev => ({ ...prev, percent: e.target.value }))}
              className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-mono text-slate-800 dark:text-slate-100"
            />
          )}
          {promoForm.type === 'fixed' && (
            <input
              type="number"
              min="1"
              placeholder="قيمة الخصم (دج)"
              value={promoForm.valueDzd}
              onChange={e => setPromoForm(prev => ({ ...prev, valueDzd: e.target.value }))}
              className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-mono text-slate-800 dark:text-slate-100"
            />
          )}
          {promoForm.type === 'bundle_qty' && (
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                min="1"
                placeholder="اشتري"
                value={promoForm.bundleQty}
                onChange={e => setPromoForm(prev => ({ ...prev, bundleQty: e.target.value }))}
                className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-2 py-2 text-xs font-mono text-slate-800 dark:text-slate-100"
              />
              <input
                type="number"
                min="1"
                placeholder="مجاناً"
                value={promoForm.freeQty}
                onChange={e => setPromoForm(prev => ({ ...prev, freeQty: e.target.value }))}
                className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-2 py-2 text-xs font-mono text-slate-800 dark:text-slate-100"
              />
            </div>
          )}

          <select
            value={promoForm.scope}
            onChange={e =>
              setPromoForm(prev => ({
                ...prev,
                scope: e.target.value as 'all' | 'category' | 'product',
              }))
            }
            className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 dark:text-slate-100"
          >
            <option value="all">جميع المنتجات</option>
            <option value="category">فئة محددة</option>
            <option value="product">منتج محدد (باركود / معرف)</option>
          </select>

          <input
            type="text"
            disabled={promoForm.scope === 'all'}
            placeholder={promoForm.scope === 'all' ? 'كل السلة' : 'اسم الفئة أو الباركود'}
            value={promoForm.targetValue}
            onChange={e => setPromoForm(prev => ({ ...prev, targetValue: e.target.value }))}
            className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-800 dark:text-slate-100 disabled:opacity-50"
          />

          <input
            type="number"
            min="1"
            placeholder="أقل كمية (1)"
            value={promoForm.minQty}
            onChange={e => setPromoForm(prev => ({ ...prev, minQty: e.target.value }))}
            className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-mono text-slate-800 dark:text-slate-100"
          />

          <button
            type="submit"
            disabled={creating}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl transition-colors disabled:opacity-50"
          >
            <Plus className="w-4 h-4" />
            إضافة العرض
          </button>
        </form>

        {/* List */}
        {loadingPromos ? (
          <p className="text-xs text-slate-400 text-center py-4">جاري تحميل العروض...</p>
        ) : promotions.length === 0 ? (
          <p className="text-xs text-slate-400 text-center py-4">
            لا توجد عروض ترويجية مسجلة حالياً.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {promotions.map(p => (
              <div key={p.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-sm text-slate-800 dark:text-slate-100">
                      {p.name}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        p.isActive
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                      }`}
                    >
                      {p.isActive ? 'نشط' : 'متوقف'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {p.type === 'percent' && `خصم ${p.percent}%`}
                    {p.type === 'fixed' && `خصم ${p.valueDzd} دج`}
                    {p.type === 'bundle_qty' && `اشتري ${p.bundleQty} + ${p.freeQty} مجاناً`}
                    {' • '}
                    {p.scope === 'all'
                      ? 'كل المنتجات'
                      : `${p.scope === 'category' ? 'الفئة' : 'المنتج'}: ${p.targetValue || ''}`}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleToggleActive(p)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    {p.isActive ? (
                      <>
                        <XCircle className="w-3.5 h-3.5 text-amber-500" />
                        إيقاف
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                        تفعيل
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeletePromo(p.id)}
                    aria-label="حذف العرض"
                    className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
