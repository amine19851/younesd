import React, { useState } from 'react';
import { useStore } from '../../../store/useStore';
import { Printer, Zap, Wifi } from 'lucide-react';
import toast from 'react-hot-toast';
import { apiFetch } from '../../../api/client';

export default function HardwareSettings() {
  const settings = useStore(state => state.settings);
  const updateSettings = useStore(state => state.updateSettings);

  const [testingPrint, setTestingPrint] = useState(false);
  const [testingDrawer, setTestingDrawer] = useState(false);
  const [testingConn, setTestingConn] = useState(false);

  const handleChange = (key: string, value: unknown) => {
    updateSettings({ [key]: value });
  };

  const handleTestPrint = async () => {
    if (settings.printMode === 'escpos_network') {
      if (!settings.printerIp) {
        toast('يرجى إدخال عنوان IP للطابعة أولاً', { icon: 'ℹ️' });
        return;
      }
      setTestingPrint(true);
      try {
        const testText = `\n================================\n   ${settings.storeName || 'SuperPOS'}\n   طابعة إيصال تجريبية بنجاح\n================================\n\n\n`;
        const base64Data = btoa(unescape(encodeURIComponent(testText)));
        const res = await apiFetch<{ success: boolean; message?: string }>('/api/hardware/print', {
          method: 'POST',
          body: JSON.stringify({
            ip: settings.printerIp,
            port: settings.printerPort || 9100,
            data: base64Data,
            encoding: 'base64',
          }),
        });
        if (res.success) {
          toast.success('تمت الطباعة التجريبية بنجاح عبر الشبكة ✅');
        } else {
          toast.error(res.message || 'فشلت الطباعة');
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'تعذر الاتصال بالطابعة';
        toast.error(`خطأ: ${msg}`);
      } finally {
        setTestingPrint(false);
      }
    } else {
      window.print();
    }
  };

  const handleTestDrawer = async () => {
    if (!settings.printerIp) {
      toast('يرجى تحديد عنوان IP للطابعة لإرسال إشارة فتح الدرج', { icon: 'ℹ️' });
      return;
    }
    setTestingDrawer(true);
    try {
      const res = await apiFetch<{ success: boolean; message?: string }>(
        '/api/hardware/open-drawer',
        {
          method: 'POST',
          body: JSON.stringify({
            ip: settings.printerIp,
            port: settings.printerPort || 9100,
          }),
        }
      );
      if (res.success) {
        toast.success('تم إرسال إشارة فتح الدرج بنجاح ✅');
      } else {
        toast.error(res.message || 'تعذر فتح الدرج');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'فشل فتح الدرج';
      toast.error(`خطأ: ${msg}`);
    } finally {
      setTestingDrawer(false);
    }
  };

  const handleTestConn = async () => {
    if (!settings.printerIp) return;
    setTestingConn(true);
    try {
      const res = await apiFetch<{ success: boolean; latencyMs?: number; message?: string }>(
        '/api/hardware/test-connection',
        {
          method: 'POST',
          body: JSON.stringify({
            ip: settings.printerIp,
            port: settings.printerPort || 9100,
          }),
        }
      );
      if (res.success) {
        toast.success(`تم الاتصال بالطابعة بنجاح (${res.latencyMs || 0}ms)`);
      } else {
        toast.error(res.message || 'فشل الاتصال بالطابعة');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'انتهت مهلة الاتصال';
      toast.error(`فشل الاتصال: ${msg}`);
    } finally {
      setTestingConn(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-6" dir="rtl">
      <div className="mb-6 border-b border-slate-100 pb-4">
        <h2 className="text-xl font-black text-slate-800 mb-2">الأجهزة والطابعات</h2>
        <p className="text-slate-500 text-sm leading-relaxed">
          قم بإعداد الطابعة الحرارية ودرج النقود وورق الطباعة.
        </p>
      </div>

      <div className="space-y-8 max-w-2xl">
        {/* Paper Size */}
        <div>
          <label className="block text-sm font-bold text-slate-700 mb-3">حجم ورق الطباعة</label>
          <div className="grid grid-cols-3 gap-3">
            {['58mm', '80mm', 'A4'].map(size => (
              <button
                key={size}
                type="button"
                onClick={() => handleChange('paperSize', size)}
                className={`py-3 rounded-xl font-bold text-sm transition-colors border ${
                  settings.paperSize === size
                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                    : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
                }`}
              >
                {size}
              </button>
            ))}
          </div>
        </div>

        {/* Print Mode */}
        <div>
          <label className="block text-sm font-bold text-slate-700 mb-3">وضع الطباعة</label>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {[
              { id: 'browser', label: 'طباعة المتصفح (عادي)' },
              { id: 'escpos_network', label: 'طابعة شبكة (LAN/WiFi)' },
              { id: 'escpos_usb', label: 'طابعة محلية (USB)' },
            ].map(mode => (
              <button
                key={mode.id}
                type="button"
                onClick={() => handleChange('printMode', mode.id)}
                className={`p-3 rounded-xl font-medium text-xs transition-colors border text-center ${
                  settings.printMode === mode.id
                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                    : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
                }`}
              >
                {mode.label}
              </button>
            ))}
          </div>
        </div>

        {/* Network Printer Settings */}
        {settings.printMode === 'escpos_network' && (
          <div className="p-4 bg-emerald-50/50 border border-emerald-200 rounded-xl space-y-4">
            <div className="grid grid-cols-3 gap-4">
              <div className="col-span-2">
                <label className="block text-xs font-bold text-slate-700 mb-1">IP الطابعة</label>
                <input
                  type="text"
                  value={(settings.printerIp as string) || ''}
                  onChange={e => handleChange('printerIp', e.target.value)}
                  placeholder="192.168.1.100"
                  className="w-full bg-white border border-emerald-200 text-slate-800 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/50 focus:border-emerald-500 transition-colors"
                  dir="ltr"
                />
              </div>
              <div className="col-span-1">
                <label className="block text-xs font-bold text-slate-700 mb-1">المنفذ</label>
                <input
                  type="number"
                  value={(settings.printerPort as number) || 9100}
                  onChange={e => handleChange('printerPort', Number(e.target.value))}
                  className="w-full bg-white border border-emerald-200 text-slate-800 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/50 focus:border-emerald-500 transition-colors"
                  dir="ltr"
                />
              </div>
            </div>
            <button
              type="button"
              onClick={handleTestConn}
              disabled={testingConn || !settings.printerIp}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white transition-colors disabled:opacity-50"
            >
              <Wifi className="w-4 h-4" />
              {testingConn ? 'جاري الفحص...' : 'فحص الاتصال بالطابعة'}
            </button>
          </div>
        )}

        {/* Switches */}
        <div className="space-y-4 pt-2">
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={!!settings.autoPrintInvoice}
              onChange={e => handleChange('autoPrintInvoice', e.target.checked)}
              className="w-5 h-5 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500"
            />
            <span className="text-sm font-medium text-slate-700">
              طباعة الفاتورة تلقائياً عند الدفع
            </span>
          </label>
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={!!settings.autoOpenDrawer}
              onChange={e => handleChange('autoOpenDrawer', e.target.checked)}
              className="w-5 h-5 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500"
            />
            <span className="text-sm font-medium text-slate-700">
              فتح درج النقود تلقائياً عند الدفع
            </span>
          </label>
        </div>

        {/* Test Buttons */}
        <div className="grid grid-cols-2 gap-4 pt-4 border-t border-slate-100">
          <button
            type="button"
            onClick={handleTestPrint}
            disabled={testingPrint}
            className="inline-flex items-center justify-center gap-2 py-3 px-4 text-sm font-bold rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 transition-colors border border-slate-200 disabled:opacity-50"
          >
            <Printer className="w-4 h-4 text-slate-500" />
            {testingPrint ? 'جاري الطباعة...' : 'طباعة تجريبية'}
          </button>
          <button
            type="button"
            onClick={handleTestDrawer}
            disabled={testingDrawer}
            className="inline-flex items-center justify-center gap-2 py-3 px-4 text-sm font-bold rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 transition-colors border border-slate-200 disabled:opacity-50"
          >
            <Zap className="w-4 h-4 text-amber-500" />
            {testingDrawer ? 'جاري الفتح...' : 'فتح الدرج'}
          </button>
        </div>
      </div>
    </div>
  );
}
