import AsyncStorage from '@react-native-async-storage/async-storage';
import { ensureMobileDatabaseReady } from './migrations';
import { bumpOutboxRevision } from '../store/outboxUiStore';
import {
  deleteOffloadedMediaFile,
  offloadBase64ToMediaFile,
} from '../utils/mediaFileStore';

export type OutboxEventStatus = 'pending' | 'synced' | 'dead_letter';

export interface OutboxEventRecord {
  event_id: string;
  entity_type: string;
  entity_id: string;
  action: string;
  payload_json: string;
  created_at: number;
  status: OutboxEventStatus;
  retry_count: number;
  next_retry_at: number;
  last_error: string | null;
  updated_at: number;
}

export interface OutboxEnqueueInput {
  eventId: string;
  entityType: string;
  entityId: string;
  action: string;
  payload: Record<string, unknown>;
  createdAtSec?: number;
}

export interface OutboxStats {
  pending: number;
  synced: number;
  deadLetter: number;
}

export interface PersistedInventoryCountRow {
  id: string;
  session_id: string | null;
  barcode: string;
  quantity: number;
  timestamp: string;
  is_synced: number;
  dead_letter_reason: string | null;
  raw_barcode: string | null;
  note: string | null;
  location?: string | null;
  unit_resolved?: number | null;
  pack_label?: string | null;
}

export interface PersistedAuditSessionRow {
  id: string;
  name: string;
  zone: string | null;
  location: 'shop' | 'warehouse';
  count_mode: 'blind' | 'assisted';
  status: 'open' | 'submitted' | 'closed' | 'cancelled';
  started_at: number;
  submitted_at: number | null;
  closed_at: number | null;
  notes: string | null;
}

export interface PersistedGhostItemRow {
  id: string;
  barcode: string;
  session_id: string | null;
  suggested_name: string | null;
  suggested_price_cents: number | null;
  counted_quantity: number | null;
  image_base64: string | null;
  notes: string | null;
  status: string;
  created_at: number;
}

const BACKOFF_STEPS_MS = [5_000, 15_000, 45_000, 120_000, 300_000];
const MAX_PERMANENT_CLIENT_ERROR_RETRIES = 5;
const META_KEY_INVENTORY_MIGRATED = 'inventory_legacy_async_migrated_v1';

export function computeOutboxBackoffMs(retryCount: number): number {
  const idx = Math.max(0, Math.min(Math.floor(retryCount), BACKOFF_STEPS_MS.length - 1));
  return BACKOFF_STEPS_MS[idx] ?? 300_000;
}

export async function enqueueOutboxEvent(input: OutboxEnqueueInput): Promise<boolean> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;
  const nowMs = Date.now();
  const createdAt =
    typeof input.createdAtSec === 'number' && Number.isFinite(input.createdAtSec)
      ? Math.floor(input.createdAtSec)
      : Math.floor(nowMs / 1000);

  await driver.runAsync(
    `INSERT INTO sync_outbox (
       event_id, entity_type, entity_id, action, payload_json, created_at,
       status, retry_count, next_retry_at, last_error, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, 'pending', 0, 0, NULL, ?)
     ON CONFLICT(event_id) DO UPDATE SET
       entity_type = excluded.entity_type,
       entity_id = excluded.entity_id,
       action = excluded.action,
       payload_json = excluded.payload_json,
       status = 'pending',
       next_retry_at = 0,
       last_error = NULL,
       updated_at = excluded.updated_at`,
    [
      input.eventId,
      input.entityType,
      input.entityId,
      input.action,
      JSON.stringify(input.payload),
      createdAt,
      nowMs,
    ]
  );
  bumpOutboxRevision();
  return true;
}

export type OutboxEntityType =
  | 'inventory_count'
  | 'audit_session'
  | 'ghost_item'
  | 'receiving'
  | 'transfer'
  | 'product_edit';

export async function listPendingOutboxBatch(
  limit = 500,
  nowMs = Date.now(),
  options?: { ignoreBackoff?: boolean; entityTypes?: OutboxEntityType[] }
): Promise<OutboxEventRecord[]> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return [];
  const safeLimit = Math.max(1, Math.min(Math.floor(limit), 500));
  const types = Array.isArray(options?.entityTypes) && options.entityTypes.length > 0
    ? options.entityTypes
    : null;
  const typeClause = types
    ? ` AND entity_type IN (${types.map(() => '?').join(', ')})`
    : '';
  const typeParams: Array<string | number> = types ? [...types] : [];

  if (options?.ignoreBackoff) {
    return driver.getAllAsync<OutboxEventRecord>(
      `SELECT * FROM sync_outbox
        WHERE status = 'pending'${typeClause}
        ORDER BY created_at ASC, event_id ASC
        LIMIT ?`,
      [...typeParams, safeLimit]
    );
  }
  return driver.getAllAsync<OutboxEventRecord>(
    `SELECT * FROM sync_outbox
      WHERE status = 'pending' AND next_retry_at <= ?${typeClause}
      ORDER BY created_at ASC, event_id ASC
      LIMIT ?`,
    [nowMs, ...typeParams, safeLimit]
  );
}

/**
 * Returns event_ids currently delayed by exponential backoff (`next_retry_at > nowMs`) or
 * already quarantined in `dead_letter`, so in-memory scannedItems & image ghosts respect
 * retry scheduling and permanent dead-letter isolation.
 */
export async function getRetryBlockedOutboxIds(
  nowMs = Date.now(),
  options?: { ignoreBackoff?: boolean }
): Promise<{ backoffIds: Set<string>; deadLetterIds: Map<string, string> }> {
  const backoffIds = new Set<string>();
  const deadLetterIds = new Map<string, string>();
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return { backoffIds, deadLetterIds };

  const rows = await driver.getAllAsync<{
    event_id: string;
    status: string;
    next_retry_at: number;
    last_error: string | null;
  }>(
    `SELECT event_id, status, next_retry_at, last_error
       FROM sync_outbox
      WHERE status = 'dead_letter' OR (status = 'pending' AND next_retry_at > ?)`,
    [nowMs]
  );

  for (const r of rows) {
    if (r.status === 'dead_letter') {
      deadLetterIds.set(r.event_id, r.last_error || 'تم عزل الحدث بعد تكرار فشل الرفع');
    } else if (!options?.ignoreBackoff && Number(r.next_retry_at) > nowMs) {
      backoffIds.add(r.event_id);
    }
  }
  return { backoffIds, deadLetterIds };
}

export async function markOutboxEventsSynced(eventIds: string[]): Promise<boolean> {
  if (eventIds.length === 0) return true;
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;
  const nowMs = Date.now();
  await driver.withExclusiveTransactionAsync(async tx => {
    for (const id of eventIds) {
      await tx.runAsync(
        `UPDATE sync_outbox
            SET status = 'synced', last_error = NULL, next_retry_at = 0, updated_at = ?
          WHERE event_id = ?`,
        [nowMs, id]
      );
    }
    // Bound synced outbox history to the newest 500 rows so mobile SQLite never grows unboundedly
    await tx.runAsync(
      `DELETE FROM sync_outbox
        WHERE status = 'synced'
          AND event_id NOT IN (
            SELECT event_id FROM sync_outbox
             WHERE status = 'synced'
             ORDER BY updated_at DESC, event_id DESC
             LIMIT 500
          )`
    );
  });
  bumpOutboxRevision();
  return true;
}

export async function deletePendingOutboxEvents(eventIds: string[]): Promise<boolean> {
  if (eventIds.length === 0) return true;
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;
  await driver.withExclusiveTransactionAsync(async tx => {
    for (const id of eventIds) {
      await tx.runAsync(`DELETE FROM sync_outbox WHERE event_id = ? AND status = 'pending'`, [id]);
    }
  });
  bumpOutboxRevision();
  return true;
}

export async function markOutboxEventsRetryDetailed(
  eventIds: string[],
  errorMessage: string,
  nowMs = Date.now(),
  options?: { isPermanentClientError?: boolean }
): Promise<{ ok: boolean; deadLetteredIds: string[] }> {
  if (eventIds.length === 0) return { ok: true, deadLetteredIds: [] };
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return { ok: false, deadLetteredIds: [] };

  const deadLetteredIds: string[] = [];
  await driver.withExclusiveTransactionAsync(async tx => {
    for (const id of eventIds) {
      const existing = await tx.getFirstAsync<{ retry_count: number }>(
        'SELECT retry_count FROM sync_outbox WHERE event_id = ?',
        [id]
      );
      const nextRetryCount = Number(existing?.retry_count ?? 0) + 1;
      if (options?.isPermanentClientError && nextRetryCount >= MAX_PERMANENT_CLIENT_ERROR_RETRIES) {
        await tx.runAsync(
          `UPDATE sync_outbox
              SET status = 'dead_letter',
                  retry_count = ?,
                  next_retry_at = 0,
                  last_error = ?,
                  updated_at = ?
            WHERE event_id = ? AND status = 'pending'`,
          [nextRetryCount, errorMessage, nowMs, id]
        );
        deadLetteredIds.push(id);
        continue;
      }
      const delayMs = computeOutboxBackoffMs(nextRetryCount - 1);
      await tx.runAsync(
        `UPDATE sync_outbox
            SET status = 'pending',
                retry_count = ?,
                next_retry_at = ?,
                last_error = ?,
                updated_at = ?
          WHERE event_id = ? AND status = 'pending'`,
        [nextRetryCount, nowMs + delayMs, errorMessage, nowMs, id]
      );
    }
  });
  if (deadLetteredIds.length > 0) {
    bumpOutboxRevision();
  }
  return { ok: true, deadLetteredIds };
}

export async function markOutboxEventsRetry(
  eventIds: string[],
  errorMessage: string,
  nowMs = Date.now(),
  options?: { isPermanentClientError?: boolean }
): Promise<boolean> {
  const res = await markOutboxEventsRetryDetailed(eventIds, errorMessage, nowMs, options);
  return res.ok;
}

export async function markOutboxEventDeadLetter(
  eventId: string,
  errorMessage: string
): Promise<boolean> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;
  const nowMs = Date.now();
      await driver.runAsync(
        `UPDATE sync_outbox
        SET status = 'dead_letter', last_error = ?, updated_at = ?
      WHERE event_id = ?`,
        [errorMessage, nowMs, eventId]
      );
      bumpOutboxRevision();
      return true;
}

export async function retryDeadLetterOutboxEvent(
  oldEventId: string,
  newEventId: string
): Promise<boolean> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;
  const existing = await driver.getFirstAsync<OutboxEventRecord>(
    'SELECT * FROM sync_outbox WHERE event_id = ?',
    [oldEventId]
  );
  if (!existing) return false;
  const nowMs = Date.now();
  await driver.withExclusiveTransactionAsync(async tx => {
    await tx.runAsync('DELETE FROM sync_outbox WHERE event_id = ?', [oldEventId]);
    await tx.runAsync(
      `INSERT INTO sync_outbox (
         event_id, entity_type, entity_id, action, payload_json, created_at,
         status, retry_count, next_retry_at, last_error, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, 'pending', 0, 0, NULL, ?)`,
      [
        newEventId,
        existing.entity_type,
        existing.entity_id,
        existing.action,
        existing.payload_json,
        Math.floor(nowMs / 1000),
        nowMs,
      ]
    );
  });
  return true;
}

export async function listDeadLetterOutboxEvents(): Promise<OutboxEventRecord[]> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return [];
  return driver.getAllAsync<OutboxEventRecord>(
    "SELECT * FROM sync_outbox WHERE status = 'dead_letter' ORDER BY updated_at DESC"
  );
}

export async function deleteDeadLetterOutboxEvent(eventId: string): Promise<boolean> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;
  await driver.runAsync(
    "DELETE FROM sync_outbox WHERE event_id = ? AND status = 'dead_letter'",
    [eventId]
  );
  bumpOutboxRevision();
  return true;
}

export async function getOutboxStats(): Promise<OutboxStats | null> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return null;
  const rows = await driver.getAllAsync<{ status: OutboxEventStatus; cnt: number }>(
    'SELECT status, COUNT(*) AS cnt FROM sync_outbox GROUP BY status'
  );
  const stats: OutboxStats = { pending: 0, synced: 0, deadLetter: 0 };
  for (const row of rows) {
    if (row.status === 'pending') stats.pending = Number(row.cnt ?? 0);
    else if (row.status === 'synced') stats.synced = Number(row.cnt ?? 0);
    else if (row.status === 'dead_letter') stats.deadLetter = Number(row.cnt ?? 0);
  }
  return stats;
}

export async function getWarehouseOutboxPendingCount(): Promise<number> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return 0;
  const row = await driver.getFirstAsync<{ cnt: number }>(
    `SELECT COUNT(*) AS cnt
       FROM sync_outbox
      WHERE entity_type IN ('receiving', 'transfer', 'product_edit')
        AND status IN ('pending', 'dead_letter')`
  );
  return Number(row?.cnt ?? 0);
}

export async function upsertInventoryCountSqlite(item: {
  id: string;
  sessionId?: string | null;
  barcode: string;
  quantity: number;
  timestamp: string;
  isSynced: boolean;
  deadLetterReason?: string;
  rawBarcode?: string;
  note?: string;
  location?: 'shop' | 'warehouse';
  unitResolved?: boolean;
  packLabel?: string;
}): Promise<boolean> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;
  await driver.runAsync(
    `INSERT INTO inventory_counts
       (id, session_id, barcode, quantity, timestamp, is_synced, dead_letter_reason, raw_barcode, note, location, unit_resolved, pack_label)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       session_id = excluded.session_id,
       barcode = excluded.barcode,
       quantity = excluded.quantity,
       timestamp = excluded.timestamp,
       is_synced = excluded.is_synced,
       dead_letter_reason = excluded.dead_letter_reason,
       raw_barcode = excluded.raw_barcode,
       note = excluded.note,
       location = excluded.location,
       unit_resolved = excluded.unit_resolved,
       pack_label = excluded.pack_label`,
    [
      item.id,
      item.sessionId ?? null,
      item.barcode,
      item.quantity,
      item.timestamp,
      item.isSynced ? 1 : 0,
      item.deadLetterReason ?? null,
      item.rawBarcode ?? null,
      item.note ?? null,
      item.location === 'warehouse' ? 'warehouse' : 'shop',
      item.unitResolved ? 1 : 0,
      item.packLabel ?? null,
    ]
  );
  return true;
}

export async function deleteInventoryCountSqlite(id: string): Promise<boolean> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;
  await driver.runAsync('DELETE FROM inventory_counts WHERE id = ?', [id]);
  return true;
}

export async function upsertGhostItemSqlite(g: {
  id: string;
  barcode: string;
  sessionId?: string | null;
  suggestedName?: string | null;
  suggestedPriceCents?: number | null;
  countedQuantity?: number | null;
  imageBase64?: string | null;
  notes?: string | null;
  status: string;
  createdAt: number;
}): Promise<boolean> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;
  const persistedImage = g.imageBase64
    ? await offloadBase64ToMediaFile(g.imageBase64, `ghost_${g.id}`)
    : null;
  await driver.runAsync(
    `INSERT INTO ghost_items_local
       (id, barcode, session_id, suggested_name, suggested_price_cents, counted_quantity, image_base64, notes, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       barcode = excluded.barcode,
       session_id = excluded.session_id,
       suggested_name = excluded.suggested_name,
       suggested_price_cents = excluded.suggested_price_cents,
       counted_quantity = excluded.counted_quantity,
       image_base64 = excluded.image_base64,
       notes = excluded.notes,
       status = excluded.status`,
    [
      g.id,
      g.barcode,
      g.sessionId ?? null,
      g.suggestedName ?? null,
      typeof g.suggestedPriceCents === 'number' ? Math.round(g.suggestedPriceCents) : null,
      typeof g.countedQuantity === 'number' ? Number(g.countedQuantity.toFixed(3)) : null,
      persistedImage,
      g.notes ?? null,
      g.status || 'pending',
      Math.floor(g.createdAt),
    ]
  );
  return true;
}

export async function markGhostItemsSyncedSqlite(ids: string[]): Promise<boolean> {
  if (ids.length === 0) return true;
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;
  const toDeleteFiles: string[] = [];
  await driver.withExclusiveTransactionAsync(async tx => {
    for (const id of ids) {
      const existing = await tx
        .getFirstAsync<{ image_base64: string | null }>(
          'SELECT image_base64 FROM ghost_items_local WHERE id = ?',
          [id]
        )
        .catch(() => null);
      if (existing?.image_base64) {
        toDeleteFiles.push(existing.image_base64);
      }
      await tx.runAsync(
        `UPDATE ghost_items_local SET status = 'synced', image_base64 = NULL WHERE id = ?`,
        [id]
      );
    }
  });
  for (const ref of toDeleteFiles) {
    await deleteOffloadedMediaFile(ref);
  }
  return true;
}

export async function syncInventoryCountsToSqlite(
  items: Array<{
    id: string;
    sessionId?: string | null;
    barcode: string;
    quantity: number;
    timestamp: string;
    isSynced: boolean;
    deadLetterReason?: string;
    rawBarcode?: string;
    note?: string;
    location?: 'shop' | 'warehouse';
    unitResolved?: boolean;
    packLabel?: string;
  }>
): Promise<boolean> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;
  await driver.withExclusiveTransactionAsync(async tx => {
    if (items.length === 0) {
      await tx.runAsync('DELETE FROM inventory_counts');
      return;
    }

    const existingRows = await tx.getAllAsync<{
      id: string;
      quantity: number;
      is_synced: number;
      dead_letter_reason: string | null;
      timestamp: string;
    }>('SELECT id, quantity, is_synced, dead_letter_reason, timestamp FROM inventory_counts');
    const existingById = new Map(existingRows.map(r => [r.id, r]));
    const nextIds = new Set(items.map(i => i.id));

    for (const oldRow of existingRows) {
      if (!nextIds.has(oldRow.id)) {
        await tx.runAsync('DELETE FROM inventory_counts WHERE id = ?', [oldRow.id]);
      }
    }

    for (const item of items) {
      const prev = existingById.get(item.id);
      const nextSynced = item.isSynced ? 1 : 0;
      const nextDead = item.deadLetterReason ?? null;
      if (
        prev &&
        Math.abs(Number(prev.quantity) - Number(item.quantity)) < 1e-6 &&
        prev.is_synced === nextSynced &&
        (prev.dead_letter_reason ?? null) === nextDead &&
        prev.timestamp === item.timestamp
      ) {
        continue;
      }
      await tx.runAsync(
        `INSERT INTO inventory_counts
           (id, session_id, barcode, quantity, timestamp, is_synced, dead_letter_reason, raw_barcode, note, location, unit_resolved, pack_label)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           session_id = excluded.session_id,
           barcode = excluded.barcode,
           quantity = excluded.quantity,
           timestamp = excluded.timestamp,
           is_synced = excluded.is_synced,
           dead_letter_reason = excluded.dead_letter_reason,
           raw_barcode = excluded.raw_barcode,
           note = excluded.note,
           location = excluded.location,
           unit_resolved = excluded.unit_resolved,
           pack_label = excluded.pack_label`,
        [
          item.id,
          item.sessionId ?? null,
          item.barcode,
          item.quantity,
          item.timestamp,
          nextSynced,
          nextDead,
          item.rawBarcode ?? null,
          item.note ?? null,
          item.location === 'warehouse' ? 'warehouse' : 'shop',
          item.unitResolved ? 1 : 0,
          item.packLabel ?? null,
        ]
      );
    }
  });
  return true;
}

export async function saveAuditSessionsToSqlite(
  sessions: Array<{
    id: string;
    name: string;
    zone?: string | null;
    location: 'shop' | 'warehouse';
    countMode: 'blind' | 'assisted';
    status: 'open' | 'submitted' | 'closed' | 'cancelled';
    startedAt: number;
    submittedAt?: number | null;
    closedAt?: number | null;
    notes?: string | null;
  }>
): Promise<boolean> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;
  await driver.withExclusiveTransactionAsync(async tx => {
    await tx.runAsync('DELETE FROM audit_sessions');
    for (const sess of sessions) {
      await tx.runAsync(
        `INSERT INTO audit_sessions
           (id, name, zone, location, count_mode, status, started_at, submitted_at, closed_at, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          sess.id,
          sess.name,
          sess.zone ?? null,
          sess.location === 'warehouse' ? 'warehouse' : 'shop',
          sess.countMode === 'assisted' ? 'assisted' : 'blind',
          sess.status || 'open',
          Math.floor(sess.startedAt),
          sess.submittedAt ? Math.floor(sess.submittedAt) : null,
          sess.closedAt ? Math.floor(sess.closedAt) : null,
          sess.notes ?? null,
        ]
      );
    }
  });
  return true;
}

export async function loadAuditSessionsFromSqlite(): Promise<PersistedAuditSessionRow[] | null> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return null;
  return driver.getAllAsync<PersistedAuditSessionRow>(
    'SELECT * FROM audit_sessions ORDER BY started_at DESC'
  );
}

export async function saveGhostItemsToSqlite(
  items: Array<{
    id: string;
    barcode: string;
    sessionId?: string | null;
    suggestedName?: string | null;
    suggestedPriceCents?: number | null;
    countedQuantity?: number | null;
    imageBase64?: string | null;
    notes?: string | null;
    status: string;
    createdAt: number;
  }>
): Promise<boolean> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;
  const prepared = await Promise.all(
    items.map(async g => ({
      ...g,
      persistedImage: g.imageBase64
        ? await offloadBase64ToMediaFile(g.imageBase64, `ghost_${g.id}`)
        : null,
    }))
  );
  await driver.withExclusiveTransactionAsync(async tx => {
    await tx.runAsync('DELETE FROM ghost_items_local');
    for (const g of prepared) {
      await tx.runAsync(
        `INSERT INTO ghost_items_local
           (id, barcode, session_id, suggested_name, suggested_price_cents, counted_quantity, image_base64, notes, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          g.id,
          g.barcode,
          g.sessionId ?? null,
          g.suggestedName ?? null,
          typeof g.suggestedPriceCents === 'number' ? Math.round(g.suggestedPriceCents) : null,
          typeof g.countedQuantity === 'number' ? Number(g.countedQuantity.toFixed(3)) : null,
          g.persistedImage,
          g.notes ?? null,
          g.status || 'pending',
          Math.floor(g.createdAt),
        ]
      );
    }
  });
  return true;
}

export async function loadGhostItemsFromSqlite(): Promise<PersistedGhostItemRow[] | null> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return null;
  return driver.getAllAsync<PersistedGhostItemRow>(
    'SELECT * FROM ghost_items_local ORDER BY created_at DESC'
  );
}

export async function loadInventoryCountsFromSqlite(): Promise<
  PersistedInventoryCountRow[] | null
> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return null;
  return driver.getAllAsync<PersistedInventoryCountRow>(
    'SELECT * FROM inventory_counts ORDER BY timestamp ASC'
  );
}

export async function migrateLegacyAsyncInventoryToSqlite(
  storageKey = 'pos-inventory-storage'
): Promise<{ migrated: boolean; count: number }> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return { migrated: false, count: 0 };

  const already = await driver.getFirstAsync<{ value: string }>(
    'SELECT value FROM sync_meta WHERE key = ?',
    [META_KEY_INVENTORY_MIGRATED]
  );
  if (already?.value === '1') {
    return { migrated: false, count: 0 };
  }

  let items: Array<{
    id: string;
    barcode: string;
    quantity: number;
    timestamp: string;
    isSynced: boolean;
  }> = [];

  try {
    const raw = await AsyncStorage.getItem(storageKey);
    if (raw) {
      const parsed = JSON.parse(raw) as {
        state?: {
          scannedItems?: Array<{
            id: string;
            barcode: string;
            quantity: number;
            timestamp: string;
            isSynced: boolean;
          }>;
        };
      };
      if (Array.isArray(parsed?.state?.scannedItems)) {
        items = parsed.state.scannedItems;
      }
    }
  } catch {
    return { migrated: false, count: 0 };
  }

  await driver.withExclusiveTransactionAsync(async tx => {
    for (const item of items) {
      if (!item?.id || !item?.barcode) continue;
      await tx.runAsync(
        `INSERT OR IGNORE INTO inventory_counts
           (id, session_id, barcode, quantity, timestamp, is_synced, dead_letter_reason, raw_barcode, note)
         VALUES (?, NULL, ?, ?, ?, ?, NULL, NULL, NULL)`,
        [
          item.id,
          item.barcode,
          Number(item.quantity) || 0,
          item.timestamp || new Date().toISOString(),
          item.isSynced ? 1 : 0,
        ]
      );
    }
    await tx.runAsync(
      'INSERT INTO sync_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      [META_KEY_INVENTORY_MIGRATED, '1']
    );
  });

  return { migrated: items.length > 0, count: items.length };
}
