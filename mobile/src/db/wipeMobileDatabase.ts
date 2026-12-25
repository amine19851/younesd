import { ensureMobileDatabaseReady } from './migrations';
import { bumpOutboxRevision } from '../store/outboxUiStore';
import { deleteOffloadedMediaFile } from '../utils/mediaFileStore';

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

  const mediaRefsToDelete: string[] = [];
  for (const tbl of ['ocr_queue_local', 'ghost_items_local'] as const) {
    const rows = await driver
      .getAllAsync<{ image_base64: string | null }>(
        `SELECT image_base64 FROM ${tbl} WHERE image_base64 IS NOT NULL`
      )
      .catch(() => []);
    for (const r of rows) {
      if (r.image_base64) mediaRefsToDelete.push(r.image_base64);
    }
  }

  await driver.withExclusiveTransactionAsync(async tx => {
    for (const table of MOBILE_DATA_TABLES) {
      try {
        await tx.runAsync(`DELETE FROM ${table}`);
      } catch {
        // Ignore if a table does not exist on an older test schema fixture
      }
    }
  });

  for (const ref of mediaRefsToDelete) {
    await deleteOffloadedMediaFile(ref);
  }

  try {
    await driver.execAsync('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch {
    // Non-fatal on drivers that disallow PRAGMA inside certain states
  }
  bumpOutboxRevision();
  return true;
}
