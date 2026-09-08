import React from 'react';
import { PackageCheck, Barcode } from 'lucide-react';
import type { StoreForm } from '../types';
import type { TranslationDict } from '../i18n';
import { SectionCard, Field, TextInput, Toggle } from '../components/SettingsUI';

interface InventoryTabProps {
  form: StoreForm;
  set: <K extends keyof StoreForm>(key: K, value: StoreForm[K]) => void;
  allowNegativeStock: boolean;
  setAllowNegativeStock: (v: boolean) => void;
  t: TranslationDict;
}

export const InventoryTab: React.FC<InventoryTabProps> = ({
  form,
  set,
  allowNegativeStock,
  setAllowNegativeStock,
  t,
}) => {
  return (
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
  );
};

export default InventoryTab;
