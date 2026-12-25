import { DatabaseSync } from 'node:sqlite';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const memStorage = new Map<string, string>();
const secureStoreVault = new Map<string, string>();

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (key: string) => memStorage.get(key) ?? null),
    setItem: vi.fn(async (key: string, val: string) => {
      memStorage.set(key, val);
    }),
    removeItem: vi.fn(async (key: string) => {
      memStorage.delete(key);
    }),
    clear: vi.fn(async () => {
      memStorage.clear();
    }),
  },
}));

vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 2,
  isAvailableAsync: vi.fn(async () => true),
  getItemAsync: vi.fn(async (key: string) => secureStoreVault.get(key) ?? null),
  setItemAsync: vi.fn(async (key: string, val: string) => {
    secureStoreVault.set(key, val);
  }),
  deleteItemAsync: vi.fn(async (key: string) => {
    secureStoreVault.delete(key);
  }),
}));

import {
  registerMobileDatabaseDriver,
  resetMobileDatabaseInitState,
  runMobileSqliteMigrations,
  enqueueOutboxEvent,
  listPendingOutboxBatch,
  getCatalogStatsSqlite,
  upsertCatalogProductsSqlite,
  type MobileDatabaseDriver,
  type SqlBindValue,
} from '../db';
import { fetchJsonWithTimeout } from '../utils/fetchWithTimeout';
import { handleMobileAuthHttpFailure } from '../services/mobileAuthGuard';
import {
  reconcileMobileDbEpoch,
  confirmAndPurgeForNewEpoch,
} from '../services/mobileEpochGuard';
import { discoverMovedLanServer, resetLanDiscoveryStateForTests } from '../services/lanDiscovery';
import {
  pushUnsyncedItems,
  flushPendingOcrQueue,
  verifyDeviceConnection,
} from '../services/syncService';
import { useSettingsStore } from '../store/settingsStore';
import { useCatalogStore } from '../store/catalogStore';
import { useInventoryStore } from '../store/inventoryStore';
import { useOcrQueueStore, MAX_OCR_PERMANENT_RETRIES } from '../store/ocrQueueStore';

function createNodeSqliteTestDriver(): { driver: MobileDatabaseDriver; rawDb: DatabaseSync } {
  const rawDb = new DatabaseSync(':memory:');
  const driver: MobileDatabaseDriver = {
    execAsync: async sql => {
      rawDb.exec(sql);
    },
    runAsync: async (sql, params: SqlBindValue[] = []) => {
      const stmt = rawDb.prepare(sql);
      const res = stmt.run(...params);
      return {
        changes: Number(res.changes ?? 0),
        lastInsertRowId: Number(res.lastInsertRowid ?? 0),
      };
    },
    getFirstAsync: async <T = Record<string, unknown>>(sql: string, params: SqlBindValue[] = []) => {
      const stmt = rawDb.prepare(sql);
      const row = stmt.get(...params) as T | undefined;
      return row ?? null;
    },
    getAllAsync: async <T = Record<string, unknown>>(sql: string, params: SqlBindValue[] = []) => {
      const stmt = rawDb.prepare(sql);
      return stmt.all(...params) as T[];
    },
    withTransactionAsync: async task => {
      rawDb.exec('BEGIN IMMEDIATE');
      try {
        await task();
        rawDb.exec('COMMIT');
      } catch (err) {
        rawDb.exec('ROLLBACK');
        throw err;
      }
    },
    withExclusiveTransactionAsync: async task => {
      rawDb.exec('BEGIN IMMEDIATE');
      try {
        await task(driver);
        rawDb.exec('COMMIT');
      } catch (err) {
        rawDb.exec('ROLLBACK');
        throw err;
      }
    },
  };
  return { driver, rawDb };
}

describe('Wave MOB-W1 — dbEpoch Quarantine, Body-Read Timeout, Outbox Fairness & LAN Fingerprint', () => {
  let rawDb: DatabaseSync | null = null;

  beforeEach(async () => {
    memStorage.clear();
    secureStoreVault.clear();
    vi.restoreAllMocks();
    resetLanDiscoveryStateForTests();
    resetMobileDatabaseInitState();
    const created = createNodeSqliteTestDriver();
    rawDb = created.rawDb;
    registerMobileDatabaseDriver(created.driver);
    await runMobileSqliteMigrations(created.driver);

    useSettingsStore.setState({
      serverUrl: 'http://192.168.1.50:3000',
      apiToken: 'token-mobw1',
      deviceId: 'dev-mobw1',
      serverFingerprint: 'fp-shop-main',
      dbEpoch: null,
      epochMismatch: null,
      scaleConfig: null,
      authError: null,
      securePersistWarning: null,
    });
    useCatalogStore.getState().resetLocalCatalogState();
    useInventoryStore.getState().resetAllLocalInventoryState();
    useOcrQueueStore.getState().clearOcrQueue();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    registerMobileDatabaseDriver(null);
    resetMobileDatabaseInitState();
    if (rawDb) {
      rawDb.close();
      rawDb = null;
    }
  });

  it('1. fetchJsonWithTimeout aborts and throws Timeout when response headers arrive but body read hangs', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        const signal = init?.signal;
        return {
          ok: true,
          status: 200,
          json: () =>
            new Promise((_resolve, reject) => {
              signal?.addEventListener('abort', () => {
                const abortErr = new Error('Aborted');
                abortErr.name = 'AbortError';
                reject(abortErr);
              });
            }),
        };
      })
    );

    await expect(
      fetchJsonWithTimeout('http://192.168.1.50:3000/api/mobile/verify', {}, 40)
    ).rejects.toThrow(/Timeout/);
  });

  it('2. DEVICE_NOT_REGISTERED clears stale apiToken immediately as revoked after Desktop Go-Live Reset', () => {
    const res = handleMobileAuthHttpFailure(401, {
      code: 'DEVICE_NOT_REGISTERED',
      error: 'Device missing after fresh reset',
    });

    expect(res.handled).toBe(true);
    expect(res.status).toBe('revoked');
    expect(useSettingsStore.getState().apiToken).toBeNull();
    expect(useSettingsStore.getState().authError?.status).toBe('revoked');
  });

  it('3. reconcileMobileDbEpoch auto-purges when 0 pending work and quarantines when pending scans exist', async () => {
    await upsertCatalogProductsSqlite([
      {
        id: 1,
        barcode: '613000111222',
        name: 'منتج تجريبي',
        sellPrice: 12000,
        stock: 5,
      },
    ]);
    useSettingsStore.getState().setSettings({ dbEpoch: 'epoch-old-1' });

    // Case A: 0 pending items -> auto_purged
    const autoOutcome = await reconcileMobileDbEpoch('epoch-new-2');
    expect(autoOutcome).toBe('auto_purged');
    expect(useSettingsStore.getState().dbEpoch).toBe('epoch-new-2');
    expect(useSettingsStore.getState().epochMismatch).toBeNull();
    const statsAfterAuto = await getCatalogStatsSqlite();
    expect(statsAfterAuto?.productCount).toBe(0);

    // Case B: Pending local scan exists -> quarantined (never auto-wiped, push blocked!)
    useInventoryStore.getState().addItem('613000999888', 4);
    const quarantineOutcome = await reconcileMobileDbEpoch('epoch-golive-3');
    expect(quarantineOutcome).toBe('quarantined');
    expect(useSettingsStore.getState().epochMismatch?.serverEpoch).toBe('epoch-golive-3');
    expect(useSettingsStore.getState().epochMismatch?.pendingCount).toBeGreaterThanOrEqual(1);

    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const blockedPush = await pushUnsyncedItems({ ignoreBackoff: true });
    expect(blockedPush.ok).toBe(false);
    expect(blockedPush.authCode).toBe('EPOCH_MISMATCH_QUARANTINED');
    expect(fetchSpy).not.toHaveBeenCalled();

    // Case C: User confirms purge -> wipes stale scans and pulls fresh catalog
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          dbEpoch: 'epoch-golive-3',
          products: [
            {
              id: 10,
              barcode: '613555000111',
              name: 'منتج الإنتاج النظيف',
              sellPrice: 25000,
              stock: 50,
            },
          ],
          hasMore: false,
          totalCount: 1,
          serverTime: '2026-12-25 12:00:00',
        }),
      }))
    );

    const confirmRes = await confirmAndPurgeForNewEpoch();
    expect(confirmRes.ok).toBe(true);
    expect(confirmRes.pulledCount).toBe(1);
    expect(useSettingsStore.getState().dbEpoch).toBe('epoch-golive-3');
    expect(useSettingsStore.getState().epochMismatch).toBeNull();
    expect(useInventoryStore.getState().scannedItems).toHaveLength(0);
  });

  it('4. LAN discovery rejects a host that omits serverFingerprint when expectedFingerprint is set', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('192.168.1.51:3000')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              verified: true,
              // intentionally missing serverFingerprint
            }),
          };
        }
        throw new Error('ECONNREFUSED');
      })
    );

    const res = await discoverMovedLanServer({
      previousServerUrl: 'http://192.168.1.50:3000',
      apiToken: 'token-mobw1',
      deviceId: 'dev-mobw1',
      expectedFingerprint: 'fp-shop-main',
      maxHosts: 5,
      ignoreCooldown: true,
    });
    expect(res.found).toBe(false);
  });

  it('5. Outbox entityTypes filter prevents 500+ inventory_count rows from starving warehouse/session events', async () => {
    for (let i = 0; i < 520; i += 1) {
      await enqueueOutboxEvent({
        eventId: `cnt-${i}`,
        entityType: 'inventory_count',
        entityId: `61300000${i}`,
        action: 'INSERT',
        payload: { counted: 1 },
        createdAtSec: 1700000000 + i,
      });
    }
    await enqueueOutboxEvent({
      eventId: 'rcv-urgent-1',
      entityType: 'receiving',
      entityId: 'PO-99',
      action: 'INSERT',
      payload: { items: [{ barcode: '613111', quantity: 5 }] },
      createdAtSec: 1700009999,
    });

    const unfiltered = await listPendingOutboxBatch(500, Date.now(), { ignoreBackoff: true });
    expect(unfiltered.some(e => e.event_id === 'rcv-urgent-1')).toBe(false);

    const filtered = await listPendingOutboxBatch(500, Date.now(), {
      ignoreBackoff: true,
      entityTypes: ['audit_session', 'ghost_item', 'receiving', 'transfer', 'product_edit'],
    });
    expect(filtered.map(e => e.event_id)).toEqual(['rcv-urgent-1']);
  });

  it('6. inventory_count push enforces exponential retry backoff and propagates permanent dead_letter to inventoryStore', async () => {
    useInventoryStore.getState().addItem('613888000111', 3);
    // Allow async outbox enqueue microtask to settle
    await new Promise(resolve => setTimeout(resolve, 20));

    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls += 1;
        return {
          ok: false,
          status: 422,
          json: async () => ({ error: 'Invalid warehouse payload' }),
        };
      })
    );

    // Attempt 1 fails with 422 (retry_count -> 1, next_retry_at set in future)
    const r1 = await pushUnsyncedItems({ ignoreBackoff: false });
    expect(r1.ok).toBe(false);
    expect(calls).toBe(1);

    // Immediate non-forced push respects next_retry_at backoff and skips fetch!
    const rSkipped = await pushUnsyncedItems({ ignoreBackoff: false });
    expect(rSkipped.ok).toBe(true);
    expect(rSkipped.syncedCount).toBe(0);
    expect(calls).toBe(1);

    // Forced retries 2..5 exhaust MAX_PERMANENT_CLIENT_ERROR_RETRIES (5) -> dead_letter propagated!
    await pushUnsyncedItems({ ignoreBackoff: true });
    await pushUnsyncedItems({ ignoreBackoff: true });
    await pushUnsyncedItems({ ignoreBackoff: true });
    const r5 = await pushUnsyncedItems({ ignoreBackoff: true });
    expect(r5.deadLetterCount).toBe(1);

    const item = useInventoryStore.getState().scannedItems[0];
    expect(item?.deadLetterReason).toBeTruthy();
  });

  it('7. OCR offline queue caps permanent 4xx errors after MAX_OCR_PERMANENT_RETRIES and stops retrying', async () => {
    const enq = useOcrQueueStore.getState().enqueueOcrDraft({
      mode: 'text',
      text: 'فاتورة معطوبة',
    });
    expect(enq.ok).toBe(true);

    let fetchCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        fetchCalls += 1;
        return {
          ok: false,
          status: 422,
          json: async () => ({ success: false, error: 'Unparseable invoice' }),
        };
      })
    );

    for (let i = 0; i < MAX_OCR_PERMANENT_RETRIES + 2; i += 1) {
      await flushPendingOcrQueue();
    }

    expect(fetchCalls).toBe(MAX_OCR_PERMANENT_RETRIES);
    const draft = useOcrQueueStore.getState().pendingDrafts[0];
    expect(draft?.permanentFailed).toBe(true);
  });

  it('8. verifyDeviceConnection stores dbEpoch from server response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          verified: true,
          serverFingerprint: 'fp-shop-main',
          dbEpoch: 'epoch-verified-99',
          device: { device_name: 'هاتف المخزن' },
        }),
      }))
    );

    const res = await verifyDeviceConnection();
    expect(res.ok).toBe(true);
    expect(res.dbEpoch).toBe('epoch-verified-99');
    expect(useSettingsStore.getState().dbEpoch).toBe('epoch-verified-99');
  });
});
