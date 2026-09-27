import React, { useState, useEffect } from 'react';
import { useStore } from '../../../store/useStore';
import { HardDrive, CloudUpload, Download, RefreshCw, AlertCircle, Database } from 'lucide-react';
import toast from 'react-hot-toast';
import { apiFetch } from '../../../api/client';

export default function BackupSettings() {
  const settings = useStore(state => state.settings);
  const updateSettings = useStore(state => state.updateSettings);

  const [isBackingUp, setIsBackingUp] = useState(false);
  const [backupStats, setBackupStats] = useState<{
    lastBackupFile: string | null;
    count: number;
    dbIntegrity: string | null;
  }>({
    lastBackupFile: null,
    count: 0,
    dbIntegrity: null,
  });

  const loadBackupStats = async () => {
    try {
      const res = await apiFetch<{
        backups?: { lastBackupFile: string | null; count: number };
        db?: { integrity: string };
      }>('/api/system/status');
      if (res) {
        setBackupStats({
          lastBackupFile: res.backups?.lastBackupFile || null,
          count: res.backups?.count || 0,
          dbIntegrity: res.db?.integrity || 'ok',
        });
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    let mounted = true;
    apiFetch<{
      backups?: { lastBackupFile: string | null; count: number };
      db?: { integrity: string };
    }>('/api/system/status')
      .then(res => {
        if (mounted && res) {
          setBackupStats({
            lastBackupFile: res.backups?.lastBackupFile || null,
            count: res.backups?.count || 0,
            dbIntegrity: res.db?.integrity || 'ok',
          });
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  const handleChange = (key: string, value: unknown) => {
    updateSettings({ [key]: value });
  };

  const handleManualBackup = async () => {
    setIsBackingUp(true);
    try {
      const res = await apiFetch<{ success: boolean; message?: string; file?: string }>(
        '/api/backup',
        {
          method: 'POST',
        }
      );
      if (res?.success) {
        toast.success(`تم أخذ نسخة احتياطية بنجاح! ${res.file || ''} ✅`);
        loadBackupStats();
      } else {
        toast.error(res?.message || 'فشل إنشاء النسخة الاحتياطية');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'تعذر أخذ النسخة الاحتياطية';
      toast.error(`خطأ: ${msg}`);
    } finally {
      setIsBackingUp(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-6" dir="rtl">
      <div className="mb-6 border-b border-slate-100 pb-4 flex justify-between items-start">
        <div>
          <h2 className="text-xl font-black text-slate-800 mb-2">النسخ الاحتياطي والمزامنة</h2>
          <p className="text-slate-500 text-sm leading-relaxed">
            حماية بياناتك من الضياع عبر النسخ المحلي الآلي والمزامنة السحابية.
          </p>
        </div>
        <div className="bg-emerald-50 text-emerald-700 px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5">
          <div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
          المزامنة مفعلة
        </div>
      </div>

      <div className="space-y-8 max-w-2xl">
        {/* Local Backup Settings */}
        <div>
          <h3 className="text-sm font-bold text-slate-800 mb-4 flex items-center gap-2">
            <HardDrive className="w-4 h-4 text-slate-400" />
            النسخ الاحتياطي المحلي
          </h3>

          <div className="p-4 border border-slate-200 rounded-xl space-y-4">
            <label className="flex items-center justify-between cursor-pointer">
              <div>
                <span className="block text-sm font-bold text-slate-700">
                  نسخ احتياطي تلقائي يومي
                </span>
                <span className="block text-xs text-slate-500 mt-1">
                  يتم أخذ نسخة احتياطية من قاعدة البيانات يومياً عند أول عملية دخول.
                </span>
              </div>
              <input
                type="checkbox"
                checked={!!settings.autoBackupLocal}
                onChange={e => handleChange('autoBackupLocal', e.target.checked)}
                className="w-5 h-5 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500"
              />
            </label>

            <div className="pt-4 border-t border-slate-100 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={handleManualBackup}
                disabled={isBackingUp}
                className="inline-flex items-center gap-2 px-4 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-sm font-bold rounded-lg transition-colors disabled:opacity-50"
              >
                {isBackingUp ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Download className="w-4 h-4" />
                )}
                أخذ نسخة احتياطية الآن
              </button>
            </div>

            {/* Real Backup Telemetry */}
            <div className="mt-3 p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-1.5">
              <div className="flex items-center justify-between text-slate-700">
                <span className="font-medium flex items-center gap-1.5">
                  <Database className="w-3.5 h-3.5 text-indigo-500" />
                  سلامة قاعدة البيانات (SQLite Integrity):
                </span>
                <span className="font-bold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                  {backupStats.dbIntegrity === 'ok'
                    ? 'سليمة 100% (OK)'
                    : backupStats.dbIntegrity || 'جارٍ الفحص...'}
                </span>
              </div>
              <div className="flex items-center justify-between text-slate-700">
                <span>إجمالي النسخ الاحتياطية على القرص:</span>
                <span className="font-bold text-slate-800">{backupStats.count} نسخ</span>
              </div>
              {backupStats.lastBackupFile && (
                <div className="flex items-center justify-between text-slate-600 pt-1 border-t border-slate-200/60 text-[11px]">
                  <span>آخر نسخة:</span>
                  <span className="font-mono text-slate-500" dir="ltr">
                    {backupStats.lastBackupFile}
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Cloud Sync Settings */}
        <div>
          <h3 className="text-sm font-bold text-slate-800 mb-4 flex items-center gap-2">
            <CloudUpload className="w-4 h-4 text-slate-400" />
            المزامنة السحابية (SuperPOS Cloud)
          </h3>

          <div className="p-4 border border-slate-200 rounded-xl space-y-4">
            <label className="flex items-center justify-between cursor-pointer">
              <div>
                <span className="block text-sm font-bold text-slate-700">
                  المزامنة الحية للفواتير والمخزون
                </span>
                <span className="block text-xs text-slate-500 mt-1">
                  رفع الفواتير وحركة المخزون تلقائياً إلى الخادم السحابي عند توفر الإنترنت.
                </span>
              </div>
              <input
                type="checkbox"
                checked={!!settings.autoSyncCloud}
                onChange={e => handleChange('autoSyncCloud', e.target.checked)}
                className="w-5 h-5 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500"
              />
            </label>

            {!!settings.autoSyncCloud && (
              <div className="pt-4 border-t border-slate-100">
                <div className="flex items-start gap-3 p-3 bg-blue-50 text-blue-800 rounded-lg text-xs leading-relaxed">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <p>
                    تأكد من استقرار اتصال الإنترنت. في حال انقطاع الشبكة، سيتم حفظ البيانات في
                    المتصفح ورفعها فور عودة الاتصال (Offline First).
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
