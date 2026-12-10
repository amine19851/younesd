import type { Table } from 'dexie';
import { db } from './database';
import type { Product, Customer } from '../shared/types';
import { parseProduct, parseCustomer } from '../shared/utils/parseProduct';
import { logger } from '../shared/utils/logger';

export interface ReconcileOptions<T = unknown> {
  entityName?: string;
  isPartial?: boolean;
  validateItem?: (item: unknown) => boolean;
  transformItem?: (item: unknown) => T;
  insertMode?: 'bulkAdd' | 'bulkPut';
}

export interface ReconcileResult<T = unknown> {
  success: boolean;
  reason?: string;
  count?: number;
  items?: T[];
  error?: unknown;
}

const OFFLINE_ID_PREFIXES = [
  'tmp_',
  'TMP-',
  'PO-tmp_',
  'cust-offline-',
  'DOC-SALE-',
  'DOC-RET-',
  'DOC-SPAY-',
  'DOC-PAY-',
  'PAY-',
  'led-local-',
  'local_',
];

export function isPendingOfflineId(id: unknown): boolean {
  if (typeof id !== 'string') return false;
  if (id.includes('tmp_')) return true;
  return OFFLINE_ID_PREFIXES.some(prefix => id.startsWith(prefix));
}

/**
 * Validates that an entity id is either a positive finite number or a non-empty string.
 */
export function isValidEntityId(id: unknown): boolean {
  if (typeof id === 'number') {
    return Number.isFinite(id) && !Number.isNaN(id) && id > 0;
  }
  if (typeof id === 'string') {
    return id.trim().length > 0;
  }
  return false;
}

/**
 * Validates that a row is a non-null object with a valid id property.
 */
export function isValidEntityRow(row: unknown): boolean {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
  const record = row as Record<string, unknown>;
  return 'id' in record && isValidEntityId(record.id);
}

/**
 * Collects entity IDs referenced by active outbox items so optimistic local
 * mutations (e.g. deducted stock or customer debt) are not overwritten before
 * the outbox flushes cleanly to the server.
 */
async function collectPendingOutboxEntityIds(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  dexieInstance: any,
  entityName: string
): Promise<Set<string>> {
  const lockedIds = new Set<string>();
  try {
    if (!dexieInstance?.outbox || typeof dexieInstance.outbox.where !== 'function') {
      return lockedIds;
    }
    const activeItems = await dexieInstance.outbox
      .where('status')
      .anyOf('pending', 'failed', 'inflight')
      .toArray();
    for (const op of activeItems) {
      const payload = op?.payload;
      if (!payload || typeof payload !== 'object') continue;
      if (entityName === 'products') {
        if (payload.id !== undefined && payload.id !== null) lockedIds.add(String(payload.id));
        if (payload.productId !== undefined && payload.productId !== null)
          lockedIds.add(String(payload.productId));
        if (Array.isArray(payload.cart)) {
          for (const item of payload.cart) {
            if (item?.id !== undefined && item?.id !== null) lockedIds.add(String(item.id));
            if (item?.productId !== undefined && item?.productId !== null)
              lockedIds.add(String(item.productId));
          }
        }
        if (Array.isArray(payload.products)) {
          for (const p of payload.products) {
            if (p?.id !== undefined && p?.id !== null) lockedIds.add(String(p.id));
            if (p?.productId !== undefined && p?.productId !== null)
              lockedIds.add(String(p.productId));
          }
        }
        if (Array.isArray(payload.items)) {
          for (const item of payload.items) {
            if (item?.id !== undefined && item?.id !== null) lockedIds.add(String(item.id));
            if (item?.productId !== undefined && item?.productId !== null)
              lockedIds.add(String(item.productId));
          }
        }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const detailsItems = (payload as any)?.details?.items;
        if (Array.isArray(detailsItems)) {
          for (const item of detailsItems) {
            if (item?.id !== undefined && item?.id !== null) lockedIds.add(String(item.id));
            if (item?.productId !== undefined && item?.productId !== null)
              lockedIds.add(String(item.productId));
          }
        }
      } else if (entityName === 'customers') {
        if (payload.id !== undefined && payload.id !== null) lockedIds.add(String(payload.id));
        if (payload.customerId !== undefined && payload.customerId !== null)
          lockedIds.add(String(payload.customerId));
        const match = String(op?.endpoint || '').match(/\/api\/customers\/([^/]+)/);
        if (match?.[1]) lockedIds.add(match[1]);
      }
    }
  } catch {
    // Non-fatal in minimal test mocks without outbox table
  }
  return lockedIds;
}

function areReconcileValuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== typeof b) return false;
  if (typeof a !== 'object') return false;

  if (a instanceof Date || b instanceof Date) {
    return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  }

  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!areReconcileValuesEqual(a[i], b[i])) return false;
    }
    return true;
  }

  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keysA = Object.keys(objA);
  const keysB = Object.keys(objB);
  if (keysA.length !== keysB.length) return false;

  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(objB, key)) return false;
    if (!areReconcileValuesEqual(objA[key], objB[key])) return false;
  }
  return true;
}

/**
 * Reconciles a local Dexie table with server data in an atomic all-or-nothing transaction.
 * Uses incremental diffing (bulkDelete + bulkAdd/bulkPut) when existing rows are present
 * instead of clearing and re-indexing the full table on every sync.
 *
 * SAFETY GUARDS — will NOT purge and will log console.warn when:
 * 1. The fetch failed, timed out, was offline, or returned non-2xx (null/undefined/Error/error object).
 * 2. The response is marked as partial or paginated.
 * 3. The response is not an array.
 * 4. Any row fails shape validation (each row must have a valid id).
 * 5. The response is empty (0 items) while the local table is non-empty (suspicious).
 */
export async function reconcileTable<T, Key>(
  table: Table<T, Key> | undefined,
  data: unknown,
  options?: ReconcileOptions<T>
): Promise<ReconcileResult<T>> {
  const entityName = options?.entityName || table?.name || 'table';

  if (!table) {
    const msg = `[Reconcile] ${entityName} purge skipped: table is undefined or unavailable.`;
    console.warn(msg);
    logger.warn(msg);
    return { success: false, reason: 'TABLE_UNAVAILABLE' };
  }

  // Guard 1: Fetch failed, timed out, offline, or returned non-2xx
  if (
    data === null ||
    data === undefined ||
    data instanceof Error ||
    (typeof data === 'object' &&
      ('error' in data || ('ok' in data && (data as { ok?: boolean }).ok === false))) ||
    (typeof Response !== 'undefined' && data instanceof Response && !data.ok)
  ) {
    const msg = `[Reconcile] ${entityName} purge skipped: fetch failed, timed out, offline, or returned non-2xx.`;
    console.warn(msg);
    logger.warn(msg);
    return { success: false, reason: 'FETCH_FAILED' };
  }

  // Guard 2: Paginated or partial response
  if (
    options?.isPartial === true ||
    (typeof data === 'object' &&
      data !== null &&
      !Array.isArray(data) &&
      (('page' in data && 'totalPages' in data) || 'hasMore' in data || 'nextCursor' in data))
  ) {
    const msg = `[Reconcile] ${entityName} purge skipped: response is paginated or partial.`;
    console.warn(msg);
    logger.warn(msg);
    return { success: false, reason: 'PAGINATED_OR_PARTIAL' };
  }

  // Guard 3: Response is not an array
  if (!Array.isArray(data)) {
    const msg = `[Reconcile] ${entityName} purge skipped: response is not an array.`;
    console.warn(msg);
    logger.warn(msg);
    return { success: false, reason: 'NOT_AN_ARRAY' };
  }

  // Guard 4: Shape validation (each row must have a valid id)
  const validator = options?.validateItem || isValidEntityRow;
  for (let i = 0; i < data.length; i++) {
    const row = data[i];
    if (!validator(row)) {
      const msg = `[Reconcile] ${entityName} purge skipped: item at index ${i} failed shape validation (each row must have a valid id).`;
      console.warn(msg);
      logger.warn(msg);
      return { success: false, reason: 'SHAPE_VALIDATION_FAILED' };
    }
  }

  // Guard 5: Empty response while local table is non-empty (suspicious wipe attempt)
  const localCount = typeof table.count === 'function' ? await table.count() : 0;
  if (data.length === 0 && localCount > 0) {
    const msg = `[Reconcile] ${entityName} purge skipped: server returned 0 items but local table has ${localCount} items (suspicious).`;
    console.warn(msg);
    logger.warn(msg);
    return { success: false, reason: 'SUSPICIOUS_EMPTY_RESPONSE' };
  }

  // Prepare items for insertion (deduplicated by string id)
  const transform = options?.transformItem || ((x: unknown) => x as T);
  const itemsToInsertRaw = data.map(transform);
  const dedupedServerMap = new Map<string, T>();
  for (const item of itemsToInsertRaw) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const idKey = String((item as any)?.id ?? '');
    dedupedServerMap.set(idKey, item);
  }
  const itemsToInsert = Array.from(dedupedServerMap.values());
  let reconciledItems: T[] = itemsToInsert;

  // Atomic transaction: all-or-nothing
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const dexieInstance = (table as any).db || db;
  const lockedOutboxIds = await collectPendingOutboxEntityIds(dexieInstance, entityName);

  try {
    const executePurge = async () => {
      const localItems = typeof table.toArray === 'function' ? await table.toArray() : [];
      const localById = new Map<string, T>();
      for (const it of localItems) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        localById.set(String((it as any)?.id ?? ''), it);
      }

      const pendingOfflineItems = localItems.filter(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (it: any) => isPendingOfflineId(it?.id) || lockedOutboxIds.has(String(it?.id ?? ''))
      );

      // If an entity has an active un-flushed outbox mutation, keep local optimistic state over stale server snapshot
      const mergedMap = new Map<string, T>();
      for (const serverItem of itemsToInsert) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const idStr = String((serverItem as any)?.id ?? '');
        if (lockedOutboxIds.has(idStr) && localById.has(idStr)) {
          mergedMap.set(idStr, localById.get(idStr)!);
        } else {
          mergedMap.set(idStr, serverItem);
        }
      }
      for (const pendingItem of pendingOfflineItems) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const idStr = String((pendingItem as any)?.id ?? '');
        if (!mergedMap.has(idStr)) {
          mergedMap.set(idStr, pendingItem);
        }
      }

      const combined = Array.from(mergedMap.values());
      reconciledItems = combined;

      const canIncrementalDiff =
        localItems.length > 0 &&
        typeof table.bulkDelete === 'function' &&
        typeof table.bulkPut === 'function';

      if (canIncrementalDiff) {
        const idsToDelete: Key[] = [];
        for (const [idStr, localItem] of localById.entries()) {
          if (!mergedMap.has(idStr)) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            idsToDelete.push((localItem as any)?.id as Key);
          }
        }

        const newItems: T[] = [];
        const updatedItems: T[] = [];
        for (const [idStr, targetItem] of mergedMap.entries()) {
          const existing = localById.get(idStr);
          if (!existing) {
            newItems.push(targetItem);
          } else if (!areReconcileValuesEqual(existing, targetItem)) {
            updatedItems.push(targetItem);
          }
        }

        if (idsToDelete.length > 0) {
          await table.bulkDelete(idsToDelete);
        }
        if (newItems.length > 0) {
          if (options?.insertMode === 'bulkPut') {
            await table.bulkPut(newItems);
          } else if (typeof table.bulkAdd === 'function') {
            await table.bulkAdd(newItems);
          } else {
            await table.bulkPut(newItems);
          }
        }
        if (updatedItems.length > 0) {
          await table.bulkPut(updatedItems);
        }
        return;
      }

      if (localItems.length > 0 && typeof table.clear === 'function') {
        await table.clear();
      }

      if (combined.length > 0) {
        if (options?.insertMode === 'bulkPut' && typeof table.bulkPut === 'function') {
          await table.bulkPut(combined);
        } else if (typeof table.bulkAdd === 'function') {
          await table.bulkAdd(combined);
        } else if (typeof table.bulkPut === 'function') {
          await table.bulkPut(combined);
        }
      }
    };

    if (dexieInstance && typeof dexieInstance.transaction === 'function') {
      await dexieInstance.transaction('rw', table, executePurge);
    } else {
      await executePurge();
    }

    return { success: true, count: itemsToInsert.length, items: reconciledItems };
  } catch (err) {
    const msg = `[Reconcile] ${entityName} purge aborted: transaction failed and rolled back.`;
    console.warn(msg, err);
    logger.warn(msg, err);
    return { success: false, reason: 'TRANSACTION_FAILED', error: err };
  }
}

/**
 * Reconciles local db.products with server products.
 * Never touches db.outbox, carts, held carts, shifts, or any other table.
 */
export async function reconcileProducts(
  data: unknown,
  options?: ReconcileOptions<Product>
): Promise<ReconcileResult<Product>> {
  if (!db?.products) {
    const msg = '[Reconcile] products purge skipped: db.products is unavailable.';
    console.warn(msg);
    logger.warn(msg);
    return { success: false, reason: 'TABLE_UNAVAILABLE' };
  }
  return reconcileTable(db.products, data, {
    entityName: 'products',
    transformItem: parseProduct,
    ...options,
  });
}

/**
 * Reconciles local db.customers with server customers.
 * Never touches db.outbox, carts, held carts, shifts, or any other table.
 */
export async function reconcileCustomers(
  data: unknown,
  options?: ReconcileOptions<Customer>
): Promise<ReconcileResult<Customer>> {
  if (!db?.customers) {
    const msg = '[Reconcile] customers purge skipped: db.customers is unavailable.';
    console.warn(msg);
    logger.warn(msg);
    return { success: false, reason: 'TABLE_UNAVAILABLE' };
  }
  return reconcileTable(db.customers, data, {
    entityName: 'customers',
    transformItem: parseCustomer,
    ...options,
  });
}
