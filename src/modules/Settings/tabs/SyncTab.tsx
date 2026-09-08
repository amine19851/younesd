import React from 'react';
import { Wifi, ServerCog, RefreshCw, CheckCircle2, XCircle } from 'lucide-react';
import type { ConnState } from '../types';
import type { TranslationDict } from '../i18n';
import { SectionCard, Field, TextInput, inputCls } from '../components/SettingsUI';
import { getApiBase } from '../../../api/client';

interface SyncTabProps {
  serverIp: string;
  setServerIp: (v: string) => void;
  conn: ConnState;
  testConnection: () => Promise<void>;
  t: TranslationDict;
}

export const SyncTab: React.FC<SyncTabProps> = ({
  serverIp,
  setServerIp,
  conn,
  testConnection,
  t,
}) => {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <SectionCard icon={Wifi} title={t.tabs.sync}>
        <Field label={t.serverIp}>
          <TextInput
            value={serverIp}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setServerIp(e.target.value)}
            dir="ltr"
            placeholder="192.168.1.x"
            className={`${inputCls} font-mono text-center font-bold`}
          />
        </Field>
        <button
          onClick={testConnection}
          className="w-full py-2.5 rounded-xl font-bold flex items-center justify-center gap-2 bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors active:scale-95"
        >
          <RefreshCw className={`w-4 h-4 ${conn === 'checking' ? 'animate-spin' : ''}`} />
          {t.testConn}
        </button>
      </SectionCard>

      <SectionCard icon={ServerCog} title={t.apiBase} color="emerald">
        <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 text-center">
          <p className="text-xs font-bold text-slate-600 font-mono tracking-wider break-all">
            {getApiBase()}
          </p>
        </div>
        <div
          className={`flex items-center justify-center gap-2 py-2 rounded-xl font-bold text-sm ${
            conn === 'online'
              ? 'bg-emerald-50 text-emerald-600'
              : conn === 'offline'
                ? 'bg-rose-50 text-rose-600'
                : 'bg-slate-50 text-slate-500'
          }`}
        >
          {conn === 'online' ? (
            <CheckCircle2 className="w-4 h-4" />
          ) : (
            <XCircle className="w-4 h-4" />
          )}
          {conn === 'checking' ? t.checking : conn === 'online' ? t.online : t.offline}
        </div>
      </SectionCard>
    </div>
  );
};

export default SyncTab;
