import React, { useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import toast from 'react-hot-toast';
import {
  Store,
  Printer,
  Wifi,
  PackageCheck,
  Users2,
  ServerCog,
  Save,
  Receipt,
  CheckCircle2,
  XCircle,
  Loader2,
} from 'lucide-react';

import { apiFetch } from '../../api/client';
import { useStore, type AppState } from '../../store/useStore';

import UsersTab from './components/UsersTab';
import FactoryResetModal from './components/FactoryResetModal';
import { COLOR, TAB_MOTION } from './components/SettingsUI';
import { T } from './i18n';
import type { SettingsProps, TabId, PaperSize, PrintMode, ConnState, StoreForm } from './types';

import StoreTab from './tabs/StoreTab';
import InvoiceTab from './tabs/InvoiceTab';
import SyncTab from './tabs/SyncTab';
import InventoryTab from './tabs/InventoryTab';
import SystemTab from './tabs/SystemTab';

export type { SettingsProps, TabId, PaperSize, PrintMode, ConnState, StoreForm } from './types';

// ─── Helpers ─────────────────────────────────────────────────────────────────
const readStr = (o: Record<string, unknown>, k: string, d = ''): string =>
  typeof o[k] === 'string' ? (o[k] as string) : d;
const readNum = (o: Record<string, unknown>, k: string, d = 0): number =>
  typeof o[k] === 'number' ? (o[k] as number) : d;

export default function SettingsModule({
  lang = 'ar',
  allowNegativeStock,
  setAllowNegativeStock,
}: SettingsProps) {
  const t = T[lang];
  const isRtl = lang === 'ar';

  const settings = useStore((state: AppState) => state.settings) as Record<string, unknown>;
  const updateSettings = useStore((state: AppState) => state.updateSettings);
  const users = useStore((state: AppState) => state.users);

  const [activeTab, setActiveTab] = useState<TabId>('store');
  const [saving, setSaving] = useState(false);
  const [showReset, setShowReset] = useState(false);

  // server ip (localStorage authoritative)
  const [serverIp, setServerIp] = useState(
    () => localStorage.getItem('younes_server_ip') || '127.0.0.1'
  );
  const [conn, setConn] = useState<ConnState>('idle');

  // dark mode
  const [darkMode, setDarkMode] = useState(() =>
    document.documentElement.classList.contains('dark')
  );

  // main form
  const [form, setForm] = useState<StoreForm>(() => ({
    storeName: readStr(settings, 'storeName', 'يونس POS'),
    storeAddress: readStr(settings, 'storeAddress'),
    storePhone: readStr(settings, 'storePhone'),
    taxId: readStr(settings, 'taxId'),
    currency: readStr(settings, 'currency', 'دج'),
    taxPercent: readNum(settings, 'taxPercent', 0),
    invoiceFooter: readStr(settings, 'invoiceFooter'),
    paperSize: (readStr(settings, 'paperSize', '80mm') as PaperSize) || '80mm',
    showLogoOnInvoice: settings.showLogoOnInvoice !== false,
    creditMarkupPct: readNum(settings, 'creditMarkupPct', 5),
    defaultMinStock: readNum(settings, 'defaultMinStock', 10),
    barcodeSound: settings.barcodeSound !== false,
    lockDate: readStr(settings, 'lockDate'),
    printMode: (readStr(settings, 'printMode', 'browser') as PrintMode) || 'browser',
    printerIp: readStr(settings, 'printerIp', '192.168.1.100'),
    printerPort: readNum(settings, 'printerPort', 9100),
    autoOpenDrawer: settings.autoOpenDrawer !== false,
    autoPrintInvoice: settings.autoPrintInvoice !== false,
  }));

  const set = <K extends keyof StoreForm>(key: K, value: StoreForm[K]) =>
    setForm((prev: StoreForm) => ({ ...prev, [key]: value }));

  // ── connection test (best-effort, short timeout) ──
  const testConnection = async () => {
    setConn('checking');
    try {
      await apiFetch('/api/heartbeat', { timeoutMs: 4000, retries: 0 });
      setConn('online');
    } catch {
      setConn('offline');
    }
  };
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void testConnection();
  }, []);

  // ── dark mode apply ──
  const applyDark = (on: boolean) => {
    setDarkMode(on);
    document.documentElement.classList.toggle('dark', on);
    localStorage.setItem('younes_theme', on ? 'dark' : 'light');
  };

  // ── SAVE (Offline-First + idempotent server replace) ──
  const handleSave = async () => {
    setSaving(true);
    try {
      // 1) local-only keys
      localStorage.setItem('younes_server_ip', serverIp);
      localStorage.setItem('younes_negstock', JSON.stringify(allowNegativeStock));
      localStorage.setItem('younes_theme', darkMode ? 'dark' : 'light');

      // 2) global store (authoritative UI state — instant)
      const merged = { ...form, allowNegativeStock };
      updateSettings(merged);

      // 3) best-effort server sync (won't block offline usage)
      try {
        await apiFetch('/api/settings', {
          method: 'POST',
          body: JSON.stringify(merged),
          timeoutMs: 8000,
          retries: 1,
        });
        toast.success(t.savedAll);
      } catch {
        toast(t.savedLocal, { icon: '💾' });
      }
    } finally {
      setSaving(false);
    }
  };

  const kpis = useMemo(
    () => [
      {
        icon: ServerCog,
        color: 'indigo',
        label: t.kpi.server,
        value: serverIp,
      },
      {
        icon: Receipt,
        color: 'emerald',
        label: t.kpi.currency,
        value: form.currency,
      },
      {
        icon: Users2,
        color: 'pink',
        label: t.kpi.users,
        value: String(users?.length ?? 0),
      },
    ],
    [serverIp, form.currency, users, t]
  );

  const tabs: { id: TabId; icon: React.ElementType; label: string }[] = [
    { id: 'store', icon: Store, label: t.tabs.store },
    { id: 'invoice', icon: Printer, label: t.tabs.invoice },
    { id: 'sync', icon: Wifi, label: t.tabs.sync },
    { id: 'inventory', icon: PackageCheck, label: t.tabs.inventory },
    { id: 'users', icon: Users2, label: t.tabs.users },
    { id: 'system', icon: ServerCog, label: t.tabs.system },
  ];

  const showSaveBar = activeTab !== 'users' && activeTab !== 'system';

  return (
    <div className="space-y-6" dir={isRtl ? 'rtl' : 'ltr'}>
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-slate-800">{t.title}</h1>
          <p className="text-slate-500 mt-1">{t.subtitle}</p>
        </div>
        {showSaveBar && (
          <button
            onClick={handleSave}
            disabled={saving}
            className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white px-5 py-2.5 rounded-xl font-bold flex items-center justify-center gap-2 shadow-sm transition-colors active:scale-95"
          >
            {saving ? <Loader2 className="w-5 h-5 animate-spin" /> : <Save className="w-5 h-5" />}
            {saving ? t.saving : t.save}
          </button>
        )}
      </div>

      {/* KPI strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {kpis.map((k: { icon: React.ElementType; color: string; label: string; value: string }) => (
          <div
            key={k.label}
            className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex items-center gap-4"
          >
            <div
              className={`w-12 h-12 rounded-xl ${COLOR[k.color] ?? COLOR.indigo} flex items-center justify-center`}
            >
              <k.icon className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-medium text-slate-500">{k.label}</p>
              <p className="text-lg font-bold text-slate-800 truncate font-mono">{k.value}</p>
            </div>
          </div>
        ))}
        {/* connection status card */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex items-center gap-4">
          <div
            className={`w-12 h-12 rounded-xl flex items-center justify-center ${
              conn === 'online'
                ? 'bg-emerald-50 text-emerald-600'
                : conn === 'offline'
                  ? 'bg-rose-50 text-rose-600'
                  : 'bg-slate-100 text-slate-500'
            }`}
          >
            {conn === 'checking' ? (
              <Loader2 className="w-6 h-6 animate-spin" />
            ) : conn === 'online' ? (
              <CheckCircle2 className="w-6 h-6" />
            ) : (
              <XCircle className="w-6 h-6" />
            )}
          </div>
          <div>
            <p className="text-sm font-medium text-slate-500">{t.kpi.status}</p>
            <p className="text-lg font-bold text-slate-800">
              {conn === 'checking' ? t.checking : conn === 'online' ? t.online : t.offline}
            </p>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200 pb-px overflow-x-auto custom-scrollbar">
        {tabs.map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`flex items-center gap-2 px-6 py-3 font-bold border-b-2 transition-colors whitespace-nowrap ${
              activeTab === tab.id
                ? 'border-indigo-600 text-indigo-600'
                : 'border-transparent text-slate-500 hover:text-slate-800 hover:border-slate-300'
            }`}
          >
            <tab.icon className="w-5 h-5" />
            {tab.label}
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="min-h-[420px]">
        <AnimatePresence mode="wait">
          <motion.div key={activeTab} {...TAB_MOTION}>
            {activeTab === 'store' && <StoreTab form={form} set={set} t={t} />}
            {activeTab === 'invoice' && <InvoiceTab form={form} set={set} t={t} />}
            {activeTab === 'sync' && (
              <SyncTab
                serverIp={serverIp}
                setServerIp={setServerIp}
                conn={conn}
                testConnection={testConnection}
                t={t}
              />
            )}
            {activeTab === 'inventory' && (
              <InventoryTab
                form={form}
                set={set}
                allowNegativeStock={allowNegativeStock}
                setAllowNegativeStock={setAllowNegativeStock}
                t={t}
              />
            )}
            {activeTab === 'users' && (
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <UsersTab />
              </div>
            )}
            {activeTab === 'system' && (
              <SystemTab
                lang={lang}
                darkMode={darkMode}
                applyDark={applyDark}
                form={form}
                set={set}
                saving={saving}
                handleSave={handleSave}
                setShowReset={setShowReset}
                t={t}
              />
            )}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Factory reset modal */}
      {showReset && <FactoryResetModal isOpen={showReset} onClose={() => setShowReset(false)} />}
    </div>
  );
}
