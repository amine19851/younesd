import { db } from './database';
import { getApiBase, getApiToken, clearApiToken } from '../api/client';
import { syncEngine } from '../core/sync/syncEngine';
import toast from 'react-hot-toast';
import { uuid } from '../lib/uuid';
import { useLiveQuery } from 'dexie-react-hooks';

export type OutboxStatus =
  | 'pending'
  | 'inflight'
  | 'failed'
  | 'blocked' // 401: whole queue paused, waiting for a successful re-login
  | 'deadletter'; // permanently quarantined (403 / business 409 / repeated 4xx / repeated 5xx)

const MAX_CLIENT_RETRIES = 5; // 400 / 404 / 422 ...
const MAX_SERVER_RETRIES = 20; // real 5xx responses only (network errors NOT counted)

const DETERMINISTIC_BUSINESS_REJECTION_CODES = new Set([
  'CUSTOMER_BLACKLISTED',
  'CUSTOMER_NOT_FOUND',
  'CREDIT_LIMIT_EXCEEDED',
  'INSUFFICIENT_STOCK',
  'INSUFFICIENT_CASH_FLOAT',
  'NEGATIVE_STOCK_CAP_EXCEEDED',
  'NEGATIVE_STOCK_FEFO_BLOCKED',
  'NEGATIVE_STOCK_PIN_REQUIRED',
  'INVALID_SUPERVISOR_PIN',
  'UNDERPAID_ANONYMOUS',
  'PRICE_BELOW_COST',
  'SHIFT_REQUIRED',
  'LOCK_DATE_VIOLATION',
  'POS_REMOTE_LOCKED',
]);

function notifyDeadletterQuarantine(endpoint: string, reason: string, idempotencyKey?: string) {
  toast.error(`⚠️ تعذر إتمام المزامنة مع الخادم (${reason}). راجع الصندوق الصادر.`, {
    id: 'outbox-deadletter',
    duration: 8000,
  });
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('superpos:outbox-deadletter', {
        detail: { endpoint, reason, idempotencyKey },
      })
    );
  }
}

async function quarantineToDeadletter(
  freshItem: OutboxItem,
  finalEndpoint: string,
  lastError: string,
  displayReason: string
): Promise<void> {
  if (freshItem.rollback && typeof syncEngine?.rollbackOutboxItem === 'function') {
    await syncEngine.rollbackOutboxItem(freshItem).catch(console.error);
  }
  await db.outbox.update(freshItem.id!, {
    status: 'deadletter',
    retries: freshItem.retries + 1,
    lastError,
    updatedAt: Date.now(),
  });
  notifyDeadletterQuarantine(finalEndpoint, displayReason, freshItem.idempotencyKey);
}

const CONFIRMED_IDEMPOTENT_REPLAY_CODES = new Set([
  'DUPLICATE_REQUEST',
  'DUPLICATE_OPERATION',
  'DUPLICATE_PURCHASE',
  'DUPLICATE_PAYMENT',
  'DUPLICATE_CHECKOUT',
  'DUPLICATE_SALE',
  'IDEMPOTENT_REPLAY',
]);

function isConfirmedDuplicate409(body: { duplicate?: unknown; code?: unknown } | null): boolean {
  if (!body) return false;
  if (body.duplicate === true) return true;
  if (typeof body.code === 'string' && CONFIRMED_IDEMPOTENT_REPLAY_CODES.has(body.code)) {
    return true;
  }
  return false;
}

export interface OutboxItem {
  id?: number;
  endpoint: string; // e.g. '/api/checkout', '/api/purchase', '/api/returns'
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  payload: unknown;
  idempotencyKey: string;
  rollback?:
    | {
        type: 'cancel_invoice';
        invoiceId: string;
        previousDocument: unknown;
      }
    | Record<string, unknown>;
  status: OutboxStatus;
  retries: number;
  lastError?: string;
  createdAt: number;
  updatedAt: number;
}

function normalizeEndpoint(ep: string): string {
  let e = (ep || '').trim();
  if (!e.startsWith('/')) e = '/' + e;
  if (e !== '/api' && !e.startsWith('/api/')) e = '/api' + e;
  return e;
}

export function resolveOutboxTimeoutMs(endpoint: string): number {
  const lower = (endpoint || '').toLowerCase();
  if (
    lower.includes('/purchase') ||
    lower.includes('/bulk') ||
    lower.includes('/import') ||
    lower.includes('/receipts')
  ) {
    return 45000;
  }
  return 25000;
}

function serializePayloadWithIdempotency(payload: unknown, idempotencyKey: string): string {
  if (
    payload &&
    typeof payload === 'object' &&
    !Array.isArray(payload) &&
    !('idempotencyKey' in payload && (payload as { idempotencyKey?: unknown }).idempotencyKey)
  ) {
    return JSON.stringify({
      ...(payload as Record<string, unknown>),
      idempotencyKey,
    });
  }
  return JSON.stringify(payload);
}

export async function enqueue(op: {
  endpoint: string;
  method: OutboxItem['method'];
  payload: unknown;
  idempotencyKey?: string;
  rollback?: OutboxItem['rollback'];
}): Promise<void> {
  const now = Date.now();
  await db.outbox.add({
    endpoint: op.endpoint,
    method: op.method,
    payload: op.payload,
    idempotencyKey: op.idempotencyKey ?? uuid(),
    rollback: op.rollback,
    status: 'pending',
    retries: 0,
    createdAt: now,
    updatedAt: now,
  });
  void flushOutbox();
}

let flushing = false;
let activeFlushPromise: Promise<void> | null = null;
export let queuePaused = false; // set true on 401 until resumeBlockedItems() after re-login

export function __resetForTests() {
  flushing = false;
  activeFlushPromise = null;
  queuePaused = false;
}

export function isLocalServerUrl(apiBase: string): boolean {
  if (!apiBase) return true;
  if (/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|[\w-]+\.local)(:\d+)?(\/|$)/i.test(apiBase)) {
    return true;
  }
  return /^https?:\/\/(192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?(\/|$)/i.test(
    apiBase
  );
}

function parseRetryAfterMs(headerVal: string | null | undefined): number {
  if (!headerVal) return 0;
  const sec = Number(headerVal);
  if (Number.isFinite(sec) && sec > 0) {
    return Math.min(60000, Math.round(sec * 1000));
  }
  const dateMs = Date.parse(headerVal);
  if (Number.isFinite(dateMs)) {
    return Math.min(60000, Math.max(0, dateMs - Date.now()));
  }
  return 0;
}

async function runFlushPass(): Promise<void> {
  await recoverStaleInflightItems();
  const items = await db.outbox.where('status').anyOf('pending', 'failed').sortBy('createdAt'); // strict FIFO
  items.sort((a, b) => (a.createdAt !== b.createdAt ? a.createdAt - b.createdAt : a.id! - b.id!));

  for (const item of items) {
    const backoff = Math.min(30000, 1000 * 2 ** item.retries);
    const rateWait = (item as OutboxItem & { retryAfterAt?: number }).retryAfterAt || 0;
    if (rateWait > Date.now()) {
      break;
    }
    if (item.status === 'failed' && Date.now() - item.updatedAt < backoff) {
      // Strict FIFO: do not process later items while the head item is in backoff
      break;
    }

    const freshItem = typeof db.outbox.get === 'function' ? await db.outbox.get(item.id!) : item;
    if (!freshItem || (freshItem.status !== 'pending' && freshItem.status !== 'failed')) {
      continue;
    }

    await db.outbox.update(freshItem.id!, { status: 'inflight', updatedAt: Date.now() });
    try {
      const token = getApiToken();
      const finalEndpoint = normalizeEndpoint(freshItem.endpoint);
      const res = await fetch(`${getApiBase()}${finalEndpoint}`, {
        method: freshItem.method,
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': freshItem.idempotencyKey,
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
        credentials: 'include',
        body: serializePayloadWithIdempotency(freshItem.payload, freshItem.idempotencyKey),
        signal:
          typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal
            ? AbortSignal.timeout(resolveOutboxTimeoutMs(finalEndpoint))
            : undefined,
      });

      // 401 — expired session/token affects EVERY request -> pause whole queue, stop pass.
      if (res.status === 401) {
        await db.outbox.update(freshItem.id!, {
          status: 'blocked',
          lastError: 'Auth 401 — session expired, queue paused',
          updatedAt: Date.now(),
        });
        queuePaused = true;
        if (typeof clearApiToken === 'function') {
          clearApiToken();
        }
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('force-logout', { detail: { reason: 'auth' } }));
        }
        toast.error('انتهت الجلسة — سجّل الدخول لاستئناف المزامنة', { id: 'outbox-auth' });
        break; // do NOT process the rest of this pass
      }

      // 403 — forbidden for THIS item only -> quarantine it, keep flushing rest.
      if (res.status === 403) {
        const body = typeof res.json === 'function' ? await res.json().catch(() => null) : null;
        const code = typeof body?.code === 'string' && body.code.length > 0 ? body.code : '';
        const reason = body?.error || body?.message || '';
        const lastError =
          code || reason
            ? `Forbidden 403${code ? ` (${code})` : ''}: ${reason || 'requires higher role'}`
            : 'Forbidden 403 — requires higher role (admin). Needs manual review.';
        const displayReason = reason || 'صلاحية غير كافية (403)';
        await quarantineToDeadletter(freshItem, finalEndpoint, lastError, displayReason);
        continue;
      }

      // 409 — only drop confirmed idempotent duplicate replays; quarantine all business rejections
      if (res.status === 409) {
        const body = typeof res.json === 'function' ? await res.json().catch(() => null) : null;

        if (isConfirmedDuplicate409(body)) {
          await db.outbox.delete(freshItem.id!);
          if (typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('superpos:outbox-flushed', {
                detail: { endpoint: finalEndpoint, idempotencyKey: freshItem.idempotencyKey },
              })
            );
          }
          continue;
        }

        const reason = body?.error || body?.message || 'Business conflict';
        const conflictCode =
          typeof body?.code === 'string' && body.code.length > 0 ? body.code : 'CONFLICT_409';
        const lastError =
          body?.code === 'INVOICE_ALREADY_CANCELLED'
            ? 'Conflict 409 — Invoice already cancelled with different key. Rolled back.'
            : `Business rejection 409 (${conflictCode}): ${reason}`;

        await quarantineToDeadletter(freshItem, finalEndpoint, lastError, reason);
        continue;
      }

      // 429 — rate limited -> pause pass in FIFO respecting Retry-After without burning retries.
      if (res.status === 429) {
        const retryWaitMs = parseRetryAfterMs(
          typeof res.headers?.get === 'function' ? res.headers.get('Retry-After') : null
        );
        await db.outbox.update(freshItem.id!, {
          status: 'failed',
          retries: freshItem.retries,
          lastError: 'Rate limited 429 — will retry',
          updatedAt: Date.now(),
          ...(retryWaitMs > 0 ? { retryAfterAt: Date.now() + retryWaitMs } : {}),
        } as Partial<OutboxItem>);
        break;
      }

      // other 4xx (400/404/422...) -> quarantine permanent business codes immediately or after MAX_CLIENT_RETRIES.
      if (res.status >= 400 && res.status < 500) {
        const body = typeof res.json === 'function' ? await res.json().catch(() => null) : null;
        const bodyCode = typeof body?.code === 'string' ? body.code : '';
        const serverReason = body?.error || body?.message || bodyCode || '';
        const detail = serverReason ? ` (${serverReason})` : '';

        const isDeterministicBusinessReject = DETERMINISTIC_BUSINESS_REJECTION_CODES.has(bodyCode);
        const nextRetries = freshItem.retries + 1;
        const permanent = isDeterministicBusinessReject || nextRetries >= MAX_CLIENT_RETRIES;

        if (permanent) {
          await quarantineToDeadletter(
            freshItem,
            finalEndpoint,
            `Client ${res.status}${detail} — deadlettered${isDeterministicBusinessReject ? ' immediately (business rejection)' : ' after retries'}`,
            serverReason || `رفض من الخادم (${res.status})`
          );
          continue;
        }

        await db.outbox.update(freshItem.id!, {
          status: 'failed',
          retries: nextRetries,
          lastError: `Client ${res.status}${detail} — will retry`,
          updatedAt: Date.now(),
        });
        break;
      }

      if (!res.ok) throw new Error(`Server ${res.status}`); // 5xx -> retry later

      const responseData =
        typeof res.json === 'function' ? await res.json().catch(() => null) : null;
      if (responseData) {
        if (responseData.idMap && typeof syncEngine?.reconcileIds === 'function') {
          await syncEngine.reconcileIds(responseData.idMap).catch(console.error);
        }
        const authoritativeDoc = responseData.invoice ?? responseData.document;
        if (
          authoritativeDoc &&
          typeof authoritativeDoc === 'object' &&
          typeof syncEngine?.reconcileDocument === 'function'
        ) {
          await syncEngine.reconcileDocument(authoritativeDoc).catch(console.error);
        }
        if (
          (responseData.product ||
            Array.isArray(responseData.products) ||
            Array.isArray(responseData.restockedProducts)) &&
          typeof syncEngine?.reconcileProductsFromResponse === 'function'
        ) {
          await syncEngine.reconcileProductsFromResponse(responseData).catch(console.error);
        }
        if (responseData.customer && typeof syncEngine?.reconcileCustomer === 'function') {
          await syncEngine.reconcileCustomer(responseData.customer).catch(console.error);
        }
        if (responseData.supplier && typeof syncEngine?.reconcileSupplier === 'function') {
          await syncEngine.reconcileSupplier(responseData.supplier).catch(console.error);
        }
        if (responseData.loan && typeof syncEngine?.reconcileLoan === 'function') {
          await syncEngine.reconcileLoan(responseData.loan).catch(console.error);
        }
        if (responseData.asset && typeof syncEngine?.reconcileFixedAsset === 'function') {
          await syncEngine.reconcileFixedAsset(responseData.asset).catch(console.error);
        }
        if (
          Array.isArray(responseData.updatedAssets) &&
          typeof syncEngine?.reconcileFixedAssetsBatch === 'function'
        ) {
          await syncEngine
            .reconcileFixedAssetsBatch(responseData.updatedAssets)
            .catch(console.error);
        }
      }
      await db.outbox.delete(freshItem.id!); // success
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('superpos:outbox-flushed', {
            detail: { endpoint: finalEndpoint, idempotencyKey: freshItem.idempotencyKey },
          })
        );
      }
    } catch (err) {
      // Only real 5xx counts toward the cap; network failures retry indefinitely.
      const message = String((err as Error)?.message ?? err);
      const isServerError = message.startsWith('Server ');
      const nextRetries = freshItem.retries + 1;
      const permanent = isServerError && nextRetries >= MAX_SERVER_RETRIES;
      if (permanent) {
        await quarantineToDeadletter(
          freshItem,
          normalizeEndpoint(freshItem.endpoint),
          message + ' — deadlettered after retries',
          message
        );
      } else {
        await db.outbox.update(freshItem.id!, {
          status: 'failed',
          retries: nextRetries,
          lastError: message,
          updatedAt: Date.now(),
        });
      }
      // Strict FIFO: on network or server error, halt this pass so subsequent items are not processed out of order
      break;
    }
  }
}

export async function flushOutbox(): Promise<void> {
  if (!db?.outbox?.where) return;
  if (activeFlushPromise) return activeFlushPromise;
  if (flushing || queuePaused) return;

  const isTestEnv =
    (typeof process !== 'undefined' && process.env?.NODE_ENV === 'test') ||
    (typeof import.meta !== 'undefined' && import.meta.env?.MODE === 'test');

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    if (isTestEnv) return;
    const apiBase = getApiBase();
    const isLocalServer =
      isLocalServerUrl(apiBase) ||
      (typeof window !== 'undefined' &&
        ('electron' in window || 'electronApi' in window) &&
        Boolean(
          (window as Window & { electron?: unknown; electronApi?: unknown }).electron ||
          (window as Window & { electronApi?: unknown }).electronApi
        ));

    if (!isLocalServer) return;
  }

  activeFlushPromise = (async () => {
    flushing = true;
    try {
      if (!isTestEnv && typeof navigator !== 'undefined' && navigator.locks?.request) {
        await navigator.locks.request(
          'superpos_outbox_flush',
          { ifAvailable: true },
          async lock => {
            if (!lock) return;
            await runFlushPass();
          }
        );
      } else {
        await runFlushPass();
      }
    } finally {
      flushing = false;
      activeFlushPromise = null;
    }
  })();
  return activeFlushPromise;
}

// Recover stale inflight items abandoned by crash or abrupt reload
export async function recoverStaleInflightItems(timeoutMs = 65000): Promise<number> {
  if (!db?.outbox?.where) return 0;
  try {
    const cutoff = Date.now() - timeoutMs;
    const stuckItems = await db.outbox.where('status').equals('inflight').toArray();
    let recovered = 0;
    for (const item of stuckItems) {
      if (item.updatedAt < cutoff && item.id !== undefined) {
        await db.outbox.update(item.id, { status: 'pending', updatedAt: Date.now() });
        recovered++;
      }
    }
    return recovered;
  } catch {
    return 0;
  }
}

// Call after a successful (re)login: unpause and re-queue blocked items.
export async function resumeBlockedItems(): Promise<void> {
  queuePaused = false;
  await recoverStaleInflightItems();
  const blocked = await db.outbox.where('status').equals('blocked').toArray();
  for (const item of blocked) {
    await db.outbox.update(item.id!, { status: 'pending', updatedAt: Date.now() });
  }
  await flushOutbox();
}

// Items needing human attention (paused auth / quarantined) — for Diagnostics UI.
export async function getQuarantinedItems(): Promise<OutboxItem[]> {
  return db.outbox.where('status').anyOf('blocked', 'deadletter').toArray() as Promise<
    OutboxItem[]
  >;
}

// Manual replay — keeps SAME idempotencyKey so the server dedupes (no duplicates).
export async function replayItem(id: number): Promise<void> {
  await db.outbox.update(id, {
    status: 'pending',
    retries: 0,
    lastError: undefined,
    updatedAt: Date.now(),
  });
  void flushOutbox();
}

// Remove a specific outbox item (e.g. invalid or superseded operation).
export async function deleteOutboxItem(id: number): Promise<void> {
  await db.outbox.delete(id);
}

// Clear all permanently quarantined items (deadletter / blocked).
export async function clearQuarantinedItems(): Promise<number> {
  const items = await db.outbox.where('status').anyOf('blocked', 'deadletter').toArray();
  for (const item of items) {
    if (item.id !== undefined) await db.outbox.delete(item.id);
  }
  return items.length;
}

// Clear all outbox items completely (emergency reset).
export async function clearAllOutboxItems(): Promise<number> {
  const count = await db.outbox.count();
  await db.outbox.clear();
  return count;
}

export async function migrateLegacyQueue(): Promise<void> {
  const raw = localStorage.getItem('younespos_offline_queue');
  if (!raw) return;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const legacy = JSON.parse(raw) as Array<Record<string, any>>;
    for (const old of legacy) {
      let endpoint: string | undefined = old.endpoint ?? old.url;
      if (!endpoint) {
        if (old.type === 'adjust_stock') endpoint = '/inventory/adjust';
        else if (old.type === 'add_product') endpoint = '/products';
        else if (old.type === 'ghost_item') endpoint = '/ghost-items';
      }
      if (!endpoint) continue;
      await db.outbox.add({
        endpoint: normalizeEndpoint(endpoint),
        method: old.method ?? 'POST',
        payload: old.payload ?? old.body ?? old,
        idempotencyKey: old.idempotencyKey ?? crypto.randomUUID(),
        status: 'pending',
        retries: 0,
        createdAt: old.timestamp ?? Date.now(),
        updatedAt: Date.now(),
      });
    }
  } catch {
    /* ignore malformed */
  }
  localStorage.removeItem('younespos_offline_queue');
}

export async function pendingCount(): Promise<number> {
  return db.outbox.where('status').anyOf('pending', 'failed', 'inflight').count();
}

export function usePendingOpsCount(): number {
  return useLiveQuery(
    () => db.outbox.where('status').anyOf('pending', 'failed', 'inflight').count(),
    [],
    0
  );
}

/**
 * Returns the total count of unsent items in the outbox (all items currently in the queue,
 * including pending, inflight, failed, blocked, and deadletter items).
 */
export async function getUnsentCount(): Promise<number> {
  return db.outbox.count();
}

/**
 * Live React hook that updates whenever the outbox table changes in Dexie.
 */
export function useUnsentCount(): number {
  return useLiveQuery(() => db.outbox.count(), [], 0);
}

export async function getDeadletterCount(): Promise<number> {
  return db.outbox.where('status').equals('deadletter').count();
}

export function useDeadletterCount(): number {
  return useLiveQuery(() => db.outbox.where('status').equals('deadletter').count(), [], 0);
}

if (typeof window !== 'undefined') {
  void recoverStaleInflightItems();
  window.addEventListener('online', () => {
    void flushOutbox();
  });
}
