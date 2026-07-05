import type { Supplier } from '../../../../data/procurementTypes';

export const normalizeName = (x = ''): string => x.trim().normalize('NFC').toLowerCase();

export interface MigrationResult<T> {
  migrated: T[];
  ambiguousNames: string[];
  unmatchedNames: string[];
  changed: number;
}

export function buildNameIndex(suppliers: Supplier[]): Map<string, Supplier[]> {
  const byName = new Map<string, Supplier[]>();
  for (const s of suppliers) {
    const k = normalizeName(s.name);
    const arr = byName.get(k);
    if (arr) arr.push(s);
    else byName.set(k, [s]);
  }
  return byName;
}

// idempotent: لا يلمس المستندات التي تملك supplierId، ولا يربط الأسماء المكرّرة/غير المطابقة
export function migrateDocumentSupplierIds<
  T extends { supplierId?: string | number; supplierName?: string },
>(docs: T[], suppliers: Supplier[]): MigrationResult<T> {
  const byName = buildNameIndex(suppliers);
  const ambiguous = new Set<string>();
  const unmatched = new Set<string>();
  let changed = 0;

  const migrated = docs.map(d => {
    if (d.supplierId != null && String(d.supplierId) !== '') return d;

    const matches = byName.get(normalizeName(d.supplierName ?? '')) ?? [];
    if (matches.length === 1) {
      const match = matches[0];
      if (!match) return d;
      changed++;
      return { ...d, supplierId: String(match.id) };
    }

    if (matches.length > 1) ambiguous.add(d.supplierName ?? '(بلا اسم)');
    else unmatched.add(d.supplierName ?? '(بلا اسم)');

    return d;
  });

  return { migrated, ambiguousNames: [...ambiguous], unmatchedNames: [...unmatched], changed };
}
