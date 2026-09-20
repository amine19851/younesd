import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../../../db/database';
import { useStore } from '../../useStore';
import { ErpDocument } from '../../../shared/types';

describe('offline treasury and procurement slices', () => {
  beforeEach(async () => {
    await db.documents.clear();
  });

  it('does not delete unrelated document types when writing supplier returns to the shared documents table', async () => {
    await db.documents.bulkPut([
      {
        id: 'sale-1',
        type: 'sale',
        date: '2026-09-20',
        amount: 100,
      } as ErpDocument,
    ]);

    const { setSupplierReturns } = useStore.getState();

    await setSupplierReturns([
      {
        id: 'return-1',
        type: 'supplier_return',
        date: '2026-09-20',
        amount: 50,
      } as ErpDocument,
    ]);

    const saleStillExists = await db.documents.get('sale-1' as unknown as number);
    expect(saleStillExists).toBeDefined();
    expect(saleStillExists?.id).toBe('sale-1');

    const returnDoc = await db.documents.get('return-1' as unknown as number);
    expect(returnDoc).toBeDefined();
    expect(returnDoc?.type).toBe('supplier_return');
  });
});
