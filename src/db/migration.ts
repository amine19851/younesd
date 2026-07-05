import { logger } from '../shared/utils/logger';
import { db } from './database';

export async function migrateFromLocalStorage() {
  // التحقق مما إذا تمت عملية الترحيل سابقاً لمنع التكرار
  if (localStorage.getItem('younes_migrated_to_dexie') === 'true') {
    return;
  }

  try {
    logger.debug('⏳ جاري ترحيل البيانات إلى قاعدة Dexie...');

    // 1. ترحيل المنتجات
    const localProducts = localStorage.getItem('younes_products');
    if (localProducts) {
      const parsed = JSON.parse(localProducts);
      if (parsed.length > 0) await db.products.bulkPut(parsed);
    }

    // 2. ترحيل الزبائن
    const localCustomers = localStorage.getItem('younes_customers');
    if (localCustomers) {
      const parsed = JSON.parse(localCustomers);
      if (parsed.length > 0) await db.customers.bulkPut(parsed);
    }

    // 3. ترحيل المبيعات (Transactions)
    const localTx = localStorage.getItem('younes_transactions');
    if (localTx) {
      const parsed = JSON.parse(localTx);
      if (parsed.length > 0) await db.transactions.bulkPut(parsed);
    }

    // 4. ترحيل القيود المحاسبية (Ledger)
    const localLedger = localStorage.getItem('younes_ledger');
    if (localLedger) {
      const parsed = JSON.parse(localLedger);
      if (parsed.length > 0) await db.ledger.bulkPut(parsed);
    }

    // 5. ترحيل الفواتير والمستندات (Documents)
    const localDocs = localStorage.getItem('younes_documents');
    if (localDocs) {
      const parsed = JSON.parse(localDocs);
      if (parsed.length > 0) await db.documents.bulkPut(parsed);
    }

    // وضع علامة النجاح لكي لا يعمل السكربت مرة أخرى
    localStorage.setItem('younes_migrated_to_dexie', 'true');
    logger.debug('✅ اكتمل الترحيل بنجاح! بياناتك الآن آمنة في IndexedDB.');
  } catch (error) {
    logger.error('❌ حدث خطأ أثناء الترحيل:', error);
  }
}
