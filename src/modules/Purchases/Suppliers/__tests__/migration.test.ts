import { describe, it, expect } from 'vitest';
import {
  buildSupplierDocIndex,
  computeBalanceFromDocs,
  type LedgerDocument,
} from '../utils/supplierLedger';
import { migrateDocumentSupplierIds } from '../utils/supplierMigration';
import type { ErpDocument } from '../../../../shared/types';
import type { Supplier, SupplierInvoice } from '../../../../data/procurementTypes';

describe('index + migration regressions', () => {
  it('BUG-1: الفهرسة تطابق رغم اختلاف number/string', () => {
    const docs = [
      {
        id: 'd1',
        type: 'invoice',
        supplierId: '5',
        amount: 100,
        date: '2026-06-01T00:00:00Z',
      },
    ] as LedgerDocument[];
    const idx = buildSupplierDocIndex(docs);
    expect(computeBalanceFromDocs(idx.get(String(5)) ?? [])).toBe(100);
  });

  it('BUG-3: المرتجع كمستند يُنقص الدين', () => {
    const docs: LedgerDocument[] = [
      { id: 'i1', type: 'invoice', supplierId: 's1', amount: 1000, date: '2026-06-01T00:00:00Z' },
      { id: 'r1', type: 'return', supplierId: 's1', amount: 300, date: '2026-06-05T00:00:00Z' },
    ];
    expect(computeBalanceFromDocs(docs)).toBe(700);
  });

  it('migration: تطبيع الاسم يملأ supplierId، ولا يمسّ الموجود (idempotent)', () => {
    const suppliers = [{ id: 7, name: '  Sarl Alpha ' } as Supplier];
    const docs = [
      { id: 'd1', supplierName: 'sarl alpha' },
      { id: 'd2', supplierId: '9', supplierName: 'x' },
    ] as ErpDocument[];
    const res = migrateDocumentSupplierIds(docs, suppliers);
    expect(res.migrated[0]?.supplierId).toBe('7');
    expect(res.migrated[1]?.supplierId).toBe('9');
    expect(res.changed).toBe(1);
  });

  it('migration: الاسم المكرّر لا يُربط (غامض)', () => {
    const suppliers = [
      { id: 1, name: 'Beta' },
      { id: 2, name: 'Beta' },
    ] as Supplier[];
    const docs = [{ id: 'd1', supplierName: 'beta' }] as ErpDocument[];
    const res = migrateDocumentSupplierIds(docs, suppliers);
    expect(res.migrated[0]?.supplierId).toBeUndefined();
    expect(res.ambiguousNames).toContain('beta');
  });

  it('migration: بلا مطابقة يبقى معلّقًا', () => {
    const docs = [{ id: 'd1', supplierName: 'ghost' }] as ErpDocument[];
    const res = migrateDocumentSupplierIds(docs, [{ id: 1, name: 'Real' }] as Supplier[]);
    expect(res.migrated[0]?.supplierId).toBeUndefined();
    expect(res.unmatchedNames).toContain('ghost');
  });

  it('SEC-13: يرحل بنجاح معرفات الموردين في مرتجعات وفواتير المشتريات', () => {
    const suppliers = [{ id: 'sup-cevital', name: 'سيفيتال' } as Supplier];
    const returns = [
      { id: 'ret-1', type: 'return', supplierName: 'سيفيتال', amount: 5000 },
    ] as ErpDocument[];
    const invoices = [
      { id: 'inv-1', supplierName: 'سيفيتال', totalAmount: 20000 },
    ] as unknown as SupplierInvoice[];

    const resReturns = migrateDocumentSupplierIds(returns, suppliers);
    expect(resReturns.migrated[0]?.supplierId).toBe('sup-cevital');
    expect(resReturns.changed).toBe(1);

    const resInvoices = migrateDocumentSupplierIds(invoices, suppliers);
    expect(resInvoices.migrated[0]?.supplierId).toBe('sup-cevital');
    expect(resInvoices.changed).toBe(1);
  });
});
