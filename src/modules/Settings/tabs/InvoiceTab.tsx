import React, { useState } from 'react';
import { Receipt, Printer, Zap, Wifi } from 'lucide-react';
import type { StoreForm, PaperSize, PrintMode } from '../types';
import type { TranslationDict } from '../i18n';
import { SectionCard, Field, TextInput, Toggle, inputCls } from '../components/SettingsUI';
import { printerService } from '../../../core/hardware/printerService';
import toast from 'react-hot-toast';

interface InvoiceTabProps {
  form: StoreForm;
  set: <K extends keyof StoreForm>(key: K, value: StoreForm[K]) => void;
  t: TranslationDict;
}

export const InvoiceTab: React.FC<InvoiceTabProps> = ({ form, set, t }) => {
  const [testingPrint, setTestingPrint] = useState(false);
  const [testingDrawer, setTestingDrawer] = useState(false);
  const [testingConn, setTestingConn] = useState(false);

  const handleTestPrint = async () => {
    setTestingPrint(true);
    try {
      const res = await printerService.printTestReceipt(form);
      if (res.success) {
        toast.success(t.testPrint + ' - تم بنجاح');
      } else {
        toast.error(res.error || 'فشلت الطباعة التجريبية');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'خطأ أثناء الطباعة');
    } finally {
      setTestingPrint(false);
    }
  };

  const handleTestDrawer = async () => {
    setTestingDrawer(true);
    try {
      const res = await printerService.openCashDrawer(form);
      if (res.success) {
        toast.success(t.testDrawer + ' - تم إرسال نبضة الفتح');
      } else {
        toast.error(res.error || 'فشل فتح درج النقد');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'خطأ في فتح الدرج');
    } finally {
      setTestingDrawer(false);
    }
  };

  const handleTestConn = async () => {
    setTestingConn(true);
    try {
      const res = await printerService.testConnection(form.printerIp, form.printerPort);
      if (res.success) {
        toast.success(`الاتصال سليم! زمن الاستجابة: ${res.latencyMs ?? 0}ms`);
      } else {
        toast.error(res.error || 'تعذر الاتصال بالطابعة');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'خطأ في الاتصال');
    } finally {
      setTestingConn(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {/* General Invoice Settings */}
      <SectionCard icon={Receipt} title={t.tabs.invoice}>
        <div className="grid grid-cols-2 gap-4">
          <Field label={t.currency}>
            <TextInput
              value={form.currency}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => set('currency', e.target.value)}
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
                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                    : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-300'
                }`}
              >
                {size}
              </button>
            ))}
          </div>
        </Field>
        <Field label={t.invoiceFooter}>
          <textarea
            value={form.invoiceFooter}
            onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) =>
              set('invoiceFooter', e.target.value)
            }
            placeholder={t.invoiceFooterPh}
            rows={2}
            className={`${inputCls} resize-none`}
          />
        </Field>
        <Toggle
          checked={form.showLogoOnInvoice}
          onChange={(v: boolean) => set('showLogoOnInvoice', v)}
          label={t.showLogo}
        />
      </SectionCard>

      {/* Direct ESC/POS Hardware & Drawer Settings */}
      <SectionCard icon={Printer} title={t.printerSettings} color="emerald">
        <Field label={t.printMode}>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {(
              [
                { id: 'browser', label: t.printModeBrowser },
                { id: 'escpos_network', label: t.printModeNetwork },
                { id: 'escpos_usb', label: t.printModeUsb },
              ] as { id: PrintMode; label: string }[]
            ).map(mode => (
              <button
                key={mode.id}
                type="button"
                onClick={() => set('printMode', mode.id)}
                className={`p-2.5 rounded-xl font-medium text-xs transition-colors border text-center ${
                  form.printMode === mode.id
                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                    : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-300'
                }`}
              >
                {mode.label}
              </button>
            ))}
          </div>
        </Field>

        {form.printMode === 'escpos_network' && (
          <div className="p-3 bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800/40 rounded-xl space-y-3">
            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2">
                <Field label={t.printerIp}>
                  <TextInput
                    value={form.printerIp || ''}
                    placeholder="192.168.1.100"
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      set('printerIp', e.target.value)
                    }
                  />
                </Field>
              </div>
              <div className="col-span-1">
                <Field label={t.printerPort}>
                  <TextInput
                    type="number"
                    value={form.printerPort || 9100}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      set('printerPort', Number(e.target.value))
                    }
                  />
                </Field>
              </div>
            </div>

            <button
              type="button"
              onClick={handleTestConn}
              disabled={testingConn || !form.printerIp}
              className="w-full inline-flex items-center justify-center gap-2 py-2 px-3 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white transition-colors disabled:opacity-50"
            >
              <Wifi className="w-3.5 h-3.5" />
              {testingConn ? 'جاري الفحص...' : t.testConnPrinter}
            </button>
          </div>
        )}

        <div className="space-y-3 pt-2">
          <Toggle
            checked={form.autoPrintInvoice}
            onChange={(v: boolean) => set('autoPrintInvoice', v)}
            label={t.autoPrintInvoice}
          />
          <Toggle
            checked={form.autoOpenDrawer}
            onChange={(v: boolean) => set('autoOpenDrawer', v)}
            label={t.autoOpenDrawer}
          />
        </div>

        {/* Quick Action Tests */}
        <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <button
            type="button"
            onClick={handleTestPrint}
            disabled={testingPrint}
            className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3 text-xs font-bold rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 transition-colors border border-slate-200 dark:border-slate-700 disabled:opacity-50"
          >
            <Printer className="w-3.5 h-3.5 text-slate-500" />
            {testingPrint ? 'جاري الطباعة...' : t.testPrint}
          </button>
          <button
            type="button"
            onClick={handleTestDrawer}
            disabled={testingDrawer}
            className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3 text-xs font-bold rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 transition-colors border border-slate-200 dark:border-slate-700 disabled:opacity-50"
          >
            <Zap className="w-3.5 h-3.5 text-amber-500" />
            {testingDrawer ? 'جاري الفتح...' : t.testDrawer}
          </button>
        </div>
      </SectionCard>
    </div>
  );
};

export default InvoiceTab;
