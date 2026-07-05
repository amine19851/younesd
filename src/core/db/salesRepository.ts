import { YounesPOSDatabase } from '../../db/database';
import type { ErpDocument, LedgerEntry, Product, Customer } from '../../shared/types';

export interface SalePayload {
  syncPayload: unknown;
  newDoc: ErpDocument;
  entries: LedgerEntry[];
  productsToUpdate: Product[];
  updatedCustomer?: Customer | null;
}

/**
 * 🚀 معاملة ذرية (Atomic Transaction) لضمان حفظ كل شيء أو إلغاء كل شيء في مسار البيع
 */
export async function persistSaleAtomic(
  db: YounesPOSDatabase,
  payload: SalePayload
): Promise<void> {
  const { syncPayload, newDoc, entries, productsToUpdate, updatedCustomer } = payload;

  await db.transaction(
    'rw',
    [db.syncQueue, db.documents, db.ledger, db.products, db.customers],
    async () => {
      await db.syncQueue.put(syncPayload);
      await db.documents.add(newDoc);
      await db.ledger.bulkAdd(entries);
      await db.products.bulkPut(productsToUpdate);

      if (updatedCustomer) {
        await db.customers.put(updatedCustomer);
      }
    }
  );
}
