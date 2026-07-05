import { useEffect } from 'react';
import { useStore, type AppState } from '../../../../store/useStore';
import { initialSuppliers, initialDetailedInvoices } from '../mockData';
import type { SupplierInvoice } from '../../../../data/procurementTypes';

// يبذر بيانات mock فقط في التطوير وبعد اكتمال hydration من Dexie،
// ولا يكتب أبدًا في قاعدة بيانات إنتاج حقيقية.
export function useSeedSuppliersDev() {
  const isHydrated = useStore((s: AppState) => s.isHydrated);
  const suppliers = useStore((s: AppState) => s.suppliers);
  const setSuppliers = useStore((s: AppState) => s.setSuppliers);
  const setInvoices = useStore((s: AppState) => s.setSupplierInvoices);

  useEffect(() => {
    if (!import.meta.env.DEV) return; // إنتاج: لا شيء أبدًا
    if (!isHydrated) return; // انتظر اكتمال التحميل من Dexie
    if (suppliers.length > 0) return; // لا تدُس بيانات موجودة

    setSuppliers(initialSuppliers);
    setInvoices(initialDetailedInvoices as SupplierInvoice[]);
  }, [isHydrated, suppliers.length, setSuppliers, setInvoices]);
}
