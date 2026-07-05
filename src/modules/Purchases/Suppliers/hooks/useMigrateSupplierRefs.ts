import { useEffect, useRef } from 'react';
import { useStore, type AppState } from '../../../../store/useStore';
import { migrateDocumentSupplierIds } from '../utils/supplierMigration';
import type { ErpDocument } from '../../../../shared/types';

// يعمل مرّة واحدة بعد hydration؛ يملأ supplierId على المستندات القديمة ويحفظها.
export function useMigrateSupplierRefs() {
  const isHydrated = useStore((s: AppState) => s.isHydrated);
  const done = useRef(false);

  useEffect(() => {
    if (!isHydrated || done.current) return;
    const st = useStore.getState();
    const docs = st.documents ?? [];
    const needs = docs.some(
      (d: ErpDocument) => (d.supplierId == null || d.supplierId === '') && d.supplierName
    );

    if (!needs) {
      done.current = true;
      return;
    }

    const res = migrateDocumentSupplierIds(docs, st.suppliers ?? []);
    if (res.changed > 0 && typeof st.setDocuments === 'function') {
      st.setDocuments(res.migrated as ErpDocument[]);
    }

    if (res.ambiguousNames.length || res.unmatchedNames.length) {
      console.warn(
        '[migration] مستندات بحاجة مراجعة يدوية:',
        res.ambiguousNames,
        res.unmatchedNames
      );
    }

    done.current = true;
  }, [isHydrated]);
}
