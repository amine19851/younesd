import React from 'react';
import { Globe, ShieldAlert, Trash2, ServerCog, Save, Loader2 } from 'lucide-react';
import type { StoreForm, Lang } from '../types';
import type { TranslationDict } from '../i18n';
import { SectionCard, Field, TextInput, Toggle } from '../components/SettingsUI';
import { DiagnosticsScreen } from '../components/DiagnosticsScreen';

interface SystemTabProps {
  lang: Lang;
  darkMode: boolean;
  applyDark: (on: boolean) => void;
  form: StoreForm;
  set: <K extends keyof StoreForm>(key: K, value: StoreForm[K]) => void;
  saving: boolean;
  handleSave: () => Promise<void>;
  setShowReset: (v: boolean) => void;
  t: TranslationDict;
}

export const SystemTab: React.FC<SystemTabProps> = ({
  lang,
  darkMode,
  applyDark,
  form,
  set,
  saving,
  handleSave,
  setShowReset,
  t,
}) => {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <SectionCard icon={Globe} title={t.tabs.system}>
          <Field label={t.language}>
            <div className="grid grid-cols-2 gap-2">
              {(['ar', 'fr'] as Lang[]).map(l => (
                <div
                  key={l}
                  className={`py-2.5 rounded-xl font-bold text-sm text-center border ${
                    lang === l
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-white text-slate-600 border-slate-200'
                  }`}
                >
                  {l === 'ar' ? 'العربية' : 'Français'}
                </div>
              ))}
            </div>
          </Field>
          <Toggle checked={darkMode} onChange={applyDark} label={t.darkMode} />
          <Field label={t.lockDate} hint={t.lockHint}>
            <TextInput
              type="date"
              value={form.lockDate}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => set('lockDate', e.target.value)}
              dir="ltr"
            />
          </Field>
          <button
            onClick={handleSave}
            disabled={saving}
            className="w-full bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white py-2.5 rounded-xl font-bold flex items-center justify-center gap-2 shadow-sm transition-colors active:scale-95"
          >
            {saving ? <Loader2 className="w-5 h-5 animate-spin" /> : <Save className="w-5 h-5" />}
            {saving ? t.saving : t.save}
          </button>
        </SectionCard>

        {/* Danger zone */}
        <div className="bg-white rounded-2xl border border-rose-200 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-rose-100 flex items-center gap-3 bg-rose-50/50">
            <div className="w-9 h-9 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <h3 className="font-bold text-rose-700">{t.dangerZone}</h3>
          </div>
          <div className="p-6">
            <p className="text-sm text-slate-500 mb-4 leading-relaxed">{t.factoryResetHint}</p>
            <button
              onClick={() => setShowReset(true)}
              className="w-full bg-rose-50 text-rose-600 hover:bg-rose-100 border border-rose-200 py-2.5 rounded-xl font-bold flex items-center justify-center gap-2 transition-colors active:scale-95"
            >
              <Trash2 className="w-5 h-5" />
              {t.factoryReset}
            </button>
          </div>
        </div>
      </div>

      {/* Diagnostics */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center">
            <ServerCog className="w-5 h-5" />
          </div>
          <h3 className="font-bold text-slate-800">{t.diagnostics}</h3>
        </div>
        <div className="p-6">
          <DiagnosticsScreen />
        </div>
      </div>
    </div>
  );
};

export default SystemTab;
