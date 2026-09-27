import React, { useState, useEffect } from 'react';
import { Save, CheckCircle2, RefreshCw, AlertCircle, CloudCheck } from 'lucide-react';
import toast from 'react-hot-toast';
import { useStore } from '../../../store/useStore';

interface SettingsSaveBarProps {
  onSaved?: () => void;
}

export default function SettingsSaveBar({ onSaved }: SettingsSaveBarProps) {
  const saveSettingsToServer = useStore(state => state.saveSettingsToServer);
  const [isSaving, setIsSaving] = useState(false);
  const [lastSaved, setLastSaved] = useState<string | null>(null);
  const [hasError, setHasError] = useState(false);

  const handleSave = React.useCallback(async () => {
    setIsSaving(true);
    setHasError(false);
    try {
      const ok = await saveSettingsToServer();
      if (ok) {
        const timeStr = new Date().toLocaleTimeString('ar-DZ', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
        setLastSaved(timeStr);
        toast.success('تم حفظ ومزامنة كافة الإعدادات بنجاح ✅');
        if (onSaved) onSaved();
      } else {
        setHasError(true);
        toast('تم الحفظ محلياً فقط، تعذر الوصول للخادم', { icon: '⚠️' });
      }
    } catch {
      setHasError(true);
      toast.error('حدث خطأ أثناء مزامنة الإعدادات');
    } finally {
      setIsSaving(false);
    }
  }, [saveSettingsToServer, onSaved]);

  // Support Ctrl+S shortcut to save settings
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleSave]);

  return (
    <div
      dir="rtl"
      className="sticky bottom-4 z-20 mt-6 bg-slate-900/95 backdrop-blur-md text-white px-5 py-3.5 rounded-2xl shadow-xl border border-slate-700/60 flex flex-wrap items-center justify-between gap-4 transition-all"
    >
      <div className="flex items-center gap-3">
        <div className="p-2 rounded-xl bg-indigo-500/20 text-indigo-400 border border-indigo-500/30">
          <CloudCheck className="w-5 h-5" />
        </div>
        <div>
          <div className="flex items-center gap-2">
            <span className="text-sm font-black text-slate-100">حفظ ومزامنة الإعدادات</span>
            {lastSaved && !hasError && (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-400 bg-emerald-950/60 border border-emerald-800/50 px-2 py-0.5 rounded-full">
                <CheckCircle2 className="w-3 h-3" />
                متزامن ({lastSaved})
              </span>
            )}
            {hasError && (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-400 bg-amber-950/60 border border-amber-800/50 px-2 py-0.5 rounded-full">
                <AlertCircle className="w-3 h-3" />
                محلي فقط
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            يتم الحفظ في المتصفح تلقائياً. اضغط لحفظ البيانات في قاعدة الخادم فوراً (أو استخدم{' '}
            <kbd className="px-1.5 py-0.5 bg-slate-800 border border-slate-700 rounded text-[10px] font-mono text-slate-300">
              Ctrl+S
            </kbd>
            ).
          </p>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={handleSave}
          disabled={isSaving}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white text-sm font-bold rounded-xl shadow-lg shadow-emerald-900/30 transition-all disabled:opacity-50"
        >
          {isSaving ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          {isSaving ? 'جارٍ المزامنة...' : 'حفظ ومزامنة الآن'}
        </button>
      </div>
    </div>
  );
}
