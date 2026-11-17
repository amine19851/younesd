import { db } from './database';
import { getApiBase, getApiToken } from '../api/client';
import toast from 'react-hot-toast';
import { uuid } from '../lib/uuid';
import { useLiveQuery } from 'dexie-react-hooks';

export type OutboxStatus =
  | 'pending'
  | 'inflight'
  | 'failed'
  | 'blocked' // 401: whole queue paused, waiting for a successful re-login
  | 'deadletter'; // permanently quarantined (403 / repeated 4xx / repeated 5xx)

const MAX_CLIENT_RETRIES = 5; // 400 / 404 / 422 ...
const MAX_SERVER_RETRIES = 20; // real 5xx responses only (network errors NOT counted)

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
let hasRecoveredStale = false;
export let queuePaused = false; // set true on 401 until resumeBlockedItems() after re-login

export function __resetForTests() {
  flushing = false;
  activeFlushPromise = null;
  hasRecoveredStale = false;
  queuePaused = false;
}

export async function flushOutbox(): Promise<void> {
  if (activeFlushPromise) return activeFlushPromise;
  if (flushing || queuePaused) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

  activeFlushPromise = (async () => {
    flushing = true;
    try {
      if (!hasRecoveredStale) {
        hasRecoveredStale = true;
        await recoverStaleInflightItems();
      }
      const items = await db.outbox.where('status').anyOf('pending', 'failed').sortBy('createdAt'); // strict FIFO
      // Deterministic tie-breaking on createdAt + id
      items.sort((a, b) =>
        a.createdAt !== b.createdAt ? a.createdAt - b.createdAt : a.id! - b.id!
      );

      for (const item of items) {
        const backoff = Math.min(30000, 1000 * 2 ** item.retries);
        if (item.status === 'failed' && Date.now() - item.updatedAt < backoff) {
          // Strict FIFO: do not process later items while the head item is in backoff
          break;
        }

        const freshItem =
          (typeof db.outbox.get === 'function' ? await db.outbox.get(item.id!) : undefined) ?? item;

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
            body: JSON.stringify(freshItem.payload),
            signal:
              typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal
                ? AbortSignal.timeout(15000)
                : undefined,
          });

          // 401 — expired token affects EVERY request → pause whole queue, stop pass.
          if (res.status === 401) {
            await db.outbox.update(freshItem.id!, {
              status: 'blocked',
              lastError: 'Auth 401 — session expired, queue paused',
              updatedAt: Date.now(),
            });
            queuePaused = true;
            toast.error('انتهت الجلسة — سجّل الدخول لاستئناف المزامنة', { id: 'outbox-auth' });
            break; // do NOT process the rest of this pass
          }

          // 403 — forbidden for THIS item only → quarantine it, keep flushing rest.
          if (res.status === 403) {
            await db.outbox.update(freshItem.id!, {
              status: 'deadletter',
              retries: freshItem.retries + 1,
              lastError: 'Forbidden 403 — requires higher role (admin). Needs manual review.',
              updatedAt: Date.now(),
            });
            continue;
          }

          // 409 — already processed (idempotent dedupe) or business conflict.
          if (res.status === 409) {
            const body = await res.json().catch(() => null);
            const isCheckout = freshItem.method === 'POST' && finalEndpoint === '/api/checkout';
            const isCheckoutBusinessRejection =
              isCheckout &&
              (body?.code === 'INSUFFICIENT_STOCK' ||
                body?.code === 'UNDERPAID_ANONYMOUS' ||
                body?.code === 'CREDIT_LIMIT_EXCEEDED' ||
                body?.code === 'CUSTOMER_BLACKLISTED');

            if (
              body?.code === 'INVOICE_ALREADY_CANCELLED' &&
              freshItem.rollback?.type === 'cancel_invoice'
            ) {
              const { syncEngine } = await import('../core/sync/syncEngine');
              if (typeof syncEngine?.rollbackOutboxItem === 'function') {
                await syncEngine.rollbackOutboxItem(freshItem).catch(console.error);
              }
              await db.outbox.update(freshItem.id!, {
                status: 'deadletter',
                retries: freshItem.retries + 1,
                lastError:
                  'Conflict 409 — Invoice already cancelled with different key. Rolled back.',
                updatedAt: Date.now(),
              });
            } else if (isCheckoutBusinessRejection) {
              const reason = body?.error || body?.message || 'Checkout business rejection';
              await db.outbox.update(freshItem.id!, {
                status: 'deadletter',
                retries: freshItem.retries + 1,
                lastError: `Business rejection 409 (${body.code}): ${reason}`,
                updatedAt: Date.now(),
              });
            } else {
              // Generic 409 on non-checkout or deduplicated replay: safely drop as already processed per control contract
              await db.outbox.delete(freshItem.id!);
            }
            continue;
          }

          // 429 — rate limited → transient retry, never deadletter.
          if (res.status === 429) {
            await db.outbox.update(freshItem.id!, {
              status: 'failed',
              retries: freshItem.retries + 1,
              lastError: 'Rate limited 429 — will retry',
              updatedAt: Date.now(),
            });
            continue;
          }

          // other 4xx (400/404/422...) → retry a few times, then quarantine.
          if (res.status >= 400 && res.status < 500) {
            const body = typeof res.json === 'function' ? await res.json().catch(() => null) : null;
            const serverReason = body?.error || body?.message || body?.code || '';
            const detail = serverReason ? ` (${serverReason})` : '';

            const nextRetries = freshItem.retries + 1;
            const permanent = nextRetries >= MAX_CLIENT_RETRIES;
            if (permanent && freshItem.rollback?.type === 'cancel_invoice') {
              const { syncEngine } = await import('../core/sync/syncEngine');
              if (typeof syncEngine?.rollbackOutboxItem === 'function') {
                await syncEngine.rollbackOutboxItem(freshItem).catch(console.error);
              }
            }
            await db.outbox.update(freshItem.id!, {
              status: permanent ? 'deadletter' : 'failed',
              retries: nextRetries,
              lastError: `Client ${res.status}${detail}${permanent ? ' — deadlettered after retries' : ' — will retry'}`,
              updatedAt: Date.now(),
            });
            continue;
          }

          if (!res.ok) throw new Error(`Server ${res.status}`); // 5xx → retry later

          const responseData =
            typeof res.json === 'function' ? await res.json().catch(() => null) : null;
          if (responseData) {
            const { syncEngine } = await import('../core/sync/syncEngine');
            if (responseData.idMap && typeof syncEngine?.reconcileIds === 'function') {
              await syncEngine.reconcileIds(responseData.idMap).catch(console.error);
            }
            if (
              responseData.invoice &&
              finalEndpoint.match(/\/api\/invoices\/[^/]+\/cancel/) &&
              typeof syncEngine?.reconcileDocument === 'function'
            ) {
              await syncEngine.reconcileDocument(responseData.invoice).catch(console.error);
            }
            if (
              (responseData.product ||
                Array.isArray(responseData.products) ||
                Array.isArray(responseData.restockedProducts)) &&
              typeof syncEngine?.reconcileProductsFromResponse === 'function'
            ) {
              await syncEngine.reconcileProductsFromResponse(responseData).catch(console.error);
            }
          }
          await db.outbox.delete(freshItem.id!); // success
        } catch (err) {
          // Only real 5xx counts toward the cap; network failures retry indefinitely.
          const message = String((err as Error)?.message ?? err);
          const isServerError = message.startsWith('Server ');
          const nextRetries = freshItem.retries + 1;
          const permanent = isServerError && nextRetries >= MAX_SERVER_RETRIES;
          await db.outbox.update(freshItem.id!, {
            status: permanent ? 'deadletter' : 'failed',
            retries: nextRetries,
            lastError: message + (permanent ? ' — deadlettered after retries' : ''),
            updatedAt: Date.now(),
          });
          // Strict FIFO: on network or server error, halt this pass so subsequent items are not processed out of order
          break;
        }
      }
    } finally {
      flushing = false;
      activeFlushPromise = null;
    }
  })();
  return activeFlushPromise;
}

// Recover stale inflight items abandoned by crash or abrupt reload
export async function recoverStaleInflightItems(timeoutMs = 45000): Promise<number> {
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

if (typeof window !== 'undefined') {
  void recoverStaleInflightItems();
  window.addEventListener('online', () => void flushOutbox());
  setInterval(() => void flushOutbox(), 15000);
}
