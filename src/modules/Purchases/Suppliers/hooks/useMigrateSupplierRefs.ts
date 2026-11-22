import { useEffect, useRef } from 'react';
import { useStore, type AppState } from '../../../../store/useStore';
import { migrateDocumentSupplierIds } from '../utils/supplierMigration';
import type { ErpDocument } from '../../../../shared/types';
import type { SupplierInvoice } from '../../../../data/procurementTypes';

// يعمل مرّة واحدة بعد hydration؛ يملأ supplierId على المستندات وفواتير ومرتجعات الموردين القديمة ويحفظها.
export function useMigrateSupplierRefs() {
  const isHydrated = useStore((s: AppState) => s.isHydrated);
  const done = useRef(false);

  useEffect(() => {
    if (!isHydrated || done.current) return;
    const st = useStore.getState();
    const suppliers = st.suppliers ?? [];

    // 1. ترحيل وتصحيح معرفات الموردين في المستندات العامة (documents)
    const docs = st.documents ?? [];
    const needsDocs = docs.some(
      (d: ErpDocument) => (d.supplierId == null || d.supplierId === '') && d.supplierName
    );

    if (needsDocs) {
      const resDocs = migrateDocumentSupplierIds(docs, suppliers);
      if (resDocs.changed > 0 && typeof st.setDocuments === 'function') {
        void st.setDocuments(resDocs.migrated as ErpDocument[]);
      }
      if (resDocs.ambiguousNames.length || resDocs.unmatchedNames.length) {
        console.warn(
          '[migration:documents] مستندات بحاجة مراجعة يدوية:',
          resDocs.ambiguousNames,
          resDocs.unmatchedNames
        );
      }
    }

    // 2. ترحيل وتصحيح معرفات الموردين في مرتجعات الموردين (supplierReturns)
    const returns = st.supplierReturns ?? [];
    const needsReturns = returns.some(
      (r: ErpDocument) => (r.supplierId == null || r.supplierId === '') && r.supplierName
    );

    if (needsReturns) {
      const resReturns = migrateDocumentSupplierIds(returns, suppliers);
      if (resReturns.changed > 0 && typeof st.setSupplierReturns === 'function') {
        void st.setSupplierReturns(resReturns.migrated as ErpDocument[]);
      }
      if (resReturns.ambiguousNames.length || resReturns.unmatchedNames.length) {
        console.warn(
          '[migration:returns] مرتجعات بحاجة مراجعة يدوية:',
          resReturns.ambiguousNames,
          resReturns.unmatchedNames
        );
      }
    }

    // 3. ترحيل وتصحيح معرفات الموردين في فواتير المشتريات (supplierInvoices)
    const invoices = (st.supplierInvoices ?? []) as Array<
      SupplierInvoice & { supplierName?: string }
    >;
    const needsInvoices = invoices.some(
      i => (i.supplierId == null || i.supplierId === '') && i.supplierName
    );

    if (needsInvoices) {
      const resInvoices = migrateDocumentSupplierIds(invoices, suppliers);
      if (resInvoices.changed > 0 && typeof st.setSupplierInvoices === 'function') {
        void st.setSupplierInvoices(resInvoices.migrated as SupplierInvoice[]);
      }
      if (resInvoices.ambiguousNames.length || resInvoices.unmatchedNames.length) {
        console.warn(
          '[migration:invoices] فواتير بحاجة مراجعة يدوية:',
          resInvoices.ambiguousNames,
          resInvoices.unmatchedNames
        );
      }
    }

    done.current = true;
  }, [isHydrated]);
}
