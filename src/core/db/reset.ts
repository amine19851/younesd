import { logger } from '../../shared/utils/logger';
import { db } from '../../db/database';
import { useStore } from '../../store/useStore';
import { notify } from '../../shared/notify';

export const generateBackupData = async () => {
  const store = useStore.getState();
  const backup = {
    products: store.products,
    customers: store.customers,
    ledger: store.ledger,
    documents: store.documents,
    transactions: store.transactions,
    suppliers: store.suppliers,
    purchaseOrders: store.purchaseOrders,
    supplierInvoices: store.supplierInvoices,
    timestamp: new Date().toISOString(),
  };
  return JSON.stringify(backup, null, 2);
};

export const downloadBackup = (jsonData: string) => {
  const blob = new Blob([jsonData], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `younespos_backup_${new Date().toISOString().split('T')[0]}.json`;
  a.click();
  URL.revokeObjectURL(url);
};

export const secureFactoryReset = async () => {
  try {
    // 1. Force Backup
    const backupData = await generateBackupData();
    downloadBackup(backupData);

    // 2. Clear LocalStorage completely except maybe license info if any (we clear all for now)
    localStorage.clear();

    // 3. Delete Dexie database
    await db.delete();

    // 4. Reload page to start fresh
    window.location.reload();
  } catch (error) {
    logger.error('Factory Reset Failed:', error);
    notify.error('حدث خطأ أثناء مسح البيانات.');
  }
};
