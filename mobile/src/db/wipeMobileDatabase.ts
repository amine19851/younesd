import { ensureMobileDatabaseReady } from './migrations';

const MOBILE_DATA_TABLES = [
  'catalog_products_fts',
  'catalog_barcodes',
  'catalog_products',
  'sync_meta',
  'sync_outbox',
  'inventory_counts',
  'audit_sessions',
  'ghost_items_local',
  'po_cache',
  'mobile_receipt_drafts',
  'mobile_transfer_drafts',
  'mobile_product_edit_drafts',
  'expiring_batches_cache',
  'ocr_queue_local',
] as const;

/**
 * Atomically wipes all operational & cached SQLite tables on the mobile device
 * (used when the desktop server executes a Go-Live Reset / new dbEpoch or when
 * the user explicitly disconnects & purges the phone for a fresh shop database).
 */
export async function wipeAllMobileSqliteData(): Promise<boolean> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;

  await driver.withExclusiveTransactionAsync(async tx => {
    for (const table of MOBILE_DATA_TABLES) {
      try {
        await tx.runAsync(`DELETE FROM ${table}`);
      } catch {
        // Ignore if a table does not exist on an older test schema fixture
      }
    }
  });
  return true;
}
