

===== FILE: src/modules/Settings/index.tsx (596 lines) =====
```typescript
import { logger } from '../../shared/utils/logger';
import React, { useState, useEffect } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  Settings as SettingsIcon,
  Store,
  Printer,
  Users,
  Database,
  Sparkles,
  Save,
  ShieldAlert,
  Smartphone,
  CheckCircle,
  XCircle,
  Loader2,
  ServerCrash,
} from 'lucide-react';
import FactoryResetModal from './components/FactoryResetModal';
import { generateBackupData, downloadBackup } from '../../core/db/reset';
import { getApiBase } from '../../api/client';
export default function Settings({
  allowNegativeStock,
  setAllowNegativeStock,
}: {
  lang?: 'ar' | 'fr';
  allowNegativeStock: boolean;
  setAllowNegativeStock: React.Dispatch<React.SetStateAction<boolean>>;
}) {
  const [activeSettingsTab, setActiveSettingsTab] = useState('aiConfig');
  const [serverIp, setServerIp] = useState('localhost');
  const [tunnelUrl, setTunnelUrl] = useState<string | null>(null);
  const [isResetModalOpen, setIsResetModalOpen] = useState(false);

  const triggerBackup = async () => {
    const data = await generateBackupData();
    downloadBackup(data);
  };

  // Loading & Saving States
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [testingAi, setTestingAi] = useState(false);
  const [aiTestResult, setAiTestResult] = useState<{ success: boolean; msg: string } | null>(null);
  const [trainingMode, setTrainingMode] = useState(false);
  const [aiUsage, setAiUsage] = useState({ count: 0, limit: 1500 });

  // Settings mapped to DB
  const [dbSettings, setDbSettings] = useState<Record<string, string>>({
    geminiApiKey: '',
    geminiModel: 'gemini-flash-latest',
    geminiTemperature: '0.2',
    geminiPrompt: '',
    storeName: 'سوبرماركت يونس (YOUNES SUPERMARKET)',
    storePhone: '0550112233',
    storeAddress: 'حي 5 جويلية، باب الزوار، الجزائر',
    storeNif: '198735120045612',
    storeRc: '16/00-0987451B12',
    storeNis: '0001234567891234',
    storeFooter: 'شكراً لزيارتكم! البضاعة المباعة لا ترد ولا تستبدل بعد 3 أيام.',
    lockDate: '',
  });

  const [printers, setPrinters] = useState({
    receipt: 'Xprinter XP-80C (Default)',
    label: 'Zebra GK420t (Shelf Label)',
    copiesCount: 1,
    autoPrintReceipt: true,
  });

  useEffect(() => {
    fetch(`${getApiBase()}/system/network`)
      .then(r => r.json())
      .then(d => setServerIp(d.ip || 'localhost'))
      .catch(() => {});
    fetch(`${getApiBase()}/tunnel`)
      .then(r => r.json())
      .then(d => {
        if (d.url) setTunnelUrl(d.url);
      })
      .catch(() => {});

    // Fetch Settings
    fetch(`${getApiBase()}/settings`)
      .then(r => r.json())
      .then(async data => {
        if (data.success && data.settings) {
          setDbSettings(prev => ({ ...prev, ...data.settings }));
        }

        try {
          const aiUsageRes = await fetch(`${getApiBase()}/settings/ai-usage`);
          const aiUsageData = await aiUsageRes.json();
          if (aiUsageData.success) {
            setAiUsage({ count: aiUsageData.count, limit: aiUsageData.limit });
          }
        } catch (error) {
          logger.error('Failed to load settings from server:', error);
        }
        setIsLoading(false);
      })
      .catch(err => {
        logger.error(err);
        setIsLoading(false);
      });
  }, []);

  const handleUpdateSetting = (key: string, value: string) => {
    setDbSettings(prev => ({ ...prev, [key]: value }));
  };

  const handleSaveSettings = async () => {
    setIsSaving(true);
    try {
      const res = await fetch(`${getApiBase()}/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(dbSettings),
      });
      const data = await res.json();
      if (data.success) {
        alert('تم حفظ الإعدادات بنجاح! تم التحديث في قاعدة البيانات.');
      } else {
        alert('حدث خطأ أثناء الحفظ: ' + data.error);
      }
      // eslint-disable-next-line unused-imports/no-unused-vars
    } catch (err) {
      alert('فشل الاتصال بالخادم. تأكد من عمل السيرفر الخلفي.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleTestGemini = async () => {
    if (!dbSettings.geminiApiKey && !dbSettings._secrets?.geminiApiKey_set) {
      alert('يرجى إدخال مفتاح API أولاً');
      return;
    }
    setTestingAi(true);
    setAiTestResult(null);
    try {
      const res = await fetch(`${getApiBase()}/settings/test-gemini`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modelName: dbSettings.geminiModel,
          // apiKey is intentionally omitted so the server uses its own stored/env key
        }),
      });
      const data = await res.json();
      setAiTestResult({ success: data.success, msg: data.message });
      // eslint-disable-next-line unused-imports/no-unused-vars
    } catch (err) {
      setAiTestResult({ success: false, msg: 'فشل الاتصال بخوادم Google' });
    } finally {
      setTestingAi(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[500px]">
        <Loader2 className="w-10 h-10 animate-spin text-primary" />
      </div>
    );
  }

  const qrUrl = tunnelUrl ? `${tunnelUrl}/mobile` : `https://${serverIp}:5173/mobile`;

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-10" dir="rtl">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-black text-slate-800 tracking-tight flex items-center gap-3">
            <span className="p-2.5 bg-gradient-to-tr from-primary to-emerald-500 text-white rounded-2xl shadow-lg shadow-primary/20">
              <SettingsIcon className="w-8 h-8" />
            </span>
            إعدادات النظام الشاملة
          </h1>
          <p className="text-slate-500 font-medium mt-1">
            إدارة مركز الذكاء الاصطناعي، الهوية، والصلاحيات (يتم الحفظ في قاعدة البيانات)
          </p>
        </div>

        <button
          onClick={handleSaveSettings}
          disabled={isSaving}
          className="flex items-center gap-2 px-6 py-3 bg-gradient-to-r from-primary to-emerald-500 hover:from-emerald-600 hover:to-primary text-white rounded-xl font-bold transition-all shadow-lg shadow-primary/20 disabled:opacity-70"
        >
          {isSaving ? <Loader2 className="w-5 h-5 animate-spin" /> : <Save className="w-5 h-5" />}
          {isSaving ? 'جاري الحفظ...' : 'حفظ الإعدادات'}
        </button>
      </div>

      <div className="bg-white border border-slate-200/60 rounded-3xl shadow-sm overflow-hidden flex flex-col md:flex-row min-h-[600px]">
        {/* Sidebar */}
        <div className="w-full md:w-72 border-l border-slate-200/60 bg-slate-50/50 p-4 space-y-2 flex-shrink-0">
          {[
            {
              id: 'aiConfig',
              name: 'مركز الذكاء الاصطناعي',
              icon: Sparkles,
              color: 'text-indigo-600',
              bgHover: 'hover:bg-indigo-50',
            },
            {
              id: 'store',
              name: 'هوية المتجر والفاتورة',
              icon: Store,
              color: 'text-slate-700',
              bgHover: 'hover:bg-slate-100',
            },
            {
              id: 'printers',
              name: 'الطابعات والأجهزة',
              icon: Printer,
              color: 'text-slate-700',
              bgHover: 'hover:bg-slate-100',
            },
            {
              id: 'mobile',
              name: 'ربط تطبيق الهاتف',
              icon: Smartphone,
              color: 'text-slate-700',
              bgHover: 'hover:bg-slate-100',
            },
            {
              id: 'users',
              name: 'صلاحيات الموظفين',
              icon: Users,
              color: 'text-slate-700',
              bgHover: 'hover:bg-slate-100',
            },
            {
              id: 'backup',
              name: 'النسخ والبيانات',
              icon: Database,
              color: 'text-slate-700',
              bgHover: 'hover:bg-slate-100',
            },
            {
              id: 'diagnostics',
              name: 'التشخيص والأخطاء',
              icon: ServerCrash,
              color: 'text-slate-700',
              bgHover: 'hover:bg-slate-100',
            },
          ].map(item => (
            <button
              key={item.id}
              onClick={() => setActiveSettingsTab(item.id)}
              className={`w-full flex items-center gap-3 px-4 py-3.5 rounded-2xl text-sm font-bold transition-all text-right ${
                activeSettingsTab === item.id
                  ? 'bg-white shadow-sm border border-slate-200/60 text-primary'
                  : `${item.bgHover} ${item.color}`
              }`}
            >
              <item.icon className="w-5 h-5 flex-shrink-0" />
              <span>{item.name}</span>
            </button>
          ))}

          <div className="pt-6 border-t border-slate-200/60 mt-6 space-y-3">
            <div
              className={`p-4 rounded-2xl border text-right space-y-2 transition-all ${
                trainingMode
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-white border-slate-200 text-slate-650'
              }`}
            >
              <div className="flex justify-between items-center">
                <span className="text-xs font-bold flex items-center gap-1.5">
                  <ShieldAlert className="w-4.5 h-4.5 text-amber-500" />
                  وضع التدريب لكاشيرات
                </span>
                <label className="relative inline-flex items-center cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={trainingMode}
                    onChange={e => setTrainingMode(e.target.checked)}
                    className="sr-only peer"
                  />
                  <div className="w-9 h-5 bg-slate-200 rounded-full peer peer-checked:after:translate-x-full rtl:peer-checked:after:-translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:start-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-amber-500"></div>
                </label>
              </div>
            </div>
          </div>
        </div>

        {/* Content Area */}
        <div className="flex-1 p-6 md:p-8 overflow-y-auto">
          {/* TAB: AI CONFIG */}
          {activeSettingsTab === 'aiConfig' && (
            <div className="space-y-6 animate-in fade-in">
              {/* باقة الذكاء الاصطناعي (Free Plan) */}
              <div className="bg-gradient-to-br from-indigo-900 to-purple-900 text-white rounded-3xl p-6 shadow-lg relative overflow-hidden">
                <div className="absolute top-0 right-0 w-64 h-64 bg-white/5 rounded-full blur-3xl -translate-y-1/2 translate-x-1/2" />
                <div className="relative z-10 flex flex-col md:flex-row items-center justify-between gap-6">
                  <div>
                    <div className="flex items-center gap-3 mb-2">
                      <div className="bg-white/20 p-2 rounded-xl">
                        <Sparkles className="w-6 h-6 text-yellow-300" />
                      </div>
                      <h3 className="text-xl font-black">الخطة المجانية 🎁</h3>
                    </div>
                    <p className="text-indigo-200 text-sm font-medium">
                      الذكاء الاصطناعي متاح مجاناً لتسريع إدخال فواتيرك.
                    </p>
                  </div>
                  <div className="w-full md:w-1/2 bg-white/10 p-4 rounded-2xl border border-white/10">
                    <div className="flex justify-between text-sm font-bold mb-2">
                      <span>الاستهلاك اليومي</span>
                      <span className="text-yellow-300">
                        {aiUsage.count} / {aiUsage.limit} فاتورة
                      </span>
                    </div>
                    <div className="h-3 w-full bg-slate-900/50 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-1000 ${aiUsage.count >= aiUsage.limit ? 'bg-rose-500' : 'bg-gradient-to-r from-emerald-400 to-teal-400'}`}
                        style={{
                          width: `${Math.min((aiUsage.count / aiUsage.limit) * 100, 100)}%`,
                        }}
                      />
                    </div>
                    {aiUsage.count >= aiUsage.limit && (
                      <p className="text-rose-300 text-xs mt-2 font-bold flex items-center gap-1">
                        <ShieldAlert className="w-3 h-3" /> تم الوصول للحد الأقصى اليوم، حاول غداً.
                      </p>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-4 md:col-span-2 bg-white border border-slate-200/60 p-6 rounded-3xl shadow-sm">
                  <div className="flex flex-col md:flex-row md:items-end gap-4">
                    <div className="flex-1">
                      <label className="block text-sm font-bold text-slate-800 mb-2">
                        مفتاح الربط السري (API Key)
                      </label>
                      {dbSettings._secrets?.geminiApiKey_set &&
                      dbSettings.geminiApiKey === undefined ? (
                        <div className="flex items-center justify-between w-full px-5 py-3.5 bg-slate-50 border border-slate-200 rounded-xl">
                          <span className="font-mono text-slate-500 font-bold">
                            •••••••• (configured)
                          </span>
                          <button
                            onClick={() => handleUpdateSetting('geminiApiKey', '')}
                            className="text-indigo-600 hover:text-indigo-800 text-sm font-bold"
                          >
                            تغيير المفتاح
                          </button>
                        </div>
                      ) : (
                        <input
                          type="password"
                          value={dbSettings.geminiApiKey || ''}
                          onChange={e => handleUpdateSetting('geminiApiKey', e.target.value)}
                          placeholder="AIzaSy..."
                          className="w-full px-5 py-3.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-4 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all font-mono text-sm"
                        />
                      )}
                    </div>
                    <button
                      onClick={handleTestGemini}
                      disabled={
                        testingAi ||
                        (!dbSettings.geminiApiKey && !dbSettings._secrets?.geminiApiKey_set)
                      }
                      className="px-6 py-3.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl shadow-md transition-all flex items-center justify-center gap-2 disabled:opacity-50 min-w-[160px]"
                    >
                      {testingAi ? (
                        <Loader2 className="w-5 h-5 animate-spin" />
                      ) : (
                        <ShieldAlert className="w-5 h-5" />
                      )}
                      {testingAi ? 'جاري الفحص...' : 'اختبار الاتصال'}
                    </button>
                  </div>

                  {aiTestResult && (
                    <div
                      className={`p-4 rounded-xl flex items-center gap-3 border transition-all ${aiTestResult.success ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'}`}
                    >
                      {aiTestResult.success ? (
                        <CheckCircle className="w-6 h-6 flex-shrink-0" />
                      ) : (
                        <XCircle className="w-6 h-6 flex-shrink-0" />
                      )}
                      <span className="font-bold text-sm">{aiTestResult.msg}</span>
                    </div>
                  )}
                </div>

                <div className="space-y-2 bg-white border border-slate-200/60 p-6 rounded-3xl shadow-sm">
                  <label className="block text-sm font-bold text-slate-800">
                    إصدار النموذج الذكي (Model)
                  </label>
                  <select
                    value={dbSettings.geminiModel}
                    onChange={e => handleUpdateSetting('geminiModel', e.target.value)}
                    className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl font-bold text-slate-700 outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value="gemini-3.5-flash">
                      Gemini 3.5 Flash (موصى به - أحدث وأسرع)
                    </option>
                    <option value="gemini-2.5-flash">Gemini 2.5 Flash</option>
                    <option value="gemini-2.0-flash">Gemini 2.0 Flash</option>
                  </select>
                </div>

                <div className="space-y-2 bg-white border border-slate-200/60 p-6 rounded-3xl shadow-sm">
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    الرقم الإحصائي (NIS)
                  </label>
                  <input
                    value={dbSettings.storeNis}
                    onChange={e => handleUpdateSetting('storeNis', e.target.value)}
                    className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-primary focus:outline-none text-xs font-mono font-bold"
                  />
                </div>

                <div className="md:col-span-2 border-t border-slate-100 pt-5">
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    تذييل الفاتورة
                  </label>
                  <textarea
                    value={dbSettings.storeFooter}
                    onChange={e => handleUpdateSetting('storeFooter', e.target.value)}
                    rows={2}
                    className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-primary focus:outline-none text-xs font-semibold"
                  />
                </div>

                <div className="md:col-span-2 pt-5 border-t border-slate-100 flex items-center justify-between">
                  <div className="text-right">
                    <label className="text-sm font-bold text-slate-800">
                      السماح بالبيع بالسالب
                    </label>
                    <p className="text-xs text-slate-500 font-semibold mt-1">
                      يسمح ببيع المخزون المنفذ لتجنب توقف الكاشير.
                    </p>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={allowNegativeStock}
                      onChange={e => setAllowNegativeStock(e.target.checked)}
                      className="sr-only peer"
                    />
                    <div className="w-11 h-6 bg-slate-200 rounded-full peer peer-checked:after:translate-x-full rtl:peer-checked:after:-translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:start-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary"></div>
                  </label>
                </div>
              </div>
            </div>
          )}

          {/* TAB: PRINTERS */}
          {activeSettingsTab === 'printers' && (
            <div className="space-y-6 animate-in fade-in">
              <div>
                <h3 className="text-lg font-black text-slate-800">طابعات الإيصالات والأجهزة</h3>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="bg-slate-50 p-5 rounded-2xl border border-slate-150 space-y-4">
                  <h4 className="font-bold text-sm text-slate-700 flex items-center gap-2 pb-3 border-b border-slate-200">
                    <Printer className="w-5 h-5 text-primary" />
                    طابعة التذاكر (Receipt)
                  </h4>
                  <div>
                    <label className="block text-xs font-bold text-slate-650 mb-1">
                      اسم الطابعة
                    </label>
                    <input
                      type="text"
                      value={printers.receipt}
                      onChange={e => setPrinters({ ...printers, receipt: e.target.value })}
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-bold"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer pt-2">
                    <input
                      type="checkbox"
                      checked={printers.autoPrintReceipt}
                      onChange={e =>
                        setPrinters({ ...printers, autoPrintReceipt: e.target.checked })
                      }
                      className="rounded text-primary focus:ring-primary/40"
                    />
                    طباعة الإيصال آلياً عند الدفع
                  </label>
                </div>
                <div className="bg-slate-50 p-5 rounded-2xl border border-slate-150 space-y-4">
                  <h4 className="font-bold text-sm text-slate-700 flex items-center gap-2 pb-3 border-b border-slate-200">
                    <Printer className="w-5 h-5 text-blue-500" />
                    طابعة الملصقات (Barcode)
                  </h4>
                  <div>
                    <label className="block text-xs font-bold text-slate-650 mb-1">
                      اسم الطابعة
                    </label>
                    <input
                      type="text"
                      value={printers.label}
                      onChange={e => setPrinters({ ...printers, label: e.target.value })}
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-bold"
                    />
                  </div>
                  <button
                    type="button"
                    className="w-full py-2 bg-slate-900 text-white rounded-lg font-bold text-xs hover:bg-slate-800 transition-all"
                  >
                    طباعة ملصق تجريبي
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB: MOBILE APP */}
          {activeSettingsTab === 'mobile' && (
            <div className="space-y-6 animate-in fade-in">
              <div className="flex flex-col items-center justify-center py-10">
                <div className="bg-indigo-50 border-2 border-indigo-100 p-8 rounded-3xl shadow-lg mb-6 transition-transform hover:scale-105 relative overflow-hidden">
                  <div className="absolute -right-4 -top-4 w-32 h-32 bg-indigo-500 rounded-full opacity-10 blur-2xl"></div>
                  <div className="bg-white p-4 rounded-2xl shadow-sm relative z-10">
                    <QRCodeSVG value={qrUrl} size={256} />
                  </div>
                </div>
                <h4 className="text-2xl font-black text-slate-800 mb-2">
                  تطبيق سوبربوس الذكي (YounesPOS)
                </h4>
                <p className="text-sm text-slate-500 font-medium mb-4 text-center max-w-md leading-relaxed">
                  امسح هذا الكود بكاميرا هاتفك. النظام سيتعرف تلقائياً على نوع جهازك وسيقوم بتحميل
                  <span className="font-bold text-indigo-600"> التطبيق المخصص للهواتف (PWA) </span>
                  الذي يحتوي على أدوات الجرد السريع بالكاميرا ونقطة البيع.
                </p>
                <div className="px-5 py-3 bg-slate-100 border border-slate-200 rounded-xl text-sm font-mono font-bold text-slate-600">
                  {qrUrl}
                </div>
              </div>
            </div>
          )}

          {/* TAB: USERS & BACKUP */}
          {activeSettingsTab === 'users' && (
            <div className="space-y-6 animate-in fade-in text-center p-10">
              <Users className="w-16 h-16 text-slate-300 mx-auto mb-4" />
              <h3 className="text-lg font-black text-slate-800">إدارة الموظفين (قريباً)</h3>
              <p className="text-sm text-slate-500">
                تم تخطيط هذه الميزة للإصدار القادم، حيث ستتمكن من ربط المستخدمين الفعليين وإعطائهم
                صلاحيات محددة.
              </p>
            </div>
          )}

          {activeSettingsTab === 'backup' && (
            <div className="space-y-6 animate-in fade-in">
              <h3 className="text-lg font-black text-slate-800">النسخ الاحتياطي والصيانة</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="border border-slate-200 rounded-2xl p-6 bg-slate-50 space-y-4">
                  <h4 className="font-bold text-sm text-slate-800">النسخ الاحتياطي (Backup)</h4>
                  <p className="text-xs text-slate-500 font-semibold">
                    احفظ نسخة من النظام الحالي محلياً لتجنب ضياع البيانات.
                  </p>
                  <button
                    onClick={triggerBackup}
                    className="px-5 py-2.5 bg-slate-900 text-white rounded-xl text-sm font-bold w-full hover:bg-slate-800"
                  >
                    توليد نسخة احتياطية
                  </button>
                </div>
                <div className="border border-red-100 rounded-2xl p-6 bg-red-50 space-y-4">
                  <h4 className="font-bold text-sm text-red-800">تصفير النظام (Danger Zone)</h4>
                  <p className="text-xs text-red-600/80 font-semibold">
                    حذف كافة المبيعات والمنتجات الوهمية لبدء العمل الحقيقي.
                  </p>
                  <button
                    onClick={() => setIsResetModalOpen(true)}
                    className="px-5 py-2.5 bg-red-600 text-white rounded-xl text-sm font-bold w-full hover:bg-red-700"
                  >
                    تصفير النظام بالكامل
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      <FactoryResetModal isOpen={isResetModalOpen} onClose={() => setIsResetModalOpen(false)} />
    </div>
  );
}

```
