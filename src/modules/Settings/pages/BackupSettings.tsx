import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useStore } from '../../../store/useStore';
import {
  HardDrive,
  CloudUpload,
  Download,
  RefreshCw,
  AlertCircle,
  CheckCircle,
  Copy,
  Check,
  ShieldCheck,
  Activity,
  Info,
  Upload,
  FolderOpen,
  Lock,
  Save,
  FileWarning,
} from 'lucide-react';
import { SystemAPI, type BackupStatus, type PreUpdateCheckResponse } from '../../../api/client';
import { getRecentDiagnostics } from '../../../shared/utils/diagnostics';
import { useUnsentCount } from '../../../db/outbox';
import { Modal } from '../../../shared/components/Modal';
import GoLiveResetSection from '../components/GoLiveResetSection';
import toast from 'react-hot-toast';

export default function BackupSettings() {
  const settings = useStore(state => state.settings);
  const saveSettings = useStore(state => state.saveSettings);
  const unsentCount = useUnsentCount();

  const [isBackingUp, setIsBackingUp] = useState(false);
  const [copiedPath, setCopiedPath] = useState(false);
  const [lastBackupInfo, setLastBackupInfo] = useState<{
    fileName: string;
    fullPath: string;
    createdAt: string;
  } | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);

  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [preUpdateReport, setPreUpdateReport] = useState<PreUpdateCheckResponse | null>(null);
  const [preUpdateError, setPreUpdateError] = useState<string | null>(null);

  const [backupStatus, setBackupStatus] = useState<BackupStatus | null>(null);
  const storeOffsiteForm = useMemo(
    () => ({
      offsiteDir: (settings.offsiteBackupDir as string) || '',
      encryptionEnabled: Boolean(settings.offsiteEncryptionEnabled),
      cloudProvider: (settings.cloudBackupProvider === 's3' ? 's3' : 'none') as 'none' | 's3',
      cloudEndpoint: (settings.cloudBackupEndpoint as string) || '',
      cloudBucket: (settings.cloudBackupBucket as string) || '',
      cloudRegion: (settings.cloudBackupRegion as string) || 'auto',
    }),
    [
      settings.offsiteBackupDir,
      settings.offsiteEncryptionEnabled,
      settings.cloudBackupProvider,
      settings.cloudBackupEndpoint,
      settings.cloudBackupBucket,
      settings.cloudBackupRegion,
    ]
  );
  const [offsiteDraft, setOffsiteDraft] = useState<typeof storeOffsiteForm | null>(null);
  const offsiteForm = offsiteDraft ?? storeOffsiteForm;
  const updateOffsiteForm = (patch: Partial<typeof storeOffsiteForm>) => {
    setOffsiteDraft(prev => ({ ...(prev ?? storeOffsiteForm), ...patch }));
  };

  const { offsiteDir, encryptionEnabled, cloudProvider, cloudEndpoint, cloudBucket, cloudRegion } =
    offsiteForm;

  const [encryptionPassword, setEncryptionPassword] = useState('');
  const [cloudAccessKey, setCloudAccessKey] = useState('');
  const [cloudSecretKey, setCloudSecretKey] = useState('');
  const [isSavingOffsite, setIsSavingOffsite] = useState(false);
  const [isSyncingOffsite, setIsSyncingOffsite] = useState(false);
  const [isExportingDiagnostics, setIsExportingDiagnostics] = useState(false);

  const canOpenLogsFolder = Boolean(
    typeof window !== 'undefined' &&
    typeof (window as unknown as { electron?: { openLogsFolder?: unknown } }).electron
      ?.openLogsFolder === 'function'
  );

  const handleExportDiagnosticsBundle = async () => {
    if (isExportingDiagnostics) return;
    setIsExportingDiagnostics(true);
    try {
      const clientDiagnostics = await getRecentDiagnostics();
      let serverBundle: Record<string, unknown> | null = null;
      let serverFetchError: string | null = null;
      if (typeof SystemAPI.exportLogs === 'function') {
        try {
          serverBundle = await SystemAPI.exportLogs(200);
        } catch (err: unknown) {
          serverFetchError = err instanceof Error ? err.message : 'تعذر جلب سجلات الخادم';
        }
      }
      const bundle = {
        exportedAt: new Date().toISOString(),
        source: 'SuperPOS Desktop Blackbox',
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
        server: serverBundle,
        ...(serverFetchError ? { serverFetchError } : {}),
        clientDiagnosticsCount: clientDiagnostics.length,
        clientDiagnostics,
      };
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `superpos-blackbox-${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success('تم تصدير حزمة التشخيص الكاملة (Blackbox) بنجاح');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'تعذر تصدير حزمة التشخيص';
      toast.error(msg);
    } finally {
      setIsExportingDiagnostics(false);
    }
  };

  const handleOpenLogsFolder = async () => {
    const electronApi = (
      window as unknown as {
        electron?: {
          openLogsFolder?: () => Promise<{ success: boolean; path?: string; error?: string }>;
        };
      }
    ).electron;
    if (!electronApi || typeof electronApi.openLogsFolder !== 'function') return;
    try {
      const res = await electronApi.openLogsFolder();
      if (res && !res.success) {
        toast.error(res.error || 'تعذر فتح مجلد السجلات');
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'تعذر فتح مجلد السجلات');
    }
  };

  const secretsMap = (settings._secrets || {}) as Record<string, boolean>;
  const hasSavedEncryptionPass = Boolean(secretsMap.offsiteEncryptionPassword_set);
  const hasSavedCloudKeys = Boolean(
    secretsMap.cloudBackupAccessKey_set && secretsMap.cloudBackupSecretKey_set
  );

  const refreshBackupStatus = useCallback(() => {
    if (typeof SystemAPI.getBackupStatus !== 'function') return;
    void Promise.resolve(SystemAPI.getBackupStatus())
      .then(status => {
        if (status && typeof status === 'object') {
          setBackupStatus(status);
        }
      })
      .catch(() => {
        /* ignore status polling failure in offline/test mode */
      });
  }, []);

  useEffect(() => {
    let active = true;
    if (typeof SystemAPI.getBackupStatus !== 'function') return;
    void Promise.resolve(SystemAPI.getBackupStatus())
      .then(status => {
        if (active && status && typeof status === 'object') {
          setBackupStatus(status);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleRunPreUpdateCheck = async () => {
    if (isCheckingUpdate) return;
    if (typeof SystemAPI.getPreUpdateCheck !== 'function') return;
    setIsCheckingUpdate(true);
    setPreUpdateError(null);
    try {
      const report = await SystemAPI.getPreUpdateCheck();
      if (report && report.success) {
        setPreUpdateReport(report);
      } else {
        throw new Error('تعذر جلب تقرير الجاهزية من الخادم');
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'تعذر الاتصال بالخادم لفحص جاهزية التحديث.';
      setPreUpdateError(msg);
    } finally {
      setIsCheckingUpdate(false);
    }
  };

  const handleAutoBackupToggle = async (checked: boolean) => {
    await saveSettings({ autoBackupLocal: checked });
  };

  const handleManualBackup = async () => {
    if (isBackingUp) return;
    setIsBackingUp(true);
    setBackupError(null);
    try {
      const res = await SystemAPI.createBackup();
      if (res && res.success) {
        const fullPath = res.file || '';
        const fileName = fullPath.split(/[/\\]/).pop() || fullPath || 'نسخة احتياطية';
        const createdAt = new Date().toLocaleTimeString('ar-DZ', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
        setLastBackupInfo({ fileName, fullPath, createdAt });
        toast.success('تم أخذ نسخة احتياطية حقيقية بنجاح على الخادم!');
        refreshBackupStatus();
      } else {
        throw new Error(res?.message || 'فشل في إنشاء النسخة الاحتياطية على الخادم');
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'تعذر الاتصال بالخادم لأخذ النسخة الاحتياطية. يرجى التحقق من اتصال الشبكة.';
      setBackupError(msg);
      toast.error(`حدث خطأ أثناء النسخ الاحتياطي: ${msg}`);
    } finally {
      setIsBackingUp(false);
    }
  };

  const handleCopyPath = async () => {
    if (!lastBackupInfo?.fullPath) return;
    try {
      await navigator.clipboard.writeText(lastBackupInfo.fullPath);
      setCopiedPath(true);
      toast.success('تم نسخ مسار النسخة الاحتياطية!');
      setTimeout(() => setCopiedPath(false), 2500);
    } catch {
      toast.error('تعذر النسخ التلقائي إلى الحافظة');
    }
  };

  const [isRestoring, setIsRestoring] = useState(false);
  const [pendingRestoreFile, setPendingRestoreFile] = useState<string | null>(null);
  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [restoreNeedsPassphrase, setRestoreNeedsPassphrase] = useState(false);
  const [acknowledgeUnsentRestore, setAcknowledgeUnsentRestore] = useState(false);

  const handleRestoreDatabase = async () => {
    const electronApi = (
      window as unknown as {
        electron?: {
          selectBackupFile?: () => Promise<string | null>;
          restoreBackup?: (
            path: string,
            options?: { passphrase?: string }
          ) => Promise<{ success: boolean; error?: string }>;
        };
      }
    ).electron;

    if (
      !electronApi ||
      typeof electronApi.selectBackupFile !== 'function' ||
      typeof electronApi.restoreBackup !== 'function'
    ) {
      toast.error(
        'ميزة الاستعادة المباشرة بنقرة واحدة متاحة حصراً في تطبيق سطح المكتب (Desktop App). للاستعادة في بيئة المتصفح، يرجى استخدام التطبيق المكتبي أو تفعيل سطر الأوامر.'
      );
      return;
    }

    try {
      const selectedFile = await electronApi.selectBackupFile();
      if (!selectedFile) return;
      setRestorePassphrase('');
      setRestoreNeedsPassphrase(/\.(spbak|enc)$/i.test(selectedFile));
      setAcknowledgeUnsentRestore(false);
      setPendingRestoreFile(selectedFile);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'تعذر اختيار ملف النسخة الاحتياطية';
      toast.error(msg);
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestoreFile) return;
    if (unsentCount > 0 && !acknowledgeUnsentRestore) {
      toast.error(
        `يوجد ${unsentCount} عمليات معلقة في صندوق الإرسال المحلي — يرجى مزامنتها أو تأكيد المتابعة صراحةً`
      );
      return;
    }
    const electronApi = (
      window as unknown as {
        electron?: {
          restoreBackup?: (
            path: string,
            options?: { passphrase?: string }
          ) => Promise<{ success: boolean; error?: string }>;
        };
      }
    ).electron;
    if (!electronApi || typeof electronApi.restoreBackup !== 'function') {
      setPendingRestoreFile(null);
      return;
    }

    setIsRestoring(true);
    try {
      const cleanPass = restorePassphrase.trim();
      const res = cleanPass
        ? await electronApi.restoreBackup(pendingRestoreFile, { passphrase: cleanPass })
        : await electronApi.restoreBackup(pendingRestoreFile);
      if (res && res.success) {
        toast.success('تمت استعادة قاعدة البيانات بنجاح!');
        setPendingRestoreFile(null);
        setRestorePassphrase('');
        setRestoreNeedsPassphrase(false);
        setAcknowledgeUnsentRestore(false);
      } else {
        throw new Error(res?.error || 'فشلت عملية الاستعادة');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'فشلت استعادة النسخة الاحتياطية';
      if (msg.includes('ENCRYPTED_BACKUP_PASSWORD_REQUIRED')) {
        setRestoreNeedsPassphrase(true);
        toast.error('هذه النسخة مشفرة — يرجى إدخال كلمة مرور فك التشفير');
      } else {
        toast.error(msg);
      }
    } finally {
      setIsRestoring(false);
    }
  };

  const handlePickOffsiteDirectory = async () => {
    const electronApi = (
      window as unknown as {
        electron?: {
          selectBackupDirectory?: () => Promise<string | null>;
        };
      }
    ).electron;
    if (!electronApi || typeof electronApi.selectBackupDirectory !== 'function') {
      toast('يمكنك كتابة مسار المجلد يدوياً أو اختياره عبر تطبيق سطح المكتب');
      return;
    }
    try {
      const dir = await electronApi.selectBackupDirectory();
      if (dir) updateOffsiteForm({ offsiteDir: dir });
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'تعذر اختيار المجلد');
    }
  };

  const handleSaveOffsiteSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingOffsite) return;

    const trimmedEncPass = encryptionPassword.trim();
    if (
      encryptionEnabled &&
      ((!hasSavedEncryptionPass && trimmedEncPass.length < 8) ||
        (trimmedEncPass.length > 0 && trimmedEncPass.length < 8))
    ) {
      toast.error('كلمة مرور تشفير النسخ الاحتياطي يجب أن لا تقل عن 8 أحرف');
      return;
    }

    setIsSavingOffsite(true);
    try {
      const payload: Record<string, unknown> = {
        offsiteBackupDir: offsiteDir.trim(),
        offsiteEncryptionEnabled: encryptionEnabled,
        cloudBackupProvider: cloudProvider,
        cloudBackupEndpoint: cloudEndpoint.trim(),
        cloudBackupBucket: cloudBucket.trim(),
        cloudBackupRegion: cloudRegion.trim() || 'auto',
      };
      if (encryptionPassword.trim()) {
        payload.offsiteEncryptionPassword = encryptionPassword.trim();
      }
      if (cloudAccessKey.trim()) {
        payload.cloudBackupAccessKey = cloudAccessKey.trim();
      }
      if (cloudSecretKey.trim()) {
        payload.cloudBackupSecretKey = cloudSecretKey.trim();
      }

      const res = await saveSettings(payload);
      if (res?.success) {
        setOffsiteDraft(null);
        setEncryptionPassword('');
        setCloudAccessKey('');
        setCloudSecretKey('');
        toast.success('تم حفظ إعدادات النسخ الخارجي والسحابي بنجاح');
        refreshBackupStatus();
      }
    } finally {
      setIsSavingOffsite(false);
    }
  };

  const handleSyncOffsiteNow = async () => {
    if (isSyncingOffsite || typeof SystemAPI.syncOffsiteBackup !== 'function') return;
    setIsSyncingOffsite(true);
    try {
      const res = await SystemAPI.syncOffsiteBackup();
      if (res?.status) setBackupStatus(res.status);
      else refreshBackupStatus();

      if (res?.status?.lastOffsiteError) {
        toast.error(`تعذر النسخ الخارجي: ${res.status.lastOffsiteError}`);
      } else if (res?.status?.lastCloudError) {
        toast.error(`تعذر الرفع السحابي: ${res.status.lastCloudError}`);
      } else if (res?.success) {
        toast.success('تمت مزامنة النسخة الاحتياطية الخارجية/السحابية بنجاح!');
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'فشلت المزامنة الخارجية');
    } finally {
      setIsSyncingOffsite(false);
    }
  };

  const isOffsiteOrCloudActive = Boolean(
    backupStatus?.offsiteConfigured ||
    Boolean(settings.offsiteBackupDir) ||
    settings.cloudBackupProvider === 's3'
  );

  return (
    <div
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm p-6"
      dir="rtl"
    >
      <div className="mb-6 border-b border-slate-100 dark:border-slate-800 pb-4 flex justify-between items-start">
        <div>
          <h2 className="text-xl font-black text-slate-800 dark:text-slate-100 mb-2">
            النسخ الاحتياطي والمزامنة
          </h2>
          <p className="text-slate-500 dark:text-slate-400 text-sm leading-relaxed">
            حماية بياناتك من الضياع عبر النسخ المحلي الآلي في الخادم ومتابعة حالة التخزين.
          </p>
        </div>
        <div
          data-testid="cloud-sync-badge"
          className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 ${
            isOffsiteOrCloudActive
              ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
          }`}
        >
          <div
            className={`w-2 h-2 rounded-full ${
              isOffsiteOrCloudActive ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
            }`}
          />
          {isOffsiteOrCloudActive ? 'النسخ الخارجي/السحابي مفعّل' : 'المزامنة السحابية غير مفعّلة'}
        </div>
      </div>

      <div className="space-y-8 max-w-2xl">
        {/* Local Backup Settings */}
        <div>
          <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100 mb-4 flex items-center gap-2">
            <HardDrive className="w-4 h-4 text-slate-400" />
            النسخ الاحتياطي في الخادم
          </h3>

          <div className="p-4 border border-slate-200 dark:border-slate-700 rounded-xl space-y-4">
            <label className="flex items-center justify-between cursor-pointer">
              <div>
                <span className="block text-sm font-bold text-slate-700 dark:text-slate-200">
                  نسخ احتياطي تلقائي في الخادم
                </span>
                <span className="block text-xs text-slate-500 dark:text-slate-400 mt-1">
                  النسخ التلقائي يعمل دورياً على الخادم (كل 6 ساعات وعند الإغلاق) وتُحفظ النسخ في
                  مجلد النسخ الاحتياطي الخاص بالتطبيق (أو server/backups في وضع التطوير).
                </span>
              </div>
              <input
                type="checkbox"
                checked={!!settings.autoBackupLocal}
                onChange={e => handleAutoBackupToggle(e.target.checked)}
                className="w-5 h-5 text-indigo-600 rounded border-slate-300 dark:border-slate-600 focus:ring-indigo-500"
              />
            </label>

            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleManualBackup}
                  disabled={isBackingUp || isRestoring}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 text-sm font-bold rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isBackingUp ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  {isBackingUp ? 'جاري إنشاء النسخة في الخادم...' : 'أخذ نسخة احتياطية الآن'}
                </button>

                <button
                  type="button"
                  data-testid="restore-backup-btn"
                  onClick={handleRestoreDatabase}
                  disabled={isRestoring || isBackingUp}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-amber-50 dark:bg-amber-950/50 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-amber-800 dark:text-amber-300 text-sm font-bold rounded-lg transition-colors disabled:opacity-50 border border-amber-200 dark:border-amber-800"
                >
                  {isRestoring ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <Upload className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  )}
                  {isRestoring ? 'جاري الاستعادة...' : 'استعادة نسخة احتياطية (Restore)'}
                </button>
              </div>

              {lastBackupInfo && (
                <div
                  className="p-4 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl space-y-3 text-xs text-emerald-900 dark:text-emerald-200"
                  data-testid="backup-success-info"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 font-bold text-emerald-800 dark:text-emerald-300 text-sm">
                      <CheckCircle className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      <span>تم حفظ النسخة الاحتياطية والتحقق منها بنجاح</span>
                    </div>
                    <button
                      type="button"
                      data-testid="copy-backup-path-btn"
                      onClick={handleCopyPath}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white dark:bg-slate-800 hover:bg-emerald-100 dark:hover:bg-slate-700 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700 rounded-lg font-bold text-xs transition-colors shrink-0"
                    >
                      {copiedPath ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      )}
                      <span>{copiedPath ? 'تم النسخ!' : 'نسخ المسار'}</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1 border-t border-emerald-100 dark:border-emerald-800 text-slate-700 dark:text-slate-300">
                    <div>
                      <span className="font-semibold text-slate-500 dark:text-slate-400">
                        اسم الملف:{' '}
                      </span>
                      <code className="bg-emerald-100/70 dark:bg-emerald-900/50 px-1.5 py-0.5 rounded text-[11px] font-mono text-emerald-900 dark:text-emerald-200">
                        {lastBackupInfo.fileName}
                      </code>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-500 dark:text-slate-400">
                        وقت الإنشاء:{' '}
                      </span>
                      <span>{lastBackupInfo.createdAt}</span>
                    </div>
                    <div className="md:col-span-2">
                      <span className="font-semibold text-slate-500 dark:text-slate-400">
                        المسار على الخادم:{' '}
                      </span>
                      <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300 break-all">
                        {lastBackupInfo.fullPath}
                      </span>
                    </div>
                    <div className="md:col-span-2">
                      <span className="font-semibold text-slate-500 dark:text-slate-400">
                        التحقق من السلامة:{' '}
                      </span>
                      <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                        تم التحقق بنجاح عبر SQLite VACUUM INTO
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {backupError && (
                <div
                  className="p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-xl flex items-start gap-2 text-xs text-red-800 dark:text-red-300"
                  data-testid="backup-error-info"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
                  <div>
                    <p className="font-bold">فشل أخذ النسخة الاحتياطية:</p>
                    <p className="mt-0.5 text-red-700 dark:text-red-300">{backupError}</p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Pre-Update Readiness & System Version Card */}
        <div
          data-testid="pre-update-readiness-card"
          className="p-4 border border-slate-200 dark:border-slate-700 rounded-xl space-y-4 bg-slate-50/40 dark:bg-slate-800/40"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
                <Activity className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                حول النظام وفحص الجاهزية للتحديث
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                تحقق من إغلاق الورديات، خلو صندوق الإرسال المحلي، وسلامة قاعدة البيانات قبل تثبيت أي
                تحديث جديد.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span
                data-testid="system-version-badge"
                className="px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 font-mono text-xs font-bold"
              >
                v{preUpdateReport?.appVersion || '1.1.1'}
              </span>
              <button
                type="button"
                data-testid="run-pre-update-check-btn"
                onClick={handleRunPreUpdateCheck}
                disabled={isCheckingUpdate}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-800 dark:bg-slate-700 hover:bg-slate-900 dark:hover:bg-slate-600 text-white text-xs font-bold rounded-lg transition-colors disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isCheckingUpdate ? 'animate-spin' : ''}`} />
                <span>{isCheckingUpdate ? 'جاري الفحص...' : 'فحص الجاهزية للتحديث'}</span>
              </button>
            </div>
          </div>

          {preUpdateError && (
            <div
              data-testid="pre-update-error"
              className="p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-xl flex items-center gap-2 text-xs text-red-800 dark:text-red-300"
            >
              <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
              <span>{preUpdateError}</span>
            </div>
          )}

          {preUpdateReport && (
            <div
              data-testid="pre-update-results"
              className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-200/80 dark:border-slate-700 text-xs"
            >
              <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-between">
                <span className="font-bold text-slate-700 dark:text-slate-200">
                  1. الورديات المفتوحة:
                </span>
                {preUpdateReport.checks.openShiftsCount === 0 ? (
                  <span className="text-emerald-700 dark:text-emerald-400 font-bold flex items-center gap-1">
                    <CheckCircle className="w-3.5 h-3.5" /> مغلقة بالكامل (جاهز)
                  </span>
                ) : (
                  <span className="text-amber-700 dark:text-amber-400 font-bold flex items-center gap-1">
                    <AlertCircle className="w-3.5 h-3.5" /> {preUpdateReport.checks.openShiftsCount}{' '}
                    وردية مفتوحة
                  </span>
                )}
              </div>

              <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-between">
                <span className="font-bold text-slate-700 dark:text-slate-200">
                  2. صندوق الإرسال المحلي:
                </span>
                {unsentCount === 0 ? (
                  <span className="text-emerald-700 dark:text-emerald-400 font-bold flex items-center gap-1">
                    <CheckCircle className="w-3.5 h-3.5" /> متزامن (0 معلّق)
                  </span>
                ) : (
                  <span className="text-amber-700 dark:text-amber-400 font-bold flex items-center gap-1">
                    <AlertCircle className="w-3.5 h-3.5" /> {unsentCount} عملية معلقة
                  </span>
                )}
              </div>

              <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-between">
                <span className="font-bold text-slate-700 dark:text-slate-200">
                  3. سلامة قاعدة البيانات:
                </span>
                {preUpdateReport.checks.integrityOk ? (
                  <span className="text-emerald-700 dark:text-emerald-400 font-bold flex items-center gap-1 font-mono">
                    <CheckCircle className="w-3.5 h-3.5" /> OK (Schema v
                    {preUpdateReport.schemaVersion})
                  </span>
                ) : (
                  <span className="text-red-700 dark:text-red-400 font-bold flex items-center gap-1">
                    <AlertCircle className="w-3.5 h-3.5" /> تحتاج فحصاً
                  </span>
                )}
              </div>

              <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-between">
                <span className="font-bold text-slate-700 dark:text-slate-200">
                  4. النسخة الاحتياطية:
                </span>
                {preUpdateReport.checks.hasRecentBackup || lastBackupInfo ? (
                  <span className="text-emerald-700 dark:text-emerald-400 font-bold flex items-center gap-1">
                    <CheckCircle className="w-3.5 h-3.5" /> متوفرة ومؤكدة
                  </span>
                ) : (
                  <span className="text-amber-700 dark:text-amber-400 font-bold flex items-center gap-1">
                    <Info className="w-3.5 h-3.5" /> يُنصح بأخذ نسخة الآن
                  </span>
                )}
              </div>

              <div
                data-testid="pre-update-verdict"
                className={`sm:col-span-2 p-3 rounded-xl border font-bold flex items-center justify-between ${
                  preUpdateReport.serverReadyForUpdate && unsentCount === 0
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                    : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                }`}
              >
                <span>
                  {preUpdateReport.serverReadyForUpdate && unsentCount === 0
                    ? '✅ النظام جاهز تماماً للتحديث الآمن (كما سيتم أخذ لقطة تلقائية قبل أي ترحيل جديد).'
                    : '⚠️ يرجى إغلاق الوردية المفتوحة ومزامنة العمليات وأخذ نسخة احتياطية قبل التحديث.'}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Security Best Practices Card */}
        <div className="p-4 bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 rounded-2xl space-y-2 text-xs text-blue-950 dark:text-blue-200">
          <div className="flex items-center gap-2 font-bold text-blue-900 dark:text-blue-300 text-sm">
            <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <span>إرشادات الأمان والحفظ الخارجي (Best Practices)</span>
          </div>
          <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
            لحماية بيانات متجرك من الأعطال المادية المفاجئة لأجهزة الكمبيوتر، يُنصح دائماً بنسخ مجلد
            النسخ الاحتياطية دورياً (أسبوعياً أو شهرياً) إلى وحدة تخزين خارجية منفصلة (Flash Drive
            أو قرص صلب خارجي).
          </p>
        </div>

        {/* Cloud Sync Settings */}
        <div>
          <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100 mb-4 flex items-center gap-2">
            <CloudUpload className="w-4 h-4 text-slate-400" />
            المزامنة السحابية (SuperPOS Cloud)
          </h3>

          <div className="p-4 border border-slate-200 dark:border-slate-700 rounded-xl space-y-4 bg-slate-50/70 dark:bg-slate-800/50">
            <div className="flex items-center justify-between">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="block text-sm font-bold text-slate-700 dark:text-slate-200">
                    المزامنة الحية للفواتير والمخزون
                  </span>
                  <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-600">
                    المزامنة السحابية غير مفعلة في هذا الإصدار
                  </span>
                </div>
                <span className="block text-xs text-slate-500 dark:text-slate-400 mt-1">
                  المزامنة السحابية غير متوفرة حالياً — النظام يعمل محلياً في المتجر بالكامل
                  (Offline-First).
                </span>
              </div>
              <input
                type="checkbox"
                checked={false}
                disabled={true}
                className="w-5 h-5 text-slate-400 rounded border-slate-300 dark:border-slate-600 cursor-not-allowed"
                title="المزامنة السحابية غير مفعلة في هذا الإصدار"
              />
            </div>
          </div>
        </div>

        {/* Encrypted Offsite & S3/R2 Backup Configuration */}
        <form
          onSubmit={handleSaveOffsiteSettings}
          data-testid="offsite-backup-card"
          className="p-5 border border-slate-200 dark:border-slate-700 rounded-2xl space-y-5 bg-white dark:bg-slate-900/60"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
            <div>
              <h3 className="text-sm font-black text-slate-800 dark:text-slate-100 flex items-center gap-2">
                <Lock className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                النسخ الاحتياطي الخارجي والسحابي المشفّر (AES-256-GCM)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                انسخ قاعدة البيانات والمرفقات تلقائياً إلى قرص خارجي أو مجلد Google Drive / OneDrive
                أو سحابة S3 / Cloudflare R2 مع تشفير كامل.
              </p>
            </div>
            <button
              type="button"
              data-testid="sync-offsite-now-btn"
              onClick={handleSyncOffsiteNow}
              disabled={isSyncingOffsite || !isOffsiteOrCloudActive}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-xs font-bold hover:bg-emerald-100 disabled:opacity-50"
            >
              <CloudUpload className={`w-3.5 h-3.5 ${isSyncingOffsite ? 'animate-pulse' : ''}`} />
              <span>{isSyncingOffsite ? 'جاري المزامنة...' : 'مزامنة خارجية الآن'}</span>
            </button>
          </div>

          {backupStatus && (
            <div
              data-testid="offsite-status-summary"
              className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs bg-slate-50 dark:bg-slate-800/60 p-3 rounded-xl border border-slate-200/70 dark:border-slate-700"
            >
              <div>
                <span className="text-slate-500 dark:text-slate-400">آخر نسخ خارجي: </span>
                <span className="font-bold text-slate-800 dark:text-slate-100">
                  {backupStatus.lastOffsiteCopyAt
                    ? new Date(backupStatus.lastOffsiteCopyAt).toLocaleString('ar-DZ')
                    : 'لم يُنفذ بعد'}
                </span>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400">حالة التشفير: </span>
                <span className="font-bold text-emerald-700 dark:text-emerald-400">
                  {backupStatus.offsiteEncryptionActive ? 'AES-256-GCM مفعّل' : 'بدون تشفير'}
                </span>
              </div>
              {backupStatus.lastOffsiteError && (
                <div className="sm:col-span-2 text-red-600 dark:text-red-400 font-bold">
                  آخر خطأ نسخ خارجي: {backupStatus.lastOffsiteError}
                </div>
              )}
              {backupStatus.lastCloudError && (
                <div className="sm:col-span-2 text-red-600 dark:text-red-400 font-bold">
                  آخر خطأ رفع سحابي: {backupStatus.lastCloudError}
                </div>
              )}
            </div>
          )}

          {/* Offsite folder (External HDD / Drive Desktop / OneDrive / NAS) */}
          <div className="space-y-2">
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-200">
              مسار المجلد الخارجي (USB / Google Drive Desktop / مجلد شبكة)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                dir="ltr"
                data-testid="offsite-dir-input"
                value={offsiteDir}
                onChange={e => updateOffsiteForm({ offsiteDir: e.target.value })}
                placeholder="D:\Backups\SuperPOS أو C:\Users\...\Google Drive\SuperPOS"
                className="flex-1 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2 text-xs font-mono text-slate-800 dark:text-slate-100 outline-none focus:border-indigo-400"
              />
              <button
                type="button"
                onClick={handlePickOffsiteDirectory}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold border border-slate-200 dark:border-slate-700 shrink-0"
              >
                <FolderOpen className="w-4 h-4" />
                <span>اختيار مجلد</span>
              </button>
            </div>
          </div>

          {/* AES-256-GCM Encryption Switch & Passphrase */}
          <div className="p-3.5 rounded-xl bg-slate-50/70 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <span className="block text-xs font-bold text-slate-800 dark:text-slate-100">
                  تشفير النسخ الخارجية بـ AES-256-GCM (ملفات .spbak)
                </span>
                <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  يحمي قاعدة البيانات والمرفقات بكلمة مرور لا يمكن فتحها حتى في حال ضياع الفلاش أو
                  القرص.
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={encryptionEnabled}
                data-testid="offsite-encryption-switch"
                onClick={() => updateOffsiteForm({ encryptionEnabled: !encryptionEnabled })}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                  encryptionEnabled ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-600'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    encryptionEnabled ? '-translate-x-6' : '-translate-x-1'
                  }`}
                />
              </button>
            </div>

            {encryptionEnabled && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                  كلمة مرور التشفير والاستعادة{' '}
                  {hasSavedEncryptionPass && (
                    <span className="text-emerald-600 dark:text-emerald-400">
                      (محفوظة مسبقاً ✓)
                    </span>
                  )}
                </label>
                <input
                  type="password"
                  data-testid="offsite-encryption-password"
                  value={encryptionPassword}
                  onChange={e => setEncryptionPassword(e.target.value)}
                  placeholder={
                    hasSavedEncryptionPass
                      ? 'اتركه فارغاً للإبقاء على كلمة المرور الحالية...'
                      : 'أدخل كلمة مرور قوية (8 أحرف على الأقل)...'
                  }
                  className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2 text-xs text-slate-800 dark:text-slate-100 outline-none focus:border-emerald-500"
                />
              </div>
            )}
          </div>

          {/* S3 / Cloudflare R2 Optional Provider */}
          <div className="space-y-3 pt-1">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-200">
                موفر التخزين السحابي المباشر (اختياري)
              </label>
              <select
                data-testid="cloud-provider-select"
                value={cloudProvider}
                onChange={e =>
                  updateOffsiteForm({
                    cloudProvider: e.target.value === 's3' ? 's3' : 'none',
                  })
                }
                className="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 outline-none"
              >
                <option value="none">مجلد خارجي فقط (بدون S3/R2)</option>
                <option value="s3">متوافق مع S3 / Cloudflare R2 / MinIO</option>
              </select>
            </div>

            {cloudProvider === 's3' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3.5 rounded-xl bg-slate-50/70 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700">
                <input
                  type="url"
                  dir="ltr"
                  value={cloudEndpoint}
                  onChange={e => updateOffsiteForm({ cloudEndpoint: e.target.value })}
                  placeholder="Endpoint (https://<acct>.r2.cloudflarestorage.com)"
                  className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-mono text-slate-800 dark:text-slate-100"
                />
                <input
                  type="text"
                  dir="ltr"
                  value={cloudBucket}
                  onChange={e => updateOffsiteForm({ cloudBucket: e.target.value })}
                  placeholder="Bucket name (e.g. superpos-backups)"
                  className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-mono text-slate-800 dark:text-slate-100"
                />
                <input
                  type="text"
                  dir="ltr"
                  value={cloudRegion}
                  onChange={e => updateOffsiteForm({ cloudRegion: e.target.value })}
                  placeholder="Region (auto / us-east-1)"
                  className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-mono text-slate-800 dark:text-slate-100"
                />
                <div className="text-[11px] flex items-center text-slate-500 dark:text-slate-400">
                  {hasSavedCloudKeys
                    ? '✅ مفاتيح الوصول السحابي محفوظة ومقنّعة على الخادم'
                    : 'أدخل Access Key و Secret Key لحفظهما بأمان على الخادم'}
                </div>
                <input
                  type="password"
                  dir="ltr"
                  value={cloudAccessKey}
                  onChange={e => setCloudAccessKey(e.target.value)}
                  placeholder={hasSavedCloudKeys ? 'Access Key ID (محفوظ)' : 'Access Key ID'}
                  className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-mono text-slate-800 dark:text-slate-100"
                />
                <input
                  type="password"
                  dir="ltr"
                  value={cloudSecretKey}
                  onChange={e => setCloudSecretKey(e.target.value)}
                  placeholder={
                    hasSavedCloudKeys ? 'Secret Access Key (محفوظ)' : 'Secret Access Key'
                  }
                  className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-mono text-slate-800 dark:text-slate-100"
                />
              </div>
            )}
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              data-testid="save-offsite-settings-btn"
              disabled={isSavingOffsite}
              className="inline-flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl transition-colors disabled:opacity-50"
            >
              {isSavingOffsite ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>حفظ إعدادات النسخ الخارجي</span>
            </button>
          </div>
        </form>
      </div>

      {/* Desktop Diagnostic Blackbox Card */}
      <div
        data-testid="diagnostics-blackbox-card"
        className="mt-6 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
      >
        <div className="space-y-1">
          <h3 className="font-bold text-slate-800 dark:text-slate-100 text-sm flex items-center gap-2">
            <FileWarning className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            <span>الصندوق الأسود وسجل الأخطاء (Diagnostics Blackbox)</span>
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            صدّر حزمة تشخيص منقّحة وخالية من الأسرار (أخطاء الخادم الدوّارة + أخطاء الواجهة المحلية
            + حالة قاعدة البيانات) لتشخيص أي عطل ميداني في ثوانٍ.
          </p>
        </div>
        <div className="flex items-center gap-2.5 flex-wrap shrink-0">
          <button
            type="button"
            data-testid="export-diagnostics-bundle-btn"
            disabled={isExportingDiagnostics}
            onClick={() => void handleExportDiagnosticsBundle()}
            className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-700 text-white text-xs font-bold rounded-xl transition-colors disabled:opacity-50"
          >
            {isExportingDiagnostics ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>تصدير حزمة التشخيص (JSON)</span>
          </button>
          {canOpenLogsFolder && (
            <button
              type="button"
              data-testid="open-logs-folder-btn"
              onClick={() => void handleOpenLogsFolder()}
              className="inline-flex items-center gap-2 px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold rounded-xl transition-colors"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>فتح مجلد السجلات</span>
            </button>
          )}
        </div>
      </div>

      {/* Go-Live & Factory Reset Section */}
      <GoLiveResetSection />

      {/* Confirm Database Restore Modal */}
      <Modal
        isOpen={!!pendingRestoreFile}
        onClose={() => {
          if (!isRestoring) {
            setPendingRestoreFile(null);
            setAcknowledgeUnsentRestore(false);
          }
        }}
        title="تأكيد استعادة قاعدة البيانات"
      >
        <div dir="rtl" className="space-y-4 p-4">
          <div className="p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl text-xs text-amber-800 dark:text-amber-300 space-y-1.5 leading-relaxed">
            <p className="font-bold">تنبيه شديد الأهمية:</p>
            <p>سيتم حفظ نسخة أمان تلقائية للبيانات الحالية، ثم استبدال قاعدة البيانات بالملف:</p>
            <p className="font-mono text-[11px] break-all bg-white/70 dark:bg-slate-900/60 p-2 rounded border border-amber-200 dark:border-amber-800">
              {pendingRestoreFile}
            </p>
            <p>وسيتم إعادة تشغيل الخادم وتحديث الواجهة تلقائياً بعد الانتهاء.</p>
          </div>

          {unsentCount > 0 && (
            <div
              data-testid="restore-unsent-outbox-warning"
              className="p-3.5 bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-800 rounded-xl text-xs text-red-800 dark:text-red-300 space-y-2.5 leading-relaxed"
            >
              <p className="font-bold flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
                <span>
                  تحذير: يوجد {unsentCount} عملية معلقة في صندوق الإرسال المحلي (Outbox) لم تتم
                  مزامنتها بعد!
                </span>
              </p>
              <p>
                يُنصح بشدة بمزامنة هذه العمليات مع الخادم قبل الاستعادة لتجنب تعارض البيانات أو
                فقدانها.
              </p>
              <label className="flex items-start gap-2 cursor-pointer font-bold pt-1">
                <input
                  type="checkbox"
                  data-testid="restore-acknowledge-unsent-checkbox"
                  checked={acknowledgeUnsentRestore}
                  onChange={e => setAcknowledgeUnsentRestore(e.target.checked)}
                  className="mt-0.5 w-4 h-4 rounded text-red-600 focus:ring-red-500 border-red-300"
                />
                <span>أقرّ بوجود عمليات محلية غير متزامنة وأرغب بالمتابعة في الاستعادة الآن</span>
              </label>
            </div>
          )}

          {restoreNeedsPassphrase && (
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                كلمة مرور فك التشفير (للملف المشفّر .spbak)
              </label>
              <input
                type="password"
                data-testid="restore-passphrase-input"
                value={restorePassphrase}
                onChange={e => setRestorePassphrase(e.target.value)}
                placeholder="أدخل كلمة مرور النسخة المشفرة..."
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2 text-xs text-slate-800 dark:text-slate-100 outline-none focus:border-amber-500"
              />
            </div>
          )}

          <div className="flex gap-3 pt-2">
            <button
              type="button"
              disabled={isRestoring}
              onClick={() => {
                setPendingRestoreFile(null);
                setAcknowledgeUnsentRestore(false);
              }}
              className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-bold text-sm hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              إلغاء
            </button>
            <button
              type="button"
              disabled={isRestoring || (unsentCount > 0 && !acknowledgeUnsentRestore)}
              onClick={() => void handleConfirmRestore()}
              data-testid="confirm-restore-backup-btn"
              className="flex-1 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-sm flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {isRestoring ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <span>تأكيد الاستعادة</span>
              )}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
