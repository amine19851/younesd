import React from 'react';
import { Receipt, Printer } from 'lucide-react';
import type { StoreForm, PaperSize } from '../types';
import type { TranslationDict } from '../i18n';
import { SectionCard, Field, TextInput, Toggle, inputCls } from '../components/SettingsUI';

interface InvoiceTabProps {
  form: StoreForm;
  set: <K extends keyof StoreForm>(key: K, value: StoreForm[K]) => void;
  t: TranslationDict;
}

export const InvoiceTab: React.FC<InvoiceTabProps> = ({ form, set, t }) => {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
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
  );
};

export default InvoiceTab;
