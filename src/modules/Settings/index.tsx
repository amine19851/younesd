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
  RefreshCw,
  Building2,
  Globe,
  CheckCircle2,
  XCircle,
  Loader2,
  ShieldAlert,
  Trash2,
  Barcode,
  Receipt,
} from 'lucide-react';

import { apiFetch, getApiBase } from '../../api/client';
import { useStore, type AppState } from '../../store/useStore';

/* ────────────────────────────────────────────────────────────────────────────
 * ⚠️  ملاحظات تكامل (اقرأها مرة واحدة ثم احذفها):
 *  - هذه المكونات موجودة مسبقًا في مشروعك داخل ./components — تأكد فقط من طريقة
 *    التصدير (default أو named) وعدّل سطر الاستيراد إن لزم:
 *        ./components/UsersTab, ./components/DiagnosticsScreen,
 *        ./components/FactoryResetModal
 *  - الحفظ يعمل بنمط Offline-First: يحدّث الحالة والـ localStorage فورًا، ثم
 *    يحاول المزامنة مع الخادم (POST /api/settings) بشكل best-effort.
 *  - لا يمسّ هذا الملف طبقة auth إطلاقًا.
 * ──────────────────────────────────────────────────────────────────────────── */
import UsersTab from './components/UsersTab';
import { DiagnosticsScreen } from './components/DiagnosticsScreen';
import FactoryResetModal from './components/FactoryResetModal';

// ─── Types ───────────────────────────────────────────────────────────────────
type Lang = 'ar' | 'fr';
type TabId = 'store' | 'invoice' | 'sync' | 'inventory' | 'users' | 'system';
type PaperSize = '58mm' | '80mm' | 'A4';
type ConnState = 'idle' | 'checking' | 'online' | 'offline';

interface SettingsProps {
  lang?: Lang;
  allowNegativeStock: boolean;
  setAllowNegativeStock: (v: boolean) => void;
}

interface StoreForm {
  storeName: string;
  storeAddress: string;
  storePhone: string;
  taxId: string;
  currency: string;
  taxPercent: number;
  invoiceFooter: string;
  paperSize: PaperSize;
  showLogoOnInvoice: boolean;
  creditMarkupPct: number;
  defaultMinStock: number;
  barcodeSound: boolean;
  lockDate: string;
}

// ─── i18n ────────────────────────────────────────────────────────────────────
const T = {
  ar: {
    title: 'الإعدادات',
    subtitle: 'ضبط هوية المتجر، الفوترة، المزامنة والمخزون',
    save: 'حفظ التغييرات',
    saving: 'جارٍ الحفظ...',
    savedLocal: 'تم الحفظ محليًا — ستتم المزامنة تلقائيًا',
    savedAll: 'تم حفظ الإعدادات ومزامنتها ✅',
    tabs: {
      store: 'معلومات المتجر',
      invoice: 'الفوترة والطباعة',
      sync: 'المزامنة والاتصال',
      inventory: 'المخزون',
      users: 'المستخدمون',
      system: 'النظام',
    },
    kpi: {
      server: 'الخادم',
      currency: 'العملة',
      status: 'الاتصال',
      users: 'المستخدمون',
    },
    online: 'متصل',
    offline: 'غير متصل',
    checking: 'جارٍ الفحص...',
    // store
    storeName: 'اسم المتجر',
    storeAddress: 'العنوان',
    storePhone: 'رقم الهاتف',
    taxId: 'الرقم الجبائي / السجل التجاري',
    // invoice
    currency: 'رمز العملة',
    taxPercent: 'نسبة الضريبة (%)',
    invoiceFooter: 'تذييل الفاتورة',
    invoiceFooterPh: 'شكرًا لتعاملكم معنا…',
    paperSize: 'حجم ورق الطباعة',
    showLogo: 'إظهار الشعار على الفاتورة',
    // sync
    serverIp: 'عنوان IP لخادم الكاشير',
    testConn: 'اختبار الاتصال',
    apiBase: 'عنوان الـ API الحالي',
    // inventory
    minStock: 'حد التنبيه الافتراضي للمخزون',
    negStock: 'السماح بالمخزون السالب',
    negStockHint: 'يسمح بالبيع حتى عند نفاد الكمية (شائع في المتاجر الصغيرة).',
    barcodeSound: 'صوت عند مسح الباركود',
    creditMarkup: 'هامش البيع بالآجل (%)',
    // system
    language: 'اللغة',
    darkMode: 'الوضع الليلي',
    lockDate: 'قفل التعديل قبل تاريخ',
    lockHint: 'يمنع تعديل أي عملية قبل هذا التاريخ (إقفال محاسبي).',
    dangerZone: 'منطقة الخطر',
    factoryReset: 'إعادة ضبط المصنع',
    factoryResetHint: 'مسح كامل للبيانات المحلية. لا يمكن التراجع.',
    diagnostics: 'تشخيص النظام',
  },
  fr: {
    title: 'Paramètres',
    subtitle: 'Identité du magasin, facturation, synchronisation et stock',
    save: 'Enregistrer',
    saving: 'Enregistrement...',
    savedLocal: 'Enregistré localement — synchronisation auto',
    savedAll: 'Paramètres enregistrés et synchronisés ✅',
    tabs: {
      store: 'Magasin',
      invoice: 'Facturation',
      sync: 'Synchronisation',
      inventory: 'Stock',
      users: 'Utilisateurs',
      system: 'Système',
    },
    kpi: {
      server: 'Serveur',
      currency: 'Devise',
      status: 'Connexion',
      users: 'Utilisateurs',
    },
    online: 'En ligne',
    offline: 'Hors ligne',
    checking: 'Vérification...',
    storeName: 'Nom du magasin',
    storeAddress: 'Adresse',
    storePhone: 'Téléphone',
    taxId: 'Identifiant fiscal / RC',
    currency: 'Symbole devise',
    taxPercent: 'Taux de taxe (%)',
    invoiceFooter: 'Pied de facture',
    invoiceFooterPh: 'Merci de votre visite…',
    paperSize: 'Format papier',
    showLogo: 'Afficher le logo sur la facture',
    serverIp: 'IP du serveur caisse',
    testConn: 'Tester la connexion',
    apiBase: 'URL API actuelle',
    minStock: 'Seuil d’alerte par défaut',
    negStock: 'Autoriser le stock négatif',
    negStockHint: 'Permet la vente même à stock épuisé.',
    barcodeSound: 'Son au scan du code-barres',
    creditMarkup: 'Marge vente à crédit (%)',
    language: 'Langue',
    darkMode: 'Mode sombre',
    lockDate: 'Verrouiller avant la date',
    lockHint: 'Empêche toute modification avant cette date.',
    dangerZone: 'Zone de danger',
    factoryReset: 'Réinitialisation usine',
    factoryResetHint: 'Efface toutes les données locales. Irréversible.',
    diagnostics: 'Diagnostic système',
  },
} as const;

// ─── Reusable UI (متناسقة مع نظام التصميم) ───────────────────────────────────
const COLOR: Record<string, string> = {
  indigo: 'bg-indigo-50 text-indigo-600',
  emerald: 'bg-emerald-50 text-emerald-600',
  amber: 'bg-amber-50 text-amber-600',
  pink: 'bg-pink-50 text-pink-600',
  rose: 'bg-rose-50 text-rose-600',
  slate: 'bg-slate-100 text-slate-600',
};

const SectionCard = ({
  icon: Icon,
  title,
  color = 'indigo',
  children,
}: {
  icon: React.ElementType;
  title: string;
  color?: string;
  children: React.ReactNode;
}) => (
  <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
    <div className="px-6 py-4 border-b border-slate-100 flex items-center gap-3">
      <div
        className={`w-9 h-9 rounded-xl ${COLOR[color] ?? COLOR.indigo} flex items-center justify-center`}
      >
        <Icon className="w-5 h-5" />
      </div>
      <h3 className="font-bold text-slate-800">{title}</h3>
    </div>
    <div className="p-6 space-y-5">{children}</div>
  </div>
);

const Field = ({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) => (
  <div>
    <label className="block text-sm font-semibold text-slate-700 mb-1.5">{label}</label>
    {children}
    {hint && <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">{hint}</p>}
  </div>
);

const inputCls =
  'w-full px-4 py-2.5 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 transition-all bg-white';

const TextInput = (props: React.InputHTMLAttributes<HTMLInputElement>) => (
  <input {...props} className={inputCls} />
);

const Toggle = ({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  hint?: string;
}) => (
  <div className="flex items-start justify-between gap-4">
    <div className="flex-1">
      <p className="text-sm font-semibold text-slate-700">{label}</p>
      {hint && <p className="text-xs text-slate-400 mt-1 leading-relaxed">{hint}</p>}
    </div>
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className={`relative w-12 h-7 rounded-full transition-colors shrink-0 ${
        checked ? 'bg-indigo-600' : 'bg-slate-300'
      }`}
    >
      <motion.span
        layout
        transition={SPRING}
        className={`absolute top-1 w-5 h-5 rounded-full bg-white shadow-sm ${
          checked ? 'left-1' : 'right-1'
        }`}
      />
    </button>
  </div>
);

// ─── Helpers ─────────────────────────────────────────────────────────────────
const readStr = (o: Record<string, unknown>, k: string, d = ''): string =>
  typeof o[k] === 'string' ? (o[k] as string) : d;
const readNum = (o: Record<string, unknown>, k: string, d = 0): number =>
  typeof o[k] === 'number' ? (o[k] as number) : d;

// ─── Component ───────────────────────────────────────────────────────────────
const SPRING = { type: 'spring' as const, stiffness: 500, damping: 30 };
const TAB_MOTION = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -8 },
  transition: { duration: 0.2 },
};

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
            {/* ── STORE ── */}
            {activeTab === 'store' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <SectionCard icon={Building2} title={t.tabs.store}>
                  <Field label={t.storeName}>
                    <TextInput
                      value={form.storeName}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        set('storeName', e.target.value)
                      }
                    />
                  </Field>
                  <Field label={t.storePhone}>
                    <TextInput
                      value={form.storePhone}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        set('storePhone', e.target.value)
                      }
                      dir="ltr"
                    />
                  </Field>
                </SectionCard>
                <SectionCard icon={Store} title={t.storeAddress} color="emerald">
                  <Field label={t.storeAddress}>
                    <TextInput
                      value={form.storeAddress}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        set('storeAddress', e.target.value)
                      }
                    />
                  </Field>
                  <Field label={t.taxId}>
                    <TextInput
                      value={form.taxId}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        set('taxId', e.target.value)
                      }
                      dir="ltr"
                    />
                  </Field>
                </SectionCard>
              </div>
            )}

            {/* ── INVOICE ── */}
            {activeTab === 'invoice' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <SectionCard icon={Receipt} title={t.tabs.invoice}>
                  <div className="grid grid-cols-2 gap-4">
                    <Field label={t.currency}>
                      <TextInput
                        value={form.currency}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                          set('currency', e.target.value)
                        }
                      />
                    </Field>
                    <Field label={t.taxPercent}>
                      <TextInput
                        type="number"
                        value={form.taxPercent}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                          set('taxPercent', Number(e.target.value))
                        }
                      />
                    </Field>
                  </div>
                  <Field label={t.paperSize}>
                    <div className="grid grid-cols-3 gap-2">
                      {(['58mm', '80mm', 'A4'] as PaperSize[]).map(size => (
                        <button
                          key={size}
                          type="button"
                          onClick={() => set('paperSize', size)}
                          className={`py-2.5 rounded-xl font-bold text-sm transition-colors border ${
                            form.paperSize === size
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
                          }`}
                        >
                          {size}
                        </button>
                      ))}
                    </div>
                  </Field>
                </SectionCard>
                <SectionCard icon={Printer} title={t.invoiceFooter} color="amber">
                  <Field label={t.invoiceFooter}>
                    <textarea
                      value={form.invoiceFooter}
                      onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) =>
                        set('invoiceFooter', e.target.value)
                      }
                      placeholder={t.invoiceFooterPh}
                      rows={3}
                      className={`${inputCls} resize-none`}
                    />
                  </Field>
                  <Toggle
                    checked={form.showLogoOnInvoice}
                    onChange={(v: boolean) => set('showLogoOnInvoice', v)}
                    label={t.showLogo}
                  />
                </SectionCard>
              </div>
            )}

            {/* ── SYNC ── */}
            {activeTab === 'sync' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <SectionCard icon={Wifi} title={t.tabs.sync}>
                  <Field label={t.serverIp}>
                    <TextInput
                      value={serverIp}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        setServerIp(e.target.value)
                      }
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
            )}

            {/* ── INVENTORY ── */}
            {activeTab === 'inventory' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <SectionCard icon={PackageCheck} title={t.tabs.inventory}>
                  <Field label={t.minStock}>
                    <TextInput
                      type="number"
                      value={form.defaultMinStock}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        set('defaultMinStock', Number(e.target.value))
                      }
                    />
                  </Field>
                  <Field label={t.creditMarkup}>
                    <TextInput
                      type="number"
                      value={form.creditMarkupPct}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        set('creditMarkupPct', Number(e.target.value))
                      }
                    />
                  </Field>
                </SectionCard>
                <SectionCard icon={Barcode} title={t.tabs.inventory} color="amber">
                  <Toggle
                    checked={allowNegativeStock}
                    onChange={setAllowNegativeStock}
                    label={t.negStock}
                    hint={t.negStockHint}
                  />
                  <div className="h-px bg-slate-100" />
                  <Toggle
                    checked={form.barcodeSound}
                    onChange={(v: boolean) => set('barcodeSound', v)}
                    label={t.barcodeSound}
                  />
                </SectionCard>
              </div>
            )}

            {/* ── USERS (existing component) ── */}
            {activeTab === 'users' && (
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <UsersTab />
              </div>
            )}

            {/* ── SYSTEM ── */}
            {activeTab === 'system' && (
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
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                          set('lockDate', e.target.value)
                        }
                        dir="ltr"
                      />
                    </Field>
                    <button
                      onClick={handleSave}
                      disabled={saving}
                      className="w-full bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white py-2.5 rounded-xl font-bold flex items-center justify-center gap-2 shadow-sm transition-colors active:scale-95"
                    >
                      {saving ? (
                        <Loader2 className="w-5 h-5 animate-spin" />
                      ) : (
                        <Save className="w-5 h-5" />
                      )}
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
                      <p className="text-sm text-slate-500 mb-4 leading-relaxed">
                        {t.factoryResetHint}
                      </p>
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

                {/* Diagnostics (existing component) */}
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
            )}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Factory reset modal (existing component) */}
      {showReset && <FactoryResetModal isOpen={showReset} onClose={() => setShowReset(false)} />}
    </div>
  );
}
