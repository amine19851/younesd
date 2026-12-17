import React, { useState } from 'react';
import { useStore } from '../../../store/useStore';
import { normalizeArabicNumerals } from '../../../shared/utils/normalizeArabic';
import { apiFetch, AppError } from '../../../api/client';
import { VALID_NEGATIVE_STOCK_MODES, type NegativeStockMode } from '../parseSettings';
import {
  Shield,
  Lock,
  KeyRound,
  ShieldAlert,
  Copy,
  Check,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import { Modal } from '../../../shared/components/Modal';

export default function ShiftsSettings() {
  const settings = useStore(state => state.settings);
  const saveSettings = useStore(state => state.saveSettings);
  const currentUser = useStore(state => state.currentUser);
  const canEdit = !currentUser?.role?.name || currentUser.role.name === 'admin';

  const storedLockDate = (settings.lockDate as string) || '';
  const [lockDateInput, setLockDateInput] = useState(storedLockDate);
  const [prevStoredLockDate, setPrevStoredLockDate] = useState(storedLockDate);
  if (storedLockDate !== prevStoredLockDate) {
    setPrevStoredLockDate(storedLockDate);
    setLockDateInput(storedLockDate);
  }
  const [savingSettingKey, setSavingSettingKey] = useState<string | null>(null);

  const requirePinForVoid = Boolean(settings.requirePinForVoid);
  const enforceShiftBalance = Boolean(settings.enforceShiftBalance);
  const enforceOpenShift = Boolean(settings.enforceOpenShift);

  const storedNegativeMode: NegativeStockMode =
    typeof settings.negativeStockMode === 'string' &&
    VALID_NEGATIVE_STOCK_MODES.has(settings.negativeStockMode as NegativeStockMode)
      ? (settings.negativeStockMode as NegativeStockMode)
      : settings.allowNegativeStock
        ? 'global'
        : 'off';
  const storedNegativeMaxCap = Number(settings.negativeStockMaxCap) || 0;
  const storedNegativeBlockFefo =
    settings.negativeStockBlockFefo === undefined ? true : Boolean(settings.negativeStockBlockFefo);
  const storedRequirePinForNegative = Boolean(settings.requirePinForNegativeStock);

  const [negModeInput, setNegModeInput] = useState<NegativeStockMode>(storedNegativeMode);
  const [negMaxCapInput, setNegMaxCapInput] = useState(String(storedNegativeMaxCap));
  const [negBlockFefoInput, setNegBlockFefoInput] = useState<boolean>(storedNegativeBlockFefo);
  const [negRequirePinInput, setNegRequirePinInput] = useState<boolean>(
    storedRequirePinForNegative
  );
  const currentNegPolicyKey = `${storedNegativeMode}:${storedNegativeMaxCap}:${storedNegativeBlockFefo}:${storedRequirePinForNegative}`;
  const [prevNegPolicyKey, setPrevNegPolicyKey] = useState(currentNegPolicyKey);
  if (currentNegPolicyKey !== prevNegPolicyKey) {
    setPrevNegPolicyKey(currentNegPolicyKey);
    setNegModeInput(storedNegativeMode);
    setNegMaxCapInput(String(storedNegativeMaxCap));
    setNegBlockFefoInput(storedNegativeBlockFefo);
    setNegRequirePinInput(storedRequirePinForNegative);
  }

  const storedReturnWindowHours = Number(settings.returnWindowHours) || 24;
  const storedQuickReturnMaxCashDzd = Number(settings.quickReturnMaxCashDzd) || 0;
  const [returnWindowInput, setReturnWindowInput] = useState(String(storedReturnWindowHours));
  const [quickReturnCapInput, setQuickReturnCapInput] = useState(
    String(storedQuickReturnMaxCashDzd)
  );
  const [prevReturnPolicy, setPrevReturnPolicy] = useState(
    `${storedReturnWindowHours}:${storedQuickReturnMaxCashDzd}`
  );
  const currentReturnPolicy = `${storedReturnWindowHours}:${storedQuickReturnMaxCashDzd}`;
  if (currentReturnPolicy !== prevReturnPolicy) {
    setPrevReturnPolicy(currentReturnPolicy);
    setReturnWindowInput(String(storedReturnWindowHours));
    setQuickReturnCapInput(String(storedQuickReturnMaxCashDzd));
  }

  const handleSaveNegativeStockPolicy = async () => {
    const rawCap = Number(negMaxCapInput);
    const parsedCap =
      Number.isFinite(rawCap) && rawCap > 0
        ? Math.min(Math.round(rawCap * 1000) / 1000, 1000000)
        : 0;
    setSavingSettingKey('negativeStockPolicy');
    try {
      await saveSettings({
        negativeStockMode: negModeInput,
        negativeStockMaxCap: parsedCap,
        negativeStockBlockFefo: negBlockFefoInput,
        requirePinForNegativeStock: negRequirePinInput,
      });
    } finally {
      setSavingSettingKey(null);
    }
  };

  const handleSaveReturnPolicy = async () => {
    const parsedWindow = Math.max(1, Math.min(8760, Math.round(Number(returnWindowInput) || 24)));
    const parsedCap = Math.max(0, Math.round(Number(quickReturnCapInput) || 0));
    setSavingSettingKey('returnPolicy');
    try {
      await saveSettings({
        returnWindowHours: parsedWindow,
        quickReturnMaxCashDzd: parsedCap,
      });
    } finally {
      setSavingSettingKey(null);
    }
  };

  const handleSaveLockDate = async () => {
    setSavingSettingKey('lockDate');
    try {
      await saveSettings({ lockDate: lockDateInput.trim() });
    } finally {
      setSavingSettingKey(null);
    }
  };

  const handleClearLockDate = async () => {
    setLockDateInput('');
    setSavingSettingKey('lockDate');
    try {
      await saveSettings({ lockDate: '' });
    } finally {
      setSavingSettingKey(null);
    }
  };

  const handleTogglePolicy = async (
    key:
      | 'requirePinForVoid'
      | 'enforceShiftBalance'
      | 'enforceOpenShift'
      | 'enableWarehouse'
      | 'mobileAllowStockLookup'
      | 'mobileAllowExpectedStock',
    checked: boolean
  ) => {
    setSavingSettingKey(key);
    try {
      await saveSettings({ [key]: checked });
    } finally {
      setSavingSettingKey(null);
    }
  };

  const [showEnrollModal, setShowEnrollModal] = useState(false);
  const [currentPin, setCurrentPin] = useState('');
  const [enrollLoading, setEnrollLoading] = useState(false);
  const [enrollError, setEnrollError] = useState('');
  const [generatedCode, setGeneratedCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const handleEnroll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentPin.trim()) {
      setEnrollError('يرجى إدخال الرمز السري الحالي');
      return;
    }

    setEnrollLoading(true);
    setEnrollError('');

    try {
      const data = await apiFetch<{ recoveryCode: string }>('/api/auth/recovery/enroll', {
        method: 'POST',
        body: JSON.stringify({ currentPin }),
        retries: 0,
      });
      setGeneratedCode(data.recoveryCode);
      setCurrentPin('');
    } catch (err) {
      if (err instanceof AppError) {
        const payload = (err.payload || {}) as { code?: string; retryAfterMs?: number };
        if (payload.code === 'TOO_MANY_ATTEMPTS') {
          const secs = Math.ceil((payload.retryAfterMs || 0) / 1000);
          setEnrollError(`محاولات كثيرة جداً. يرجى الانتظار ${secs} ثانية`);
        } else if (payload.code === 'INVALID_PIN') {
          setEnrollError('الرمز السري الحالي غير صحيح');
        } else {
          setEnrollError('تعذّر توليد رمز الاستعادة');
        }
      } else {
        setEnrollError('خطأ في الاتصال بالخادم');
      }
    } finally {
      setEnrollLoading(false);
    }
  };

  const handleCopy = async () => {
    if (!generatedCode) return;
    try {
      await navigator.clipboard.writeText(generatedCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch {
      setEnrollError('تعذر النسخ التلقائي — يرجى تحديد الرمز ونسخه يدوياً.');
    }
  };

  return (
    <div
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm p-6"
      dir="rtl"
    >
      <div className="mb-6 border-b border-slate-100 dark:border-slate-800 pb-4">
        <h2 className="text-xl font-black text-slate-800 dark:text-slate-100 mb-2">
          الورديات والصلاحيات (RBAC)
        </h2>
        <p className="text-slate-500 dark:text-slate-400 text-sm leading-relaxed">
          إدارة حماية النظام، إغلاق الورديات، وتحديد تواريخ الإقفال المالي.
        </p>
      </div>

      <div className="space-y-8 max-w-2xl">
        {/* Lock Date */}
        <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-xl p-4">
          <div className="flex items-start gap-4">
            <div className="p-2 bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300 rounded-lg">
              <Lock className="w-5 h-5" />
            </div>
            <div className="flex-1">
              <div className="flex items-center gap-2 flex-wrap mb-1">
                <label
                  htmlFor="lock-date-input"
                  className="block text-sm font-bold text-slate-800 dark:text-slate-100"
                >
                  تاريخ الإقفال المحاسبي (Lock Date)
                </label>
                <span
                  className={`px-2 py-0.5 rounded text-[11px] font-bold border ${
                    storedLockDate
                      ? 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                      : 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
                  }`}
                >
                  {storedLockDate ? `مفعل حتى ${storedLockDate}` : 'غير محدد'}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 mb-3">
                يمنع التعديل أو الحذف أو تسجيل أي حركة مالية أو فاتورة في أو قبل هذا التاريخ.
              </p>
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
                <input
                  id="lock-date-input"
                  type="date"
                  value={lockDateInput}
                  onChange={e => setLockDateInput(e.target.value)}
                  disabled={savingSettingKey === 'lockDate' || !canEdit}
                  className="w-full sm:w-64 bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700 text-slate-800 dark:text-slate-100 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50"
                />
                <button
                  type="button"
                  onClick={handleSaveLockDate}
                  disabled={
                    savingSettingKey === 'lockDate' || lockDateInput === storedLockDate || !canEdit
                  }
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition-colors disabled:opacity-50"
                >
                  حفظ تاريخ الإقفال
                </button>
                {storedLockDate && (
                  <button
                    type="button"
                    onClick={handleClearLockDate}
                    disabled={savingSettingKey === 'lockDate' || !canEdit}
                    className="px-3 py-2 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold transition-colors disabled:opacity-50"
                  >
                    إلغاء الإقفال
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Security Switches */}
        <div>
          <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200 mb-4 flex items-center gap-2">
            <Shield className="w-4 h-4 text-slate-400" />
            سياسات الحماية
          </h3>
          <div className="space-y-4">
            <label className="flex items-start gap-3 p-3 bg-white dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl cursor-pointer hover:border-indigo-300 dark:hover:border-indigo-700 transition-colors">
              <input
                type="checkbox"
                checked={requirePinForVoid}
                disabled={savingSettingKey === 'requirePinForVoid' || !canEdit}
                onChange={e => void handleTogglePolicy('requirePinForVoid', e.target.checked)}
                className="w-5 h-5 mt-0.5 text-indigo-600 rounded border-slate-300 dark:border-slate-600 cursor-pointer disabled:opacity-50"
              />
              <div className="flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-bold text-slate-700 dark:text-slate-200">
                    طلب رمز المشرف لإلغاء الفواتير
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-bold border ${
                      requirePinForVoid
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                        : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
                    }`}
                  >
                    {requirePinForVoid ? 'مفعل' : 'غير مفعل'}
                  </span>
                </div>
                <span className="block text-xs text-slate-500 dark:text-slate-400 mt-1">
                  يتطلب إدخال رمز مرور المشرف (admin/manager) عند إلغاء أي فاتورة بيع.
                </span>
              </div>
            </label>

            <label className="flex items-start gap-3 p-3 bg-white dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl cursor-pointer hover:border-indigo-300 dark:hover:border-indigo-700 transition-colors">
              <input
                type="checkbox"
                checked={enforceShiftBalance}
                disabled={savingSettingKey === 'enforceShiftBalance' || !canEdit}
                onChange={e => void handleTogglePolicy('enforceShiftBalance', e.target.checked)}
                className="w-5 h-5 mt-0.5 text-indigo-600 rounded border-slate-300 dark:border-slate-600 cursor-pointer disabled:opacity-50"
              />
              <div className="flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-bold text-slate-700 dark:text-slate-200">
                    إلزام تطابق الدرج عند إغلاق الوردية
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-bold border ${
                      enforceShiftBalance
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                        : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
                    }`}
                  >
                    {enforceShiftBalance ? 'مفعل' : 'غير مفعل'}
                  </span>
                </div>
                <span className="block text-xs text-slate-500 dark:text-slate-400 mt-1">
                  يمنع إغلاق الوردية إذا كان هناك عجز أو زيادة عن النقد المتوقع في الصندوق.
                </span>
              </div>
            </label>

            <label className="flex items-start gap-3 p-3 bg-white dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl cursor-pointer hover:border-indigo-300 dark:hover:border-indigo-700 transition-colors">
              <input
                type="checkbox"
                checked={enforceOpenShift}
                disabled={savingSettingKey === 'enforceOpenShift' || !canEdit}
                onChange={e => void handleTogglePolicy('enforceOpenShift', e.target.checked)}
                className="w-5 h-5 mt-0.5 text-indigo-600 rounded border-slate-300 dark:border-slate-600 cursor-pointer disabled:opacity-50"
              />
              <div className="flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-bold text-slate-700 dark:text-slate-200">
                    إلزام فتح وردية قبل البيع (نقاط البيع)
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-bold border ${
                      enforceOpenShift
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                        : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
                    }`}
                  >
                    {enforceOpenShift ? 'مفعل' : 'اختياري (مسموح بالبيع بدون وردية)'}
                  </span>
                </div>
                <span className="block text-xs text-slate-500 dark:text-slate-400 mt-1">
                  عند تفعيله، يمنع إتمام البيع من الخادم ما لم يفتح الكاشير وردية نشطة.
                </span>
              </div>
            </label>

            <div className="p-4 bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 rounded-xl space-y-4">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-bold text-slate-800 dark:text-slate-100">
                      سياسة البيع بالسالب الاختياري (Negative Stock)
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-bold border ${
                        negModeInput === 'off'
                          ? 'bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-600'
                          : 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
                      }`}
                    >
                      {negModeInput === 'off'
                        ? 'معطّل (افتراضي آمن)'
                        : negModeInput === 'per_product'
                          ? 'مفعّل حسب المنتج'
                          : 'مفعّل للجميع (عام)'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    يسمح بالبيع مؤقتاً عند وصول بضاعة قبل إدخال فاتورة الشراء، مع رصد الكميات
                    السالبة في تقرير الوردية والمخزون لتغطيتها لاحقاً.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {(
                  [
                    {
                      value: 'off',
                      title: 'معطّل (مغلق)',
                      desc: 'يمنع البيع تماماً عند نفاد المخزون.',
                    },
                    {
                      value: 'per_product',
                      title: 'حسب المنتج',
                      desc: 'فقط للأصناف المفعّل بها من بطاقة المنتج.',
                    },
                    {
                      value: 'global',
                      title: 'مفتوح عام',
                      desc: 'يسمح لكل الأصناف وفق قيود السقف والـ FEFO.',
                    },
                  ] as const
                ).map(option => {
                  const selected = negModeInput === option.value;
                  return (
                    <label
                      key={option.value}
                      className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-colors ${
                        selected
                          ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-400 dark:border-amber-700'
                          : 'bg-white dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 hover:border-slate-300'
                      } ${!canEdit ? 'opacity-60 cursor-not-allowed' : ''}`}
                    >
                      <input
                        type="radio"
                        name="negativeStockMode"
                        value={option.value}
                        checked={selected}
                        disabled={savingSettingKey === 'negativeStockPolicy' || !canEdit}
                        onChange={() => setNegModeInput(option.value)}
                        className="mt-1 text-amber-600 focus:ring-amber-500"
                      />
                      <div>
                        <span className="block text-xs font-bold text-slate-800 dark:text-slate-100">
                          {option.title}
                        </span>
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {option.desc}
                        </span>
                      </div>
                    </label>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label
                    htmlFor="negative-stock-max-cap-input"
                    className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    الحد الأقصى للكمية السالبة لكل منتج (0 = بدون سقف)
                  </label>
                  <input
                    id="negative-stock-max-cap-input"
                    type="number"
                    min={0}
                    max={1000000}
                    step="any"
                    value={negMaxCapInput}
                    onChange={e => setNegMaxCapInput(e.target.value)}
                    disabled={
                      negModeInput === 'off' ||
                      savingSettingKey === 'negativeStockPolicy' ||
                      !canEdit
                    }
                    className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500 disabled:opacity-50"
                  />
                </div>
                <div className="space-y-2 flex flex-col justify-center">
                  <label className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer">
                    <input
                      id="negative-stock-block-fefo"
                      type="checkbox"
                      checked={negBlockFefoInput}
                      disabled={
                        negModeInput === 'off' ||
                        savingSettingKey === 'negativeStockPolicy' ||
                        !canEdit
                      }
                      onChange={e => setNegBlockFefoInput(e.target.checked)}
                      className="w-4 h-4 text-amber-600 rounded border-slate-300 dark:border-slate-600 disabled:opacity-50"
                    />
                    <span>حظر البيع بالسالب لمنتجات دفعات الصلاحية (FEFO)</span>
                  </label>

                  <label className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer">
                    <input
                      id="negative-stock-require-pin"
                      type="checkbox"
                      checked={negRequirePinInput}
                      disabled={
                        negModeInput === 'off' ||
                        savingSettingKey === 'negativeStockPolicy' ||
                        !canEdit
                      }
                      onChange={e => setNegRequirePinInput(e.target.checked)}
                      className="w-4 h-4 text-amber-600 rounded border-slate-300 dark:border-slate-600 disabled:opacity-50"
                    />
                    <span>طلب رمز المشرف (PIN) عند البيع بالسالب (اتصال مباشر فقط)</span>
                  </label>
                </div>
              </div>

              {negModeInput !== 'off' && (
                <div className="p-3 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-lg text-[11px] text-amber-800 dark:text-amber-300 leading-relaxed">
                  ملاحظة محاسبية: أي صنف يُباع بالسالب سيظهر في تقرير إغلاق الوردية (Z-Report) وفي
                  تبويب «مخزون سالب» بالمخزون مع زر «تغطية بفاتورة شراء» لتسوية تكلفته لاحقاً.
                </div>
              )}

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleSaveNegativeStockPolicy}
                  disabled={savingSettingKey === 'negativeStockPolicy' || !canEdit}
                  className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold transition-colors disabled:opacity-50"
                >
                  حفظ سياسة البيع بالسالب
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Return Window & Quick Return Limits */}
        <div className="bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 rounded-xl p-4 space-y-4">
          <div>
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200">
              سياسة المرتجعات (Return Window & Cash Cap)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              تحديد مدة السماح لإرجاع الفواتير بالساعات، وسقف المرتجع النقدي السريع للكاشير بدون رمز
              المشرف (`0` = بدون سقف).
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="return-window-hours-input"
                className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
              >
                مدة سماح الإرجاع (ساعة)
              </label>
              <input
                id="return-window-hours-input"
                type="number"
                min={1}
                max={8760}
                value={returnWindowInput}
                onChange={e => setReturnWindowInput(e.target.value)}
                disabled={savingSettingKey === 'returnPolicy' || !canEdit}
                className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50"
              />
            </div>
            <div>
              <label
                htmlFor="quick-return-cap-input"
                className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1"
              >
                سقف المرتجع النقدي السريع (دج)
              </label>
              <input
                id="quick-return-cap-input"
                type="number"
                min={0}
                step={100}
                value={quickReturnCapInput}
                onChange={e => setQuickReturnCapInput(e.target.value)}
                disabled={savingSettingKey === 'returnPolicy' || !canEdit}
                className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50"
              />
            </div>
          </div>
          <div>
            <button
              type="button"
              onClick={handleSaveReturnPolicy}
              disabled={savingSettingKey === 'returnPolicy' || !canEdit}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition-colors disabled:opacity-50"
            >
              حفظ سياسة المرتجعات
            </button>
          </div>
        </div>

        {/* Warehouse & Mobile Inventory Controls (M2) */}
        <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl p-4 space-y-4">
          <div>
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">
              المستودع وتطبيق الهاتف (M2)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              تفعيل تعدد المواقع (المحل / المستودع) وضوابط عرض المخزون على تطبيق الهاتف.
            </p>
          </div>

          <div className="space-y-3">
            {[
              {
                key: 'enableWarehouse' as const,
                title: 'تفعيل إدارة المستودع المنفصل (المحل ↔ المستودع)',
                desc: 'يتيح الاستلام للمستودع والتحويل بين المستودع والمحل في الهاتف وسطح المكتب.',
              },
              {
                key: 'mobileAllowStockLookup' as const,
                title: 'عرض رصيد المحل والمستودع في شاشة فحص السعر بالهاتف',
                desc: 'يعرض الكميات الدفترية عند فحص الصنف دون التأثير على سرية الجرد الأعمى.',
              },
              {
                key: 'mobileAllowExpectedStock' as const,
                title: 'السماح بالجرد المساعد بالهاتف (إظهار الرصيد المتوقع)',
                desc: 'يظل الجرد أعمى افتراضياً ما لم يتم تفعيل هذا الخيار يدوياً من المدير.',
              },
            ].map(item => {
              const isOn = Boolean(settings[item.key]);
              return (
                <div
                  key={item.key}
                  className="flex items-center justify-between gap-4 py-1.5 border-b border-slate-200/70 dark:border-slate-700/60 last:border-0"
                >
                  <div>
                    <span className="block text-sm font-bold text-slate-800 dark:text-slate-100">
                      {item.title}
                    </span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      {item.desc}
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isOn}
                    aria-label={item.title}
                    onClick={() => handleTogglePolicy(item.key, !isOn)}
                    disabled={savingSettingKey === item.key || !canEdit}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold shrink-0 transition-colors disabled:opacity-50 ${
                      isOn
                        ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                        : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-300'
                    }`}
                  >
                    {isOn ? 'مفعل' : 'معطل'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* Action Buttons */}
        <div className="pt-6 border-t border-slate-100 dark:border-slate-800 flex flex-col gap-4">
          <div>
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100 mb-2 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              استعادة وصول المالك للطوارئ (Recovery Key)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-3 leading-relaxed">
              توليد رمز استعادة عالي الأمان لمرة واحدة لاستعادة السيطرة على حساب المالك في حال فقدان
              أو نسيان الرمز السري.
            </p>
            <button
              type="button"
              onClick={() => {
                setShowEnrollModal(true);
                setGeneratedCode(null);
                setEnrollError('');
                setCurrentPin('');
              }}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 text-sm font-bold rounded-xl transition-colors"
            >
              <ShieldAlert className="w-4 h-4" />
              توليد رمز استعادة جديد (Single-use Key)
            </button>
          </div>
        </div>
      </div>

      {/* Standard Modal for Recovery Enrollment */}
      <Modal
        isOpen={showEnrollModal}
        onClose={() => setShowEnrollModal(false)}
        maxWidth="max-w-md"
        title={
          <div className="flex items-center gap-3">
            <div className="p-2 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 rounded-xl">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-slate-800 dark:text-slate-100 text-base">
                توليد رمز استعادة المالك
              </h3>
              <p className="text-xs text-slate-400 font-normal">
                رمز أحادي الاستخدام عالي الإنتروبيا
              </p>
            </div>
          </div>
        }
      >
        <div className="p-5 sm:p-6">
          {generatedCode ? (
            <div className="space-y-4">
              <div className="p-4 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-2xl">
                <span className="block text-xs font-bold text-amber-800 dark:text-amber-300 mb-1">
                  ⚠️ تنبيه أمني هام جداً:
                </span>
                <p className="text-xs text-amber-700 dark:text-amber-400 leading-relaxed">
                  احفظ هذا الرمز في مكان آمن وخارجي (مثل خزانة أو مدير كلمات مرور). لن يتم عرضه مرة
                  أخرى نهائياً.
                </p>
              </div>

              <div className="p-4 bg-slate-900 rounded-2xl flex items-center justify-between gap-3 font-mono text-center text-sm text-emerald-400 tracking-wider">
                <span className="select-all flex-1" dir="ltr">
                  {generatedCode}
                </span>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white transition-colors shrink-0"
                  title="نسخ الرمز"
                >
                  {copied ? (
                    <Check className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowEnrollModal(false)}
                className="w-full py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-sm transition-colors"
              >
                تم الحفظ والإغلاق
              </button>
            </div>
          ) : (
            <form onSubmit={handleEnroll} className="space-y-4">
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                لتوليد أو تدوير رمز الاستعادة، يرجى تأكيد هويتك بإدخال الرمز السري الحالي للمالك:
              </p>

              {enrollError && (
                <div className="p-3 bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 rounded-xl text-xs font-bold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{enrollError}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  الرمز السري الحالي للمالك
                </label>
                <input
                  type="password"
                  maxLength={12}
                  value={currentPin}
                  onChange={e =>
                    setCurrentPin(normalizeArabicNumerals(e.target.value).replace(/\D/g, ''))
                  }
                  placeholder="••••"
                  dir="ltr"
                  className="w-full px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-center tracking-widest text-lg font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  disabled={enrollLoading}
                  autoFocus
                />
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowEnrollModal(false)}
                  disabled={enrollLoading}
                  className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-bold text-sm hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={enrollLoading || currentPin.length < 4}
                  className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {enrollLoading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <span>توليد الرمز</span>
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      </Modal>
    </div>
  );
}
