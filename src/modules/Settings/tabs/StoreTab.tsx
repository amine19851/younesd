import React from 'react';
import { Building2, Store } from 'lucide-react';
import type { StoreForm } from '../types';
import type { TranslationDict } from '../i18n';
import { SectionCard, Field, TextInput } from '../components/SettingsUI';

interface StoreTabProps {
  form: StoreForm;
  set: <K extends keyof StoreForm>(key: K, value: StoreForm[K]) => void;
  t: TranslationDict;
}

export const StoreTab: React.FC<StoreTabProps> = ({ form, set, t }) => {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <SectionCard icon={Building2} title={t.tabs.store}>
        <Field label={t.storeName}>
          <TextInput
            value={form.storeName}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => set('storeName', e.target.value)}
          />
        </Field>
        <Field label={t.storePhone}>
          <TextInput
            value={form.storePhone}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => set('storePhone', e.target.value)}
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
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => set('taxId', e.target.value)}
            dir="ltr"
          />
        </Field>
      </SectionCard>
    </div>
  );
};

export default StoreTab;
