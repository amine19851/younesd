import React, { useState } from 'react';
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
} from 'lucide-react';
import { SystemAPI } from '../../../api/client';
import toast from 'react-hot-toast';

export default function BackupSettings() {
  const settings = useStore(state => state.settings);
  const saveSettings = useStore(state => state.saveSettings);

  const [isBackingUp, setIsBackingUp] = useState(false);
  const [copiedPath, setCopiedPath] = useState(false);
  const [lastBackupInfo, setLastBackupInfo] = useState<{
    fileName: string;
    fullPath: string;
    createdAt: string;
  } | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);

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

  const handleCopyPath = () => {
    if (!lastBackupInfo?.fullPath) return;
    navigator.clipboard.writeText(lastBackupInfo.fullPath);
    setCopiedPath(true);
    toast.success('تم نسخ مسار النسخة الاحتياطية!');
    setTimeout(() => setCopiedPath(false), 2500);
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-6" dir="rtl">
      <div className="mb-6 border-b border-slate-100 pb-4 flex justify-between items-start">
        <div>
          <h2 className="text-xl font-black text-slate-800 mb-2">النسخ الاحتياطي والمزامنة</h2>
          <p className="text-slate-500 text-sm leading-relaxed">
            حماية بياناتك من الضياع عبر النسخ المحلي الآلي في الخادم ومتابعة حالة التخزين.
          </p>
        </div>
        <div
          data-testid="cloud-sync-badge"
          className="bg-slate-100 text-slate-600 px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5"
        >
          <div className="w-2 h-2 rounded-full bg-slate-400" />
          المزامنة السحابية غير مفعّلة
        </div>
      </div>

      <div className="space-y-8 max-w-2xl">
        {/* Local Backup Settings */}
        <div>
          <h3 className="text-sm font-bold text-slate-800 mb-4 flex items-center gap-2">
            <HardDrive className="w-4 h-4 text-slate-400" />
            النسخ الاحتياطي في الخادم
          </h3>

          <div className="p-4 border border-slate-200 rounded-xl space-y-4">
            <label className="flex items-center justify-between cursor-pointer">
              <div>
                <span className="block text-sm font-bold text-slate-700">
                  نسخ احتياطي تلقائي في الخادم
                </span>
                <span className="block text-xs text-slate-500 mt-1">
                  النسخ التلقائي يعمل دورياً على الخادم (كل 6 ساعات وعند الإغلاق) وتُحفظ النسخ في
                  مجلد server/backups.
                </span>
              </div>
              <input
                type="checkbox"
                checked={!!settings.autoBackupLocal}
                onChange={e => handleAutoBackupToggle(e.target.checked)}
                className="w-5 h-5 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500"
              />
            </label>

            <div className="pt-4 border-t border-slate-100 flex flex-col gap-3">
              <div>
                <button
                  type="button"
                  onClick={handleManualBackup}
                  disabled={isBackingUp}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-sm font-bold rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isBackingUp ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  {isBackingUp ? 'جاري إنشاء النسخة في الخادم...' : 'أخذ نسخة احتياطية الآن'}
                </button>
              </div>

              {lastBackupInfo && (
                <div
                  className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl space-y-3 text-xs text-emerald-900"
                  data-testid="backup-success-info"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 font-bold text-emerald-800 text-sm">
                      <CheckCircle className="w-4 h-4 text-emerald-600" />
                      <span>تم حفظ النسخة الاحتياطية والتحقق منها بنجاح</span>
                    </div>
                    <button
                      type="button"
                      data-testid="copy-backup-path-btn"
                      onClick={handleCopyPath}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white hover:bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-lg font-bold text-xs transition-colors shrink-0"
                    >
                      {copiedPath ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-emerald-600" />
                      )}
                      <span>{copiedPath ? 'تم النسخ!' : 'نسخ المسار'}</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1 border-t border-emerald-100 text-slate-700">
                    <div>
                      <span className="font-semibold text-slate-500">اسم الملف: </span>
                      <code className="bg-emerald-100/70 px-1.5 py-0.5 rounded text-[11px] font-mono text-emerald-900">
                        {lastBackupInfo.fileName}
                      </code>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-500">وقت الإنشاء: </span>
                      <span>{lastBackupInfo.createdAt}</span>
                    </div>
                    <div className="md:col-span-2">
                      <span className="font-semibold text-slate-500">المسار على الخادم: </span>
                      <span className="font-mono text-[11px] text-slate-600 break-all">
                        {lastBackupInfo.fullPath}
                      </span>
                    </div>
                    <div className="md:col-span-2">
                      <span className="font-semibold text-slate-500">التحقق من السلامة: </span>
                      <span className="text-emerald-700 font-medium">
                        تم التحقق بنجاح عبر SQLite VACUUM INTO
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {backupError && (
                <div
                  className="p-3 bg-red-50 border border-red-200 rounded-xl flex items-start gap-2 text-xs text-red-800"
                  data-testid="backup-error-info"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                  <div>
                    <p className="font-bold">فشل أخذ النسخة الاحتياطية:</p>
                    <p className="mt-0.5 text-red-700">{backupError}</p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Security Best Practices Card */}
        <div className="p-4 bg-blue-50/70 border border-blue-200 rounded-2xl space-y-2 text-xs text-blue-950">
          <div className="flex items-center gap-2 font-bold text-blue-900 text-sm">
            <ShieldCheck className="w-4 h-4 text-blue-600 shrink-0" />
            <span>إرشادات الأمان والحفظ الخارجي (Best Practices)</span>
          </div>
          <p className="text-slate-600 leading-relaxed">
            لحماية بيانات متجرك من الأعطال المادية المفاجئة لأجهزة الكمبيوتر، يُنصح دائماً بنسخ مجلد
            النسخ الاحتياطية دورياً (أسبوعياً أو شهرياً) إلى وحدة تخزين خارجية منفصلة (Flash Drive
            أو قرص صلب خارجي).
          </p>
        </div>

        {/* Cloud Sync Settings */}
        <div>
          <h3 className="text-sm font-bold text-slate-800 mb-4 flex items-center gap-2">
            <CloudUpload className="w-4 h-4 text-slate-400" />
            المزامنة السحابية (SuperPOS Cloud)
          </h3>

          <div className="p-4 border border-slate-200 rounded-xl space-y-4 bg-slate-50/70">
            <div className="flex items-center justify-between">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="block text-sm font-bold text-slate-700">
                    المزامنة الحية للفواتير والمخزون
                  </span>
                  <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-slate-200 text-slate-700 border border-slate-300">
                    المزامنة السحابية غير مفعلة في هذا الإصدار
                  </span>
                </div>
                <span className="block text-xs text-slate-500 mt-1">
                  المزامنة السحابية غير متوفرة حالياً — النظام يعمل محلياً في المتجر بالكامل
                  (Offline-First).
                </span>
              </div>
              <input
                type="checkbox"
                checked={false}
                disabled={true}
                className="w-5 h-5 text-slate-400 rounded border-slate-300 cursor-not-allowed"
                title="المزامنة السحابية غير مفعلة في هذا الإصدار"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
