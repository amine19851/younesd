import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Unlock,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  SystemAPI,
  type GoLiveResetMode,
  type GoLiveResetStatusResponse,
} from '../../../api/client';
import { Modal } from '../../../shared/components/Modal';
import { syncEngine } from '../../../core/sync/syncEngine';
import { wipeClientLocalState } from '../../../db/wipeClientState';

interface GoLiveResetElectronResult {
  success: boolean;
  mode?: GoLiveResetMode;
  dbEpoch?: string;
  preResetBackupPath?: string;
  preResetBackupFile?: string;
  error?: string;
}

interface ElectronGoLiveBridge {
  goliveReset?: (payload: {
    mode: GoLiveResetMode;
    pin: string;
    confirmationPhrase: string;
    options: {
      keepProducts: boolean;
      zeroProductStock: boolean;
      keepCustomers: boolean;
      keepSuppliers: boolean;
      keepOcrAliases: boolean;
      keepPromotions: boolean;
      keepExpenseTemplates: boolean;
      deleteOldBackups: boolean;
    };
  }) => Promise<GoLiveResetElectronResult>;
}

const CONFIRM_PHRASE = 'تأكيد الانطلاق';
const OVERRIDE_CONFIRM_PHRASE = 'أقر بأن المحل في مرحلة التجربة';
const COOLDOWN_INITIAL_SECONDS = 5;

function formatRemainingCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export default function GoLiveResetSection() {
  const [status, setStatus] = useState<GoLiveResetStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Reset wizard modal state
  const [wizardOpen, setWizardOpen] = useState(false);
  const [mode, setMode] = useState<GoLiveResetMode>('operational_reset');
  const [keepProducts, setKeepProducts] = useState(true);
  const [zeroProductStock, setZeroProductStock] = useState(false);
  const [keepCustomers, setKeepCustomers] = useState(true);
  const [keepSuppliers, setKeepSuppliers] = useState(true);
  const [keepOcrAndTemplates, setKeepOcrAndTemplates] = useState(true);
  const [deleteOldBackups, setDeleteOldBackups] = useState(false);

  const [pin, setPin] = useState('');
  const [phrase, setPhrase] = useState('');
  const [cooldown, setCooldown] = useState(COOLDOWN_INITIAL_SECONDS);
  const [isExecuting, setIsExecuting] = useState(false);
  const [execError, setExecError] = useState<string | null>(null);

  // Permanent lock modal state
  const [lockModalOpen, setLockModalOpen] = useState(false);
  const [lockPin, setLockPin] = useState('');
  const [isLocking, setIsLocking] = useState(false);
  const [lockError, setLockError] = useState<string | null>(null);

  // Timed 15-minute auto-lock override modal state (GL-UNLOCK-1)
  const [unlockModalOpen, setUnlockModalOpen] = useState(false);
  const [unlockPin, setUnlockPin] = useState('');
  const [unlockPhrase, setUnlockPhrase] = useState('');
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [overrideNowMs, setOverrideNowMs] = useState(() => Date.now());

  const fetchStatus = useCallback(async () => {
    if (typeof SystemAPI.getGoLiveResetStatus !== 'function') return;
    if (isMountedRef.current) setLoadingStatus(true);
    try {
      const res = await SystemAPI.getGoLiveResetStatus();
      if (isMountedRef.current && res && res.success) {
        setStatus(res);
      }
    } catch {
      /* ignore offline or non-admin fetch failure */
    } finally {
      if (isMountedRef.current) setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    if (typeof SystemAPI.getGoLiveResetStatus !== 'function') return;
    void Promise.resolve(SystemAPI.getGoLiveResetStatus())
      .then(res => {
        if (active && res && res.success) {
          setStatus(res);
        }
      })
      .catch(() => {
        /* ignore offline or non-admin fetch failure */
      });
    return () => {
      active = false;
    };
  }, []);

  // 5-second safety countdown while reset modal is open
  useEffect(() => {
    if (!wizardOpen || cooldown <= 0) return;
    const timer = setInterval(() => {
      setCooldown(prev => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [wizardOpen, cooldown]);

  // Live countdown ticker for active 15-minute auto-lock override lease
  const overrideUntilMs = status?.autoLockOverrideUntil
    ? Date.parse(status.autoLockOverrideUntil)
    : NaN;
  const overrideRemainingSec = status?.autoLockOverridden
    ? Number.isFinite(overrideUntilMs)
      ? Math.max(0, Math.ceil((overrideUntilMs - overrideNowMs) / 1000))
      : Math.max(0, Number(status.autoLockOverrideRemainingSec) || 0)
    : 0;

  useEffect(() => {
    if (!status?.autoLockOverridden) return;
    const timer = setInterval(() => {
      const now = Date.now();
      setOverrideNowMs(now);
      if (Number.isFinite(overrideUntilMs) && now >= overrideUntilMs) {
        void fetchStatus();
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [status?.autoLockOverridden, overrideUntilMs, fetchStatus]);

  const openWizard = () => {
    setMode('operational_reset');
    setKeepProducts(true);
    setZeroProductStock(false);
    setKeepCustomers(true);
    setKeepSuppliers(true);
    setKeepOcrAndTemplates(true);
    setDeleteOldBackups(false);
    setPin('');
    setPhrase('');
    setExecError(null);
    setCooldown(COOLDOWN_INITIAL_SECONDS);
    setWizardOpen(true);
    void fetchStatus();
  };

  const closeWizard = () => {
    if (isExecuting) return;
    setWizardOpen(false);
    setPin('');
    setPhrase('');
    setExecError(null);
  };

  const electronBridge = (
    typeof window !== 'undefined'
      ? (window as unknown as { electron?: ElectronGoLiveBridge }).electron
      : undefined
  ) as ElectronGoLiveBridge | undefined;
  const isDesktopElectron = Boolean(
    electronBridge && typeof electronBridge.goliveReset === 'function'
  );

  const openShiftsCount = status?.counts.openShiftsCount ?? 0;
  const expectedPhrase = status?.confirmationPhrase || CONFIRM_PHRASE;
  const phraseMatches = phrase.trim() === expectedPhrase;
  const canSubmitReset =
    !isExecuting &&
    !status?.isLocked &&
    openShiftsCount === 0 &&
    cooldown === 0 &&
    pin.trim().length > 0 &&
    phraseMatches;

  const handleExecuteReset = async () => {
    if (!canSubmitReset) return;
    if (!isDesktopElectron || !electronBridge?.goliveReset) {
      const msg =
        'التصفير الذري للانطلاق متاح حصراً داخل تطبيق سطح المكتب (SuperPOS Desktop) لضمان إيقاف الخادم واستبدال قاعدة البيانات بأمان.';
      setExecError(msg);
      toast.error(msg);
      return;
    }

    setIsExecuting(true);
    setExecError(null);
    try {
      const res = await electronBridge.goliveReset({
        mode,
        pin: pin.trim(),
        confirmationPhrase: phrase.trim(),
        options: {
          keepProducts: mode === 'operational_reset' && keepProducts,
          zeroProductStock: mode === 'operational_reset' && keepProducts && zeroProductStock,
          keepCustomers: mode === 'operational_reset' && keepCustomers,
          keepSuppliers: mode === 'operational_reset' && keepSuppliers,
          keepOcrAliases: mode === 'operational_reset' && keepOcrAndTemplates,
          keepPromotions: mode === 'operational_reset' && keepOcrAndTemplates,
          keepExpenseTemplates: mode === 'operational_reset' && keepOcrAndTemplates,
          deleteOldBackups: mode === 'factory_wipe' && deleteOldBackups,
        },
      });

      if (!res || !res.success) {
        throw new Error(res?.error || 'فشلت عملية تصفير النظام للانطلاق');
      }

      // Immediately stop offline outbox syncing and wipe all local Dexie/localStorage data
      syncEngine.stop();
      await wipeClientLocalState({
        preserveDisplayPrefs: mode !== 'factory_wipe',
        nextDbEpoch: res.dbEpoch ?? null,
      });

      toast.success(
        res.preResetBackupFile
          ? `تم تصفير النظام للانطلاق بنجاح! تم حفظ نسخة أمان تلقائية: ${res.preResetBackupFile}`
          : 'تم تصفير النظام للانطلاق بنجاح! جاري إعادة التحميل...'
      );
      setWizardOpen(false);
      window.location.reload();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'تعذر تنفيذ عملية التصفير';
      setExecError(msg);
      toast.error(msg);
    } finally {
      setIsExecuting(false);
    }
  };

  const handleConfirmPermanentLock = async () => {
    if (isLocking || !lockPin.trim()) return;
    if (typeof SystemAPI.lockGoLiveReset !== 'function') return;
    setIsLocking(true);
    setLockError(null);
    try {
      const updated = await SystemAPI.lockGoLiveReset(lockPin.trim());
      if (updated && updated.success) {
        setOverrideNowMs(Date.now());
        setStatus(updated);
        setLockModalOpen(false);
        setLockPin('');
        toast.success('تم قفل أداة التصفير نهائياً لحماية بيانات المحل.');
      } else {
        throw new Error('تعذر تفعيل قفل التصفير');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'فشل التحقق من الرمز السري';
      setLockError(msg);
      toast.error(msg);
    } finally {
      setIsLocking(false);
    }
  };

  const expectedOverridePhrase = status?.autoLockOverridePhrase || OVERRIDE_CONFIRM_PHRASE;
  const overridePhraseMatches = unlockPhrase.trim() === expectedOverridePhrase;

  const handleConfirmTimedAutoUnlock = async () => {
    if (isUnlocking || !unlockPin.trim() || !overridePhraseMatches) return;
    if (typeof SystemAPI.unlockAutoGoLiveReset !== 'function') return;
    setIsUnlocking(true);
    setUnlockError(null);
    try {
      const updated = await SystemAPI.unlockAutoGoLiveReset(unlockPin.trim(), unlockPhrase.trim());
      if (updated && updated.success) {
        setOverrideNowMs(Date.now());
        setStatus(updated);
        setUnlockModalOpen(false);
        setUnlockPin('');
        setUnlockPhrase('');
        toast.success(
          'تم فك القفل التلقائي مؤقتاً لمدة 15 دقيقة — يمكنك الآن تنفيذ التصفير للانطلاق، ولا تنسَ تفعيل القفل اليدوي النهائي بعد الافتتاح.'
        );
      } else {
        throw new Error('تعذر فك القفل التلقائي المؤقت');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'فشل التحقق من التصريح المؤقت';
      setUnlockError(msg);
      toast.error(msg);
    } finally {
      setIsUnlocking(false);
    }
  };

  return (
    <div
      data-testid="golive-reset-card"
      className="mt-6 bg-rose-50/50 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900/60 rounded-2xl p-5 space-y-4"
      dir="rtl"
    >
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="space-y-1.5">
          <h3 className="font-bold text-rose-900 dark:text-rose-200 text-sm flex items-center gap-2">
            <RotateCcw className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <span>تصفير النظام للانطلاق الفعلي في المحل (Go-Live &amp; Factory Reset)</span>
          </h3>
          <p className="text-xs text-rose-800/80 dark:text-rose-300/80 leading-relaxed max-w-2xl">
            أداة رسمية وآمنة لمسح بيانات التجربة قبل افتتاح المحل ببناء قاعدة SQLite نظيفة ذرياً
            وسلسلة تدقيق مختومة جديدة، مع أخذ نسخة احتياطية استباقية إجبارية وتصفير طابور الأوفلاين
            والهواتف التجريبية تلقائياً.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void fetchStatus()}
          disabled={loadingStatus}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-rose-200 dark:border-rose-800 bg-white dark:bg-slate-900 text-rose-700 dark:text-rose-300 text-xs font-bold hover:bg-rose-50 dark:hover:bg-rose-950/40 shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingStatus ? 'animate-spin' : ''}`} />
          <span>تحديث الحالة</span>
        </button>
      </div>

      {status?.isLocked ? (
        <div
          data-testid="golive-reset-locked-banner"
          className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 space-y-2.5"
        >
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-bold">
                أداة التصفير مقفلة حالياً لحماية بيانات المحل الفعلية (Production Protected)
              </p>
              <p>
                {status.lockReason === 'auto_production_days'
                  ? `تم القفل التلقائي لأن النظام سجّل مبيعات فعلية عبر ${status.distinctSaleDays} أيام مختلفة (تجاوز حد ${status.autoLockThresholdDays} أيام تجريبية).`
                  : `تم تفعيل القفل النهائي يدوياً بواسطة ${status.lockedBy || 'المدير'}${status.lockedAt ? ` بتاريخ ${new Date(status.lockedAt).toLocaleString('ar-DZ')}` : ''}.`}
              </p>
            </div>
          </div>

          {status.lockReason === 'auto_production_days' && !status.manualLocked && (
            <div className="pt-1 flex flex-wrap items-center justify-between gap-2 border-t border-emerald-200/70 dark:border-emerald-800/70">
              <span className="text-[11px] text-emerald-800/90 dark:text-emerald-300/90">
                إن كانت هذه المبيعات ما زالت تجارب ما قبل الافتتاح، يمكن للمدير فتح تصريح مؤقت لمدة
                15 دقيقة:
              </span>
              <button
                type="button"
                data-testid="open-golive-unlock-auto-btn"
                onClick={() => {
                  setUnlockPin('');
                  setUnlockPhrase('');
                  setUnlockError(null);
                  setUnlockModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold transition-colors shadow-sm"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>فك القفل التلقائي مؤقتاً للانطلاق (15 دقيقة)</span>
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          {status?.autoLockOverridden && (
            <div
              data-testid="golive-auto-override-active-banner"
              className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2"
            >
              <div className="flex items-center gap-2 font-bold">
                <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>
                  التصريح المؤقت للمدير نشط — أوضاع التصفير الثلاثة متاحة الآن قبل عودة القفل
                  التلقائي.
                </span>
              </div>
              <span
                data-testid="golive-override-countdown"
                className="font-mono font-black px-2.5 py-1 rounded-lg bg-amber-200/70 dark:bg-amber-900/60 text-amber-950 dark:text-amber-100"
              >
                متبقي: {formatRemainingCountdown(overrideRemainingSec)}
              </span>
            </div>
          )}
          {status && (
            <div
              data-testid="golive-status-summary"
              className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs"
            >
              <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-rose-100 dark:border-rose-900/50">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">فواتير البيع</div>
                <div className="font-black text-slate-800 dark:text-slate-100 text-sm">
                  {status.counts.salesCount}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-rose-100 dark:border-rose-900/50">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">قيود الأستاذ</div>
                <div className="font-black text-slate-800 dark:text-slate-100 text-sm">
                  {status.counts.ledgerCount}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-rose-100 dark:border-rose-900/50">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">المنتجات</div>
                <div className="font-black text-slate-800 dark:text-slate-100 text-sm">
                  {status.counts.productsCount}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-rose-100 dark:border-rose-900/50">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  الزبائن / الموردون
                </div>
                <div className="font-black text-slate-800 dark:text-slate-100 text-sm">
                  {status.counts.customersCount} / {status.counts.suppliersCount}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-rose-100 dark:border-rose-900/50">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">هواتف مقترنة</div>
                <div className="font-black text-slate-800 dark:text-slate-100 text-sm">
                  {status.counts.mobileDevicesCount}
                </div>
              </div>
            </div>
          )}

          {openShiftsCount > 0 && (
            <div
              data-testid="golive-open-shift-warning"
              className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2 font-bold"
            >
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                توجد حالياً {openShiftsCount} وردية كاشير مفتوحة — يجب إغلاق جميع الورديات قبل تصفير
                النظام.
              </span>
            </div>
          )}

          <div className="flex items-center gap-3 flex-wrap pt-1">
            <button
              type="button"
              data-testid="open-golive-reset-wizard-btn"
              onClick={openWizard}
              className="inline-flex items-center gap-2 px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-xl transition-colors shadow-sm"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>فتح معالج التصفير للانطلاق</span>
            </button>
            <button
              type="button"
              data-testid="open-golive-lock-modal-btn"
              onClick={() => {
                setLockPin('');
                setLockError(null);
                setLockModalOpen(true);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 bg-white dark:bg-slate-800 border border-emerald-300 dark:border-emerald-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 text-xs font-bold rounded-xl transition-colors"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>قفل أداة التصفير نهائياً بعد الانطلاق</span>
            </button>
          </div>
        </>
      )}

      {/* 5-Gate Go-Live Reset Wizard Modal */}
      <Modal
        isOpen={wizardOpen}
        onClose={closeWizard}
        title="معالج تصفير النظام للانطلاق الفعلي (5 بوابات أمان)"
      >
        <div dir="rtl" className="space-y-4 p-4 max-h-[80vh] overflow-y-auto">
          <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <span>
              <strong>حزام أمان إلزامي:</strong> سينشئ النظام تلقائياً نسخة احتياطية كاملة ومفحوصة (
              <span className="font-mono">pre-golive-reset-*.db</span>) مع المرفقات قبل مسح أي
              بيانات، ويولّد معرّف جيل جديد (<span className="font-mono">dbEpoch</span>) لتطهير
              طابور الأوفلاين على جميع الأجهزة.
            </span>
          </div>

          {!isDesktopElectron && (
            <div
              data-testid="golive-desktop-only-notice"
              className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 font-bold"
            >
              ملاحظة: التنفيذ الفعلي متاح فقط داخل تطبيق سطح المكتب (SuperPOS Desktop App) وليس من
              المتصفح العادي.
            </div>
          )}

          {openShiftsCount > 0 && (
            <div
              data-testid="golive-modal-open-shift-blocker"
              className="p-3 rounded-xl bg-rose-100 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-xs text-rose-900 dark:text-rose-200 font-bold flex items-center gap-2"
            >
              <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
              <span>
                محظور: توجد {openShiftsCount} وردية مفتوحة. أغلق الوردية أولاً ثم أعد المحاولة.
              </span>
            </div>
          )}

          {/* Mode Selector (3 Owner-Approved Modes) */}
          <div className="space-y-2">
            <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
              1. اختر وضع التصفير المناسب:
            </p>

            <label
              className={`block p-3 rounded-xl border-2 cursor-pointer transition-colors ${
                mode === 'operational_reset'
                  ? 'border-indigo-600 bg-indigo-50/70 dark:bg-indigo-950/40'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900'
              }`}
            >
              <div className="flex items-start gap-2.5">
                <input
                  type="radio"
                  name="goliveResetMode"
                  data-testid="golive-mode-operational"
                  checked={mode === 'operational_reset'}
                  onChange={() => setMode('operational_reset')}
                  className="mt-1 text-indigo-600"
                />
                <div className="text-xs space-y-1">
                  <div className="font-bold text-slate-900 dark:text-slate-100">
                    الوضع 1: تصفير التجارب للانطلاق (موصى به)
                  </div>
                  <div className="text-slate-600 dark:text-slate-400">
                    يمسح كل المبيعات والمرتجعات والورديات والخزينة والمشتريات والأستاذ والهواتف
                    المقترنة، مع الاحتفاظ بإعدادات المتجر والمستخدمين والكتالوج وتصفير أرصدة الديون.
                  </div>
                </div>
              </div>
            </label>

            {mode === 'operational_reset' && (
              <div
                data-testid="golive-operational-options"
                className="mr-4 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2 text-xs"
              >
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid="opt-keep-products"
                    checked={keepProducts}
                    onChange={e => setKeepProducts(e.target.checked)}
                    className="rounded text-indigo-600"
                  />
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    الاحتفاظ بالمنتجات وصورها ({status?.counts.productsCount ?? 0} منتج)
                  </span>
                </label>
                {keepProducts && (
                  <label className="flex items-center gap-2 cursor-pointer mr-5">
                    <input
                      type="checkbox"
                      data-testid="opt-zero-stock"
                      checked={zeroProductStock}
                      onChange={e => setZeroProductStock(e.target.checked)}
                      className="rounded text-amber-600"
                    />
                    <span className="text-slate-600 dark:text-slate-300">
                      تصفير كميات المخزون إلى 0 لبدء جرد افتتاحي جديد
                    </span>
                  </label>
                )}
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid="opt-keep-customers"
                    checked={keepCustomers}
                    onChange={e => setKeepCustomers(e.target.checked)}
                    className="rounded text-indigo-600"
                  />
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    الاحتفاظ بالزبائن مع تصفير الديون والولاء إلى 0 (
                    {status?.counts.customersCount ?? 0})
                  </span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid="opt-keep-suppliers"
                    checked={keepSuppliers}
                    onChange={e => setKeepSuppliers(e.target.checked)}
                    className="rounded text-indigo-600"
                  />
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    الاحتفاظ بالموردين مع تصفير الأرصدة إلى 0 ({status?.counts.suppliersCount ?? 0})
                  </span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid="opt-keep-ocr-templates"
                    checked={keepOcrAndTemplates}
                    onChange={e => setKeepOcrAndTemplates(e.target.checked)}
                    className="rounded text-indigo-600"
                  />
                  <span className="text-slate-600 dark:text-slate-300">
                    الاحتفاظ بتعلّم فواتير OCR والعروض وقوالب المصاريف
                  </span>
                </label>
              </div>
            )}

            <label
              className={`block p-3 rounded-xl border-2 cursor-pointer transition-colors ${
                mode === 'clean_slate_keep_setup'
                  ? 'border-amber-500 bg-amber-50/70 dark:bg-amber-950/30'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900'
              }`}
            >
              <div className="flex items-start gap-2.5">
                <input
                  type="radio"
                  name="goliveResetMode"
                  data-testid="golive-mode-clean-slate"
                  checked={mode === 'clean_slate_keep_setup'}
                  onChange={() => setMode('clean_slate_keep_setup')}
                  className="mt-1 text-amber-600"
                />
                <div className="text-xs space-y-1">
                  <div className="font-bold text-slate-900 dark:text-slate-100">
                    الوضع 2: مسح كل البيانات مع إبقاء إعدادات المتجر والمستخدمين
                  </div>
                  <div className="text-slate-600 dark:text-slate-400">
                    يمسح المنتجات والزبائن والموردين وكل العمليات والصور، ويبقي فقط إعدادات الطابعة
                    والضرائب والمتجر وحسابات الموظفين.
                  </div>
                </div>
              </div>
            </label>

            <label
              className={`block p-3 rounded-xl border-2 cursor-pointer transition-colors ${
                mode === 'factory_wipe'
                  ? 'border-rose-600 bg-rose-50/80 dark:bg-rose-950/40'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900'
              }`}
            >
              <div className="flex items-start gap-2.5">
                <input
                  type="radio"
                  name="goliveResetMode"
                  data-testid="golive-mode-factory-wipe"
                  checked={mode === 'factory_wipe'}
                  onChange={() => setMode('factory_wipe')}
                  className="mt-1 text-rose-600"
                />
                <div className="text-xs space-y-1">
                  <div className="font-bold text-rose-800 dark:text-rose-200">
                    الوضع 3: مسح مصنعي مطلق (إعادة البرنامج للصفر الأولي)
                  </div>
                  <div className="text-slate-600 dark:text-slate-400">
                    يعيد النظام حرفياً كأول تثبيت في التاريخ بحساب المدير الافتراضي فقط، مع إبقاء
                    النسخة الاستباقية الجديدة للأمان.
                  </div>
                </div>
              </div>
            </label>

            {mode === 'factory_wipe' && (
              <div className="mr-4 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs">
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid="opt-delete-old-backups"
                    checked={deleteOldBackups}
                    onChange={e => setDeleteOldBackups(e.target.checked)}
                    className="mt-0.5 rounded text-rose-600"
                  />
                  <span className="text-rose-900 dark:text-rose-200 font-semibold">
                    حذف النسخ الاحتياطية التجريبية القديمة أيضاً (تُحفظ النسخة الاستباقية الجديدة
                    دائماً كحزام أمان)
                  </span>
                </label>
              </div>
            )}
          </div>

          {/* Gate 4: Admin PIN & Literal Confirmation Phrase */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                2. الرمز السري (PIN) للمدير:
              </label>
              <input
                type="password"
                data-testid="golive-pin-input"
                value={pin}
                onChange={e => setPin(e.target.value)}
                placeholder="أدخل PIN المدير للتأكيد..."
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                3. اكتب العبارة حرفياً:{' '}
                <span className="text-rose-600 dark:text-rose-400 font-black">
                  {expectedPhrase}
                </span>
              </label>
              <input
                type="text"
                data-testid="golive-phrase-input"
                value={phrase}
                onChange={e => setPhrase(e.target.value)}
                placeholder={expectedPhrase}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          {execError && (
            <div
              role="alert"
              data-testid="golive-exec-error"
              className="p-3 rounded-xl bg-rose-100 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 font-bold"
            >
              {execError}
            </div>
          )}

          <div className="flex gap-3 pt-2">
            <button
              type="button"
              disabled={isExecuting}
              onClick={closeWizard}
              className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-bold text-xs hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              إلغاء
            </button>
            <button
              type="button"
              data-testid="golive-confirm-execute-btn"
              disabled={!canSubmitReset}
              onClick={() => void handleExecuteReset()}
              className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {isExecuting ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>جاري النسخ الاحتياطي وتصفير القاعدة...</span>
                </>
              ) : cooldown > 0 ? (
                <span>انتظر ({cooldown} ث) لتفعيل زر التنفيذ...</span>
              ) : (
                <span>تنفيذ التصفير والانطلاق الآن</span>
              )}
            </button>
          </div>
        </div>
      </Modal>

      {/* Timed 15-Minute Auto-Lock Override Modal (GL-UNLOCK-1) */}
      <Modal
        isOpen={unlockModalOpen}
        onClose={() => !isUnlocking && setUnlockModalOpen(false)}
        title="فك القفل التلقائي مؤقتاً للانطلاق (15 دقيقة)"
      >
        <div dir="rtl" className="space-y-4 p-4">
          <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
            <strong>تنبيه أمني:</strong> هذا التصريح يفك <strong>القفل التلقائي الوقائي فقط</strong>{' '}
            لمدة 15 دقيقة ويُوثّق في سجل التدقيق المختوم. بعد إتمام التصفير وبدء العمل التجاري
            الفعلي، يُنصح بتفعيل <strong>القفل اليدوي النهائي</strong> الصلب.
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
              1. اكتب عبارة الإقرار حرفياً:{' '}
              <span className="text-amber-700 dark:text-amber-400 font-black">
                {expectedOverridePhrase}
              </span>
            </label>
            <input
              type="text"
              data-testid="golive-unlock-phrase-input"
              value={unlockPhrase}
              onChange={e => setUnlockPhrase(e.target.value)}
              placeholder={expectedOverridePhrase}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
              2. الرمز السري (PIN) للمدير:
            </label>
            <input
              type="password"
              data-testid="golive-unlock-pin-input"
              value={unlockPin}
              onChange={e => setUnlockPin(e.target.value)}
              placeholder="أدخل PIN المدير..."
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
            />
          </div>
          {unlockError && (
            <div
              role="alert"
              data-testid="golive-unlock-error"
              className="p-2.5 rounded-xl bg-rose-100 dark:bg-rose-950/60 text-xs text-rose-800 dark:text-rose-200 font-bold"
            >
              {unlockError}
            </div>
          )}
          <div className="flex gap-3">
            <button
              type="button"
              disabled={isUnlocking}
              onClick={() => setUnlockModalOpen(false)}
              className="flex-1 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-bold text-xs"
            >
              إلغاء
            </button>
            <button
              type="button"
              data-testid="confirm-golive-unlock-auto-btn"
              disabled={isUnlocking || !unlockPin.trim() || !overridePhraseMatches}
              onClick={() => void handleConfirmTimedAutoUnlock()}
              className="flex-1 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {isUnlocking ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <span>تفعيل التصريح (15 دقيقة)</span>
              )}
            </button>
          </div>
        </div>
      </Modal>

      {/* Permanent Post-Go-Live Lock Modal */}
      <Modal
        isOpen={lockModalOpen}
        onClose={() => !isLocking && setLockModalOpen(false)}
        title="تفعيل القفل النهائي لأداة التصفير"
      >
        <div dir="rtl" className="space-y-4 p-4">
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            بعد انطلاق العمل الفعلي في المحل، يؤدي تفعيل هذا القفل إلى تعطيل أداة التصفير نهائياً من
            الواجهة لحماية حسابات ومبيعات المحل من أي مسح بالخطأ مستقبلاً.
          </p>
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
              أدخل الرمز السري (PIN) للمدير لتأكيد القفل النهائي:
            </label>
            <input
              type="password"
              data-testid="golive-lock-pin-input"
              value={lockPin}
              onChange={e => setLockPin(e.target.value)}
              placeholder="PIN المدير..."
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
            />
          </div>
          {lockError && (
            <div className="p-2.5 rounded-xl bg-rose-100 dark:bg-rose-950/60 text-xs text-rose-800 dark:text-rose-200 font-bold">
              {lockError}
            </div>
          )}
          <div className="flex gap-3">
            <button
              type="button"
              disabled={isLocking}
              onClick={() => setLockModalOpen(false)}
              className="flex-1 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-bold text-xs"
            >
              إلغاء
            </button>
            <button
              type="button"
              data-testid="confirm-golive-lock-btn"
              disabled={isLocking || !lockPin.trim()}
              onClick={() => void handleConfirmPermanentLock()}
              className="flex-1 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {isLocking ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <span>تأكيد القفل</span>
              )}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
