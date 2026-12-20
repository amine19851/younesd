import AsyncStorage from '@react-native-async-storage/async-storage';
import { ensureMobileDatabaseReady } from './migrations';

export interface PersistedOcrQueueRow {
  id: string;
  idempotency_key: string;
  mode: 'image' | 'text';
  image_base64: string | null;
  mime_type: string | null;
  invoice_text: string | null;
  created_at: number;
  last_error: string | null;
}

export async function upsertOcrQueueItemSqlite(row: {
  id: string;
  idempotencyKey: string;
  mode: 'image' | 'text';
  imageBase64?: string | null;
  mimeType?: string | null;
  text?: string | null;
  createdAt: number;
  lastError?: string | null;
}): Promise<boolean> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;
  await driver.runAsync(
    `INSERT INTO ocr_queue_local (
       id, idempotency_key, mode, image_base64, mime_type, invoice_text, created_at, last_error
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       idempotency_key = excluded.idempotency_key,
       mode = excluded.mode,
       image_base64 = COALESCE(excluded.image_base64, ocr_queue_local.image_base64),
       mime_type = excluded.mime_type,
       invoice_text = excluded.invoice_text,
       last_error = excluded.last_error`,
    [
      row.id,
      row.idempotencyKey,
      row.mode,
      row.imageBase64 ?? null,
      row.mimeType ?? null,
      row.text ?? null,
      row.createdAt,
      row.lastError ?? null,
    ]
  );
  return true;
}

export async function deleteOcrQueueItemSqlite(id: string): Promise<boolean> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;
  await driver.runAsync(`DELETE FROM ocr_queue_local WHERE id = ?`, [id]);
  return true;
}

export async function updateOcrQueueErrorSqlite(
  id: string,
  error: string | null
): Promise<boolean> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;
  await driver.runAsync(`UPDATE ocr_queue_local SET last_error = ? WHERE id = ?`, [error, id]);
  return true;
}

export async function clearOcrQueueSqlite(): Promise<boolean> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;
  await driver.runAsync(`DELETE FROM ocr_queue_local`);
  return true;
}

export async function loadOcrQueueFromSqlite(): Promise<PersistedOcrQueueRow[] | null> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return null;
  return driver.getAllAsync<PersistedOcrQueueRow>(
    `SELECT id, idempotency_key, mode, image_base64, mime_type, invoice_text, created_at, last_error
       FROM ocr_queue_local
      ORDER BY created_at ASC, id ASC`
  );
}

/**
 * Safely migrates any pre-v1.3.1 OCR drafts (which stored imageBase64 inside AsyncStorage)
 * into SQLite `ocr_queue_local` and removes the legacy key to prevent Android's 2MB CursorWindow
 * / 6MB RKStorage crash.
 */
export async function migrateLegacyAsyncOcrQueueToSqlite(
  storageKey = 'younespos-ocr-queue-storage'
): Promise<number> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return 0;

  let raw: string | null = null;
  try {
    raw = await AsyncStorage.getItem(storageKey);
  } catch {
    // If legacy AsyncStorage row already exceeded Android's 2MB CursorWindow limit,
    // purge the unreadable key so the app never enters a boot-loop crash.
    await AsyncStorage.removeItem(storageKey).catch(() => {});
    return 0;
  }
  if (!raw) return 0;

  let migrated = 0;
  try {
    const parsed = JSON.parse(raw) as {
      state?: {
        pendingDrafts?: Array<{
          id?: string;
          idempotencyKey?: string;
          mode?: 'image' | 'text';
          imageBase64?: string;
          mimeType?: string;
          text?: string;
          createdAt?: number;
          lastError?: string | null;
        }>;
      };
    };
    const drafts = parsed?.state?.pendingDrafts;
    if (Array.isArray(drafts) && drafts.length > 0) {
      await driver.withExclusiveTransactionAsync(async tx => {
        for (const d of drafts) {
          if (!d?.id || !d?.idempotencyKey) continue;
          const mode = d.mode === 'text' ? 'text' : 'image';
          if (mode === 'image' && !d.imageBase64) continue;
          if (mode === 'text' && !d.text) continue;
          await tx.runAsync(
            `INSERT OR IGNORE INTO ocr_queue_local (
               id, idempotency_key, mode, image_base64, mime_type, invoice_text, created_at, last_error
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              d.id,
              d.idempotencyKey,
              mode,
              d.imageBase64 ?? null,
              d.mimeType ?? null,
              d.text ?? null,
              Number(d.createdAt) || Date.now(),
              d.lastError ?? null,
            ]
          );
          migrated += 1;
        }
      });
    }
  } catch {
    // Ignore malformed legacy payload
  }

  await AsyncStorage.removeItem(storageKey).catch(() => {});
  return migrated;
}
